#!/bin/bash
# Rebuilds the engine (Godot 4.7.2 + godot_voxel module) from source after a container reset.
set -e
mkdir -p /home/user/deps && cd /home/user/deps
pip install -q scons
[ -d voxel ] || GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 https://github.com/Zylann/godot_voxel voxel
[ -d godot ] || git clone -q --depth 1 --branch 4.7.2-stable https://github.com/godotengine/godot godot
git -C voxel apply --check /home/user/hushward/tools/voxel_build_mesh_faces.patch 2>/dev/null && git -C voxel apply /home/user/hushward/tools/voxel_build_mesh_faces.patch
ln -sfn /home/user/deps/voxel godot/modules/voxel
cd godot && scons platform=linuxbsd target=editor -j"$(nproc)" debug_symbols=no
# Windows export template (needs: apt-get install -y mingw-w64, posix alternatives):
# scons platform=windows target=template_release use_mingw=yes d3d12=no arch=x86_64 -j"$(nproc)" debug_symbols=no
# Plugins: see tools/terrain3d_notes.md (apply tools/terrain3d_lavapipe_clamp.patch), tools/effekseer_notes.md, tools/ozz_notes.md
