// Entry point. Creates the Game and exposes it for tests/debugging as window.hush.
import { Game } from './core/Game';
import { installSystems } from './systems';
import { Pilgrims } from './pilgrims/Pilgrims';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas, document.body);
(window as unknown as { hush: Game }).hush = game;
game.addSystem(new Pilgrims(game)); // before installSystems: B only stubs game.pilgrims if missing
const systems = installSystems(game);
void game.init().then(() => systems.run.afterInit());
