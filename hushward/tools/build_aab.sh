#!/bin/bash
# Build a Google Play bundle (.aab) for Hushward (MOBILE.md M-5).
# Uses Godot's Gradle build: installs the Android build template (android_source.zip from the custom engine
# build, which includes godot_voxel) into android/build, then exports the "Android AAB" preset.
# Signing: set HUSHWARD_KEYSTORE / HUSHWARD_KEY_ALIAS / HUSHWARD_KEY_PASS to the user's upload key.
# Without them the bundle is signed with the debug key: fine to test the pipeline, NOT accepted by Google Play.
set -e
cd /home/user/hushward
GODOT=/home/user/deps/godot/bin/godot.linuxbsd.editor.x86_64
export ANDROID_HOME=/home/user/deps/android-sdk ANDROID_SDK_ROOT=/home/user/deps/android-sdk
VER=$($GODOT --version | sed -E 's/^([0-9.]+\.[a-z]+)\..*/\1/')
if [ ! -f android/.build_version ] || [ "$(cat android/.build_version)" != "$VER" ]; then
  rm -rf android && mkdir -p android/build
  unzip -q /home/user/deps/godot/bin/android_source.zip -d android/build
  echo -n "$VER" > android/.build_version
  touch android/build/.gdignore
fi
KS=${HUSHWARD_KEYSTORE:-/home/user/deps/android-debug.keystore}
ALIAS=${HUSHWARD_KEY_ALIAS:-androiddebugkey}
PASS=${HUSHWARD_KEY_PASS:-android}
# a temporary copy of the presets with the AAB preset filled in
cp export_presets.cfg /tmp/hushward_presets.bak
python3 - "$KS" "$ALIAS" "$PASS" <<'PY'
import sys, re
ks, alias, pw = sys.argv[1:4]
s = open("export_presets.cfg").read()
a = s.index('name="Android"'); start = s.rindex("[preset.", 0, a)
end_opts = s.find("\n[preset.", s.index("[preset.1.options]"))
block = s[start: end_opts if end_opts != -1 else len(s)]
n = len(re.findall(r"^\[preset\.\d+\]$", s, re.M))
block = block.replace("[preset.1]", "[preset.%d]" % n).replace("[preset.1.options]", "[preset.%d.options]" % n)
block = block.replace('name="Android"', 'name="Android AAB"').replace('Hushward.apk', 'Hushward.aab')
block = re.sub(r"gradle_build/use_gradle_build=\w+", "gradle_build/use_gradle_build=true", block)
block = re.sub(r"gradle_build/export_format=\d+", "gradle_build/export_format=1", block)
block = re.sub(r'keystore/release="[^"]*"', 'keystore/release="%s"' % ks, block)
block = re.sub(r'keystore/release_user="[^"]*"', 'keystore/release_user="%s"' % alias, block)
block = re.sub(r'keystore/release_password="[^"]*"', 'keystore/release_password="%s"' % pw, block)
open("export_presets.cfg", "w").write(s.rstrip("\n") + "\n\n" + block.strip("\n") + "\n")
PY
mkdir -p build/android
set +e
timeout 1800 $GODOT --headless --path . --export-release "Android AAB" build/android/Hushward.aab 2>&1 | tee /tmp/hushward_aab.log | grep -E "^ERROR|SCRIPT ERROR|BUILD|FAIL" | tail -20
set -e
mv /tmp/hushward_presets.bak export_presets.cfg
ls -la build/android/Hushward.aab
