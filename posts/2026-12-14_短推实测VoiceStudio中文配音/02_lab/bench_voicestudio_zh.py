#!/usr/bin/env python3
"""
VoiceStudio 默认引擎 (k2-fsa/OmniVoice) 本地 Apple Silicon M2 16GB 中文硬核实测脚本
实测维度：
1. 冷加载耗时、进程 RSS 内存与 MPS GPU 显存占用（统一内存）
2. 中文多音字（9处）实测
3. 中文儿化音（7处）实测
4. 185字长段落语气与音量/节奏稳定性实测
5. Voice Design（声音设计）实测
"""
import os, sys, time, json, gc, inspect
import psutil
import numpy as np
import soundfile as sf
import torch
from omnivoice import OmniVoice

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
proc = psutil.Process(os.getpid())

def mem_snapshot():
    rss_mb = proc.memory_info().rss / (1024 * 1024)
    mps_alloc = 0.0
    mps_driver = 0.0
    if torch.backends.mps.is_available():
        try:
            mps_alloc = torch.mps.current_allocated_memory() / (1024 * 1024)
            mps_driver = torch.mps.driver_allocated_memory() / (1024 * 1024)
        except Exception:
            pass
    return {
        "rss_mb": round(rss_mb, 1),
        "mps_alloc_mb": round(mps_alloc, 1),
        "mps_driver_mb": round(mps_driver, 1),
    }

def analyze_wav_stability(wav: np.ndarray, sr: int = 24000):
    wav = np.asarray(wav, dtype=np.float32).flatten()
    dur = len(wav) / sr
    n = len(wav)
    seg_rms = []
    for a, b in [(0, int(n * 0.33)), (int(n * 0.33), int(n * 0.66)), (int(n * 0.66), n)]:
        seg = wav[a:b]
        rms = float(np.sqrt(np.mean(seg ** 2) + 1e-12))
        db = round(20 * np.log10(rms + 1e-12), 2)
        seg_rms.append(db)
    # Silence ratio (|x| < 0.01)
    silence_ratio = round(float(np.mean(np.abs(wav) < 0.01)) * 100, 1)
    return {
        "duration_s": round(dur, 2),
        "samples": int(n),
        "sample_rate": sr,
        "segment_rms_db": {"start_third": seg_rms[0], "mid_third": seg_rms[1], "end_third": seg_rms[2]},
        "rms_drift_db": round(abs(seg_rms[2] - seg_rms[0]), 2),
        "silence_ratio_pct": silence_ratio,
    }

