// On/off switches for the backlog features (features.gd), shown in Pause > Experimental.
// Unknown ids default on. game.features.enabled(id) is what the other ports read.
const KEY = 'hushward_features';

export const FEATURE_INFO: Record<string, string> = {
  barks: 'Pilgrims speak short lines in speech bubbles when something happens to them.',
  buttons: 'The dock on the left: game speed, follow, walkable ground, camera up/down, undo, menu.',
  click_to_jump: 'Tap a ? marker or the beacon’s edge arrow to move the camera there.',
  compass: 'Top-centre compass: beacon, guide lanterns, lost pilgrims, distance.',
  footprints: 'Pilgrims leave footprints in the snow that fade over a minute and a half.',
  game_speed: 'Tab cycles 1× / 2× / 3×;  -  and  =  step down / up.',
  rescue: 'A lost pilgrim’s lantern lingers 60 s: raise the ground under it to bring them back.',
  shrines: 'Glowing standing stones off the path: +40 Echo when a pilgrim touches one.',
  tutorial: 'A short guided lesson on the first climb (shown once).',
  walk_view: 'Green where the pilgrims can walk, orange where walkable ground ends (key V).',
};

export class Features {
  private state: Record<string, boolean>;
  /** the switches as they were when this run started (changes apply after Restart) */
  private atStart: Record<string, boolean>;

  constructor() {
    try {
      this.state = JSON.parse(localStorage.getItem(KEY) || '{}');
    } catch {
      this.state = {};
    }
    this.atStart = { ...this.state };
  }

  /** enabled for this run */
  enabled(id: string): boolean {
    return this.atStart[id] ?? true;
  }

  /** the saved switch (what the next run will use) */
  saved(id: string): boolean {
    return this.state[id] ?? true;
  }

  set(id: string, on: boolean): void {
    this.state[id] = on;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
    } catch {
      /* ignore */
    }
  }

  ids(): string[] {
    return Object.keys(FEATURE_INFO).sort();
  }
}
