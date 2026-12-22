// Entry point. Creates the Game and exposes it for tests/debugging as window.hush.
import { Game } from './core/Game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas, document.body);
(window as unknown as { hush: Game }).hush = game;
void game.init();