def main():
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    dtype = torch.float16 if device == "mps" else torch.float32
    print(f"=== 环境: Apple M2 16GB | PyTorch {torch.__version__} | device={device} | dtype={dtype} ===", flush=True)
    m0 = mem_snapshot()
    print("基线内存:", m0, flush=True)

    t0 = time.perf_counter()
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map=device, dtype=dtype)
    load_s = round(time.perf_counter() - t0, 2)
    m_loaded = mem_snapshot()
    print(f"模型加载完成: {load_s}s | 内存快照: {m_loaded}", flush=True)
    print("generate() 签名:", inspect.signature(model.generate), flush=True)

    # Check supported kwargs for voice design / language
    sig_params = set(inspect.signature(model.generate).parameters.keys())
    has_instruct = "instruct" in sig_params
    has_lang = "language" in sig_params

    tests = [
        {
            "id": "01_polyphone_zh",
            "name": "中文多音字裸测（9处高频易错，不加拼音标注）",
            "text": "银行行长说这行不行，得重新把重重困难理顺，别在发卡的地方发牢骚，也别把好东西藏着掖着。",
            "instruct": "male, young adult, moderate pitch" if has_instruct else None,
        },
        {
            "id": "02_polyphone_pinyin_zh",
            "name": "中文多音字官方拼音纠音测试（ZHE2 / SHE2 / ZHE1）",
            "text": "这批货物打ZHE2出售后他严重SHE2本了，再也经不起ZHE1腾了。",
            "instruct": "male, young adult, moderate pitch" if has_instruct else None,
        },
        {
            "id": "03_erhua_zh",
            "name": "中文儿化音与口语自然度（7处连续儿化音）",
            "text": "这事儿咱俩先聊聊儿，你从哪儿淘来的小玩意儿？放这儿别动，一会儿咱一块儿试！",
            "instruct": "male, young adult, moderate pitch" if has_instruct else None,
        },
        {
            "id": "04_long_para_zh",
            "name": "185字长段落语气与节奏稳定性",
            "text": "今天我直接把开源十二点七万星的本地配音工具装到了自己这台笔记本上跑实测。说实话，宣传视频看着确实炸，支持六百四十六种语言，还能用文字直接捏音色。但真正拿中文干活的时候，大家最怕的就三件事：多音字读串、儿化音生硬、还有长段落读到后面语气突然飘走或者语速失控。所以我专门写了这一百八十多字的长段落，一口气测完看它后半截到底稳不稳，显存和内存到底吃多少，绝不光看官方演示就瞎吹。",
            "instruct": "male, young adult, moderate pitch" if has_instruct else None,
        },
    ]

    results = []
    peak_rss = m_loaded["rss_mb"]
    peak_mps_driver = m_loaded["mps_driver_mb"]
    peak_mps_alloc = m_loaded["mps_alloc_mb"]

    for idx, t in enumerate(tests, 1):
        print(f"\n--- [{idx}/{len(tests)}] {t['name']} ---", flush=True)
        kwargs = {"text": t["text"]}
        if has_lang:
            kwargs["language"] = "zh"
        if has_instruct and t.get("instruct"):
            kwargs["instruct"] = t["instruct"]

        ts = time.perf_counter()
        audio_list = model.generate(**kwargs)
        gen_s = round(time.perf_counter() - ts, 2)
        wav = audio_list[0]
        if isinstance(wav, torch.Tensor):
            wav = wav.detach().cpu().numpy()
        wav = np.asarray(wav, dtype=np.float32).squeeze()

        out_wav = os.path.join(OUT_DIR, f"{t['id']}.wav")
        sf.write(out_wav, wav, 24000)

        stats = analyze_wav_stability(wav, 24000)
        rtf = round(gen_s / max(stats["duration_s"], 0.01), 3)
        m_now = mem_snapshot()
        peak_rss = max(peak_rss, m_now["rss_mb"])
        peak_mps_driver = max(peak_mps_driver, m_now["mps_driver_mb"])
        peak_mps_alloc = max(peak_mps_alloc, m_now["mps_alloc_mb"])

        row = {
            "id": t["id"],
            "name": t["name"],
            "char_count": len(t["text"]),
            "text": t["text"],
            "instruct": t.get("instruct"),
            "gen_seconds": gen_s,
            "audio_seconds": stats["duration_s"],
            "rtf": rtf,
            "memory_after": m_now,
            "stability": stats,
            "wav_path": out_wav,
        }
        results.append(row)
        print(f"  生成耗时: {gen_s}s | 音频时长: {stats['duration_s']}s | RTF: {rtf} | RSS: {m_now['rss_mb']} MB | MPS Driver: {m_now['mps_driver_mb']} MB", flush=True)
        print(f"  三段音量(dB): {stats['segment_rms_db']} | 首尾漂移: {stats['rms_drift_db']} dB", flush=True)

    report = {
        "tested_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "hardware": "Apple Silicon M2 · 16 GB Unified Memory",
        "engine": "VoiceStudio default engine: k2-fsa/OmniVoice (Qwen3-0.6B diffusion LM)",
        "device": device,
        "dtype": str(dtype),
        "load_seconds": load_s,
        "memory_baseline": m0,
        "memory_loaded": m_loaded,
        "memory_peak": {
            "peak_rss_mb": round(peak_rss, 1),
            "peak_mps_alloc_mb": round(peak_mps_alloc, 1),
            "peak_mps_driver_mb": round(peak_mps_driver, 1),
        },
        "generate_signature": str(inspect.signature(model.generate)),
        "tests": results,
    }
    out_json = os.path.join(OUT_DIR, "voicestudio_zh_bench.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(f"\n✅ 全部中文实测完成！结果已保存: {out_json}", flush=True)

if __name__ == "__main__":
    main()
