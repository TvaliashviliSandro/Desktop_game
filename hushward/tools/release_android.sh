#!/bin/bash
# Export the Android debug APK and replace the single commit on the android-build branch.
# Needs (all under /home/user/deps, outside the repo):
#  - Android SDK in android-sdk (platform-tools, build-tools 36.1.0, platforms;android-36, ndk 29.0.14206865)
#  - Templates with godot_voxel, in godot/bin (export preset "Android" points there):
#      cd godot && ANDROID_HOME=../android-sdk scons platform=android target=template_debug arch=arm64 -j4 debug_symbols=no
#      (same with target=template_release), then: cd platform/android/java && ./gradlew generateGodotTemplates
#      -> godot/bin/android_debug.apk, android_release.apk, android_source.zip
#  - Plugins for arm64 (addons/*/bin is gitignored; copy after building):
#      terrain3d: scons platform=android arch=arm64 target=template_debug ndk_version=29.0.14206865
#        -> addons/terrain_3d/bin/libterrain.android.{debug,release}.arm64.so
#      effekseer4/Dev/Cpp: scons platform=android arch=arm64 target=template_release ndk_version=29.0.14206865
#        -> addons/effekseer/bin/android/libeffekseer.arm64.so (llvm-strip --strip-unneeded)
#    ozz_godot is not built for Android: the game uses its recorded animation clips instead.
#  - Debug keystore android-debug.keystore (alias androiddebugkey, password android).
set -e
cd /home/user/hushward
GODOT=/home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64
export ANDROID_HOME=/home/user/deps/android-sdk
rm -rf build/android && mkdir -p build/android
STAMP="$(date -u '+%Y-%m-%d %H:%M') UTC"
sed -i "s/^const BUILD := .*/const BUILD := \"$STAMP\"/" scripts/version.gd
timeout 900 $GODOT --headless --path . --export-debug "Android" build/android/Hushward.apk 2>&1 | grep -E "^ERROR|SCRIPT ERROR" || true
sed -i 's/^const BUILD := .*/const BUILD := "dev"/' scripts/version.gd
test -f build/android/Hushward.apk
SIZE=$(stat -c %s build/android/Hushward.apk)
echo "APK: $((SIZE / 1024 / 1024)) MB"
if [ "$SIZE" -gt 99000000 ]; then echo "APK is over GitHub's 100 MB file limit; not pushing." >&2; exit 1; fi

D=${ANDROID_BRANCH_DIR:-/tmp/claude-0/s/836795451054/scratchpad/androidbranch}
if [ ! -d "$D/.git" ]; then
  rm -rf "$D" && git clone -q --no-checkout "$(git -C /home/user/desktop_game remote get-url origin)" "$D"
  git -C "$D" checkout -q --orphan android-build && git -C "$D" rm -rq --cached . 2>/dev/null || true
fi
cd "$D"
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp /home/user/hushward/build/android/Hushward.apk .
cat > INSTALL_ANDROID.txt <<'TXT'
Hushward for Android (debug build, arm64 phones)

1. Download Hushward.apk on the phone (or copy it over USB).
2. Open it. Android asks to allow installing apps from this source (your browser or file manager): allow it.
3. Tap Install. If Play Protect warns about an unknown developer, choose "Install anyway"
   (the build is signed with a debug key, not a Play Store key).
4. To update, install the new APK over the old one. If Android says the package conflicts,
   uninstall Hushward first.

Needs a 64-bit (arm64) phone with Vulkan, Android 7.0 or newer.
TXT
git add -A
MSG="Hushward Android build $(date -u +%Y-%m-%d\ %H:%M) UTC

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01MXPTdXVaQHmZMyDAgJYL1Y"
if git rev-parse -q --verify HEAD >/dev/null; then
  git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q --amend -m "$MSG"
else
  git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit -q -m "$MSG"
fi
git push -q -f origin HEAD:android-build 2>&1 | grep -v "^remote:\|negotiation\|acknowledgments" || true
git ls-remote origin android-build
