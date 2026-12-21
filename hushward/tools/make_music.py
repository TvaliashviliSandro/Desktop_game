#!/usr/bin/env python3
"""Composes and renders Hushward's soundtrack: four original instrumental tracks in a
fantasy / chiptune / funk style. Everything is synthesised here (numpy only, no samples).

  1  Lanterns Up the Ridge  - upbeat Dorian funk, 108 bpm
  2  Pale Steps             - dreamy fantasy, 92 bpm, half-time drums, lots of bells
  3  Shades in the Snow     - tense minor groove, 120 bpm, driving octave bass
  4  Dawn at the Crown      - triumphant major anthem, 100 bpm (played after victory)

Each song has a real structure (intro, verse, B, chorus, bridge/breakdown, final chorus in a
new key, outro), a hand-written motif that returns and is varied, and is mixed to roughly
-16 LUFS. Output: assets/music/NN_name.ogg (Ogg Vorbis q4, 44.1 kHz stereo).

Run:  python3 tools/make_music.py            (all tracks)
      python3 tools/make_music.py 2          (just track 2)
Needs ffmpeg on PATH (or at /usr/bin/ffmpeg) for the Vorbis encode and loudness check.
"""
import os
import re
import subprocess
import sys
import wave

import numpy as np

SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "assets", "music")
FFMPEG = "ffmpeg" if subprocess.call("command -v ffmpeg >/dev/null", shell=True) == 0 else "/usr/bin/ffmpeg"
TARGET_LUFS = -16.0

# ----------------------------------------------------------------------------- DSP helpers


def mtof(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=np.float64) - 69.0) / 12.0)


def fir_lowpass(cutoff, taps=255):
    n = np.arange(taps) - (taps - 1) / 2
    h = np.sinc(2 * cutoff / SR * n) * np.blackman(taps)
    return h / h.sum()


