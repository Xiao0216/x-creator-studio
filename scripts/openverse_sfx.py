#!/usr/bin/env python3
"""
Openverse Real SFX Search, Download & License Attribution CLI.

Enforces Opus 5.5 Red-Team Review guardrails:
  - License allowlist defaults strictly to CC0 and CC-BY (no NC/ND/BY-SA surprises)
  - Duration bounds & ffprobe sample-rate/duration verification
  - Normalizes downloaded audio to 48kHz stereo 16-bit WAV in <project>/media/sfx/
  - Automatically writes CC-BY attribution metadata to <project>/media/sfx/sfx_credits.json

Usage:
  python3 scripts/openverse_sfx.py search --query "whoosh transition" --min-sec 0.2 --max-sec 3.0
  python3 scripts/openverse_sfx.py fetch  <project_dir> --name whoosh --query "whoosh transition" --max-sec 2.5
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API_URL = "https://api.openverse.org/v1/audio/"
FFMPEG = "/opt/homebrew/bin/ffmpeg"
FFPROBE = "/opt/homebrew/bin/ffprobe"
USER_AGENT = "HushAI-VideoStudio/2.0 (Openverse SFX fetcher)"
ALLOWED_LICENSES = {"cc0", "by", "pdm"}


def api_search(query: str, licenses: list[str], page_size: int = 20, max_sec: float = 3.5) -> list[dict]:
    clean_lic = [l.strip().lower() for l in licenses if l.strip().lower() in ALLOWED_LICENSES]
    if not clean_lic:
        raise SystemExit(f"[ERROR] 许可证白名单仅允许 {sorted(ALLOWED_LICENSES)}，当前传入: {licenses}")
    params = {
        "q": query,
        "license": ",".join(clean_lic),
        "page_size": str(min(20, max(1, page_size))),
    }
    if max_sec <= 30.0:
        params["length"] = "shortest"
    url = f"{API_URL}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")[:300]
        raise SystemExit(f"[ERROR] Openverse API HTTP {e.code}: {body}")
    return data.get("results") or []


def filter_results(results: list[dict], min_sec: float, max_sec: float) -> list[dict]:
    out = []
    for item in results:
        dur_ms = item.get("duration")
        if dur_ms is None:
            continue
        dur_s = float(dur_ms) / 1000.0
        if dur_s < min_sec or dur_s > max_sec:
            continue
        if not item.get("url"):
            continue
        out.append({
            "id": item.get("id", ""),
            "title": (item.get("title") or "").strip(),
            "duration_sec": round(dur_s, 3),
            "license": (item.get("license") or "").lower(),
            "license_version": item.get("license_version") or "",
            "creator": item.get("creator") or "Unknown",
            "attribution": item.get("attribution") or "",
            "url": item.get("url"),
            "foreign_landing_url": item.get("foreign_landing_url") or "",
            "filetype": item.get("filetype") or "",
        })
    return out


def probe_audio(path: Path) -> dict:
    res = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json", str(path)],
        capture_output=True, text=True, check=True,
    )
    info = json.loads(res.stdout)
    st = (info.get("streams") or [{}])[0]
    dur = float((info.get("format") or {}).get("duration") or 0.0)
    return {
        "duration_sec": round(dur, 3),
        "sample_rate": int(st.get("sample_rate") or 0),
        "channels": int(st.get("channels") or 0),
    }


def cmd_search(args: argparse.Namespace) -> int:
    raw = api_search(args.query, args.licenses.split(","), page_size=args.limit, max_sec=args.max_sec)
    items = filter_results(raw, args.min_sec, args.max_sec)
    print(json.dumps({"ok": True, "query": args.query, "count": len(items), "results": items[:10]}, ensure_ascii=False, indent=2))
    return 0


def cmd_fetch(args: argparse.Namespace) -> int:
    proj_dir = Path(args.project_dir).resolve()
    sfx_dir = proj_dir / "media" / "sfx"
    sfx_dir.mkdir(parents=True, exist_ok=True)

    raw = api_search(args.query, args.licenses.split(","), page_size=20, max_sec=args.max_sec)
    items = filter_results(raw, args.min_sec, args.max_sec)
    if not items:
        raise SystemExit(f"[ERROR] Openverse 未找到符合条件(时长 {args.min_sec}-{args.max_sec}s, 许可 {args.licenses})的音效: {args.query}")

    picked = items[min(args.pick, len(items) - 1)]
    ext = picked["filetype"] or "mp3"
    tmp_raw = sfx_dir / f"_{args.name}_raw.{ext}"
    out_wav = sfx_dir / f"{args.name}.wav"

    req = urllib.request.Request(picked["url"], headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        tmp_raw.write_bytes(resp.read())

    # Trim leading/trailing silence & normalize to 48kHz stereo 16-bit WAV
    subprocess.run(
        [
            FFMPEG, "-y", "-i", str(tmp_raw),
            "-af", "silenceremove=start_periods=1:start_silence=0.01:start_threshold=-50dB,loudnorm=I=-18:TP=-1.5:LRA=9",
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", str(out_wav),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    if tmp_raw.exists():
        tmp_raw.unlink()

    meta = probe_audio(out_wav)
    if meta["duration_sec"] <= 0.05 or meta["sample_rate"] != 48000:
        raise SystemExit(f"[ERROR] 音效校验失败: {meta}")

    credits_path = sfx_dir / "sfx_credits.json"
    credits = json.loads(credits_path.read_text(encoding="utf-8")) if credits_path.exists() else {}
    attribution_line = (
        picked["attribution"]
        or f'"{picked["title"]}" by {picked["creator"]} ({picked["license"].upper()} {picked["license_version"]}) via Openverse'
    )
    credits[args.name] = {
        "file": str(out_wav.name),
        "query": args.query,
        "id": picked["id"],
        "title": picked["title"],
        "creator": picked["creator"],
        "license": f"{picked['license']}-{picked['license_version']}".strip("-"),
        "requires_attribution": picked["license"] == "by",
        "attribution": attribution_line,
        "landing_url": picked["foreign_landing_url"],
        **meta,
    }
    credits_path.write_text(json.dumps(credits, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "saved": str(out_wav), "credit": credits[args.name]}, ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    p = argparse.ArgumentParser(description="Openverse 真实免费音效检索与白名单下载器")
    sub = p.add_subparsers(dest="cmd", required=True)

    ps = sub.add_parser("search")
    ps.add_argument("--query", required=True)
    ps.add_argument("--licenses", default="cc0,by")
    ps.add_argument("--min-sec", type=float, default=0.15)
    ps.add_argument("--max-sec", type=float, default=3.5)
    ps.add_argument("--limit", type=int, default=20)
    ps.set_defaults(func=cmd_search)

    pf = sub.add_parser("fetch")
    pf.add_argument("project_dir")
    pf.add_argument("--name", required=True, help="本地卡点音效名，如 whoosh / pop_card / stamp_fail")
    pf.add_argument("--query", required=True)
    pf.add_argument("--licenses", default="cc0,by")
    pf.add_argument("--min-sec", type=float, default=0.15)
    pf.add_argument("--max-sec", type=float, default=3.5)
    pf.add_argument("--pick", type=int, default=0, help="从筛选结果中挑选第几个（0-based）")
    pf.set_defaults(func=cmd_fetch)

    args = p.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
