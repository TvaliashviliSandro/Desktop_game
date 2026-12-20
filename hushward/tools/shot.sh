#!/bin/bash
# Usage: tools/shot.sh <out.png> [frames] [extra args...]
# Runs the game under Xvfb with software Vulkan (lavapipe) and saves a screenshot.
OUT=${1:-/tmp/shot.png}; FRAMES=${2:-240}; shift 2
export VK_ICD_FILENAMES=/opt/lavapipe/lvp_icd.json
GODOT=/home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64
cd /home/user/hushward
xvfb-run -a -s "-screen 0 1280x720x24" timeout 300 "$GODOT" --path . --resolution 1280x720 -- --shot="$OUT" --frames="$FRAMES" "$@"
