// Builds public/models/wizards.glb (the pilgrims' bodies) from the KayKit Adventurers pack (CC0, see
// public/models/LICENSE-KayKit.txt). Not part of `npm run build`: the output is committed. To rebuild:
//
//   curl -L -o kk.zip https://codeload.github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/zip/refs/heads/main
//   unzip kk.zip -d kk
//   npm i --no-save @gltf-transform/core @gltf-transform/functions pngjs gltfpack
//   node scripts/build-wizards.mjs kk/KayKit-Character-Pack-Adventures-1.0-main/addons/kaykit_character_pack_adventures/Characters/gltf
//
// What it does:
//  - keeps the Mage rig + body parts, the hat, cape and staff, and only the clips the pilgrims use;
//  - adds the Rogue's hooded head + cape and the Barbarian's bearded head, re-bound to the Mage skin;
//  - bakes the palette texture into vertex colours (COLOR_0) and drops UVs + the texture. Alpha carries a
//    REGION code (robe, hood, trim, hair, skin, glow...) that the runtime shader recolours per pilgrim
//    with the LOOKS colours; recoloured texels store their shading (luminance / cell mean) in rgb;
//  - compresses with gltfpack (meshopt, quantised).
import { NodeIO } from '@gltf-transform/core';
import { prune, dedup } from '@gltf-transform/functions';
import { PNG } from 'pngjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
const out = join(web, 'public', 'models', 'wizards.glb');
const SIMPLIFY = process.argv[3] ?? '0.62';

const CLIPS = ['Idle', 'Unarmed_Idle', 'Walking_A', 'Walking_C', 'Running_A', 'Cheer', 'Spellcast_Long',
  'Sit_Floor_Down', 'Sit_Floor_Idle', 'Hit_B', 'Death_A', 'Jump_Idle', 'Interact'];

// region codes (keep in sync with model/WizardModel.ts)
const KEEP = 0, ROBE = 1, ROBE_DARK = 2, HOOD = 3, TRIM = 4, HAIR = 5, CAPE = 6, SKIN = 7, GLOW = 8;
// [node name] -> { "col,row" of the 8x4 palette cell -> region }
const REGIONS = {
  Mage_Body: { '0,1': ROBE, '1,1': ROBE, '7,1': ROBE_DARK, '5,0': TRIM },
  Mage_ArmLeft: { '0,1': ROBE, '7,2': SKIN },
  Mage_ArmRight: { '0,1': ROBE, '7,2': SKIN },
  Mage_Head: { '0,0': SKIN, '1,0': HAIR, '1,1': ROBE },
  Mage_Hat: { '1,1': HOOD, '5,0': TRIM },
  Mage_Cape: { '2,1': CAPE },
  Mage_LegLeft: { '7,1': ROBE_DARK },
  Mage_LegRight: { '7,1': ROBE_DARK },
  '2H_Staff': { '6,2': GLOW },
  Rogue_Head_Hooded: { '1,1': HOOD, '0,0': SKIN, '1,0': HAIR },
  Rogue_Cape: { '1,1': CAPE },
  Barbarian_Head: { '0,0': SKIN, '1,0': HAIR },
};

const io = new NodeIO();
const read = (f) => io.read(join(src, f));

function decodeTexture(doc) {
  const tex = doc.getRoot().listTextures()[0];
  return PNG.sync.read(Buffer.from(tex.getImage()));
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function bake(doc, node) {
  const png = decodeTexture(doc);
  const map = REGIONS[node.getName()] ?? {};
  for (const prim of node.getMesh().listPrimitives()) {
    const uv = prim.getAttribute('TEXCOORD_0');
    const n = uv.getCount();
    const col = new Float32Array(n * 4);
    // cell mean luminance (for the shading ratio)
    const cellLum = (cx, cy) => {
      let s = 0, k = 0;
      for (let y = cy * png.height / 4 + 4; y < (cy + 1) * png.height / 4 - 4; y += 4)
        for (let x = cx * png.width / 8 + 4; x < (cx + 1) * png.width / 8 - 24; x += 4) {
          const o = (y * png.width + x) * 4;
          s += 0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2];
          k++;
        }
      return s / k;
    };
    const lumCache = {};
    for (let i = 0; i < n; i++) {
      const [u, v] = uv.getElement(i, []);
      const x = Math.min(png.width - 1, Math.max(0, Math.floor(u * png.width)));
      const y = Math.min(png.height - 1, Math.max(0, Math.floor(v * png.height)));
      const o = (y * png.width + x) * 4;
      const r = png.data[o] / 255, g = png.data[o + 1] / 255, b = png.data[o + 2] / 255;
      const cell = `${Math.min(7, Math.floor(u * 8))},${Math.min(3, Math.floor(v * 4))}`;
      const region = map[cell] ?? KEEP;
      if (region === KEEP) {
        col.set([lin(r), lin(g), lin(b)], i * 4); // glTF vertex colours are linear
      } else {
        const [cx, cy] = cell.split(',').map(Number);
        const mean = (lumCache[cell] ??= cellLum(cx, cy));
        const lum = 0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2];
        const ratio = Math.min(1.99, Math.max(0.2, lum / Math.max(1, mean)));
        col.set([ratio * 0.5, ratio * 0.5, ratio * 0.5], i * 4);
      }
      col[i * 4 + 3] = (region + 0.5) / 16;
    }
    const acc = doc.createAccessor().setType('VEC4').setArray(col).setBuffer(doc.getRoot().listBuffers()[0]);
    prim.setAttribute('COLOR_0', acc);
    prim.setAttribute('TEXCOORD_0', null);
    prim.setMaterial(null);
  }
}