def fir_highpass(cutoff, taps=255):
    h = -fir_lowpass(cutoff, taps)
    h[(taps - 1) // 2] += 1.0
    return h


def fftconv(x, h):
    """Overlap-add FFT convolution of a long 1-D signal with a kernel; output has len(x)."""
    x = np.asarray(x, dtype=np.float64)
    m = len(h)
    block = 1 << 16
    nfft = 1
    while nfft < block + m - 1:
        nfft <<= 1
    H = np.fft.rfft(h, nfft)
    y = np.zeros(len(x) + m - 1)
    for s in range(0, len(x), block):
        seg = x[s:s + block]
        conv = np.fft.irfft(np.fft.rfft(seg, nfft) * H, nfft)[:len(seg) + m - 1]
        y[s:s + len(conv)] += conv
    return y


def filt(x, h):
    """Zero-latency FIR (linear phase, delay compensated)."""
    d = (len(h) - 1) // 2
    if len(x) < 50000:
        return np.convolve(x, h)[d:d + len(x)]
    return fftconv(x, h)[d:d + len(x)]


def polyblep(t, dt):
    y = np.zeros_like(t)
    m = t < dt
    x = t[m] / dt[m]
    y[m] = x + x - x * x - 1.0
    m = t > 1.0 - dt
    x = (t[m] - 1.0) / dt[m]
    y[m] = x * x + x + x + 1.0
    return y


def phase(freq, rng):
    dt = np.broadcast_to(np.asarray(freq, dtype=np.float64) / SR, np.shape(freq)).copy()
    ph = (np.cumsum(dt) + rng.random()) % 1.0
    return ph, dt


def saw(freq, rng):
    ph, dt = phase(freq, rng)
    return 2.0 * ph - 1.0 - polyblep(ph, dt)


def pulse(freq, duty, rng):
    ph, dt = phase(freq, rng)
    x = np.where(ph < duty, 1.0, -1.0)
    x += polyblep(ph, dt) - polyblep((ph - duty) % 1.0, dt)
    return x - (2 * duty - 1)


def adsr(n_on, a, d, s, r, curve=4.0):
    """Envelope for a note held n_on samples, then released over r seconds."""
    na, nd, nr = max(1, int(a * SR)), max(1, int(d * SR)), max(1, int(r * SR))
    t = np.arange(n_on)
    env = np.where(t < na, t / na, s + (1 - s) * np.exp(-curve * (t - na) / nd))
    level = env[-1] if n_on > 0 else 0.0
    rel = level * np.exp(-5.0 * np.arange(nr) / nr) * np.linspace(1, 0, nr) ** 0.3
    return np.concatenate([env, rel])


# ----------------------------------------------------------------------------- harmony

NOTE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
QUAL = {
    "": [0, 4, 7], "m": [0, 3, 7], "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11], "m7": [0, 3, 7, 10],
    "m9": [0, 3, 7, 10, 14], "9": [0, 4, 7, 10, 14], "13": [0, 4, 10, 14, 21], "6": [0, 4, 7, 9],
    "m6": [0, 3, 7, 9], "sus2": [0, 2, 7], "sus4": [0, 5, 7], "7sus4": [0, 5, 7, 10],
    "add9": [0, 4, 7, 14], "dim": [0, 3, 6], "m7b5": [0, 3, 6, 10], "maj9": [0, 4, 7, 11, 14],
}
MODES = {
    "major": [0, 2, 4, 5, 7, 9, 11], "minor": [0, 2, 3, 5, 7, 8, 10], "dorian": [0, 2, 3, 5, 7, 9, 10],
    "lydian": [0, 2, 4, 6, 7, 9, 11],
}


def parse_chord(sym, tr=0):
    m = re.fullmatch(r"([A-G])([#b]?)([^/]*)(?:/([A-G])([#b]?))?", sym)
    root = (NOTE[m.group(1)] + {"#": 1, "b": -1, "": 0}[m.group(2)] + tr) % 12
    ivs = QUAL[m.group(3)]
    bass = root
    if m.group(4):
        bass = (NOTE[m.group(4)] + {"#": 1, "b": -1, "": 0}[m.group(5)] + tr) % 12
    return {"root": root, "ivs": ivs, "pcs": sorted({(root + i) % 12 for i in ivs}), "bass": bass}


def voice_chord(ch, prev, lo=52, hi=74):
    """Pick a close voicing in [lo, hi] that moves least from the previous voicing."""
    pcs = [(ch["root"] + i) % 12 for i in ch["ivs"][:4]]
    best, best_cost = None, 1e9
    for base in range(lo, lo + 12):
        notes = []
        for pc in pcs:
            n = base + ((pc - base) % 12)
            notes.append(n)
        notes = sorted(notes)
        if notes[-1] > hi:
            continue
        cost = 0 if prev is None else sum(min(abs(n - p) for p in prev) for n in notes)
        cost += abs(np.mean(notes) - (lo + hi) / 2) * 0.3
        if cost < best_cost:
            best, best_cost = notes, cost
    return best


# ----------------------------------------------------------------------------- song renderer


class Song:
    def __init__(self, spec):
        self.s = spec
        self.rng = np.random.default_rng(spec["seed"])
        self.bpm = spec["bpm"]
        self.step = 60.0 / self.bpm / 4  # a sixteenth, seconds
        self.bar = self.step * 16
        self.bars = []  # flat list of (section, index_in_section)
        for sec in spec["sections"]:
            for i in range(sec["bars"]):
                self.bars.append((sec, i))
        self.length = len(self.bars) * self.bar + 4.0
        self.N = int(self.length * SR)
        self.stems = {}
        self.scale = MODES[spec["mode"]]

    # -- timing
    def t_of(self, bar, step, swing=True):
        t = bar * self.bar + step * self.step
        if swing and int(step) % 2 == 1 and abs(step - int(step)) < 1e-6:
            t += self.s["swing"] * self.step
        return t

    def stem(self, name):
        if name not in self.stems:
            self.stems[name] = np.zeros((2, self.N))
        return self.stems[name]

    def add(self, name, t, x, pan=0.0, gain=1.0):
        i = int(round(t * SR))
        if i < 0:
            x, i = x[-i:], 0
        if i >= self.N or len(x) == 0:
            return
        x = x[: self.N - i] * gain
        ang = (pan + 1) * np.pi / 4
        st = self.stem(name)
        st[0, i:i + len(x)] += x * np.cos(ang)
        st[1, i:i + len(x)] += x * np.sin(ang)

    def chords_at(self, bar):
        sec, i = self.bars[bar]
        prog = self.s["progs"][sec["prog"]]
        sym = prog[i % len(prog)]
        parts = sym.split("|")
        tr = sec.get("tr", 0)
        return [parse_chord(p, tr) for p in parts]

    def chord_at(self, bar, step):
        chs = self.chords_at(bar)
        return chs[min(len(chs) - 1, int(step * len(chs) / 16))]

    def deg_to_midi(self, d, base):
        return base + 12 * (d // 7) + self.scale[d % 7]

    def nearest_degree(self, pc):
        rel = (pc - self.s["key"]) % 12
        return int(np.argmin([min(abs(rel - s), 12 - abs(rel - s)) for s in self.scale]))

    # -- instruments ----------------------------------------------------------------------
    def inst_lead(self, midi, dur, vel, duty=0.25, bend=False, arp=None, tone=1.0):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.006, 0.18, 0.72, 0.09)
        t = np.arange(len(env)) / SR
        semis = np.full(len(env), float(midi))
        vib = 0.22 * np.sin(2 * np.pi * 5.6 * t) * np.clip((t - 0.16) / 0.25, 0, 1)
        semis += vib
        if bend:
            semis += -1.0 * np.exp(-t / 0.025)
        if arp is not None:  # tracker-style fast arpeggio on long notes
            idx = (t * 50).astype(int) % len(arp)
            semis += np.where(t > 0.05, np.asarray(arp)[idx], 0)
        f = mtof(semis)
        x = pulse(f, duty, self.rng) * 0.8 + 0.2 * tone * pulse(f * 1.0035, 0.5, self.rng)
        return x * env * vel

    def inst_bass(self, midi, dur, vel, ghost=False):
        n_on = max(1, int(dur * SR))
        if ghost:
            env = adsr(n_on, 0.002, 0.03, 0.0, 0.02)
        else:
            env = adsr(n_on, 0.003, 0.22, 0.55, 0.05)
        t = np.arange(len(env)) / SR
        f = mtof(midi) * (1 + 0.04 * np.exp(-t / 0.01))  # slap: tiny pitch snap on attack
        ph, _ = phase(f, self.rng)
        body = np.sin(2 * np.pi * ph) + 0.35 * np.sin(4 * np.pi * ph) + 0.12 * np.sin(6 * np.pi * ph)
        bright_env = np.exp(-t / (0.02 if ghost else 0.06))
        x = body * 0.75 + saw(f, self.rng) * (0.12 + 0.55 * bright_env)
        if ghost:
            x = 0.6 * x + self.rng.standard_normal(len(x)) * 0.3 * np.exp(-t / 0.008)
        else:
            x[: int(0.004 * SR)] += self.rng.standard_normal(int(0.004 * SR)) * 0.4
        return x * env * vel

    def inst_bell(self, midi, vel, ratio=3.5, decay=1.4):
        n = int(decay * 2.2 * SR)
        t = np.arange(n) / SR
        f = mtof(midi)
        idx = 2.2 * np.exp(-t / 0.25)
        x = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * ratio * t))
        x += 0.25 * np.sin(2 * np.pi * f * 2.0 * t) * np.exp(-t / 0.3)
        env = np.exp(-t / decay) * np.minimum(1, t / 0.002)
        return x * env * vel

    def inst_arp(self, midi, dur, vel, duty=0.5):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.002, 0.09, 0.15, 0.04)
        f = mtof(midi) * np.ones(len(env))
        return pulse(f, duty, self.rng) * env * vel

    def inst_pad_voice(self, midi, dur, detune):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.35, 0.8, 0.85, 0.7, curve=2.0)
        f = mtof(midi) * 2 ** (detune / 1200) * np.ones(len(env))
        return saw(f, self.rng) * env

    # -- drums (rendered once, then stamped) -------------------------------------------------
    def drum_kit(self):
        rng = np.random.default_rng(99)
        kit = {}
        t = np.arange(int(0.45 * SR)) / SR
        f = 46 + 120 * np.exp(-t / 0.028)
        k = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.16)
        k[:90] += rng.standard_normal(90) * np.linspace(0.5, 0, 90)
        kit["kick"] = np.tanh(1.6 * k) * 0.95
        t = np.arange(int(0.3 * SR)) / SR
        tone = (np.sin(2 * np.pi * 185 * t) + 0.5 * np.sin(2 * np.pi * 330 * t)) * np.exp(-t / 0.05)
        nz = filt(rng.standard_normal(len(t)), fir_highpass(1200)) * np.exp(-t / 0.11)
        kit["snare"] = 0.45 * tone + 0.75 * nz
        metal = sum(np.sign(np.sin(2 * np.pi * fr * np.arange(int(0.6 * SR)) / SR))
                    for fr in (205.3, 304.4, 369.6, 522.7, 540.0, 800.0)) / 6
        metal = filt(metal + 0.6 * rng.standard_normal(len(metal)), fir_highpass(7000))
        t = np.arange(len(metal)) / SR
        kit["hat"] = (metal * np.exp(-t / 0.022))[: int(0.12 * SR)]
        kit["ohat"] = metal * np.exp(-t / 0.2)
        t = np.arange(int(2.0 * SR)) / SR
        cr = filt(rng.standard_normal(len(t)) + np.resize(metal, len(t)), fir_highpass(4500))
        kit["crash"] = cr * np.exp(-t / 0.7) * 0.6
        t = np.arange(int(0.35 * SR)) / SR
        f = 110 * (1 + 0.5 * np.exp(-t / 0.03))
        kit["tom"] = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.15)
        return kit

    # -- composition ------------------------------------------------------------------------
    def render(self):
        s = self.s
        kit = self.drum_kit()
        prev_voicing = None
        lead_base = s["lead_base"]
        nbars = len(self.bars)
        for b in range(nbars):
            sec, i = self.bars[b]
            last_in_sec = i == sec["bars"] - 1
            next_sec = self.bars[b + 1][0] if b + 1 < nbars else None
            chs = self.chords_at(b)
            tr = sec.get("tr", 0)
            fade = sec.get("fade", None)  # outro fade multiplier
            g = 1.0 if fade is None else max(0.15, 1.0 - i / sec["bars"])
            first_of_song_end = b == nbars - 1

            # pads (each chord, 3 detuned saws per note spread across the stereo field)
            if sec.get("pad", True):
                for ci, ch in enumerate(chs):
                    dur = self.bar / len(chs)
                    v = voice_chord(ch, prev_voicing)
                    prev_voicing = v
                    hold = dur * (2.5 if first_of_song_end else 1.0)
                    for n in v:
                        for det, pan in ((-9, -0.6), (0, 0.0), (8, 0.6)):
                            self.add("pad", self.t_of(b, ci * 16 / len(chs), False),
                                     self.inst_pad_voice(n, hold, det), pan, 0.05 * g * sec.get("padg", 1.0))

            # bass
            pat = sec.get("bass")
            if pat:
                pstr = s["bass_pats"][pat]
                if last_in_sec and pat + "_end" in s["bass_pats"]:
                    pstr = s["bass_pats"][pat + "_end"]
                if first_of_song_end:
                    pstr = "R---------------"
                for st, c in enumerate(pstr):
                    if c in ".-":
                        continue
                    ln = 1
                    while st + ln < 16 and pstr[st + ln] == "-":
                        ln += 1
                    ch = self.chord_at(b, st)
                    root = 28 + ((ch["bass"] - 4) % 12)  # E1..D#2
                    if root < 31:
                        root += 12
                    ghost = c == "g"
                    if c in "Rrg":
                        m = root
                    elif c in "Ox":
                        m = root + 12
                    elif c == "5":
                        m = root + 7
                    elif c == "7":
                        m = root + (ch["ivs"][3] if len(ch["ivs"]) > 3 and ch["ivs"][3] < 12 else 10)
                    elif c == "3":
                        m = root + ch["ivs"][1]
                    elif c == "a":  # chromatic approach to the next bar's bass note
                        nb = self.chords_at(b + 1)[0] if b + 1 < nbars else ch
                        nr = 28 + ((nb["bass"] - 4) % 12)
                        nr = nr + 12 if nr < 31 else nr
                        m = nr - 1 if self.rng.random() < 0.7 else nr + 1
                    else:
                        continue
                    vel = {"R": 1.0, "O": 0.85, "x": 0.95, "5": 0.75, "7": 0.75, "3": 0.7, "a": 0.7, "r": 0.6, "g": 0.35}[c]
                    vel *= 0.92 + 0.16 * self.rng.random()
                    dur = ln * self.step * (0.92 if c not in "rx" else 0.55)
                    if first_of_song_end:
                        dur = self.bar * 1.5
                    self.add("bass", self.t_of(b, st) + self.rng.normal(0, 0.002),
                             self.inst_bass(m, dur, vel * g, ghost), 0.0, 0.56)

            # drums
            style = sec.get("drums")
            if style and not first_of_song_end:
                pats = s["drum_pats"][style]
                fill = last_in_sec and sec.get("fill", True) and next_sec is not None
                for st in range(16):
                    t = self.t_of(b, st) + self.rng.normal(0, 0.0015)
                    kc = pats["K"][st]
                    sc = pats["S"][st]
                    hc = pats["H"][st]
                    if fill and st >= 8:
                        kc = "K" if st == 8 else "."
                        sc = "SgSgSSSS"[st - 8]
                        hc = "." if st > 11 else hc
                        if st in (12, 14) and style != "light":
                            self.add("drums", t, kit["tom"] * (0.5 + 0.05 * st), -0.3 + 0.1 * (st - 12), 1.0)
                    if kc in "Kk":
                        self.add("kick", t, kit["kick"], 0.0, (1.0 if kc == "K" else 0.6) * g)
                    if sc in "Sg":
                        v = 1.0 if sc == "S" else 0.22
                        if fill and st >= 8:
                            v *= 0.55 + 0.06 * (st - 8)
                        self.add("snare", t, kit["snare"], 0.08, v * 0.55 * g * (0.9 + 0.2 * self.rng.random()))
                    if hc in "xco":
                        v = {"x": 0.7, "c": 0.4, "o": 0.6}[hc] * (0.85 + 0.3 * self.rng.random())
                        self.add("hats", t, kit["ohat" if hc == "o" else "hat"], 0.35, v * 0.32 * g)
                if i == 0 and sec.get("crash", True):
                    self.add("hats", self.t_of(b, 0), kit["crash"], -0.35, 0.5 * g)
            if sec.get("riser") and i >= sec["bars"] - 2:
                n = int(self.bar * 2 * SR) if i == sec["bars"] - 2 else 0
                if n:
                    nz = filt(self.rng.standard_normal(n), fir_highpass(2500)) * np.linspace(0, 1, n) ** 2
                    self.add("drums", self.t_of(b, 0, False), nz, 0.0, 0.18)
                    for st in range(32):  # snare roll building up
                        self.add("snare", self.t_of(b, st, False), kit["snare"], 0.0, 0.08 + 0.5 * (st / 32) ** 2)

            # arpeggio (chip style 16ths over chord tones)
            if sec.get("arp"):
                order = s.get("arp_order", [0, 1, 2, 3, 2, 1, 0, 2])
                for st in range(16):
                    ch = self.chord_at(b, st)
                    tones = sorted(set(72 + ((ch["root"] + iv - 0) % 12) for iv in ch["ivs"][:4]))
                    tones = tones + [tones[0] + 12]
                    m = tones[order[(b * 16 + st) % len(order)] % len(tones)]
                    self.add("arp", self.t_of(b, st), self.inst_arp(m, self.step * 0.7, 0.9, s.get("arp_duty", 0.5)),
                             0.45 if st % 2 else -0.45, 0.17 * g * sec.get("arpg", 1.0))

            # bells: counter-melody or the motif itself (fantasy colour)
            bell = sec.get("bell")
            if bell:
                if bell == "counter":
                    for k, st in enumerate(s.get("bell_steps", [0, 6, 10])):
                        ch = self.chord_at(b, st)
                        tones = sorted(84 + ((ch["root"] + iv) % 12) for iv in ch["ivs"][:4])
                        m = tones[(k + b) % len(tones)] - 12 * (k == 2)
                        self.add("bell", self.t_of(b, st), self.inst_bell(m, 1.0), 0.5 - 0.3 * k, 0.12 * g)
                else:
                    self.melody(b, sec, bell, "bell", base=lead_base + 12, gain=0.15 * g)
            if first_of_song_end:
                for k, n in enumerate(voice_chord(chs[0], None, 72, 90)):
                    self.add("bell", self.t_of(b, k * 2, False), self.inst_bell(n, 1.0, decay=2.2), -0.4 + 0.3 * k, 0.11)

            # lead
            plan = sec.get("lead")
            if plan:
                self.melody(b, sec, plan, "lead", base=lead_base + 12 * sec.get("oct", 0), gain=0.36 * g)

        self.mix()

    def melody(self, b, sec, plan, inst, base, gain):
        s = self.s
        i = self.bars[b][1]
        mid = plan[i % len(plan)]
        if mid is None:
            return
        motif = s["motifs"][mid]
        follow = mid.startswith("~")
        var = sec.get("var", 0)
        tr = sec.get("tr", 0)
        shift = 0
        if follow:
            rd = self.nearest_degree((self.chords_at(b)[0]["root"] - tr) % 12)
            shift = ((rd + 3) % 7) - 3
        for k, (st, ln, d) in enumerate(motif):
            ch = self.chord_at(b, st)
            m = self.deg_to_midi(d + shift, base) + tr
            pc = m % 12
            if pc not in ch["pcs"]:
                dist = [((c - pc + 6) % 12) - 6 for c in ch["pcs"]]
                best = min(dist, key=lambda x: (abs(x), -x))
                if ln >= 3 or st % 4 == 0 or abs(best) == 1:
                    m += best
            dur = ln * self.step * 0.9
            t = self.t_of(b, st) + self.rng.normal(0, 0.002)
            vel = (1.0 if st % 4 == 0 else 0.85) * (0.93 + 0.1 * self.rng.random())
            if inst == "bell":
                self.add("bell", t, self.inst_bell(m, vel), 0.3, gain)
                continue
            arp = None
            if var >= 2 and ln >= 6:
                # arpeggiate up through the chord from the melody note
                ups = sorted(((c - pc) % 12) for c in ch["pcs"])
                arp = [0] + [u for u in ups if u > 0][:2]
            x = self.inst_lead(m, dur, vel, s.get("lead_duty", 0.25), bend=(var >= 1 and ln >= 4), arp=arp)
            self.add("lead", t, x, -0.1, gain)
            if var >= 1:  # octave-down doubling on a wider pulse
                x2 = self.inst_lead(m - 12, dur, vel, 0.5, tone=0.0)
                self.add("lead2", t, x2, 0.3, gain * 0.55)

    # -- mixing -------------------------------------------------------------------------------
    def mix(self):
        s = self.s
        rng = np.random.default_rng(5)
        st = self.stems
        if "pad" in st:
            h = fir_lowpass(s.get("pad_cut", 1800))
            st["pad"] = np.stack([filt(st["pad"][c], h) for c in range(2)])
        for name in ("lead", "lead2", "arp"):
            if name in st:  # tame the pulse fizz a little (chip, not harsh)
                h = fir_lowpass(7500 if name == "lead" else 5000, 101)
                st[name] = np.stack([filt(st[name][c], h) for c in range(2)])
        if "bass" in st:
            h = fir_lowpass(3500, 101)
            st["bass"] = np.stack([filt(st["bass"][c], h) for c in range(2)])
        levels = {"kick": 0.42, "snare": 0.85, "hats": 0.9, "drums": 0.9, "bass": 1.0, "pad": 1.0,
                  "lead": 1.0, "lead2": 1.0, "arp": 1.0, "bell": 1.0}
        levels.update(s.get("levels", {}))
        sends_rev = {"snare": 0.25, "hats": 0.1, "drums": 0.2, "pad": 0.35, "lead": 0.3, "lead2": 0.2,
                     "arp": 0.3, "bell": 0.55}
        sends_dly = {"lead": 0.35, "bell": 0.3, "arp": 0.2}
        dry = np.zeros((2, self.N))
        rev_in = np.zeros((2, self.N))
        dly_in = np.zeros((2, self.N))
        for name, x in st.items():
            x = x * levels.get(name, 1.0)
            dry += x
            rev_in += x * sends_rev.get(name, 0.0)
            dly_in += x * sends_dly.get(name, 0.0)
        # ping-pong delay, dotted eighth
        d = int(self.step * 3 * SR)
        dly = np.zeros((2, self.N))
        mono = dly_in.mean(axis=0)
        mono = filt(mono, fir_lowpass(4000, 101))
        for k, gk in enumerate((0.42, 0.26, 0.15, 0.08)):
            off = d * (k + 1)
            dly[k % 2, off:] += mono[: self.N - off] * gk
        rev_in += dly * 0.3
        # reverb: decaying filtered noise impulse response, different per channel
        rt = s.get("rev_time", 1.8)
        n = int(rt * SR)
        t = np.arange(n) / SR
        wet = np.zeros((2, self.N))
        for c in range(2):
            ir = rng.standard_normal(n) * np.exp(-6.9 * t / rt)
            ir = filt(ir, fir_lowpass(5500, 101))
            ir = np.concatenate([np.zeros(int(0.022 * SR)), ir])
            ir /= np.sqrt(np.sum(ir ** 2))
            wet[c] = fftconv(rev_in[c], ir)[: self.N]
        out = dry + dly * s.get("dly_gain", 0.5) + wet * s.get("rev_gain", 0.5)
        out -= out.mean(axis=1, keepdims=True)
        # trim to the end of the music + reverb tail, fade edges
        env = np.abs(out).max(axis=0)
        last = np.nonzero(env > 1e-3 * env.max())[0][-1]
        out = out[:, : min(self.N, last + int(0.3 * SR))]
        fi = int(0.02 * SR)
        out[:, :fi] *= np.linspace(0, 1, fi)
        fo = int(2.5 * SR)
        out[:, -fo:] *= np.linspace(1, 0, fo) ** 2
        self.out = out


