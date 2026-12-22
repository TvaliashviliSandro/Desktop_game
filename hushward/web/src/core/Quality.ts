// Two quality levels. "phone" is the default on touch devices; override with ?quality=phone|high.
export type QualityLevel = 'phone' | 'high';

export interface Quality {
  level: QualityLevel;
  /** cap on devicePixelRatio */
  maxPixelRatio: number;
  /** extra resolution scale on top (0.5..1) */
  renderScale: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** how far the terrain streams (coarse LOD reaches this far) */
  viewDistance: number;
  /** a level-L cell splits when the focus is closer than lodFactor × its size (larger = more detail) */
  lodFactor: number;
  maxLevel: number;
  /** main-thread ms per frame for streaming work */
  streamBudgetMs: number;
  maxUploadsPerFrame: number;
  workers: number;
  targetFps: number;
  /** lower/raise the render resolution to hold targetFps (phones) */
  adaptiveResolution: boolean;
  minRenderScale: number;
}

export function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);
}

export function detectQuality(): Quality {
  const q0 = detectBase();
  // ?scale=0.5 renders at a lower resolution (also handy for profiling under software GL)
  const sc = Number(new URLSearchParams(location.search).get('scale'));
  if (sc > 0) q0.renderScale = Math.min(1, sc);
  const ad = new URLSearchParams(location.search).get('adaptive');
  if (ad !== null) q0.adaptiveResolution = ad !== '0';
  if (sc > 0 && ad === null) q0.adaptiveResolution = false;
  return q0;
}

function detectBase(): Quality {
  const q = new URLSearchParams(location.search).get('quality') ?? safeGet('hushward_quality'); // saved by Pause > Settings
  const level: QualityLevel = q === 'phone' || q === 'high' ? q : isTouchDevice() ? 'phone' : 'high';
  const cores = navigator.hardwareConcurrency || 4;
  if (level === 'phone') {
    return {
      level, maxPixelRatio: 1.5, renderScale: 1, antialias: false, shadows: false, shadowMapSize: 0,
      viewDistance: 360, lodFactor: 1.5, maxLevel: 3, streamBudgetMs: 3, maxUploadsPerFrame: 3,
      workers: Math.max(2, Math.min(3, cores - 1)), targetFps: 60,
      adaptiveResolution: true, minRenderScale: 0.6,
    };
  }
  return {
    level, maxPixelRatio: 2, renderScale: 1, antialias: true, shadows: true, shadowMapSize: 2048,
    viewDistance: 700, lodFactor: 1.75, maxLevel: 4, streamBudgetMs: 4, maxUploadsPerFrame: 6,
    workers: Math.max(2, Math.min(4, cores - 1)), targetFps: 60,
    adaptiveResolution: false, minRenderScale: 0.75,
  };
}

function safeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
