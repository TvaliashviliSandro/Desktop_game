// Pilgrim voices (extras/barks.gd): short speech bubbles over a pilgrim when something happens to them.
// Watches each pilgrim's own state and says one line from a table by situation and role. At most one new
// bubble per 4 s on the whole mountain, and each pilgrim speaks at most once every 20 s.
import type { Label, WorldLabels } from './Labels';
import { PState, type Pilgrim } from './Pilgrim';
import type { Pilgrims } from './Pilgrims';

const GLOBAL_GAP = 4.0;
const PILGRIM_GAP = 20.0;
const SHOW_TIME = 3.2;

/** situation -> role (WANDERER, LAMPBEARER, SCOUT, ELDER, CHILD) -> lines */
export const LINES: Record<string, string[][]> = {
  "stuck": [
    ["No way on from here.", "The path just... ends.", "Which way now?"],
    ["Hold the light. We'll find a way.", "Show us a road, mountain."],
    ["Too sheer even for me!", "I'd climb it, if it let me.", "Give me a ledge, anything!"],
    ["Too steep for my old legs.", "I have climbed worse. Not lately.", "Patience. The mountain listens."],
    ["It's too high! I can't!", "Where do we go now?", "Can you carry me up?"],
  ],
  "refuse": [
    ["Not down there. Not into that.", "That way only goes down."],
    ["The light won't go into the Hush.", "We wait up here."],
    ["Down there? Not even I'm that bold.", "The low road is a grave."],
    ["Never walk toward the silence.", "I've seen what waits below."],
    ["I don't want to go down there!", "It's dark down there..."],
  ],
  "fear": [
    ["I hear the Hush...", "It's rising. I can feel it.", "Cold at my heels."],
    ["Stay in my light. Stay close.", "Keep walking. Don't look down."],
    ["Faster! It's right behind us!", "Run, all of you!"],
    ["The quiet is coming for us.", "Sing, if you have breath left."],
    ["I'm scared. I'm so scared.", "Hold my hand?", "It's whispering my name..."],
  ],
  "shade": [
    ["Something moves in the dark.", "What is that?"],
    ["Shade! Behind my lamp, all of you!", "It fears the light. Stay close."],
    ["A shade! I'll draw it off!", "I see it. Watch your backs."],
    ["A shade of the Hush. Do not stare.", "It wears a face I once knew."],
    ["There's a shadow walking!", "Make it go away!"],
  ],
  "arrive": [
    ["Warmth. At last.", "We made it."],
    ["Another fire lit. Another night.", "Gather round. Rest your feet."],
    ["First to the fire!", "Easy! What's next?"],
    ["The old songs still work.", "I remember this fire."],
    ["We did it! We did it!", "It's so warm!", "Can we sing now?"],
  ],
  "join": [
    ["Room for one more.", "Walk with us."],
    ["Welcome. Share our light.", "You're safe now."],
    ["A new face! Keep up.", "Another lantern. Good."],
    ["Welcome, child of the snow.", "No one climbs alone."],
    ["Hi! Do you want to walk with me?", "A new friend!"],
  ],
  "freed": [
    ["There! A way opens.", "Oh. That works."],
    ["The mountain heard us.", "A road. Follow my light."],
    ["Is that a bridge? Bless the mountain.", "Now we're moving!"],
    ["The stone itself remembers kindness.", "Thank you, old mountain."],
    ["The ground moved! Did you see?", "Magic!"],
  ],
  "wait": [
    ["We'll wait.", "Resting. Gladly."],
    ["Hold here. Let it shape a way.", "We stop. Trust the mountain."],
    ["Waiting? Fine. Just not long.", "My feet itch to go."],
    ["A breath, then. Good.", "My knees thank you."],
    ["Are we there yet?", "Why did we stop?"],
  ],
  "waitgroup": [
    ["Where are the others?", "Come on, catch up!"],
    ["I'll wait for the stragglers.", "No one left behind."],
    ["Too slow, the lot of you!", "I'll wait. Just this once."],
    ["Wait for the young ones.", "We walk together or not at all."],
    ["Wait for me! Wait!", "Everybody's so far..."],
  ],
  "storm": [
    ["Can't see a thing.", "This wind cuts to the bone."],
    ["Follow my lamp through the snow.", "Heads down. Keep moving."],
    ["I've lost the path in this!", "Blizzard. Of course."],
    ["The mountain is angry tonight.", "Storms pass. So shall we."],
    ["The snow hurts my face!", "I can't see anyone!"],
  ],
  "tired": [
    ["I need to sit a moment.", "Just a breath."],
    ["A short rest, then on.", "Even lamps need tending."],
    ["Fine. A minute. One.", "Out of breath, not courage."],
    ["These bones need rest.", "Slowly. Slowly now."],
    ["My legs are so tired...", "Can we stop for a bit?"],
  ],
  "start": [
    ["Up, then. Always up.", "One more mountain."],
    ["Lanterns lit. Walk close.", "Follow the light, all of you."],
    ["I'll lead. Try to keep up!", "The summit won't climb itself."],
    ["Slow and steady, young ones.", "I have walked this road before."],
    ["Is it far? Is it very far?", "I'll carry the song!"],
  ],
  "return": [
    ["I was... somewhere quiet.", "Did I sleep?"],
    ["My lamp is lit again.", "Back. Still burning."],
    ["Ha! Not yet, Hush!", "Back on my feet."],
    ["The silence let me go. This time.", "I heard you calling."],
    ["I was so cold! Thank you!", "I'm back! I'm back!"],
  ],
};

