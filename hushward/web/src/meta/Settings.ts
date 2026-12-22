// Player settings (pause_menu.gd _save/load_settings), kept in localStorage.
export interface SettingsData {
  volume: number; // 0..1, everything
  music: number; // 0..1, soundtrack only
  sensitivity: number; // 0.3..2.5
  quality: 'phone' | 'high';
  difficulty: number; // 0 Gentle, 1 Normal, 2 Harsh
  fullscreen: boolean;
}

const KEY = 'hushward_settings';

function load(defaultQuality: 'phone' | 'high'): SettingsData {
  const d: SettingsData = { volume: 0.8, music: 0.8, sensitivity: 1, quality: defaultQuality, difficulty: 1, fullscreen: false };
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...d, ...s };
  } catch {
    return d;
  }
}

export class Settings {
  data: SettingsData;
  private listeners: ((d: SettingsData) => void)[] = [];

  constructor(defaultQuality: 'phone' | 'high') {
    this.data = load(defaultQuality);
  }

  set<K extends keyof SettingsData>(k: K, v: SettingsData[K]): void {
    this.data[k] = v;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
      // Quality.ts reads this key on the next start (the renderer is built once)
      if (k === 'quality') localStorage.setItem('hushward_quality', String(v));
    } catch {
      /* private mode */
    }
    for (const l of this.listeners) l(this.data);
  }

  onChange(fn: (d: SettingsData) => void): void {
    this.listeners.push(fn);
  }
}

export const DIFFICULTY_NAMES = ['Gentle', 'Normal', 'Harsh'];