def soft_clip(x, knee=0.75):
    a = np.abs(x)
    over = a > knee
    y = x.copy()
    y[over] = np.sign(x[over]) * (knee + (1 - knee) * np.tanh((a[over] - knee) / (1 - knee)))
    return y


def write_wav(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2").T.copy()
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def measure_lufs(path):
    r = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", path, "-af", "ebur128", "-f", "null", "-"],
                       capture_output=True, text=True)
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", r.stderr)
    return float(m[-1]) if m else None


def master(out, wav_path):
    # RMS normalise first, then correct against a real EBU R128 measurement, soft-clip peaks
    rms = np.sqrt(np.mean(out ** 2))
    x = out * (10 ** (-18.5 / 20) / rms)
    for _ in range(3):
        y = soft_clip(x)
        write_wav(wav_path, y)
        lufs = measure_lufs(wav_path)
        if lufs is None or abs(lufs - TARGET_LUFS) < 0.3:
            break
        x = x * 10 ** ((TARGET_LUFS - lufs) / 20)
    peak = np.abs(y).max()
    if peak > 0.98:
        y = y * 0.98 / peak
        write_wav(wav_path, y)
    return lufs, peak


# ----------------------------------------------------------------------------- the songs

# Motif notes are (start sixteenth, length in sixteenths, scale degree; 0 = tonic, 7 = octave).
# A motif id starting with "~" follows the harmony: it is moved along the scale to each chord.

