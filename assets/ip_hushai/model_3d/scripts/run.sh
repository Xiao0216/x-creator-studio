#!/bin/zsh
set -eu
cd "${0:a:h:h}"
export PATH="/opt/homebrew/bin:$PATH"
if pgrep -x Blender >/dev/null; then echo "Another Blender process is active";exit 1;fi
B='/Users/ze/Desktop/抖音自媒体/tools/blender45/Blender.app/Contents/MacOS/Blender'
"$B" -b --factory-startup --python-exit-code 1 --python scripts/render_and_export.py -- "$@"
