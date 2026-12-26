// Image textures without main-thread hitches.
//
// A PNG loaded with TextureLoader is an <img>: the browser decodes it lazily, inside the first texImage2D,
// on the main thread (the 1024² rock albedo cost 60-120 ms there, once for the mountain at the start and
// once more the first time a boulder or cairn was drawn, mid-game). Here every image is decoded off the
// main thread with createImageBitmap (one decode per URL, shared), and Renderer.precompile uploads every
// texture made here (behind the loading screen), so nothing decodes or uploads while playing.
import * as THREE from 'three';

const bitmaps = new Map<string, Promise<ImageBitmap | HTMLImageElement>>();
const made: { tex: THREE.Texture; ready: Promise<unknown> }[] = [];

function decode(url: string): Promise<ImageBitmap | HTMLImageElement> {
  let p = bitmaps.get(url);
  if (!p) {
    p = typeof createImageBitmap === 'function'
      ? fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error(`${url}: ${r.status}`);
          return r.blob();
        })
        // same pixels as TextureLoader + flipY: flipped here, no premultiply, no colour conversion
        .then((b) => createImageBitmap(b, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
      : new THREE.ImageLoader().loadAsync(url);
    bitmaps.set(url, p);
  }
  return p;
}

/** A texture whose image arrives later (decoded off the main thread); `setup` sets wrap / colour space. */
export function loadTexture(url: string, setup?: (t: THREE.Texture) => void): { tex: THREE.Texture; ready: Promise<THREE.Texture> } {
  const tex = new THREE.Texture();
  setup?.(tex);
  const ready = decode(url).then((img) => {
    tex.image = img;
    // an ImageBitmap is already flipped (UNPACK_FLIP_Y does not apply to bitmaps)
    tex.flipY = !(typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap);
    tex.needsUpdate = true;
    return tex;
  });
  made.push({ tex, ready: ready.catch(() => {}) });
  return { tex, ready };
}

/** Upload every texture made here (waits for their images): called by Renderer.precompile. */
export async function uploadTextures(renderer: THREE.WebGLRenderer): Promise<void> {
  await Promise.all(made.map((m) => m.ready));
  for (const m of made) if (m.tex.image) renderer.initTexture(m.tex);
}
