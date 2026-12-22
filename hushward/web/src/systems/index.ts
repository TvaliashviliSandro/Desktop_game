// Section B (CONTRACT.md): world & rules. installSystems(game) creates every system in this folder,
// attaches the contract API on `game` (state, beacons, echo, echoMax, spendEcho, serializeRun,
// restoreRun, plus hush/dangers/boulders/shades/weather/shrines/fx for the other sections), installs the
// pilgrim stub if section A is absent, and puts one of each new mesh/material in the scene before the
// shaders are precompiled (removed again at world:ready), so nothing compiles mid-game.
import * as THREE from 'three';
import type { Game } from '../core/Game';
import { Beacon, BeaconKind } from './Beacon';
import { Boulders } from './Boulders';
import { Dangers } from './Dangers';
import { Fx } from './Fx';
import { Hush } from './Hush';
import { Run, type RunSave } from './Run';
import { Shades } from './Shades';
import { Shrines } from './Shrines';
import { Weather } from './Weather';
import { StubPilgrims } from './PilgrimStub';
import { drapedGrid, rockGeometry, rockMaterial, ROCK_VARIANTS } from './props';

export interface Systems {
  fx: Fx;
  hush: Hush;
  run: Run;
  dangers: Dangers;
  boulders: Boulders;
  shades: Shades;
  weather: Weather;
  shrines: Shrines;
  /** true while a system edits the terrain itself (ledge collapse): not a player edit */
  systemEdit: boolean;
}

declare module '../core/Game' {
  interface Game {
    /** section B: game rules (main.gd) */
    state: Run;
    beacons: { readonly current: Beacon | null; readonly list: Beacon[] };
    echo: number;
    echoMax: number;
    spendEcho(n: number): boolean;
    serializeRun(): RunSave | null;
    restoreRun(d: RunSave): void;
    hush: Hush;
    dangers: Dangers;
    boulders: Boulders;
    shades: Shades;
    weather: Weather;
    shrines: Shrines;
    fx: Fx;
  }
}

export function installSystems(game: Game): Systems {
  const phone = game.quality.level === 'phone';
  const sys = { systemEdit: false } as Systems;
  sys.fx = new Fx(game.renderer.scene, phone);
  sys.hush = new Hush(game);
  sys.weather = new Weather(game);
  sys.run = new Run(game, sys);
  sys.dangers = new Dangers(game, sys);
  sys.boulders = new Boulders(game, sys);
  sys.shades = new Shades(game, sys);
  sys.shrines = new Shrines(game, sys);

  const g = game as Game & Record<string, unknown>;
  g.state = sys.run;
  g.beacons = {
    get current() { return sys.run.current; },
    get list() { return sys.run.list; },
  };
  Object.defineProperty(game, 'echo', {
    configurable: true,
    get: () => game.economy.echo,
    set: (v: number) => { game.economy.echo = Math.min(game.economy.echoMax, Math.max(0, v)); game.economy.add(0); },
  });
  Object.defineProperty(game, 'echoMax', { configurable: true, get: () => game.economy.echoMax, set: (v: number) => { game.economy.echoMax = v; } });
  g.spendEcho = (n: number) => game.economy.spend(n);
  g.serializeRun = () => sys.run.serializeRun();
  g.restoreRun = (d: RunSave) => sys.run.restoreRun(d);
  Object.assign(g, { hush: sys.hush, dangers: sys.dangers, boulders: sys.boulders, shades: sys.shades, weather: sys.weather, shrines: sys.shrines, fx: sys.fx });

  // STUB until section A lands (CONTRACT.md: guarded, in this folder)
  if (!g.pilgrims) {
    const stub = new StubPilgrims(game);
    g.pilgrims = stub;
    game.addSystem(stub);
  }

  game.addSystem(sys.hush);
  game.addSystem(sys.run);
  game.addSystem(sys.dangers);
  game.addSystem(sys.boulders);
  game.addSystem(sys.shades);
  game.addSystem(sys.shrines);
  game.addSystem(sys.weather);
  // last: particles advance on game time; the light pool assigns after everyone asked for lights
  game.addSystem({
    fixedUpdate: (dt) => sys.fx.tick(dt),
    update: () => sys.fx.update(game.rig.focusS, game.renderer.renderer, game.renderer.camera),
  });
  warmup(game, sys, phone);
  return sys;
}

/** One of everything this folder draws, in the scene during Renderer.precompile (then removed). */
function warmup(game: Game, sys: Systems, phone: boolean): void {
  const scene = game.renderer.scene;
  const box = new THREE.Group();
  box.name = 'systems-warmup';
  box.position.set(0, -4000, 0);
  for (let v = 0; v < ROCK_VARIANTS; v++) rockGeometry(v); // build the rock variants now, not mid-game
  const kinds = [BeaconKind.CAIRN, BeaconKind.DEEP_BELL];
  const beacons = kinds.map((k, i) => new Beacon(100 + i, k, new THREE.Vector3(), sys.fx, phone));
  for (const b of beacons) {
    b.build();
    b.light();
    box.add(b.object);
  }
  box.add(new THREE.Mesh(rockGeometry(0), rockMaterial(phone)));
  const shade = sys.shades.spawn(new THREE.Vector3(0, -4000, 0));
  const tile = drapedGrid({ surfaceY: () => 0 } as never, 0, 0, 2, 3);
  box.add(new THREE.Mesh(tile, sys.dangers.crackMat));
  box.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sys.dangers.boltMat));
  box.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sys.shrines.material));
  scene.add(box);
  game.events.once('world:ready', () => {
    // removed but not disposed: disposing the only user of a shader program would free the program
    box.removeFromParent();
    shade.dissolve();
    shade.object.removeFromParent();
    sys.shades.list.splice(sys.shades.list.indexOf(shade), 1);
  });
}