// ---------------------------------------------------------------- Mage (the base document)
const doc = await read('Mage.glb');
const root = doc.getRoot();
const skin = root.listSkins()[0];
const jointIndex = new Map(skin.listJoints().map((j, i) => [j.getName(), i]));
const byName = (d, name) => d.getRoot().listNodes().find((n) => n.getName() === name);

for (const a of root.listAnimations()) {
  if (!CLIPS.includes(a.getName())) { a.dispose(); continue; }
  // drop channels on IK / control helpers (not skin joints) and constant scale tracks
  for (const ch of a.listChannels()) {
    const t = ch.getTargetNode();
    if (!t || !jointIndex.has(t.getName()) || /IK|control/.test(t.getName())) { ch.getSampler().dispose(); ch.dispose(); continue; }
    if (ch.getTargetPath() === 'scale') {
      const out = ch.getSampler().getOutput().getArray();
      let constant = true;
      for (let i = 3; i < out.length; i++) if (Math.abs(out[i] - out[i % 3]) > 1e-4) { constant = false; break; }
      if (constant) { ch.getSampler().dispose(); ch.dispose(); }
    }
  }
}
for (const name of ['Spellbook', 'Spellbook_open', '1H_Wand']) byName(doc, name)?.dispose();
for (const n of root.listNodes()) if (n.getMesh() && REGIONS[n.getName()]) bake(doc, n);

// ---------------------------------------------------------------- borrowed parts
function borrow(file, partNames) {
  return read(file).then((other) => {
    const oskin = other.getRoot().listSkins()[0];
    const ojoints = oskin.listJoints().map((j) => j.getName());
    for (const name of partNames) {
      const node = byName(other, name);
      bake(other, node);
      const parentName = node.getParentNode()?.getName();
      // copy primitives (positions, normals, colours, joints, weights) into the Mage document
      const mesh = doc.createMesh(name);
      for (const p of node.getMesh().listPrimitives()) {
        const np = doc.createPrimitive();
        for (const sem of p.listSemantics()) {
          const a = p.getAttribute(sem);
          let arr = a.getArray().slice();
          if (sem === 'JOINTS_0') arr = arr.map((j) => jointIndex.get(ojoints[j]));
          np.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(arr).setNormalized(a.getNormalized()).setBuffer(root.listBuffers()[0]));
        }
        const idx = p.getIndices();
        np.setIndices(doc.createAccessor().setType('SCALAR').setArray(idx.getArray().slice()).setBuffer(root.listBuffers()[0]));
        mesh.addPrimitive(np);
      }
      const nn = doc.createNode(name).setMesh(mesh).setTranslation(node.getTranslation()).setRotation(node.getRotation()).setScale(node.getScale());
      if (node.getSkin()) nn.setSkin(skin);
      byName(doc, parentName === 'Rig' ? 'Rig' : parentName).addChild(nn);
    }
  });
}
await borrow('Rogue_Hooded.glb', ['Rogue_Head_Hooded', 'Rogue_Cape']);
await borrow('Barbarian.glb', ['Barbarian_Head']);

for (const t of root.listTextures()) t.dispose();
for (const m of root.listMaterials()) m.dispose();
await doc.transform(prune(), dedup());
const tmp = join(web, 'node_modules', '.wizards.tmp.glb');
writeFileSync(tmp, await io.writeBinary(doc));
mkdirSync(dirname(out), { recursive: true });
const gltfpack = require.resolve('gltfpack/cli.js', { paths: [process.cwd(), web] });
execFileSync('node', [gltfpack, '-i', tmp, '-o', out, '-cc', '-kn', '-km', '-si', SIMPLIFY, '-af', '30', '-vc', '8'], { stdio: 'inherit' });
console.log('wrote', out);
