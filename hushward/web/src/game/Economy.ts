// Echo: the mountain's will (main.gd echo / echo_max / spend_echo). A stub with the real numbers;
// the beacon/pilgrim port adds the income (beacon songs, shades thrown off, …).
import type { EventBus } from '../core/EventBus';

export class Economy {
  echo = 60;
  echoMax = 200;
  /** passive regen per second (main.gd: delta * 0.9 * difficulty factor) */
  regen = 0.9;
  gameOver = false;

  constructor(private events: EventBus) {}

  spend(amount: number): boolean {
    if (this.gameOver || this.echo < amount) return false;
    this.echo -= amount;
    this.changed();
    return true;
  }

  refund(amount: number): void {
    this.echo = Math.min(this.echoMax, this.echo + amount);
    this.changed();
  }

  add(amount: number): void {
    this.refund(amount);
  }

  fixedUpdate(dt: number): void {
    if (this.echo < this.echoMax) {
      this.echo = Math.min(this.echoMax, this.echo + dt * this.regen);
      this.changed();
    }
  }

  private changed(): void {
    this.events.emit('echo:changed', { echo: this.echo, max: this.echoMax });
  }
}
