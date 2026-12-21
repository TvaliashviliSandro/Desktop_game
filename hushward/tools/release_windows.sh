#!/bin/bash
# Export the Windows build, zip it, and replace the single commit on the windows-build branch.
set -e
cd /home/user/hushward
rm -rf build/windows build/Hushward-windows build/Hushward-windows.zip && mkdir -p build/windows
STAMP="$(date -u '+%Y-%m-%d %H:%M') UTC"
sed -i "s/^const BUILD := .*/const BUILD := \"$STAMP\"/" scripts/version.gd
timeout 600 /home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64 --headless --path . --export-release "Windows Desktop" build/windows/Hushward.exe 2>&1 | grep -E "^ERROR|SCRIPT ERROR" || true
test -f build/windows/Hushward.exe
sed -i 's/^const BUILD := .*/const BUILD := "dev"/' scripts/version.gd
cd build && mkdir Hushward-windows && cp windows/Hushward.exe windows/*.dll ../HOW_TO_PLAY.txt Hushward-windows/
python3 -c "import shutil; shutil.make_archive('Hushward-windows','zip','.','Hushward-windows')"
D=/tmp/claude-0/s/836795451054/scratchpad/winbranch
cd $D && cp /home/user/hushward/build/Hushward-windows.zip . && git add -A
git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q --amend -m "Hushward Windows build $(date -u +%Y-%m-%d\ %H:%M) UTC

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01MXPTdXVaQHmZMyDAgJYL1Y"
git push -q -f origin windows-build 2>&1 | grep -v "^remote:\|negotiation\|acknowledgments" || true
git ls-remote origin windows-build
