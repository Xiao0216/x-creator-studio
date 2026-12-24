#!/usr/bin/env python3
"""
Generic parameterized audio pipeline for X -> Douyin (HushAI) 1080p Code Animation.
Reuses the verified EP07 synthesis & -16 LUFS mastering engine WITHOUT modifying EP07 files.

Subcommands:
  tts     <project_dir> [--voice zh-CN-YunxiNeural] [--rate +8%]
  swap-vo <project_dir> --audio <m4a_or_dir> [--cuts clean_lines.json]
  master  <project_dir> [--video <in.mp4>] [--out <out.mp4>]
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import struct
import subprocess
import sys
import wave
from pathlib import Path

FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"
EP07_AUDIO_DIR = "/Users/ze/.t3/projects/project/scripts/ep07_audio"
EDGE_TTS_FALLBACK = "/Users/ze/.gemini/config/skills/jianying-editor/.venv/bin/edge-tts"
SR = 48000


def load_ep07_soundtrack_module():
    if EP07_AUDIO_DIR not in sys.path:
        sys.path.insert(0, EP07_AUDIO_DIR)
    import build_ep07_soundtrack as mod  # type: ignore
    return mod


def fmt_srt_time(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    hh, rem = divmod(ms, 3600_000)
    mm, rem = divmod(rem, 60_000)
    ss, ms = divmod(rem, 1000)
    return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"


def get_shot_starts(proj_dir: Path) -> set[int]:
    sb_path = proj_dir / "分镜.json"
    if not sb_path.exists():
        return {1}
    sb = json.loads(sb_path.read_text(encoding="utf-8"))
    starts = set()
    for s in sb.get("shots", []):
        cues = s.get("cues") or []
        if cues:
            starts.add(int(cues[0]))
    return starts or {1}


def tokenize_chars_for_cue(text: str) -> list[str]:
    """Match dashi-animationstyle char-level convention: English/number tokens count as 1 unit."""
    tokens = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch.isspace():
            i += 1
            continue
        if re.match(r"[A-Za-z0-9_.\-+/]", ch):
            j = i + 1
            while j < len(text) and re.match(r"[A-Za-z0-9_.\-+/]", text[j]):
                j += 1
            tokens.append(text[i:j])
            i = j
        else:
            tokens.append(ch)
            i += 1
    return tokens


def distribute_char_times(cue_id: int, text: str, st: float, ed: float) -> list[dict]:
    tokens = tokenize_chars_for_cue(text)
    if not tokens:
        return []
    weights = [1.8 if t in ("，", "、", "：", "；") else (1.5 if len(t) > 1 else 1.0) for t in tokens]
    total_w = sum(weights) or 1.0
    dur = max(0.05, ed - st)
    out = []
    cur = st
    for tok, w in zip(tokens, weights):
        dt = dur * (w / total_w)
        out.append({
            "text": tok,
            "start": round(cur, 3),
            "end": round(cur + dt, 3),
            "cue": cue_id,
        })
        cur += dt
    return out


def apply_cosine_fade(pcm_bytes: bytes, sr: int = SR, fade_ms: float = 16.0) -> bytes:
    n_samples = len(pcm_bytes) // 2
    if n_samples == 0:
        return pcm_bytes
    samples = list(struct.unpack(f"<{n_samples}h", pcm_bytes))
    n_fade = min(int(round(sr * fade_ms / 1000.0)), n_samples // 3)
    for i in range(n_fade):
        gain = 0.5 * (1.0 - math.cos(math.pi * i / max(1, n_fade)))
        samples[i] = int(round(samples[i] * gain))
        samples[n_samples - 1 - i] = int(round(samples[n_samples - 1 - i] * gain))
    return struct.pack(f"<{n_samples}h", *samples)


def write_subtitles_and_duration(proj_dir: Path, cues: list[dict], sentences: list[dict], chars: list[dict], total_dur: float):
    sub_json = {
        "duration": round(total_dur, 3),
        "cues": cues,
        "sentences": sentences,
        "chars": chars,
    }
    (proj_dir / "字幕.json").write_text(json.dumps(sub_json, ensure_ascii=False, indent=2), encoding="utf-8")

    srt_lines = []
    for c in cues:
        srt_lines.append(f"{c['id']}\n{fmt_srt_time(c['start'])} --> {fmt_srt_time(c['end'])}\n{c['text']}\n")
    (proj_dir / "字幕.srt").write_text("\n".join(srt_lines), encoding="utf-8")

    sb_path = proj_dir / "分镜.json"
    if sb_path.exists():
        sb = json.loads(sb_path.read_text(encoding="utf-8"))
        sb["duration"] = round(total_dur, 2)
        sb_path.write_text(json.dumps(sb, ensure_ascii=False, indent=2), encoding="utf-8")


def run_edge_tts_line(text: str, out_mp3: Path, voice: str, rate: str):
    cmd = [sys.executable, "-m", "edge_tts", "--voice", voice, f"--rate={rate}", "--text", text, "--write-media", str(out_mp3)]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if res.returncode != 0 and Path(EDGE_TTS_FALLBACK).exists():
        cmd2 = [EDGE_TTS_FALLBACK, "--voice", voice, f"--rate={rate}", "--text", text, "--write-media", str(out_mp3)]
        subprocess.run(cmd2, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    elif res.returncode != 0:
        raise RuntimeError(f"edge-tts failed for '{text}': {res.stderr[-400:]}")


def cmd_tts(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    script_path = proj_dir / "稿子.txt"
    if not script_path.exists():
        raise SystemExit(f"[ERROR] 缺少稿子.txt: {script_path}")
    lines = [ln.strip() for ln in script_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    if not lines:
        raise SystemExit("[ERROR] 稿子.txt 为空")

    shot_starts = get_shot_starts(proj_dir)
    tts_dir = proj_dir / "_tts_lines"
    tts_dir.mkdir(parents=True, exist_ok=True)

    pcm_chunks = [b"\x00\x00" * int(round(0.24 * SR))]
    cur_t = 0.24
    cues, sentences, chars = [], [], []

    for idx, text in enumerate(lines, 1):
        mp3_p = tts_dir / f"line_{idx:02d}.mp3"
        wav_p = tts_dir / f"line_{idx:02d}.wav"
        run_edge_tts_line(text, mp3_p, args.voice, args.rate)
        # Convert to 48kHz mono and trim leading/trailing digital silence cleanly
        subprocess.run(
            [
                FFMPEG, "-y", "-i", str(mp3_p),
                "-af", "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_silence=0.02:start_threshold=-45dB,areverse",
                "-ar", str(SR), "-ac", "1", str(wav_p),
            ],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        if idx > 1:
            gap = 0.30 if idx in shot_starts else 0.18
            gs = int(round(gap * SR))
            pcm_chunks.append(b"\x00\x00" * gs)
            cur_t += gs / SR
        with wave.open(str(wav_p), "rb") as wf:
            raw = wf.readframes(wf.getnframes())
            dur = wf.getnframes() / SR
        st, ed = round(cur_t, 3), round(cur_t + dur, 3)
        pcm_chunks.append(apply_cosine_fade(raw, SR, fade_ms=10.0))
        cur_t += dur
        cues.append({"id": idx, "text": text, "start": st, "end": ed})
        sentences.append({"id": idx, "text": text, "start": st, "end": ed, "cues": [idx]})
        chars.extend(distribute_char_times(idx, text, st, ed))

    tail_samples = int(round(1.05 * SR))
    pcm_chunks.append(b"\x00\x00" * tail_samples)
    total_dur = cur_t + 1.05

    vo_wav = proj_dir / "口播.wav"
    with wave.open(str(vo_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(b"".join(pcm_chunks))

    write_subtitles_and_duration(proj_dir, cues, sentences, chars, total_dur)
    print(f"✅ TTS 口播合成完毕: {vo_wav} ({total_dur:.2f}s, {len(lines)} 句, voice={args.voice})")
    return 0


def cmd_swap_vo(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    raw_in = Path(args.audio).expanduser().resolve()
    if not raw_in.exists():
        raise SystemExit(f"[ERROR] 录音输入不存在: {raw_in}")

    shot_starts = get_shot_starts(proj_dir)
    real_dir = proj_dir / "_real_lines"
    real_dir.mkdir(parents=True, exist_ok=True)

    # Vocal cleanup filter: 75Hz highpass + gentle vocal clarity EQ + subtle dynamics
    vo_filter = "highpass=f=75,equalizer=f=3200:t=q:w=1.2:g=2.0,acompressor=threshold=-18dB:ratio=2.2:attack=10:release=120"

    if args.cuts:
        # Sub-phrase surgical cut mode (matches master_real_vo.py precision)
        cuts_data = json.loads(Path(args.cuts).read_text(encoding="utf-8"))
        # cuts_data: [{"cue": 1, "parts": [{"text": "...", "start": 0.77, "end": 2.33, "gap_after": 0.08}, ...]}]
        pcm_chunks = [b"\x00\x00" * int(round(0.24 * SR))]
        cur_t = 0.24
        cues, sentences, chars, script_lines = [], [], [], []

        for idx, item in enumerate(cuts_data, 1):
            cid = int(item.get("cue", idx))
            if idx > 1:
                gap = 0.30 if cid in shot_starts else 0.16
                gs = int(round(gap * SR))
                pcm_chunks.append(b"\x00\x00" * gs)
                cur_t += gs / SR

            cue_st = cur_t
            cue_texts = []
            for pi, part in enumerate(item["parts"]):
                p_wav = real_dir / f"cue_{cid:02d}_p{pi+1}.wav"
                st_s = max(0.0, float(part["start"]) - float(part.get("pre_pad", 0.0)))
                ed_s = float(part["end"]) + float(part.get("post_pad", 0.0))
                subprocess.run(
                    [FFMPEG, "-y", "-ss", f"{st_s:.3f}", "-to", f"{ed_s:.3f}", "-i", str(raw_in), "-af", vo_filter, "-ar", str(SR), "-ac", "1", str(p_wav)],
                    check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                )
                with wave.open(str(p_wav), "rb") as wf:
                    raw_pcm = wf.readframes(wf.getnframes())
                    p_dur = wf.getnframes() / SR
                p_st, p_ed = cur_t, cur_t + p_dur
                pcm_chunks.append(apply_cosine_fade(raw_pcm, SR, fade_ms=16.0))
                cur_t += p_dur
                chars.extend(distribute_char_times(cid, part["text"], p_st, p_ed))
                cue_texts.append(part["text"])
                ga = float(part.get("gap_after", 0.0))
                if ga > 0:
                    gs = int(round(ga * SR))
                    pcm_chunks.append(b"\x00\x00" * gs)
                    cur_t += gs / SR

            full_text = "".join(cue_texts)
            script_lines.append(full_text)
            cues.append({"id": cid, "text": full_text, "start": round(cue_st, 3), "end": round(cur_t, 3)})
            sentences.append({"id": cid, "text": full_text, "start": round(cue_st, 3), "end": round(cur_t, 3), "cues": [cid]})

        (proj_dir / "稿子.txt").write_text("\n".join(script_lines) + "\n", encoding="utf-8")
    else:
        # Automatic silence-split or pre-split folder mode
        script_lines = [ln.strip() for ln in (proj_dir / "稿子.txt").read_text(encoding="utf-8").splitlines() if ln.strip()]
        if raw_in.is_file():
            # Reuse adaptive silence split from swap_ep07_voice.py
            if EP07_AUDIO_DIR not in sys.path:
                sys.path.insert(0, EP07_AUDIO_DIR)
            from swap_ep07_voice import split_audio_by_silence  # type: ignore
            raw_wavs = split_audio_by_silence(str(raw_in), len(script_lines), str(real_dir / "raw_split"))
        else:
            files = sorted(p for p in raw_in.iterdir() if p.suffix.lower() in (".wav", ".m4a", ".mp3", ".aac", ".flac"))
            if len(files) != len(script_lines):
                raise SystemExit(f"[ERROR] 目录音频数({len(files)})与稿子行数({len(script_lines)})不一致")
            raw_wavs = [str(f) for f in files]

        pcm_chunks = [b"\x00\x00" * int(round(0.24 * SR))]
        cur_t = 0.24
        cues, sentences, chars = [], [], []
        for idx, (text, rwp) in enumerate(zip(script_lines, raw_wavs), 1):
            clean_p = real_dir / f"real_{idx:02d}.wav"
            subprocess.run(
                [FFMPEG, "-y", "-i", rwp, "-af", vo_filter, "-ar", str(SR), "-ac", "1", str(clean_p)],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            if idx > 1:
                gap = 0.30 if idx in shot_starts else 0.16
                gs = int(round(gap * SR))
                pcm_chunks.append(b"\x00\x00" * gs)
                cur_t += gs / SR
            with wave.open(str(clean_p), "rb") as wf:
                raw_pcm = wf.readframes(wf.getnframes())
                dur = wf.getnframes() / SR
            st, ed = round(cur_t, 3), round(cur_t + dur, 3)
            pcm_chunks.append(apply_cosine_fade(raw_pcm, SR, fade_ms=16.0))
            cur_t += dur
            cues.append({"id": idx, "text": text, "start": st, "end": ed})
            sentences.append({"id": idx, "text": text, "start": st, "end": ed, "cues": [idx]})
            chars.extend(distribute_char_times(idx, text, st, ed))

    pcm_chunks.append(b"\x00\x00" * int(round(1.05 * SR)))
    total_dur = cur_t + 1.05
    vo_wav = proj_dir / "口播.wav"
    with wave.open(str(vo_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(b"".join(pcm_chunks))

    write_subtitles_and_duration(proj_dir, cues, sentences, chars, total_dur)
    print(f"✅ 真人口播替换与精剪完成: {vo_wav} ({total_dur:.2f}s, {len(cues)} 句)")
    return 0


def infer_sfx_kind(mark_name: str, phrase: str, idx: int, total: int) -> tuple[str, float]:
    txt = f"{mark_name} {phrase}"
    if idx == total - 1 or any(k in txt for k in ("关注", "收藏", "点个")):
        return ("chime_gold", 0.50)
    if idx == total - 2 or any(k in txt for k in ("十倍", "终局", "大结局", "真相")):
        return ("final_resolve", 0.55)
    if any(k in txt for k in ("坑", "失败", "错", "撤", "瞎猜", "翻车", "封号", "降权", "暴跌")):
        return ("stamp_fail", 0.52)
    if any(k in txt for k in ("跌", "差", "假", "背梗", "雷")):
        return ("buzz_down", 0.48)
    if any(k in txt for k in ("AI味", "删", "砍", "划掉", "去掉")):
        return ("laser_strike", 0.44)
    if any(k in txt for k in ("通", "涨", "命中", "干对", "过", "稳", "赚")):
        return ("chime_pass", 0.48)
    if any(k in txt for k in ("锁", "永远", "铁证", "存成", "硬核")):
        return ("stamp_lock", 0.46)
    if any(k in txt for k in ("并行", "批量", "五个", "四", "三", "列表", "清单")):
        return ("cascade_pop", 0.40)
    if any(k in txt for k in ("复盘", "分钟", "秒", "裁判", "定时")):
        return ("tick_ring", 0.36)
    if idx == 0:
        return ("thud_cut", 0.50)
    return ("pop_card", 0.38) if idx % 2 == 0 else ("key_tap", 0.34)


def load_wav_mono_float(wav_path: Path) -> list[float]:
    with wave.open(str(wav_path), "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        n = wf.getnframes()
        raw = wf.readframes(n)
    if sw != 2:
        raise RuntimeError(f"Unsupported sample width {sw} in {wav_path}")
    vals = struct.unpack(f"<{n * ch}h", raw)
    if ch == 1:
        return [v / 32768.0 for v in vals]
    out = []
    for i in range(0, len(vals), ch):
        out.append(sum(vals[i:i + ch]) / (ch * 32768.0))
    return out


def prepare_external_bgm(bgm_src: Path, target_dur: float, out_bgm_wav: Path, in_sec: float = 0.0, out_sec: float | None = None, crossfade_sec: float = 2.0):
    """Trim or seamlessly loop external browser-fetched BGM to exact target_dur with fade-in/out."""
    probe = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", str(bgm_src)],
        capture_output=True, text=True, check=True,
    )
    raw_dur = float(probe.stdout.strip() or 0.0)
    clip_end = min(raw_dur, out_sec) if out_sec else raw_dur
    clip_dur = max(1.0, clip_end - in_sec)

    # First extract clean 48kHz stereo segment
    seg_wav = out_bgm_wav.with_name("_bgm_clip_tmp.wav")
    cmd_ext = [FFMPEG, "-y", "-ss", f"{in_sec:.3f}"]
    if out_sec:
        cmd_ext += ["-to", f"{clip_end:.3f}"]
    cmd_ext += ["-i", str(bgm_src), "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(seg_wav)]
    subprocess.run(cmd_ext, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    fade_out_dur = min(2.2, max(0.6, target_dur * 0.08))
    fade_out_st = max(0.0, target_dur - fade_out_dur)

    if clip_dur >= target_dur + 0.1:
        subprocess.run(
            [
                FFMPEG, "-y", "-i", str(seg_wav),
                "-t", f"{target_dur:.3f}",
                "-af", f"afade=t=in:st=0:d=0.45,afade=t=out:st={fade_out_st:.3f}:d={fade_out_dur:.3f}",
                "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(out_bgm_wav),
            ],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    else:
        # Seamless equal-power crossfade loop to cover target_dur
        cf = min(crossfade_sec, clip_dur * 0.25)
        step = max(0.5, clip_dur - cf)
        loops = max(2, int(math.ceil((target_dur - cf) / step)) + 1)
        inputs = []
        for _ in range(loops):
            inputs += ["-i", str(seg_wav)]
        fc_parts = []
        prev = "[0:a]"
        for i in range(1, loops):
            nxt = f"[{i}:a]"
            lbl = f"[m{i}]"
            fc_parts.append(f"{prev}{nxt}acrossfade=d={cf:.3f}:c1=tri:c2=tri{lbl}")
            prev = lbl
        fc_parts.append(
            f"{prev}atrim=0:{target_dur:.3f},asetpts=PTS-STARTPTS,"
            f"afade=t=in:st=0:d=0.45,afade=t=out:st={fade_out_st:.3f}:d={fade_out_dur:.3f}[outbgm]"
        )
        subprocess.run(
            [FFMPEG, "-y", *inputs, "-filter_complex", ";".join(fc_parts), "-map", "[outbgm]", "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(out_bgm_wav)],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )

    if seg_wav.exists():
        seg_wav.unlink()


def resolve_bgm_source(proj_dir: Path, explicit_bgm: str | None) -> tuple[Path | None, float, float | None, dict]:
    if explicit_bgm:
        p = Path(explicit_bgm).expanduser().resolve()
        if not p.exists():
            raise SystemExit(f"[ERROR] 指定的 --bgm 不存在: {p}")
        return p, 0.0, None, {"source": "cli_arg", "file": str(p)}

    bgm_json = proj_dir / "media" / "bgm" / "bgm.json"
    if bgm_json.exists():
        meta = json.loads(bgm_json.read_text(encoding="utf-8"))
        cand = Path(meta.get("normalized_wav") or meta.get("original_file") or "")
        if cand.exists():
            return cand, float(meta.get("in_sec") or 0.0), meta.get("out_sec"), meta

    bgm_dir = proj_dir / "media" / "bgm"
    if bgm_dir.exists():
        for ext in ("*.wav", "*.mp3", "*.m4a", "*.flac", "*.aac"):
            found = sorted(bgm_dir.glob(ext))
            if found:
                return found[0], 0.0, None, {"source": "media_bgm_dir", "file": str(found[0])}

    return None, 0.0, None, {}


def build_generic_bgm_and_sfx(ep07_mod, proj_dir: Path, tl: dict, out_bgm_wav: str, out_sfx_wav: str, args: argparse.Namespace) -> dict:
    # Read optional explicit sfx overrides from 分镜.json marks[].sfx
    sb_map = {}
    sb_path = proj_dir / "分镜.json"
    if sb_path.exists():
        sb = json.loads(sb_path.read_text(encoding="utf-8"))
        for m in sb.get("marks", []):
            if m.get("name") and m.get("sfx"):
                sb_map[m["name"]] = (m["sfx"], float(m.get("gain", 0.44)))

    dur = float(tl["duration"])
    bgm_src, in_sec, out_sec, bgm_meta = resolve_bgm_source(proj_dir, getattr(args, "bgm", None))
    if bgm_src is not None:
        prepare_external_bgm(bgm_src, dur, Path(out_bgm_wav), in_sec=in_sec, out_sec=out_sec)
        bgm_mode = f"external_real_bgm ({bgm_src.name})"
    elif getattr(args, "allow_synth_fallback", False):
        tmp_sfx = out_sfx_wav + ".ep07tmp"
        ep07_mod.build_bgm_and_sfx(tl, out_bgm_wav, tmp_sfx)
        if os.path.exists(tmp_sfx):
            os.remove(tmp_sfx)
        bgm_mode = "synth_fallback"
    else:
        raise SystemExit(
            "[ERROR] 未找到真实 BGM（已默认禁用代码合成电子音）。\n"
            "请先通过浏览器选曲下载 BGM 并运行：\n"
            f"  python3 scripts/video_prep_tools.py bgm-register \"{proj_dir}\" --file <下载的曲目.mp3> --site 曲多多\n"
            "或传入 --bgm <file>（如仅作临时测试可显式加 --allow-synth-fallback）。"
        )

    sfx_dir = Path(args.sfx_dir).resolve() if getattr(args, "sfx_dir", None) else (proj_dir / "media" / "sfx")
    n_total = int(round(dur * SR))
    sfx_l = [0.0] * n_total
    sfx_r = [0.0] * n_total

    events = []
    for s in tl.get("shots", [])[1:]:
        events.append((max(0.0, float(s["start"]) - 0.06), "whoosh", 0.30))

    marks_items = list(tl.get("marks", {}).items())
    for i, (mname, mobj) in enumerate(marks_items):
        if mname in sb_map:
            kind, gain = sb_map[mname]
        else:
            kind, gain = infer_sfx_kind(mname, str(mobj.get("phrase", "")), i, len(marks_items))
        events.append((float(mobj["start"]), kind, gain))

    cache = {}
    real_sfx_used, synth_sfx_used = set(), set()
    for at_s, kind, gain in events:
        if kind not in cache:
            real_wav = sfx_dir / f"{kind}.wav" if sfx_dir.exists() else None
            if real_wav and real_wav.exists():
                samp = load_wav_mono_float(real_wav)
                real_sfx_used.add(kind)
            else:
                samp = ep07_mod.synth_sfx_sample(kind, SR)
                synth_sfx_used.add(kind)
            peak_idx = max(range(len(samp)), key=lambda k: abs(samp[k])) if samp else 0
            onset_idx = min(peak_idx, int(0.035 * SR))
            cache[kind] = (samp, onset_idx)
        samp, onset_idx = cache[kind]
        start_i = max(0, int(round(at_s * SR)) - onset_idx)
        for j, v in enumerate(samp):
            pos = start_i + j
            if pos >= n_total:
                break
            sfx_l[pos] += v * gain
            sfx_r[pos] += v * gain

    buf = bytearray(n_total * 4)
    for k in range(n_total):
        lv = int(max(-0.96, min(0.96, sfx_l[k])) * 32767)
        rv = int(max(-0.96, min(0.96, sfx_r[k])) * 32767)
        struct.pack_into("<hh", buf, k * 4, lv, rv)
    with wave.open(out_sfx_wav, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(bytes(buf))

    return {
        "bgm_mode": bgm_mode,
        "bgm_meta": bgm_meta,
        "sfx_events": len(events),
        "real_openverse_sfx_used": sorted(real_sfx_used),
        "fallback_synth_sfx_used": sorted(synth_sfx_used),
    }


def mix_with_sidechain_and_loudnorm(
    in_video: str,
    vo_wav: str,
    bgm_wav: str,
    sfx_wav: str,
    out_video: str,
    bgm_gain: float = 0.22,
    sfx_gain: float = 0.48,
    duck_threshold_db: float = -24.0,
    duck_ratio: float = 3.5,
    duck_attack_ms: float = 25.0,
    duck_release_ms: float = 220.0,
    target_lufs: float = -16.0,
    target_tp: float = -1.0,
):
    """Broadcast-grade mix: real sidechain BGM ducking driven by VO + SFX + -16 LUFS / -1.0 dBTP."""
    thr_lin = round(10.0 ** (duck_threshold_db / 20.0), 5)
    fc = (
        f"[1:a]aformat=sample_rates={SR}:channel_layouts=stereo,asplit=2[vo_mix][vo_sc];"
        f"[2:a]aformat=sample_rates={SR}:channel_layouts=stereo,volume={bgm_gain:.3f}[bgm_pre];"
        f"[bgm_pre][vo_sc]sidechaincompress=threshold={thr_lin}:ratio={duck_ratio:.2f}:attack={duck_attack_ms:.1f}:release={duck_release_ms:.1f}[bgm_ducked];"
        f"[3:a]aformat=sample_rates={SR}:channel_layouts=stereo,volume={sfx_gain:.3f}[sfx_pre];"
        f"[vo_mix][bgm_ducked][sfx_pre]amix=inputs=3:duration=first:dropout_transition=0:normalize=0,"
        f"loudnorm=I={target_lufs:.1f}:TP={target_tp:.1f}:LRA=9[outa]"
    )
    subprocess.run(
        [
            FFMPEG, "-y",
            "-i", in_video,
            "-i", vo_wav,
            "-i", bgm_wav,
            "-i", sfx_wav,
            "-filter_complex", fc,
            "-map", "0:v:0",
            "-map", "[outa]",
            "-c:v", "copy",
            "-c:a", "aac", "-b:a", "192k", "-ar", str(SR),
            "-movflags", "+faststart",
            out_video,
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def read_timeline_flex(ep07_mod, tl_path: Path) -> dict:
    raw = tl_path.read_text(encoding="utf-8").strip()
    if tl_path.suffix == ".json" or raw.startswith("{"):
        return json.loads(raw)
    if ";\n(function (TL)" in raw:
        return ep07_mod.read_timeline(str(tl_path))
    node_bin = "/opt/homebrew/bin/node" if Path("/opt/homebrew/bin/node").exists() else "node"
    res = subprocess.run(
        [node_bin, "-e", "const fs=require('fs'),vm=require('vm');const sb={window:{}};vm.runInNewContext(fs.readFileSync(process.argv[1],'utf8'),sb);console.log(JSON.stringify(sb.window.TL||sb.TL));", str(tl_path)],
        capture_output=True, text=True, check=True,
    )
    return json.loads(res.stdout)


def cmd_master(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    tl_js = proj_dir / "timeline.js"
    vo_wav = proj_dir / "口播.wav"
    if not tl_js.exists() or not vo_wav.exists():
        raise SystemExit(f"[ERROR] 缺少 timeline.js 或 口播.wav: {proj_dir}")

    ep07_mod = load_ep07_soundtrack_module()
    tl = read_timeline_flex(ep07_mod, tl_js)

    audio_dir = proj_dir / "audio_tracks"
    audio_dir.mkdir(parents=True, exist_ok=True)
    bgm_wav = str(audio_dir / "bgm_aligned.wav")
    sfx_wav = str(audio_dir / "sfx_marks_synced.wav")

    build_info = build_generic_bgm_and_sfx(ep07_mod, proj_dir, tl, bgm_wav, sfx_wav, args)
    print(f"✅ 已准备配乐({build_info['bgm_mode']}) + {build_info['sfx_events']} 处卡点音效轨 (Openverse真实音效: {len(build_info['real_openverse_sfx_used'])} 种)")

    # Mix both subtitled & no-subtitle MP4 if present (or explicit --video)
    pairs = []
    if args.video:
        in_v = Path(args.video).resolve()
        out_v = Path(args.out).resolve() if args.out else in_v.with_name(in_v.stem + "_含配乐音效.mp4")
        pairs.append((in_v, out_v))
    else:
        base_name = proj_dir.name
        sub_mp4 = proj_dir / f"{base_name}.mp4"
        nosub_mp4 = proj_dir / f"{base_name}_无字幕.mp4"
        if sub_mp4.exists():
            pairs.append((sub_mp4, proj_dir / f"{base_name}_含配乐音效.mp4"))
        if nosub_mp4.exists():
            pairs.append((nosub_mp4, proj_dir / f"{base_name}_无字幕_含配乐音效.mp4"))

    outputs = []
    for in_v, out_v in pairs:
        mix_with_sidechain_and_loudnorm(
            str(in_v),
            str(vo_wav),
            bgm_wav,
            sfx_wav,
            str(out_v),
            bgm_gain=args.bgm_gain,
            sfx_gain=args.sfx_gain,
            duck_threshold_db=args.duck_threshold,
            duck_ratio=args.duck_ratio,
            duck_attack_ms=args.duck_attack,
            duck_release_ms=args.duck_release,
            target_lufs=args.target_lufs,
            target_tp=args.target_tp,
        )
        sz = out_v.stat().st_size / (1024 * 1024)
        outputs.append({"file": str(out_v), "size_mb": round(sz, 2)})
        print(f"✅ 侧链闪避 + {args.target_lufs:.0f} LUFS / {args.target_tp:.1f} dBTP 母带输出: {out_v.name} ({sz:.2f} MB)")

    report = {
        **build_info,
        "mix_params": {
            "bgm_gain": args.bgm_gain,
            "sfx_gain": args.sfx_gain,
            "duck_threshold_db": args.duck_threshold,
            "duck_ratio": args.duck_ratio,
            "duck_attack_ms": args.duck_attack,
            "duck_release_ms": args.duck_release,
            "target_lufs": args.target_lufs,
            "target_tp": args.target_tp,
        },
        "outputs": outputs,
    }
    (audio_dir / "master_mix_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="X -> 抖音剪辑通用口播、浏览器配乐侧链闪避与 -16 LUFS 母带工具 (v2)")
    sub = p.add_subparsers(dest="cmd", required=True)

    p_tts = sub.add_parser("tts")
    p_tts.add_argument("project_dir")
    p_tts.add_argument("--voice", default="zh-CN-YunxiNeural")
    p_tts.add_argument("--rate", default="+8%")
    p_tts.set_defaults(func=cmd_tts)

    p_swap = sub.add_parser("swap-vo")
    p_swap.add_argument("project_dir")
    p_swap.add_argument("--audio", required=True)
    p_swap.add_argument("--cuts", default=None)
    p_swap.set_defaults(func=cmd_swap_vo)

    p_mas = sub.add_parser("master")
    p_mas.add_argument("project_dir")
    p_mas.add_argument("--video", default=None)
    p_mas.add_argument("--out", default=None)
    p_mas.add_argument("--bgm", default=None, help="外部真实 BGM 路径（默认自动读 media/bgm/bgm.json）")
    p_mas.add_argument("--sfx-dir", default=None, help="Openverse 真实音效目录（默认 media/sfx/）")
    p_mas.add_argument("--allow-synth-fallback", action="store_true", help="仅临时测试用：无外部BGM时允许退回代码合成音")
    p_mas.add_argument("--bgm-gain", type=float, default=0.22)
    p_mas.add_argument("--sfx-gain", type=float, default=0.48)
    p_mas.add_argument("--duck-threshold", type=float, default=-24.0)
    p_mas.add_argument("--duck-ratio", type=float, default=3.5)
    p_mas.add_argument("--duck-attack", type=float, default=25.0)
    p_mas.add_argument("--duck-release", type=float, default=220.0)
    p_mas.add_argument("--target-lufs", type=float, default=-16.0)
    p_mas.add_argument("--target-tp", type=float, default=-1.0)
    p_mas.set_defaults(func=cmd_master)

    args = p.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