SONGS = [
    dict(
        file="01_lanterns_up_the_ridge", title="Lanterns Up the Ridge", seed=11, bpm=108, swing=0.17,
        key=4, mode="dorian", lead_base=64, lead_duty=0.25, rev_time=1.5, rev_gain=0.45,
        progs={
            "vamp": ["Em9", "A13", "Em9", "A13"],
            "pre": ["Cmaj7", "D6", "Bm7", "A7sus4|A7"],
            "chorus": ["Em7", "Cmaj7", "Am7|D", "Gmaj7|B7"],
            "bridge": ["Am7", "D9", "Gmaj7", "Cmaj7", "F#m7b5", "B7", "Em7", "Em7"],
            "brk": ["Cmaj7", "Cmaj7", "B7", "B7"],
        },
        motifs={
            "~v": [(0, 2, 4), (3, 1, 4), (4, 2, 6), (6, 1, 7), (8, 2, 6), (10, 1, 4), (11, 3, 3), (14, 2, 4)],
            "~v2": [(0, 2, 7), (3, 1, 7), (4, 2, 6), (6, 2, 4), (8, 1, 3), (9, 1, 4), (10, 6, 2)],
            "vc": [(0, 2, 6), (2, 2, 7), (4, 4, 9), (8, 2, 7), (10, 2, 6), (12, 4, 7)],
            "~b": [(0, 6, 4), (6, 2, 5), (8, 6, 6), (14, 2, 7)],
            "bc": [(0, 4, 8), (4, 4, 7), (8, 8, 6)],
            "c1": [(0, 3, 7), (3, 3, 7), (6, 2, 6), (8, 4, 9), (12, 2, 8), (14, 2, 7)],
            "c2": [(0, 2, 6), (2, 2, 7), (4, 6, 4), (10, 2, 5), (12, 4, 6)],
            "c3": [(0, 3, 7), (3, 3, 7), (6, 2, 6), (8, 2, 9), (10, 2, 10), (12, 4, 11)],
            "c4": [(0, 4, 9), (4, 2, 8), (6, 2, 7), (8, 4, 8), (12, 4, 6)],
            "~br": [(0, 4, 2), (4, 2, 3), (6, 2, 4), (8, 8, 6)],
        },
        bass_pats={
            "funk": "R--gO.rg.R-g5O7a", "funk_end": "R--gO.rgRgOgx.xa",
            "funk2": "R-.R..O.gR.5.7Oa", "half": "R-------.....5-a", "intro": "R-------R-----a.",
        },
        drum_pats={
            "funk": dict(K="K..k..K...K..k..", S="....S..g.g..S..g", H="xcxcxcxoxcxcxcxo"),
            "light": dict(K="K.......K.......", S="................", H="..x...x...x...x."),
            "half": dict(K="K.........k.....", S="........S.......", H="x.c.x.c.x.c.x.oc"),
        },
        sections=[
            dict(name="intro", bars=4, prog="chorus", bell="c1 c2 c3 c4", pad=True, crash=False),
            dict(name="intro2", bars=4, prog="vamp", bell="counter", bass="intro", drums="light", arp=True, arpg=0.6),
            dict(name="verse", bars=16, prog="vamp", bass="funk", drums="funk", lead=["~v", "~v", "~v2", "vc"]),
            dict(name="B", bars=8, prog="pre", bass="funk2", drums="funk", lead=["~b", "~b", "~b", "bc"], arp=True, bell="counter"),
            dict(name="chorus", bars=8, prog="chorus", bass="funk", drums="funk", lead=["c1", "c2", "c3", "c4"], arp=True, var=1),
            dict(name="verse2", bars=8, prog="vamp", bass="funk", drums="funk", lead=["~v", "~v", "~v2", "vc"], var=1),
            dict(name="B2", bars=8, prog="pre", bass="funk2", drums="funk", lead=["~b", "~b", "~b", "bc"], arp=True, bell="counter"),
            dict(name="chorus2", bars=8, prog="chorus", bass="funk", drums="funk", lead=["c1", "c2", "c3", "c4"], arp=True, var=1),
            dict(name="bridge", bars=8, prog="bridge", bass="funk2", drums="half", lead=["~br"], bell="counter", var=1),
            dict(name="breakdown", bars=4, prog="brk", bass="half", pad=True, bell="c1 c2 c3 c4", riser=True),
            dict(name="final", bars=16, prog="chorus", tr=2, bass="funk", drums="funk", lead=["c1", "c2", "c3", "c4"], arp=True, var=2, oct=0),
            dict(name="outro", bars=6, prog="vamp", tr=2, bass="intro", drums="light", bell="~v ~v ~v2 vc", fade=True, arp=True, arpg=0.5),
        ],
    ),
    dict(
        file="02_pale_steps", title="Pale Steps", seed=22, bpm=92, swing=0.22,
        key=2, mode="major", lead_base=62, lead_duty=0.5, rev_time=2.6, rev_gain=0.7, dly_gain=0.7, pad_cut=1400,
        bell_steps=[0, 4, 10],
        arp_order=[0, 2, 1, 3, 2, 4, 3, 1],
        levels={"bell": 1.3, "pad": 1.25, "kick": 0.8},
        progs={
            "verse": ["Dmaj7", "Bm7", "Gmaj7", "A7sus4|A7"],
            "B": ["Em7", "A7", "Dmaj7", "Bm7", "Em7", "A7", "F#m7", "B7"],
            "chorus": ["Gmaj7", "A6", "F#m7", "Bm7", "Gmaj7", "A6", "Dmaj7", "D7"],
            "bridge": ["Bbmaj7", "C", "Am7", "Dm7", "Gm7", "C7", "Fmaj7", "A7"],
            "brk": ["Gmaj7", "Gmaj7", "A7sus4", "A7"],
        },
        motifs={
            "~v": [(0, 6, 4), (6, 2, 2), (8, 4, 1), (12, 4, 2)],
            "~v2": [(0, 3, 4), (3, 3, 5), (6, 2, 4), (8, 8, 7)],
            "vc": [(0, 4, 6), (4, 4, 4), (8, 8, 5)],
            "~b": [(0, 2, 2), (2, 2, 4), (4, 2, 6), (6, 10, 8)],
            "bc": [(0, 6, 8), (6, 2, 7), (8, 8, 6)],
            "c1": [(0, 4, 11), (4, 2, 9), (6, 2, 7), (8, 8, 9)],
            "c2": [(0, 4, 8), (4, 4, 7), (8, 4, 6), (12, 4, 7)],
            "c3": [(0, 4, 11), (4, 2, 9), (6, 2, 7), (8, 4, 9), (12, 4, 11)],
            "c4": [(0, 6, 12), (6, 2, 11), (8, 8, 9)],
            "c5": [(0, 4, 8), (4, 4, 9), (8, 4, 11), (12, 4, 9)],
            "c6": [(0, 8, 7), (8, 8, 7)],
            "~br": [(0, 4, 4), (4, 4, 2), (8, 8, 4)],
            "i1": [(0, 2, 7), (2, 2, 9), (4, 2, 11), (6, 2, 14), (8, 8, 11)],
        },
        bass_pats={
            "dream": "R-------5-----O-", "dream2": "R-----R-5---7-a-", "dream_end": "R-----R-5--O-7a-",
            "walk": "R---g-3-5-g-7-a-",
        },
        drum_pats={
            "half": dict(K="K.........k.....", S="........S......g", H="x.c.x.c.x.c.x.oc"),
            "half2": dict(K="K......k..k.....", S="....g...S..g...g", H="xcxcxcxoxcxcxcxc"),
            "light": dict(K="K...............", S="................", H="....x.......x..."),
        },
        sections=[
            dict(name="intro", bars=8, prog="verse", bell="~v ~v ~v2 vc", pad=True, crash=False),
            dict(name="verse", bars=8, prog="verse", bass="dream", drums="light", lead=["~v", "~v", "~v2", "vc"], bell="counter"),
            dict(name="verse2", bars=8, prog="verse", bass="dream2", drums="half", lead=["~v", "~v", "~v2", "vc"], var=1, arp=True, arpg=0.5),
            dict(name="B", bars=8, prog="B", bass="walk", drums="half", lead=["~b", "~b", "~b", "bc"], bell="counter"),
            dict(name="chorus", bars=8, prog="chorus", bass="dream2", drums="half2", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=1),
            dict(name="interlude", bars=4, prog="verse", bass="dream", drums="light", bell="i1 c6 i1 c6"),
            dict(name="verse3", bars=8, prog="verse", bass="dream2", drums="half", lead=["~v", "~v", "~v2", "vc"], var=1, bell="counter"),
            dict(name="chorus2", bars=8, prog="chorus", bass="dream2", drums="half2", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=1),
            dict(name="bridge", bars=8, prog="bridge", bass="walk", drums="half", lead=["~br"], bell="counter", arp=True, arpg=0.6),
            dict(name="breakdown", bars=4, prog="brk", bell="i1 c6 i1 c6", riser=True),
            dict(name="final", bars=8, prog="chorus", tr=1, bass="dream2", drums="half2", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=2, bell="counter"),
            dict(name="outro", bars=6, prog="verse", tr=1, bass="dream", bell="~v ~v ~v2 vc", fade=True),
        ],
    ),
    dict(
        file="03_shades_in_the_snow", title="Shades in the Snow", seed=33, bpm=120, swing=0.06,
        key=9, mode="minor", lead_base=69, lead_duty=0.125, rev_time=1.4, rev_gain=0.4, pad_cut=2200,
        arp_order=[0, 1, 2, 3, 0, 2, 1, 3],
        arp_duty=0.25,
        progs={
            "verse": ["Am7", "Am7|G", "Dm7", "E7"],
            "B": ["Fmaj7", "G", "Em7", "Am7", "Dm7", "G", "Fmaj7", "E7"],
            "chorus": ["Am", "F", "C", "G"],
            "bridge": ["Bbmaj7", "Bbmaj7", "Am7", "Am7", "Bbmaj7", "C", "Dm7", "E7"],
            "build": ["F", "F", "E7", "E7"],
        },
        motifs={
            "~v": [(0, 1, 7), (2, 1, 7), (3, 1, 9), (4, 2, 7), (8, 1, 4), (10, 1, 5), (11, 3, 6), (14, 2, 7)],
            "~v2": [(0, 1, 7), (2, 1, 7), (3, 1, 9), (4, 2, 10), (6, 2, 9), (8, 4, 7), (12, 2, 6), (14, 2, 4)],
            "vc": [(0, 2, 4), (2, 2, 6), (4, 2, 4), (6, 2, 3), (8, 8, 4)],
            "~b": [(0, 3, 2), (3, 3, 4), (6, 2, 7), (8, 6, 6), (14, 2, 4)],
            "bc": [(0, 4, 4), (4, 4, 6), (8, 8, 4)],
            "c1": [(0, 2, 7), (2, 2, 9), (4, 4, 11), (8, 2, 10), (10, 2, 9), (12, 4, 7)],
            "c2": [(0, 2, 7), (2, 2, 8), (4, 4, 10), (8, 4, 9), (12, 4, 7)],
            "c3": [(0, 2, 9), (2, 2, 11), (4, 4, 14), (8, 2, 13), (10, 2, 11), (12, 4, 9)],
            "c4": [(0, 3, 8), (3, 3, 9), (6, 2, 11), (8, 8, 11)],
            "~br": [(0, 8, 7), (8, 4, 6), (12, 4, 4)],
        },
        bass_pats={
            "drive": "RrOrRrOr5r5O7rOa", "drive_end": "RrOrRrOrxgxgxgxa",
            "verse": "R-gOR-gO5-gO7-Oa", "half": "R-------R-------", "intro": "R-.R-.R-.R-.R-.a",
        },
        drum_pats={
            "drive": dict(K="K...K...K...K..k", S="....S..g.g..S.g.", H="cxcxcxcxcxcxcxco"),
            "verse": dict(K="K..k..K...K.....", S="....S..g.g..S..g", H="xcxcxcxcxcxcxcxo"),
            "light": dict(K="K...K...K...K...", S="................", H="..x...x...x...x."),
        },
        sections=[
            dict(name="intro", bars=4, prog="verse", arp=True, crash=False, padg=0.8),
            dict(name="intro2", bars=4, prog="verse", arp=True, drums="light", bass="intro", bell="counter"),
            dict(name="verse", bars=16, prog="verse", bass="verse", drums="verse", lead=["~v", "~v", "~v2", "vc"], arp=True, arpg=0.6),
            dict(name="B", bars=8, prog="B", bass="drive", drums="verse", lead=["~b", "~b", "~b", "bc"], bell="counter"),
            dict(name="chorus", bars=8, prog="chorus", bass="drive", drums="drive", lead=["c1", "c2", "c3", "c4"], arp=True, var=1),
            dict(name="verse2", bars=8, prog="verse", bass="verse", drums="verse", lead=["~v", "~v", "~v2", "vc"], arp=True, var=1),
            dict(name="B2", bars=8, prog="B", bass="drive", drums="verse", lead=["~b", "~b", "~b", "bc"], bell="counter"),
            dict(name="chorus2", bars=8, prog="chorus", bass="drive", drums="drive", lead=["c1", "c2", "c3", "c4"], arp=True, var=1),
            dict(name="drop", bars=4, prog="bridge", bass="half", bell="c1 c2 c3 c4", padg=1.3),
            dict(name="bridge", bars=4, prog="bridge", bass="drive", drums="verse", lead=["~br"], arp=True, var=1),
            dict(name="build", bars=4, prog="build", bass="intro", arp=True, riser=True),
            dict(name="final", bars=16, prog="chorus", tr=2, bass="drive", drums="drive", lead=["c1", "c2", "c3", "c4"], arp=True, var=2),
            dict(name="outro", bars=8, prog="verse", tr=2, bass="verse", drums="light", arp=True, bell="~v ~v ~v2 vc", fade=True),
        ],
    ),
    dict(
        file="04_dawn_at_the_crown", title="Dawn at the Crown", seed=44, bpm=100, swing=0.05,
        key=0, mode="major", lead_base=60, lead_duty=0.25, rev_time=2.2, rev_gain=0.55, pad_cut=2000,
        bell_steps=[0, 8, 12],
        progs={
            "verse": ["C", "G/B", "Am7", "Fmaj7"],
            "B": ["Dm7", "Em7", "Fmaj7", "G7sus4|G7"],
            "chorus": ["Fmaj7", "G", "Em7", "Am7", "Dm7", "G7", "C", "C7"],
            "bridge": ["Abmaj7", "Bb", "Cm7", "Cm7", "Abmaj7", "Bb", "Gsus4", "G7"],
            "brk": ["Fmaj7", "Fmaj7", "G7sus4", "G7"],
        },
        motifs={
            "~v": [(0, 2, 4), (2, 2, 4), (4, 4, 7), (8, 2, 6), (10, 2, 4), (12, 4, 2)],
            "~v2": [(0, 2, 4), (2, 2, 4), (4, 4, 7), (8, 2, 9), (10, 2, 8), (12, 4, 7)],
            "vc": [(0, 4, 5), (4, 4, 4), (8, 6, 3), (14, 2, 4)],
            "~b": [(0, 4, 2), (4, 4, 4), (8, 4, 6), (12, 4, 7)],
            "bc": [(0, 6, 8), (6, 2, 7), (8, 4, 8), (12, 4, 9)],
            "c1": [(0, 3, 7), (3, 1, 8), (4, 4, 9), (8, 4, 12), (12, 4, 11)],
            "c2": [(0, 4, 11), (4, 2, 9), (6, 2, 8), (8, 8, 9)],
            "c3": [(0, 3, 9), (3, 1, 8), (4, 4, 7), (8, 4, 9), (12, 4, 11)],
            "c4": [(0, 6, 12), (6, 2, 11), (8, 4, 9), (12, 4, 7)],
            "c5": [(0, 3, 8), (3, 1, 9), (4, 4, 10), (8, 4, 11), (12, 4, 13)],
            "c6": [(0, 4, 14), (4, 4, 12), (8, 8, 14)],
            "~br": [(0, 6, 4), (6, 2, 5), (8, 8, 7)],
            "fan": [(0, 2, 7), (2, 1, 7), (3, 1, 7), (4, 4, 11), (8, 2, 9), (10, 2, 11), (12, 4, 14)],
        },
        bass_pats={
            "march": "R---.rO-R---5-7-", "march_end": "R---.rO-RgRgx-xa",
            "drive": "R-rOR-rO5-r5O-7a", "half": "R-------R-------", "intro": "R---------------",
        },
        drum_pats={
            "march": dict(K="K..kK...K..kK...", S="....S.......S.gg", H="x.x.x.x.x.x.x.o."),
            "big": dict(K="K..kK..kK..kK..k", S="....S..g....S.gS", H="xcxcxcxoxcxcxcxo"),
            "light": dict(K="K.......K.......", S="................", H="x...x...x...x..."),
        },
        sections=[
            dict(name="intro", bars=4, prog="verse", bell="fan c6 fan c4", crash=False),
            dict(name="intro2", bars=4, prog="verse", bell="counter", bass="intro", drums="light", lead=["fan", None, "fan", None]),
            dict(name="verse", bars=8, prog="verse", bass="march", drums="march", lead=["~v", "~v", "~v2", "vc"]),
            dict(name="B", bars=8, prog="B", bass="drive", drums="march", lead=["~b", "~b", "~b", "bc"], bell="counter", arp=True),
            dict(name="chorus", bars=8, prog="chorus", bass="drive", drums="big", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=1),
            dict(name="verse2", bars=8, prog="verse", bass="march", drums="march", lead=["~v", "~v", "~v2", "vc"], var=1, bell="counter"),
            dict(name="B2", bars=8, prog="B", bass="drive", drums="march", lead=["~b", "~b", "~b", "bc"], bell="counter", arp=True),
            dict(name="chorus2", bars=8, prog="chorus", bass="drive", drums="big", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=1),
            dict(name="bridge", bars=8, prog="bridge", bass="march", drums="march", lead=["~br"], bell="counter", var=1),
            dict(name="breakdown", bars=4, prog="brk", bell="fan c6 fan c4", riser=True),
            dict(name="final", bars=16, prog="chorus", tr=2, bass="drive", drums="big", lead=["c1", "c2", "c3", "c4", "c1", "c2", "c5", "c6"], arp=True, var=2, bell="counter"),
            dict(name="outro", bars=6, prog="verse", tr=2, bass="intro", drums="light", bell="fan c6 fan c4", fade=True),
        ],
    ),
]


def main():
    os.makedirs(OUT, exist_ok=True)
    pick = [int(a) for a in sys.argv[1:]] or list(range(1, len(SONGS) + 1))
    for n in pick:
        spec = SONGS[n - 1]
        for sec in spec["sections"]:  # "a b c" strings are motif plans too
            for key in ("bell", "lead"):
                if isinstance(sec.get(key), str) and sec[key] != "counter":
                    sec[key] = sec[key].split()
        song = Song(spec)
        song.render()
        wav = os.path.join(OUT, spec["file"] + ".wav")
        lufs, peak = master(song.out, wav)
        ogg = os.path.join(OUT, spec["file"] + ".ogg")
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", wav, "-c:a", "libvorbis", "-q:a", "4",
                        "-metadata", "title=" + spec["title"], "-metadata", "artist=Hushward", ogg], check=True)
        os.remove(wav)
        print("%-26s %5.1f s  %.1f LUFS  peak %.2f  %.1f MB" % (
            spec["title"], song.out.shape[1] / SR, lufs or 0, peak, os.path.getsize(ogg) / 1e6))


if __name__ == "__main__":
    main()
