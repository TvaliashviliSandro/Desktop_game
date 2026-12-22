// Copies the Godot project's assets (one folder up) into web/public/assets, so the web build ships the
// same textures, sounds and music without keeping a second copy in git. Runs before dev/build.
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(web, '..', 'assets');
const dst = join(web, 'public', 'assets');
const folders = ['textures', 'audio', 'music', 'icon'];
// retired songs (not in the Godot rotation or export)
const skip = (name) => name.endsWith('.import') || /^0[1-3]_.*\.ogg$/.test(name);

let n = 0;
for (const f of folders) {
  const from = join(src, f);
  if (!existsSync(from)) continue;
  mkdirSync(join(dst, f), { recursive: true });
  for (const name of readdirSync(from)) {
    if (skip(name)) continue;
    const a = join(from, name), b = join(dst, f, name);
    if (!statSync(a).isFile()) continue;
    if (existsSync(b) && statSync(b).size === statSync(a).size) continue;
    cpSync(a, b);
    n++;
  }
}
console.log(`sync-assets: ${n} file(s) copied to public/assets`);
