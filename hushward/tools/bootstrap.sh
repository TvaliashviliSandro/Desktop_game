#!/bin/bash
# Rebuilds the engine (Godot 4.7.2 + godot_voxel module) from source after a container reset.
set -e
mkdir -p /home/user/deps && cd /home/user/deps
pip install -q scons
[ -d voxel ] || GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 https://github.com/Zylann/godot_voxel voxel
[ -d godot ] || git clone -q --depth 1 --branch 4.7.2-stable https://github.com/godotengine/godot godot
ln -sfn /home/user/deps/voxel godot/modules/voxel
cd godot && scons platform=linuxbsd target=editor -j"$(nproc)" debug_symbols=no
