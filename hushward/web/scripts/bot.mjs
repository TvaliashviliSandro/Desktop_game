// The journey bot (main.gd `_bot`) + stuck/NaN watch, evaluated in the page by journey-test.mjs and path-test.mjs.
// Call with { bot: false } to install only the watch (unaided runs).
export const BOT = (opts = { bot: true }) => {
  const g = window.hush;
  const V = g.renderer.camera.position.constructor;
  const bot = (window.__bot = { actions: 0, kinds: {}, lastD: -1, swing: 0, t: 0, log: [] });
  const swings = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5];
  if (opts.bot) g.addSystem({
    fixedUpdate(dt) {
      bot.t -= dt;
      const st = g.state, b = g.beacons.current;
      if (bot.t > 0 || !st.started || st.gameOver || !b || b.lit) return;
      bot.t = 3.0;
      const alive = g.pilgrims.alive();
      // shades near the lanterns: carve right under them
      for (const sh of g.shades?.list ?? []) {
        if (sh.dying || !alive.some((p) => p.position.distanceTo(sh.position) < 8)) continue;
        if (g.economy.spend(3)) {
          const at = sh.position.clone();
          at.y -= 1;
          g.world.editor.sphere(at, 2.5, 'remove');
          g.shades.throwOff(sh.position, 4);
          bot.kinds.shade = (bot.kinds.shade ?? 0) + 1;
          return;
        }
      }
      const stuck = alive.filter((p) => p.stuck);
      if (!alive.length || stuck.length * 2 < alive.length) return; // act when most are stuck
      const lead = stuck[0];
      const a = (lead.path.length ? lead.pathFinal : lead.position).clone();
      a.y -= 0.6;
      const goal = b.position;
      const dNow = Math.hypot(a.x - goal.x, a.z - goal.z);
      if (bot.lastD >= 0 && dNow > bot.lastD - 1.5) bot.swing++;
      else bot.swing = 0;
      bot.lastD = dNow;
      // the beacon stands on a step above the end of their path: stairs from far enough back (≤ ~42°)
      const rise = goal.y - a.y;
      if (rise > 2.5 && dNow < 14 && bot.swing < 3) {
        const bx = a.x - goal.x, bz = a.z - goal.z, bl = Math.hypot(bx, bz) || 1;
        const run = Math.max(dNow, rise / 0.9 + 1);
        const s0 = new V(goal.x + (bx / bl) * run, 0, goal.z + (bz / bl) * run);
        s0.y = g.world.surfaceY(s0.x, s0.z, a.y + 3);
        const ok = g.tools.doStairs(s0, goal.clone());
        bot.actions++;
        bot.kinds.stairs = (bot.kinds.stairs ?? 0) + 1;
        bot.log.push(`stairs ok=${ok} rise=${rise.toFixed(1)} d=${dNow.toFixed(1)} echo=${g.economy.echo.toFixed(0)}`);
        return;
      }
      const ang = swings[bot.swing % swings.length];
      const fx = goal.x - a.x, fz = goal.z - a.z, fl = Math.hypot(fx, fz) || 1;
      const c = Math.cos(ang), s = Math.sin(ang);
      const dx = (fx / fl) * c + (fz / fl) * s, dz = -(fx / fl) * s + (fz / fl) * c; // rotated about Y
      const dist = Math.min(dNow, 18);
      const end = new V(a.x + dx * dist, 0, a.z + dz * dist);
      end.y = Math.max(a.y - dist * 0.5, Math.min(a.y + dist * 0.5, goal.y));
      let solid = 0;
      for (let i = 0; i < 9; i++) {
        const p = a.clone().lerp(end, (i + 1) / 10);
        if (g.world.sdf(p.x, p.y + 1.2, p.z) < 0) solid++;
      }
      const kind = solid >= 3 ? 'tunnel' : 'bridge';
      const ok = kind === 'tunnel' ? g.tools.doTunnel(a, end) : g.tools.doBridge(a, end);
      bot.actions++;
      bot.kinds[kind] = (bot.kinds[kind] ?? 0) + 1;
      bot.log.push(`${kind} ok=${ok} swing=${ang} d=${dNow.toFixed(1)} echo=${g.economy.echo.toFixed(0)}`);
    },
  });
  // event timeline (performance.now) for the frame windows
  const ev = (window.__ev = []);
  for (const type of ['run:begin', 'beacon:lit', 'beacon:next', 'game:over', 'pilgrim:lost', 'run:checkpoint', 'pilgrim:rescued', 'shade:spawned', 'hush:surge']) {
    g.events.on(type, (p) => ev.push({ t: performance.now(), type, info: p?.index ?? p?.reason ?? p?.victory ?? '' }));
  }
  // stuck time + NaN / fall-through watch, sampled every 0.5 s of game time
  const watch = (window.__watch = { stuckS: 0, nan: 0, below: 0, samples: 0 });
  g.addSystem({
    fixedUpdate(dt) {
      watch.acc = (watch.acc ?? 0) + dt;
      if (watch.acc < 0.5) return;
      watch.acc = 0;
      watch.samples++;
      const al = g.pilgrims.alive();
      if (al.length && al.filter((p) => p.stuck).length * 2 >= al.length) watch.stuckS += 0.5;
      for (const p of al) {
        const q = p.position;
        if (!(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z))) watch.nan++;
        else if (g.world.isEditable(q.x, q.z) && g.world.sdf(q.x, q.y + 1.0, q.z) < -0.5) watch.below++;
      }
    },
  });
};

