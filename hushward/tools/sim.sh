#!/bin/bash
# Fast deterministic headless simulation: tools/sim.sh <frames> [extra args]
F=${1:-3600}; shift
cd /home/user/hushward
timeout 600 /home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64 --headless --fixed-fps 60 --path . -- --shot=/dev/null --frames="$F" "$@" 2>&1
