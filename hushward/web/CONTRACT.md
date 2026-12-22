# Phase 2 contract: how the gameplay ports fit together

Three agents port the Godot gameplay at the same time. Each owns a folder and exposes the API below on `game`
(attach in the system's constructor: `game.pilgrims = this`). If you need something from another
owner that doesn't exist yet, write a tiny stub with exactly this signature in your own folder, guarded by
`if (!game.x)`, and say so in your report. Never edit another owner's folder. Shared files (`core/Game.ts`,
`main.ts`, `core/EventBus.ts` event types, `ARCHITECTURE.md`): add your lines only, keep edits minimal, and
run `git pull --rebase` before each push.

## A: Pilgrims & navigation (owns `src/pilgrims/`, `src/nav/`)
Ports nav_baker.gd (recast-navigation in a worker), pilgrim.gd (+ roles, looks, names, rig/animation from
`addons/ozz_godot/baked_pilgrim_anim.bin` or an equivalent procedural rig), guides.gd (guide lanterns + route dots),
trails.gd/extras/footprints.gd, extras/barks.gd, extras/rescue.gd, extras/walk_view.gd.
```ts
game.pilgrims: {
  all(): Pilgrim[]; alive(): Pilgrim[]; centroid(): Vector3; count(): number;
  spawnGroup(at: Vector3, n: number): void;          // start of a run
  spawn(at: Vector3, identity?: PilgrimIdentity): Pilgrim;  // strays, gathering, rescue, continue
  setGoal(pos: Vector3): void;                         // the current beacon
  halted: boolean;                                     // Stop/Go
  serialize(): PilgrimIdentity[];
}
Pilgrim { name: string; role: Role; position: Vector3; alive: boolean; stray: boolean; stuck: boolean;
          identity(): PilgrimIdentity; quiet(reason: string): void }   // quiet = lost to the Hush/shade/fall
game.guides: { place(p: Vector3): void; remove(i: number): void; nearest(p: Vector3, r: number): number; lanterns: Vector3[] }
```
Events: `pilgrim:arrived {p}`, `pilgrim:lost {p, reason}`, `pilgrim:stuck {p, stuck}`, `pilgrim:joined {p}`.

## B: World & rules (owns `src/systems/`)
Ports main.gd's game rules (beacon chain, CROWN_INDEX, regions + region cards, STORY, Echo income/regen with
difficulty and game-speed rule `regen * timeScale`, strays, gathering, win/endless, lose), beacon.gd, hush.gd
(rise, surge, recede), dangers.gd (surges, blizzards, gusts, lightning, cracked ledges, timed avalanches),
shade.gd, boulders.gd (jolt-physics), weather.gd, fx.gd (light/particle bursts replacing Effekseer),
extras/shrines.gd, tips (`main._check_tips`).
```ts
game.state: { started: boolean; halted: boolean; gameOver: boolean; victory: boolean; region: number;
              difficulty: 0|1|2; beaconsLit: number; maxClimb: number; lost: number;
              begin(): void; toggleHalt(): void; continueEndless(): void; restart(): void }
game.beacons: { current: Beacon | null; list: Beacon[] }   // Beacon { index, kind, position, lit }
game.echo (number), game.echoMax, game.spendEcho(n): boolean   // use the foundation's Economy if present
serializeRun(): object; restoreRun(d): void                     // for save & continue (C calls these)
```
Events: `beacon:lit {index, kind}`, `beacon:next {index, kind, position}`, `region:changed {index, name, line}`,
`game:over {victory}`, `tip {key, text}`, `story {text}`.

## C: Interface, audio & meta (owns `src/ui/`, `src/audio/`, `src/meta/`)
Ports hud.gd + ui/* (status cluster: Echo dial, lanterns, beacons, Hush gauge; compass; edge indicators with
tap-to-jump; tool bar polish; captions; tip cards; region card; title screen + how-to cards; game over / victory),
pause_menu.gd (tabs, settings: quality, difficulty, volume, music volume, sensitivity), extras/buttons.gd dock
(speed 1x/2x/3x, follow, walk view, undo, menu; foldable), extras/game_speed.gd, extras/tutorial.gd (touch and
desktop wording), save_game.gd (Continue on title; IndexedDB; uses B's serializeRun and A's serialize),
audio.gd (WebAudio: music playlist 04-17 rules as in audio.gd, crossfades, real-time regardless of game speed,
Hush muffling; sfx; wind; voices), phone back button / pause on app background (Capacitor App plugin if needed).
Listens to the events above; calls `game.state.*`, `game.tools.*`, `game.rig.*`.

## All
Phone first: no main-thread spikes (heavy work in workers or time-sliced), large touch targets, safe areas.
Keep Godot behaviour and tuning numbers unless they are engine-specific. Test with Playwright (phone emulation +
desktop), screenshots in `web/shots/`. Commit messages end with the two attribution lines.