interface Flags { stuck: boolean; refuse: boolean; fear: boolean; sing: boolean; rest: boolean; waitgroup: boolean; shade: boolean; stray: boolean }

interface Bubble { label: Label; p: Pilgrim; t: number }

export class Barks {
  private globalT = 0;
  private cool = new Map<number, number>();
  private prev = new Map<number, Flags>();
  private wasHalted = false;
  private wasStorm = false;
  private t = 0;
  private saidStart = false;
  private bubbles: Bubble[] = [];

  constructor(private mgr: Pilgrims, private labels: WorldLabels) {}

  /** fixed step (game time, like Godot _process under time_scale) */
  fixedUpdate(dt: number): void {
    const mgr = this.mgr;
    if (!mgr.started) return;
    this.t += dt;
    this.globalT = Math.max(0, this.globalT - dt);
    for (const [k, v] of this.cool) this.cool.set(k, v - dt);
    const all = mgr.all().filter((p) => p.alive);
    const alive = all.filter((p) => !p.stray);
    // group events (one speaker)
    if (!this.saidStart && this.t > 1.5 && alive.length) this.saidStart = this.say(alive[0], 'start');
    const pick = (): Pilgrim => alive[Math.floor(Math.random() * alive.length)];
    if (mgr.halted && !this.wasHalted && alive.length) this.say(pick(), 'wait');
    this.wasHalted = mgr.halted;
    const storm = mgr.storm() > 0.5;
    if (storm && !this.wasStorm && alive.length) this.say(pick(), 'storm');
    this.wasStorm = storm;
    for (const p of all) {
      const now: Flags = {
        stuck: p.stuck && p.marker === '?',
        refuse: p.stuck && p.marker === '!',
        fear: p.fear > 0.7,
        sing: p.state === PState.SING,
        rest: p.state === PState.REST,
        waitgroup: p.waiting,
        shade: mgr.shadeNear(p.position, 10),
        stray: p.stray,
      };
      const was = this.prev.get(p.id);
      this.prev.set(p.id, now);
      if (!was) {
        if (this.t > 3.0 && !p.stray) this.say(p, 'join');
        continue;
      }
      if (now.stray) continue;
      if (was.stray) this.say(p, 'join'); // a lone pilgrim on the mountainside just joined the group
      else if (now.stuck && !was.stuck) this.say(p, 'stuck');
      else if (now.refuse && !was.refuse) this.say(p, 'refuse');
      else if ((was.stuck || was.refuse) && !(now.stuck || now.refuse) && !mgr.halted) this.say(p, 'freed');
      else if (now.shade && !was.shade) this.say(p, 'shade');
      else if (now.fear && !was.fear) this.say(p, 'fear');
      else if (now.sing && !was.sing) this.say(p, 'arrive');
      else if (now.waitgroup && !was.waitgroup) this.say(p, 'waitgroup');
      else if (now.rest && !was.rest) this.say(p, 'tired');
    }
    if (this.prev.size > all.length + 8) {
      const live = new Set(all.map((p) => p.id));
      for (const k of this.prev.keys()) if (!live.has(k)) { this.prev.delete(k); this.cool.delete(k); }
    }
  }

  /** Say a line from `situation` over pilgrim p (respects the rate limits unless `force`). */
  say(p: Pilgrim, situation: string, force = false): boolean {
    const by = LINES[situation];
    if (!by || !p) return false;
    if (!force && (this.globalT > 0 || (this.cool.get(p.id) ?? 0) > 0)) return false;
    const pool = by[Math.max(0, Math.min(by.length - 1, p.role))];
    this.showLine(p, pool[Math.floor(Math.random() * pool.length)]);
    this.globalT = GLOBAL_GAP;
    this.cool.set(p.id, PILGRIM_GAP);
    return true;
  }

  showLine(p: Pilgrim, text: string): void {
    for (const b of this.bubbles) if (b.p === p) b.t = Math.max(b.t, SHOW_TIME); // replace the old one
    const label = this.labels.add('pl-bark');
    label.text = text;
    label.visible = true;
    label.alpha = 0;
    this.bubbles.push({ label, p, t: 0 });
    console.info(`BARK ${p.name}: ${text}`);
  }

  /** per frame (real time): bubbles follow their speaker, fade in, hold, fade out */
  update(dt: number): void {
    this.bubbles = this.bubbles.filter((b) => {
      b.t += dt;
      const p = b.p;
      b.label.pos.copy(p.position).y += 2.6 + (b.t < 0.35 ? (b.t / 0.35) * 0.15 : 0.15);
      b.label.alpha = b.t < 0.35 ? b.t / 0.35 : b.t > SHOW_TIME - 0.6 ? Math.max(0, (SHOW_TIME - b.t) / 0.6) : 1;
      if (b.t >= SHOW_TIME || (!p.alive && p.quietT > 1.5)) {
        this.labels.remove(b.label);
        return false;
      }
      return true;
    });
  }
}
