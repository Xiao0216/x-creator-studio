#!/usr/bin/env python3
"""
实测 185 字长段落：按句号切分成 4 句（模拟 VoiceStudio 桌面端分句流水线），
对比：
  A. 纯 Voice Design (instruct) 逐句合成 -> 看段与段之间音色/语气漂不漂
  B. Voice Clone (锁定 reference voice_clone_prompt) 逐句合成 -> 看锁定参考音色后后半截稳不稳
"""
import os, time, json
import psutil
import numpy as np
import soundfile as sf
import torch
from omnivoice import OmniVoice

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
proc = psutil.Process(os.getpid())

def mem_snap():
    return {
        "rss_mb": round(proc.memory_info().rss / 1048576, 1),
        "mps_alloc_mb": round(torch.mps.current_allocated_memory() / 1048576, 1) if torch.backends.mps.is_available() else 0.0,
        "mps_driver_mb": round(torch.mps.driver_allocated_memory() / 1048576, 1) if torch.backends.mps.is_available() else 0.0,
    }

sentences = [
    "今天我直接把开源十二点七万星的本地配音工具装到了自己这台笔记本上跑实测。",
    "说实话，宣传视频看着确实炸，支持六百四十六种语言，还能用文字直接捏音色。",
    "但真正拿中文干活的时候，大家最怕的就三件事：多音字读串、儿化音生硬、还有长段落读到后面语气突然飘走或者语速失控。",
    "所以我专门写了这一百八十多字的长段落，一口气测完看它后半截到底稳不稳，显存和内存到底吃多少，绝不光看官方演示就瞎吹。",
]

t0 = time.perf_counter()
model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="mps", dtype=torch.float16)
load_s = round(time.perf_counter() - t0, 2)
m_load = mem_snap()
print(f"Loaded in {load_s}s | mem={m_load}", flush=True)

pause = np.zeros(int(24000 * 0.25), dtype=np.float32)

# Mode A: Voice Design per-sentence
print("\n=== Mode A: Voice Design (instruct) 4句拼接 ===", flush=True)
t1 = time.perf_counter()
chunks_a = []
per_sent_a = []
for i, s in enumerate(sentences, 1):
    ts = time.perf_counter()
    a = model.generate(text=s, language="zh", instruct="male, young adult, moderate pitch")[0]
    if isinstance(a, torch.Tensor): a = a.detach().cpu().numpy()
    a = np.asarray(a, dtype=np.float32).squeeze()
    dt = round(time.perf_counter() - ts, 2)
    dur = round(len(a) / 24000, 2)
    rms = round(20 * np.log10(float(np.sqrt(np.mean(a**2) + 1e-12))), 2)
    per_sent_a.append({"idx": i, "chars": len(s), "gen_s": dt, "audio_s": dur, "rms_db": rms})
    print(f"  [Design {i}/4] {len(s)}字 | {dt}s -> {dur}s | {rms} dB", flush=True)
    chunks_a.extend([a, pause])
wav_a = np.concatenate(chunks_a[:-1])
sf.write(os.path.join(OUT_DIR, "04_long_para_design_4chunks.wav"), wav_a, 24000)
gen_a = round(time.perf_counter() - t1, 2)
dur_a = round(len(wav_a) / 24000, 2)
m_a = mem_snap()

# Mode B: Voice Clone locked prompt per-sentence
print("\n=== Mode B: Voice Clone (锁定音色 Prompt) 4句拼接 ===", flush=True)
ref_wav = os.path.join(OUT_DIR, "01_polyphone_zh.wav")
ref_txt = "银行行长说这行不行，得重新把重重困难理顺，别在发卡的地方发牢骚，也别把好东西藏着掖着。"
t_enc = time.perf_counter()
prompt = model.create_voice_clone_prompt(ref_audio=ref_wav, ref_text=ref_txt)
enc_s = round(time.perf_counter() - t_enc, 2)
print(f"  参考音频编码耗时: {enc_s}s", flush=True)

t2 = time.perf_counter()
chunks_b = []
per_sent_b = []
for i, s in enumerate(sentences, 1):
    ts = time.perf_counter()
    a = model.generate(text=s, language="zh", voice_clone_prompt=prompt)[0]
    if isinstance(a, torch.Tensor): a = a.detach().cpu().numpy()
    a = np.asarray(a, dtype=np.float32).squeeze()
    dt = round(time.perf_counter() - ts, 2)
    dur = round(len(a) / 24000, 2)
    rms = round(20 * np.log10(float(np.sqrt(np.mean(a**2) + 1e-12))), 2)
    per_sent_b.append({"idx": i, "chars": len(s), "gen_s": dt, "audio_s": dur, "rms_db": rms})
    print(f"  [Clone  {i}/4] {len(s)}字 | {dt}s -> {dur}s | {rms} dB", flush=True)
    chunks_b.extend([a, pause])
wav_b = np.concatenate(chunks_b[:-1])
sf.write(os.path.join(OUT_DIR, "05_long_para_clone_4chunks.wav"), wav_b, 24000)
gen_b = round(time.perf_counter() - t2, 2)
dur_b = round(len(wav_b) / 24000, 2)
m_b = mem_snap()

summary = {
    "load_s": load_s,
    "mem_loaded": m_load,
    "total_chars": sum(len(s) for s in sentences),
    "mode_a_voice_design": {
        "gen_s": gen_a, "audio_s": dur_a, "rtf": round(gen_a / dur_a, 3),
        "rms_drift_db": round(abs(per_sent_a[-1]["rms_db"] - per_sent_a[0]["rms_db"]), 2),
        "per_sentence": per_sent_a, "mem_after": m_a,
    },
    "mode_b_voice_clone": {
        "ref_encode_s": enc_s, "gen_s": gen_b, "audio_s": dur_b, "rtf": round(gen_b / dur_b, 3),
        "rms_drift_db": round(abs(per_sent_b[-1]["rms_db"] - per_sent_b[0]["rms_db"]), 2),
        "per_sentence": per_sent_b, "mem_after": m_b,
    },
}
with open(os.path.join(OUT_DIR, "02_long_para_bench.json"), "w", encoding="utf-8") as f:
    json.dump(summary, f, ensure_ascii=False, indent=2)
print("\n✅ 长段落对比完成！", flush=True)
print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
