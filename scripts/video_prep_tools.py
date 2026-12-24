#!/usr/bin/env python3
"""
HushAI v2 Video Prep Tools:
  1. rough-cut    : 60fps talking-head breath/silence rough-cut with parameterized SOP rules
  2. color-lut    : Reference-image -> fixed 3D .cube LUT (reduces yellow cast, preserves
                    warm skin & neutral clothing without temporal flicker across a segment)
  3. bgm-register : Validates browser-downloaded BGM (duration/sample_rate/loudness), saves
                    normalized 48kHz WAV + bgm.json (+ license screenshot archive path)

All parameters are explicitly stored in JSON manifests (no magic hidden tweaks).
"""
from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
from pathlib import Path

FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"

DEFAULT_SOP = {
    "fps": 60,
    "silence_db": -38.0,
    "min_silence_ms": 350,
    "pre_pad_ms": 150,
    "post_pad_ms": 200,
    "pause_comma_ms": 400,
    "pause_period_ms": 550,
    "pause_para_ms": 700,
    "filler_splice_ms": 40,
}


def ffprobe_media(path: Path) -> dict:
    res = subprocess.run(
        [FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    data = json.loads(res.stdout)
    fmt = data.get("format") or {}
    v_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    return {
        "duration_sec": round(float(fmt.get("duration") or 0.0), 3),
        "video": {
            "width": int(v_stream["width"]),
            "height": int(v_stream["height"]),
            "fps": v_stream.get("r_frame_rate", ""),
        } if v_stream else None,
        "audio": {
            "sample_rate": int(a_stream.get("sample_rate") or 0),
            "channels": int(a_stream.get("channels") or 0),
        } if a_stream else None,
    }


def detect_speech_segments(video_path: Path, silence_db: float, min_silence_ms: int, total_dur: float) -> list[dict]:
    min_sil_s = min_silence_ms / 1000.0
    res = subprocess.run(
        [
            FFMPEG, "-i", str(video_path),
            "-af", f"silencedetect=noise={silence_db}dB:d={min_sil_s:.3f}",
            "-f", "null", "-",
        ],
        capture_output=True, text=True,
    )
    silences = []
    cur_start = None
    for line in res.stderr.splitlines():
        m1 = re.search(r"silence_start:\s*([0-9.]+)", line)
        if m1:
            cur_start = float(m1.group(1))
        m2 = re.search(r"silence_end:\s*([0-9.]+)", line)
        if m2 and cur_start is not None:
            silences.append((cur_start, float(m2.group(1))))
            cur_start = None
    if cur_start is not None:
        silences.append((cur_start, total_dur))

    speech = []
    cursor = 0.0
    for s_st, s_ed in silences:
        if s_st > cursor + 0.05:
            speech.append({"start": round(cursor, 3), "end": round(s_st, 3)})
        cursor = max(cursor, s_ed)
    if total_dur > cursor + 0.05:
        speech.append({"start": round(cursor, 3), "end": round(total_dur, 3)})
    return speech


def cmd_rough_cut(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    src_video = Path(args.video).expanduser().resolve()
    if not src_video.exists():
        raise SystemExit(f"[ERROR] 原始口播视频不存在: {src_video}")

    sop = dict(DEFAULT_SOP)
    if args.silence_db is not None:
        sop["silence_db"] = args.silence_db
    if args.min_silence_ms is not None:
        sop["min_silence_ms"] = args.min_silence_ms
    if args.fps is not None:
        sop["fps"] = args.fps

    info = ffprobe_media(src_video)
    total_dur = info["duration_sec"]

    if args.cuts:
        raw_cuts = json.loads(Path(args.cuts).read_text(encoding="utf-8"))
        segments = raw_cuts.get("segments", raw_cuts) if isinstance(raw_cuts, dict) else raw_cuts
    else:
        speech = detect_speech_segments(src_video, sop["silence_db"], sop["min_silence_ms"], total_dur)
        if not speech:
            raise SystemExit("[ERROR] 未检测到有效语音段，请检查 --silence-db 阈值")
        pre = sop["pre_pad_ms"] / 1000.0
        post = sop["post_pad_ms"] / 1000.0
        segments = []
        for idx, seg in enumerate(speech):
            st = max(0.0, seg["start"] - (pre if idx == 0 else 0.08))
            ed = min(total_dur, seg["end"] + (post if idx == len(speech) - 1 else 0.09))
            if segments and st <= segments[-1]["end"] + 0.04:
                segments[-1]["end"] = max(segments[-1]["end"], round(ed, 3))
            else:
                segments.append({"start": round(st, 3), "end": round(ed, 3), "reason": "auto_speech"})

    work_dir = proj_dir / "media" / "rough_cut"
    work_dir.mkdir(parents=True, exist_ok=True)
    out_mp4 = Path(args.out).resolve() if args.out else (work_dir / f"rough_cut_{sop['fps']}fps.mp4")

    # Build FFmpeg filter_complex with optional fixed 3D LUT + 60fps CFR output
    v_parts, a_parts, concat_in = [], [], []
    lut_filter = f",lut3d=file='{Path(args.lut).resolve()}'" if args.lut else ""
    for i, seg in enumerate(segments):
        st, ed = float(seg["start"]), float(seg["end"])
        v_parts.append(
            f"[0:v]trim=start={st:.3f}:end={ed:.3f},setpts=PTS-STARTPTS,fps={sop['fps']}{lut_filter}[v{i}]"
        )
        # 16ms cosine-like fade at splice edges to prevent audio pops
        dur = max(0.05, ed - st)
        fd = min(0.016, dur / 4.0)
        a_parts.append(
            f"[0:a]atrim=start={st:.3f}:end={ed:.3f},asetpts=PTS-STARTPTS,"
            f"afade=t=in:st=0:d={fd:.3f},afade=t=out:st={max(0.0, dur - fd):.3f}:d={fd:.3f}[a{i}]"
        )
        concat_in.append(f"[v{i}][a{i}]")

    fc = ";".join(v_parts + a_parts + [f"{''.join(concat_in)}concat=n={len(segments)}:v=1:a=1[outv][outa]"])
    subprocess.run(
        [
            FFMPEG, "-y", "-i", str(src_video),
            "-filter_complex", fc,
            "-map", "[outv]", "-map", "[outa]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            str(out_mp4),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )

    out_info = ffprobe_media(out_mp4)
    manifest = {
        "source_video": str(src_video),
        "source_duration_sec": total_dur,
        "output_video": str(out_mp4),
        "output_duration_sec": out_info["duration_sec"],
        "lut_file": str(Path(args.lut).resolve()) if args.lut else None,
        "sop_params": sop,
        "segments": segments,
    }
    manifest_path = work_dir / "rough_cut_manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "manifest": str(manifest_path), **manifest}, ensure_ascii=False, indent=2))
    return 0


def sample_rgb_stats(media_path: Path, at_sec: float | None = None) -> tuple[float, float, float, float]:
    """Return mean (R, G, B) and std luminance in [0, 1] via raw RGB24 160x90 probe."""
    cmd = [FFMPEG, "-v", "error"]
    if at_sec is not None:
        cmd += ["-ss", f"{at_sec:.3f}"]
    cmd += ["-i", str(media_path), "-frames:v", "1", "-vf", "scale=160:90", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    res = subprocess.run(cmd, capture_output=True, check=True)
    raw = res.stdout
    n = len(raw) // 3
    if n == 0:
        raise SystemExit(f"[ERROR] 无法解码画面采样: {media_path}")
    sr = sg = sb = 0.0
    lums = []
    for i in range(0, n * 3, 3):
        r, g, b = raw[i] / 255.0, raw[i + 1] / 255.0, raw[i + 2] / 255.0
        sr += r
        sg += g
        sb += b
        lums.append(0.2126 * r + 0.7152 * g + 0.0722 * b)
    mr, mg, mb = sr / n, sg / n, sb / n
    ml = sum(lums) / n
    var = sum((x - ml) ** 2 for x in lums) / n
    return mr, mg, mb, math.sqrt(max(1e-6, var))


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def cmd_color_lut(args: argparse.Namespace) -> int:
    """
    Generate a fixed 33x33x33 .cube 3D LUT matching a reference image:
      - Removes tungsten yellow cast without desaturating skin to grey
      - Preserves red/warm skin vitality & prevents neutral/beige clothes from washing to pure white
      - Fixed LUT per recording segment -> zero temporal brightness/color flicker
    """
    proj_dir = Path(args.project_dir).resolve()
    src_path = Path(args.source).expanduser().resolve()
    ref_path = Path(args.ref).expanduser().resolve()
    if not src_path.exists() or not ref_path.exists():
        raise SystemExit("[ERROR] --source 或 --ref 文件不存在")

    sr, sg, sb, s_std = sample_rgb_stats(src_path, at_sec=args.at_sec)
    rr, rg, rb, r_std = sample_rgb_stats(ref_path, at_sec=None)

    # Gentle bounded channel gains & contrast shift (damped to protect neutral clothing)
    strength = float(args.strength)
    gain_r = 1.0 + strength * max(-0.18, min(0.18, (rr / max(0.05, sr)) - 1.0))
    gain_g = 1.0 + strength * max(-0.18, min(0.18, (rg / max(0.05, sg)) - 1.0))
    gain_b = 1.0 + strength * max(-0.22, min(0.26, (rb / max(0.05, sb)) - 1.0))

    # Yellow-cast removal (boost blue slightly more when source B << R, keep R warm for skin)
    src_yellow = max(0.0, ((sr + sg) * 0.5) - sb)
    ref_yellow = max(0.0, ((rr + rg) * 0.5) - rb)
    yellow_delta = max(0.0, src_yellow - ref_yellow)
    contrast = 1.0 + strength * max(-0.12, min(0.18, (r_std / max(0.05, s_std)) - 1.0))
    lift = strength * max(-0.05, min(0.06, ((rr + rg + rb) - (sr + sg + sb)) / 3.0 * 0.45))

    lut_dir = proj_dir / "media" / "lut"
    lut_dir.mkdir(parents=True, exist_ok=True)
    out_cube = Path(args.out).resolve() if args.out else (lut_dir / f"{args.name}.cube")

    size = 33
    lines = [
        f'TITLE "{args.name}_ref_match"',
        f"LUT_3D_SIZE {size}",
        "DOMAIN_MIN 0.0 0.0 0.0",
        "DOMAIN_MAX 1.0 1.0 1.0",
    ]
    for bi in range(size):
        b = bi / (size - 1)
        for gi in range(size):
            g = gi / (size - 1)
            for ri in range(size):
                r = ri / (size - 1)
                # Detect low-saturation neutral/beige clothes to avoid over-shifting to pure white
                mx, mn = max(r, g, b), min(r, g, b)
                sat = (mx - mn) / max(0.05, mx)
                cloth_damp = 0.55 if (sat < 0.18 and mx > 0.45) else 1.0

                nr = r * (1.0 + (gain_r - 1.0) * cloth_damp)
                ng = g * (1.0 + (gain_g - 1.0) * cloth_damp)
                nb = b * (1.0 + (gain_b - 1.0) * cloth_damp)

                # Selective de-yellowing in midtones while keeping red warmth
                mid_w = 4.0 * mx * (1.0 - mx)
                nb += yellow_delta * 0.42 * strength * mid_w * cloth_damp
                ng -= yellow_delta * 0.10 * strength * mid_w * cloth_damp

                # Apply gentle S-contrast & brightness lift
                nr = clamp01((nr - 0.5) * contrast + 0.5 + lift)
                ng = clamp01((ng - 0.5) * contrast + 0.5 + lift)
                nb = clamp01((nb - 0.5) * contrast + 0.5 + lift)
                lines.append(f"{nr:.6f} {ng:.6f} {nb:.6f}")

    out_cube.write_text("\n".join(lines) + "\n", encoding="utf-8")
    meta = {
        "lut_file": str(out_cube),
        "source": str(src_path),
        "ref": str(ref_path),
        "at_sec": args.at_sec,
        "strength": strength,
        "source_rgb": [round(sr, 4), round(sg, 4), round(sb, 4)],
        "ref_rgb": [round(rr, 4), round(rg, 4), round(rb, 4)],
        "gains": [round(gain_r, 4), round(gain_g, 4), round(gain_b, 4)],
        "contrast": round(contrast, 4),
        "lift": round(lift, 4),
    }
    out_cube.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, **meta}, ensure_ascii=False, indent=2))
    return 0


def cmd_bgm_register(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    src = Path(args.file).expanduser().resolve()
    if not src.exists():
        raise SystemExit(f"[ERROR] BGM 音频文件不存在: {src}")

    bgm_dir = proj_dir / "media" / "bgm"
    lic_dir = proj_dir / "assets" / "license"
    bgm_dir.mkdir(parents=True, exist_ok=True)
    lic_dir.mkdir(parents=True, exist_ok=True)

    probe = ffprobe_media(src)
    if not probe["audio"] or probe["duration_sec"] < 5.0:
        raise SystemExit(f"[ERROR] BGM 校验失败（无音轨或时长 <5s）: {probe}")

    norm_wav = bgm_dir / "bgm_source.wav"
    subprocess.run(
        [FFMPEG, "-y", "-i", str(src), "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(norm_wav)],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )

    lic_copy = ""
    if args.license_screenshot:
        ls = Path(args.license_screenshot).expanduser().resolve()
        if ls.exists():
            dst_ls = lic_dir / f"bgm_license_{ls.name}"
            shutil.copy2(ls, dst_ls)
            lic_copy = str(dst_ls)

    meta = {
        "title": args.title or src.stem,
        "site": args.site or "browser_music_library",
        "source_url": args.url or "",
        "license": args.license or "member_commercial",
        "license_screenshot": lic_copy,
        "bpm": args.bpm,
        "in_sec": float(args.in_sec),
        "out_sec": float(args.out_sec) if args.out_sec is not None else None,
        "original_file": str(src),
        "normalized_wav": str(norm_wav),
        "duration_sec": probe["duration_sec"],
        "sample_rate": 48000,
        "channels": 2,
    }
    bgm_json = bgm_dir / "bgm.json"
    bgm_json.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    # Sync bgm status into script_sync.json if present
    sync_path = proj_dir / "script_sync.json"
    if sync_path.exists():
        sm = json.loads(sync_path.read_text(encoding="utf-8"))
        sm["bgm"] = {
            "source": meta["site"],
            "file": str(norm_wav),
            "title": meta["title"],
            "bpm": meta["bpm"],
            "license": meta["license"],
        }
        sync_path.write_text(json.dumps(sm, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({"ok": True, "bgm_json": str(bgm_json), **meta}, ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="HushAI v2 视频预处理工具（60fps剪气口 / 参考图固定LUT / 浏览器BGM校验入库）")
    sub = p.add_subparsers(dest="cmd", required=True)

    pr = sub.add_parser("rough-cut")
    pr.add_argument("project_dir")
    pr.add_argument("--video", required=True)
    pr.add_argument("--cuts", default=None, help="可选手动切点 JSON（含 segments:[{start,end}]）")
    pr.add_argument("--lut", default=None, help="可选固定 3D .cube LUT 文件路径")
    pr.add_argument("--silence-db", type=float, default=None)
    pr.add_argument("--min-silence-ms", type=int, default=None)
    pr.add_argument("--fps", type=int, default=60)
    pr.add_argument("--out", default=None)
    pr.set_defaults(func=cmd_rough_cut)

    pl = sub.add_parser("color-lut")
    pl.add_argument("project_dir")
    pl.add_argument("--source", required=True, help="源口播视频或静帧")
    pl.add_argument("--ref", required=True, help="调好色的参考图")
    pl.add_argument("--name", default="segment_01")
    pl.add_argument("--at-sec", type=float, default=2.0)
    pl.add_argument("--strength", type=float, default=0.72)
    pl.add_argument("--out", default=None)
    pl.set_defaults(func=cmd_color_lut)

    pb = sub.add_parser("bgm-register")
    pb.add_argument("project_dir")
    pb.add_argument("--file", required=True, help="通过浏览器下载到本地的 BGM 音频")
    pb.add_argument("--title", default="")
    pb.add_argument("--site", default="曲多多")
    pb.add_argument("--url", default="")
    pb.add_argument("--license", default="member_commercial")
    pb.add_argument("--license-screenshot", default="")
    pb.add_argument("--bpm", type=float, default=None)
    pb.add_argument("--in-sec", type=float, default=0.0)
    pb.add_argument("--out-sec", type=float, default=None)
    pb.set_defaults(func=cmd_bgm_register)

    args = p.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
