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

Tracks 5-8 are a calm fantasy set and 9-17 a tavern-like, mystical set (see the notes above
FantasySong and _mistfall_jig below).

Run:  python3 tools/make_music.py            (all tracks)
      python3 tools/make_music.py 2          (just track 2)
      python3 tools/make_music.py --set tavern   (original | fantasy | tavern)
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


# ============================================================================= fantasy set
# Tracks 5-8: four calm fantasy / RPG-score pieces. They use their own small orchestra (no chip
# leads, no drum kit) and an explicit, hand-written score: themes are absolute notes, sections
# say which instrument plays which theme over which chord progression.
#
#   5  The Lantern Road           - D Dorian, 6/8 at 63 (dotted quarter), harp + flute
#   6  Hollow of the Old Spells   - E Phrygian, 66 bpm, choir + celesta + low drone, sparse
#   7  Procession to the Peaks    - Bb Lydian/Mixolydian, 72 bpm, soft horns, strings, distant frame drum
#   8  Embers Under Snow          - A minor, 64 bpm, lute and cello duet, strings join later
#
# Instruments: Karplus-Strong harp and (double-course) lute, flute / ocarina with breath noise and
# delayed vibrato, additive horns, detuned-saw string section through a soft filter with slow
# attack, formant-filtered "aah"/"ooh" choir, celesta and glockenspiel, cello, a low drone, frame
# drum and shaker, and a big hall reverb.

def eq_curve(points, taps=1025):
    """Linear-phase FIR from a piecewise-linear dB curve over log frequency [(hz, db), ...]."""
    fs = np.log10([p[0] for p in points])
    dbs = [p[1] for p in points]
    return fir_from(lambda f: 10 ** (np.interp(np.log10(np.maximum(f, 10.0)), fs, dbs) / 20), taps)


def fir_from(mag, taps=1025, nfft=16384):
    f = np.fft.rfftfreq(nfft, 1.0 / SR)
    h = np.fft.irfft(mag(f), nfft)
    h = np.concatenate([h[-(taps // 2):], h[:taps // 2 + 1]]) * np.blackman(taps)
    return h


VOWELS = {  # (centre Hz, bandwidth Hz, gain) - a soft mixed choir
    "ah": [(300, 420, 0.22), (720, 140, 1.0), (1150, 170, 0.55), (2700, 260, 0.2), (3500, 320, 0.1)],
    "oo": [(280, 300, 0.5), (400, 110, 1.0), (800, 140, 0.4), (2500, 220, 0.06)],
}


def formant_fir(vowel):
    def mag(f):
        h = np.full_like(f, 0.03)
        for fc, bw, g in VOWELS[vowel]:
            h += g / (1 + ((f - fc) / (bw / 2)) ** 2)
        return h / (1 + (f / 6000.0) ** 4) * (1 - 1 / (1 + (f / 90.0) ** 4))
    return fir_from(mag, 2047)


def parse_theme(s):
    """'D5:3 F#5:2 r:1 | ...' -> [(midi or None, units)]"""
    out = []
    for tok in s.replace("|", " ").split():
        name, d = tok.split(":")
        if name == "r":
            out.append((None, float(d)))
            continue
        m = re.fullmatch(r"([A-G])([#b]?)(-?\d)", name)
        midi = 12 * (int(m.group(3)) + 1) + NOTE[m.group(1)] + {"#": 1, "b": -1, "": 0}[m.group(2)]
        out.append((midi, float(d)))
    return out


def limiter(x, ceiling, win=0.02):
    """Look-ahead brickwall-ish limiter: block-min gain spread +-1 block, then a centred moving average."""
    w = int(win * SR)
    a = np.abs(x).max(axis=0)
    nb = -(-len(a) // w)
    pad = np.zeros(nb * w)
    pad[:len(a)] = a
    g = np.minimum(1.0, ceiling / np.maximum(pad.reshape(nb, w).max(axis=1), 1e-9))
    g3 = np.minimum(np.minimum(g, np.r_[1.0, g[:-1]]), np.r_[g[1:], 1.0])
    gs = np.repeat(g3, w)[:len(a)]
    c = np.cumsum(np.r_[0.0, gs])
    lo = np.clip(np.arange(len(a)) - w // 2, 0, len(a))
    hi = np.clip(np.arange(len(a)) + w // 2 + 1, 0, len(a))
    gs = (c[hi] - c[lo]) / (hi - lo)
    return x * gs


def master_calm(out, wav_path, ceiling=0.9):
    """Like master(), but a gentle look-ahead limiter instead of a soft clipper (orchestral peaks)."""
    rms = np.sqrt(np.mean(out ** 2))
    x = out * (10 ** (-18.5 / 20) / rms)
    lufs = None
    for _ in range(5):
        y = limiter(x, ceiling)
        write_wav(wav_path, y)
        lufs = measure_lufs(wav_path)
        if lufs is None or abs(lufs - TARGET_LUFS) < 0.2:
            break
        x = x * 10 ** ((TARGET_LUFS - lufs) / 20)
    peak = np.abs(y).max()
    if peak > 0.95:
        y = y * 0.95 / peak
        write_wav(wav_path, y)
    return lufs, peak


STEM_FX = {  # stem: (eq points or None, reverb send)
    "harp": ([(40, -30), (90, 0), (3000, 1), (6000, -4), (9000, -20)], 0.5),
    "lute": ([(50, -30), (100, -2), (210, 3), (500, 0), (1300, -2), (2800, 0), (5000, -6), (8000, -18), (11000, -36)], 0.32),
    "flute": ([(150, -24), (300, 0), (2500, 2), (5000, 0), (8000, -12), (11000, -32)], 0.45),
    "horn": ([(45, -30), (90, 0), (700, 1), (2200, -6), (4500, -22), (8000, -40)], 0.55),
    "horn_pad": ([(45, -30), (90, 0), (700, 1), (2200, -6), (4500, -22), (8000, -40)], 0.6),
    "strings": ([(40, -30), (80, 0), (180, 0), (300, -3), (600, -1), (1500, 0), (3500, -6), (6000, -18), (9000, -36)], 0.5),
    "strings_mel": ([(60, -30), (150, 0), (3000, 0), (5000, -8), (8000, -24)], 0.45),
    "cello": ([(30, -30), (60, 0), (250, 2), (900, 0), (2000, -3), (4000, -14), (8000, -36)], 0.38),
    "cello_bass": ([(30, -30), (55, 0), (250, 1), (800, -2), (1600, -10), (3000, -28)], 0.3),
    "choir": (None, 0.6),
    "choir_mel": (None, 0.55),
    "bells": ([(150, -24), (300, 0), (4500, 0), (7000, -18), (10000, -42)], 0.6),
    "drone": ([(25, -30), (45, 0), (350, 0), (900, -12), (2500, -36)], 0.3),
    "perc_low": ([(30, -24), (50, 0), (1200, 0), (3500, -14), (7000, -34)], 0.35),
    "perc_hi": ([(400, -24), (900, 0), (4500, 0), (7000, -12), (10000, -34)], 0.3),
    "pizz": ([(40, -30), (70, 0), (250, 2), (900, 0), (2000, -6), (4000, -20), (8000, -40)], 0.4),
    "gurdy": ([(150, -30), (300, -3), (1100, 3), (2600, 2), (4000, -6), (7000, -26)], 0.4),
    "gurdy_drone": ([(40, -30), (80, 0), (300, 0), (1100, 1), (2500, -8), (5000, -30)], 0.35),
}
STEM_LEVEL = {"harp": 1.1, "lute": 2.3, "flute": 0.55, "horn": 1.0, "horn_pad": 0.8, "strings": 0.55, "strings_mel": 0.5,
              "cello": 0.45, "cello_bass": 0.7, "choir": 1.0, "choir_mel": 1.0, "bells": 0.45, "drone": 0.5,
              "perc_low": 0.8, "perc_hi": 0.35, "gurdy": 0.6, "gurdy_drone": 0.15, "pizz": 1.6}
AIR = [(1500, 0), (3500, 3), (7000, 4), (10000, 0), (14000, -12)]
PAD_INSTS = {"strings": "strings", "choir": "choir", "horns": "horn_pad", "cello_bass": "cello_bass", "drone": "drone"}


class FantasySong(Song):
    """Score-driven renderer for the calm fantasy set. Reuses Song.add/chord parsing and the export."""

    def __init__(self, spec):
        self.s = spec
        self.rng = np.random.default_rng(spec["seed"])
        self.BU = spec["meter"]  # units (eighth notes) per bar
        self.US = 60.0 / spec["bpm"] / spec["beat_units"]  # seconds per eighth
        self.bar = self.BU * self.US
        self.secs = []
        b = 0
        for sec in spec["sections"]:
            self.secs.append((b, sec))
            b += sec["bars"]
        self.nbars = b
        self.bar_chords = []
        for start, sec in self.secs:
            syms = spec["progs"][sec["prog"]].split()
            for i in range(sec["bars"]):
                self.bar_chords.append([parse_chord(p, sec.get("tr", 0)) for p in syms[i % len(syms)].split("|")])
        self.length = self.nbars * self.bar + 9.0
        self.N = int(self.length * SR)
        self.stems = {}
        self.auto = {}  # stem -> per-bar gain (pads)
        self.cache = {}
        nrng = np.random.default_rng(7)
        self.breath = filt(nrng.standard_normal(12 * SR), eq_curve([(200, -30), (600, 0), (3000, 0), (6000, -12), (9000, -30)], 255))
        self.breath /= np.std(self.breath)

    def stem(self, name):
        if name not in self.stems:
            self.stems[name] = np.zeros((2, self.N), dtype=np.float32)
        return self.stems[name]

    def T(self, bar, unit=0.0):
        return (bar * self.BU + unit) * self.US

    def chord_at(self, bar, unit):
        chs = self.bar_chords[min(bar, self.nbars - 1)]
        return chs[min(len(chs) - 1, int(unit * len(chs) / self.BU))]

    def dyn(self, sec, frac):
        g0, g1 = sec.get("dyn", (1.0, 1.0))
        return g0 + (g1 - g0) * frac

    # ----------------------------------------------------------------------- instruments
    def ks(self, freq, ring, bright, pos, t60, rng):
        a = 0.5 + 0.45 * bright
        P = max(2, int(SR / freq - (1 - a)))
        r = freq / (SR / (P + 1 - a))
        n_out = int(ring * SR)
        n_in = int(n_out * r) + P + 4
        g = 10 ** (-3.0 * (P / SR) / t60)
        exc = rng.standard_normal(P)
        k = max(1, int((1 - bright) * 5) + 1)
        exc = np.convolve(exc, np.ones(k) / k, "same")
        exc = exc - 0.9 * np.roll(exc, max(1, int(pos * P)))
        exc -= exc.mean()
        exc /= np.abs(exc).max() + 1e-9
        z = np.zeros(n_in + 1)
        z[1:P + 1] = exc
        for s in range(P, n_in, P):
            e = min(s + P, n_in)
            z[s + 1:e + 1] = g * (a * z[s + 1 - P:e + 1 - P] + (1 - a) * z[s - P:e - P])
        y = z[1:]
        return np.interp(np.arange(n_out) * r, np.arange(len(y)), y)

    def pluck(self, inst, m, dur, vel):
        var = int(self.rng.integers(3))
        key = (inst, int(m), var)
        if key not in self.cache:
            rng = np.random.default_rng(hash(key) & 0xFFFFFFFF)
            f = float(mtof(m))
            if inst == "harp":
                t60 = float(np.clip(5.5 * (220 / f) ** 0.5, 1.3, 7.0))
                x = self.ks(f, min(t60 * 1.1, 7.0), 0.45, 0.17, t60, rng)
                t = np.arange(len(x)) / SR
                x = x + 0.35 * np.sin(2 * np.pi * f * t) * np.exp(-t / (t60 * 0.3)) * np.minimum(1, t / 0.004)
            elif inst == "pizz":  # pizzicato string section: short, dark, a little ensemble spread
                t60 = float(np.clip(0.55 * (220 / f) ** 0.3, 0.25, 0.8))
                x = self.ks(f, t60 * 1.3, 0.22, 0.2, t60, rng) + 0.7 * self.ks(f * 1.003, t60 * 1.3, 0.2, 0.22, t60, rng)
            else:  # lute: two slightly detuned courses, brighter, shorter
                t60 = float(np.clip(2.6 * (220 / f) ** 0.5, 0.9, 3.5))
                ring = min(t60 * 1.1, 4.0)
                x = self.ks(f, ring, 0.42, 0.13, t60, rng) + 0.8 * self.ks(f * 1.0016, ring, 0.38, 0.15, t60, rng)
            self.cache[key] = x / (np.abs(x).max() + 1e-9)
        x = self.cache[key].copy()
        hold = {"lute": dur * 2.0 + 0.4, "pizz": min(dur, 0.5)}.get(inst, dur * 3 + 1.0)
        nh = int(hold * SR)
        if nh < len(x):  # damp the string
            nr = min(len(x) - nh, int(0.25 * SR))
            x = x[:nh + nr]
            x[nh:] *= np.linspace(1, 0, nr) ** 2
        return x * vel

    def vib(self, t, rate, depth, delay=0.25, rise=0.4):
        return depth * np.sin(2 * np.pi * rate * t + self.rng.random() * 6.28) * np.clip((t - delay) / rise, 0, 1)

    def flute(self, m, dur, vel, ocarina=False):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.05 if ocarina else 0.08, 0.3, 0.85, 0.16, curve=2.0)
        t = np.arange(len(env)) / SR
        v = self.vib(t, 4.6 + 0.8 * self.rng.random(), 0.12 if not ocarina else 0.07)
        semis = m + v - 0.12 * np.exp(-t / 0.04)
        f = mtof(semis)
        ph, _ = phase(f, self.rng)
        f0 = float(mtof(m))
        hs = (0.08, 0.03, 0.0) if ocarina else (0.34, 0.14, 0.06)
        tone = np.sin(2 * np.pi * ph)
        for k, hk in enumerate(hs, start=2):
            if hk and f0 * k < 7000:
                tone += hk * np.sin(2 * np.pi * k * ph)
        tone *= 1 + 0.6 * v
        o = int(self.rng.integers(0, len(self.breath) - len(t) - 1))
        nz = self.breath[o:o + len(t)]
        breath = nz * (0.55 + 0.45 * np.sin(2 * np.pi * ph)) * (0.1 if not ocarina else 0.07)
        chiff = nz * 0.35 * np.exp(-t / 0.03)
        return ((tone + breath) * env + chiff * np.minimum(1, t / 0.01) * (1 - np.exp(-t / 0.002))) * vel * 0.8

    def horn(self, m, dur, vel):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.16, 0.5, 0.82, 0.45, curve=2.0)
        t = np.arange(len(env)) / SR
        f0 = float(mtof(m))
        bright = (0.9 + 1.6 * vel) * (0.45 + 0.55 * np.minimum(1, t / 0.25))
        out = np.zeros(len(env))
        for det in (-4, 5):  # two players
            semis = m + det / 100 - 0.2 * np.exp(-t / 0.06) + self.vib(t, 4.8, 0.04, 0.4)
            ph, _ = phase(mtof(semis), self.rng)
            for k in range(1, 24):
                if f0 * k > 4500:
                    break
                out += np.exp(-(k - 1) / bright) * k ** -0.15 * np.sin(2 * np.pi * k * ph)
        return out / 4.0 * env * vel

    def bowed(self, m, dur, vel, nv, spread, att, rel, vdepth, vdelay=0.3):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, att, 1.0, 0.9, rel, curve=1.5)
        t = np.arange(len(env)) / SR
        x = np.zeros(len(env))
        for i in range(nv):
            det = (i - (nv - 1) / 2) / max(1, (nv - 1) / 2) * spread if nv > 1 else 0.0
            semis = m + det / 100 + self.vib(t, 4.4 + 1.2 * self.rng.random(), vdepth, vdelay)
            x += saw(mtof(semis), self.rng)
        return x / np.sqrt(nv) * env * vel

    def gurdy(self, m, dur, vel):
        """Hurdy-gurdy-like melody string: wheel-bowed, nasal (stem EQ), a little wheel rasp, no vibrato."""
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 0.035, 0.2, 0.9, 0.12, curve=2.0)
        t = np.arange(len(env)) / SR
        x = saw(mtof(m + 0.03 * np.sin(2 * np.pi * 0.7 * t)), self.rng) + 0.7 * saw(mtof(m + 0.025 + 0 * t), self.rng)
        o = int(self.rng.integers(0, len(self.breath) - len(t) - 1))
        rasp = 1 + 0.06 * self.breath[o:o + len(t)]
        return x * rasp * env * vel * 0.5

    def choir_voice(self, m, dur, vel, att=0.6):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, att, 1.0, 0.92, 0.9, curve=1.5)
        t = np.arange(len(env)) / SR
        x = np.zeros(len(env))
        for det in (-9, 0, 8):
            semis = m + det / 100 + self.vib(t, 5.0 + 0.8 * self.rng.random(), 0.09, 0.15, 0.5)
            semis += 0.03 * np.sin(2 * np.pi * (0.3 + self.rng.random() * 0.4) * t + self.rng.random() * 6)
            x += saw(mtof(semis), self.rng)
        return x / 1.7 * env * vel

    def drone_voice(self, m, dur, vel):
        n_on = max(1, int(dur * SR))
        env = adsr(n_on, 3.0, 1.0, 1.0, 3.0, curve=1.0)
        t = np.arange(len(env)) / SR
        f = float(mtof(m))
        x = (np.sin(2 * np.pi * f * t) + 0.6 * np.sin(2 * np.pi * (f + 0.35) * t + 1)
             + 0.35 * np.sin(2 * np.pi * 2 * f * t * 1.0007) + 0.15 * np.sin(2 * np.pi * 3 * f * t))
        x *= 1 + 0.15 * np.sin(2 * np.pi * 0.11 * t)
        x += 0.25 * saw(mtof(m + 0.02 * np.sin(2 * np.pi * 0.2 * t)), self.rng)
        return x / 2.0 * env * vel

    def bell(self, inst, m, vel):
        f = float(mtof(m))
        n = int(3.0 * SR)
        t = np.arange(n) / SR
        if inst == "celesta":
            parts = [(1.0, 1.0, 1.2), (2.0, 0.15, 0.45), (4.0, 0.3, 0.12)]
        else:  # glockenspiel
            parts = [(1.0, 1.0, 1.6), (2.76, 0.3, 0.5), (5.4, 0.12, 0.15)]
        x = np.zeros(n)
        for r, a, d in parts:
            if f * r < 7200:
                x += a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / d)
        return x * np.minimum(1, t / 0.0025) * vel

    def perc_kit(self):
        if "kit" in self.cache:
            return self.cache["kit"]
        rng = np.random.default_rng(3)
        kit = {}
        t = np.arange(int(0.8 * SR)) / SR
        f = 70 + 45 * np.exp(-t / 0.03)
        thump = filt(rng.standard_normal(len(t)), fir_lowpass(500)) * np.exp(-t / 0.035)
        kit["dum"] = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.3) + 0.5 * thump
        t = np.arange(int(0.25 * SR)) / SR
        nz = filt(rng.standard_normal(len(t)), eq_curve([(500, -30), (1000, 0), (2600, 0), (5000, -20)], 255))
        kit["tek"] = nz * np.exp(-t / 0.03) * 0.8 + 0.3 * np.sin(2 * np.pi * 360 * t) * np.exp(-t / 0.05)
        t = np.arange(int(0.18 * SR)) / SR
        nz = filt(rng.standard_normal(len(t)), eq_curve([(1500, -30), (3000, 0), (6000, 0), (8000, -18)], 255))
        kit["shk"] = nz * np.minimum(1, t / 0.015) * np.exp(-t / 0.05)
        for k in kit:
            kit[k] = kit[k] / np.abs(kit[k]).max()
        self.cache["kit"] = kit
        return kit

    def play_note(self, inst, m, dur, vel, t, pan, gain):
        if inst in ("flute", "ocarina"):
            x, st = self.flute(m, dur, vel, inst == "ocarina"), "flute"
        elif inst == "horn":
            x, st = self.horn(m, dur, vel), "horn"
        elif inst == "cello":
            x, st = self.bowed(m, dur, vel, 2, 7, 0.2, 0.5, 0.15), "cello"
        elif inst == "strings_mel":
            x, st = self.bowed(m, dur, vel, 4, 12, 0.22, 0.7, 0.1), "strings_mel"
        elif inst == "gurdy":
            x, st = self.gurdy(m, dur, vel), "gurdy"
        elif inst == "choir_mel":
            x, st = self.choir_voice(m, dur, vel, 0.25), "choir_mel"
        elif inst in ("celesta", "glock"):
            x, st = self.bell(inst, m, vel), "bells"
        elif inst in ("harp", "lute", "pizz"):
            x, st = self.pluck(inst, m, dur, vel), inst
        else:
            raise ValueError(inst)
        self.add(st, t, x, pan, gain)

    # ----------------------------------------------------------------------- parts
    def part_melody(self, sb, sec, p):
        pos = p.get("at", 0) * self.BU + p.get("delay", 0)
        tr = sec.get("tr", 0) + p.get("tr", 0) + 12 * p.get("oct", 0)
        scale = [(self.s["key"] + d) % 12 for d in self.s["scale"]]
        for th in p["play"]:
            if isinstance(th, int):
                pos += th * self.BU
                continue
            for m, d in parse_theme(self.s["themes"][th]):
                if m is not None:
                    b = sb + int(pos // self.BU)
                    u = pos % self.BU
                    m = m + tr
                    vel = p.get("v", 0.7) * (1.0 if u % (self.BU // 2) == 0 else 0.9) * (0.92 + 0.12 * self.rng.random())
                    g = p.get("g", 1.0) * self.dyn(sec, (b - sb) / sec["bars"])
                    t = self.T(b, u) + self.rng.normal(0, 0.006)
                    dur = d * self.US * p.get("legato", 0.96)
                    if p.get("orn", 0) and d >= 3 and self.rng.random() < p["orn"]:
                        up = next(k for k in (1, 2) if (m + k) % 12 in scale)
                        self.play_note(p["inst"], m + up, 0.09, vel * 0.7, t - 0.09, p.get("pan", 0.0), g)
                    if b < self.nbars:
                        self.play_note(p["inst"], m, dur, vel, t, p.get("pan", 0.0), g)
                pos += d

    def chord_tone(self, ch, tok, base):
        root = base + ((ch["root"] - base) % 12)
        third = ch["ivs"][1]
        fifth = ch["ivs"][2] if len(ch["ivs"]) > 2 else 7
        return {"R": base + ((ch["bass"] - base) % 12), "5": root + fifth, "3": root + third, "o": root + 12,
                "t": root + 12 + third, "f": root + 12 + fifth, "O": root + 24, "T": root + 24 + third}[tok]

    def part_arp(self, sb, sec, p):
        pat = p["pat"]
        step = self.BU / len(pat)
        for i in range(sec["bars"]):
            b = sb + i
            g = p.get("g", 1.0) * self.dyn(sec, i / sec["bars"])
            hits = [k for k, c in enumerate(pat) if c != "."]
            for j, k in enumerate(hits):
                u = k * step
                ch = self.chord_at(b, u)
                m = self.chord_tone(ch, pat[k], p.get("base", 38))
                nxt = hits[j + 1] * step if j + 1 < len(hits) else self.BU
                vel = p.get("v", 0.5) * (1.0 if k == 0 else 0.75) * (0.85 + 0.25 * self.rng.random())
                if b == self.nbars - 1 and j > 0:
                    continue  # last bar: one long ringing note, then the final roll below
                pan = -0.35 + 0.7 * (m - 36) / 48
                self.play_note(p["inst"], m, (nxt - u) * self.US, vel, self.T(b, u) + self.rng.normal(0, 0.004), pan, g)
            if b == self.nbars - 1:  # final rolled chord
                ch = self.chord_at(b, 0)
                for j, tok in enumerate("5ot"):
                    self.play_note(p["inst"], self.chord_tone(ch, tok, p.get("base", 38)), 4.0, p.get("v", 0.5) * 0.8,
                                   self.T(b, 0) + 0.09 * (j + 1), -0.2 + 0.2 * j, g)

    def part_strum(self, sb, sec, p):
        """Strummed chords. Pattern per bar: D = down-strum (bass + chord, low to high), d = soft down-strum,
        u = up-strum (top three strings, high to low), x = all strings at once, short (a muted "chuck"
        or a pizzicato chord), . = rest."""
        pat = p["pat"]
        step = self.BU / len(pat)
        inst = p.get("with", "lute")
        lo, hi = p.get("lo", 52), p.get("hi", 67)
        for i in range(sec["bars"]):
            b = sb + i
            if b == self.nbars - 1 and i > 0 and p.get("stop_last", True):
                pat_b = pat[0] + "." * (len(pat) - 1)
            else:
                pat_b = pat
            g = p.get("g", 1.0) * self.dyn(sec, i / sec["bars"])
            hits = [k for k, c in enumerate(pat_b) if c != "."]
            for j, k in enumerate(hits):
                c = pat_b[k]
                u = k * step
                ch = self.chord_at(b, u)
                v = voice_chord(ch, None, lo, hi)
                bass = self.chord_tone(ch, "R", p.get("base", 40))
                nxt = hits[j + 1] * step if j + 1 < len(hits) else self.BU
                dur = (nxt - u) * self.US
                vel = p.get("v", 0.5) * {"D": 1.0, "d": 0.7, "u": 0.6, "x": 0.75}[c] * (0.9 + 0.2 * self.rng.random())
                if c in "Dd":
                    notes, spread = [bass] + v, 0.018
                elif c == "u":
                    notes, spread = v[-3:][::-1], 0.012
                else:
                    notes, spread, dur = v, 0.004, min(dur, 0.18)
                t0 = self.T(b, u) + self.rng.normal(0, 0.004)
                for n_i, m in enumerate(notes):
                    self.play_note(inst, m, dur, vel * (0.85 + 0.15 * (n_i == 0)), t0 + n_i * spread,
                                   -0.3 + 0.6 * n_i / max(1, len(notes) - 1), g)

    def part_gliss(self, sb, sec, p):
        """A harp glissando through the song's scale from lo to hi (or down), starting at bar 'at'."""
        scale = [(self.s["key"] + d) % 12 for d in self.s["scale"]]
        lo, hi = p.get("lo", 50), p.get("hi", 86)
        notes = [m for m in range(lo, hi + 1) if m % 12 in scale]
        if p.get("down"):
            notes = notes[::-1]
        t0 = self.T(sb + p.get("at", 0), p.get("unit", 0))
        dt = p.get("dur", 1.2) / len(notes)
        g = p.get("g", 1.0)
        for i, m in enumerate(notes):
            vel = p.get("v", 0.45) * (0.6 + 0.4 * i / len(notes))
            self.play_note(p.get("with", "harp"), m, 1.5, vel, t0 + i * dt, -0.5 + i / len(notes), g)

    def part_sparkle(self, sb, sec, p):
        last = None
        for i in range(sec["bars"]):
            b = sb + i
            for u in range(self.BU):
                if self.rng.random() > p.get("density", 0.15):
                    continue
                ch = self.chord_at(b, u)
                lo, hi = p.get("range", (79, 96))
                tones = [n for n in range(lo, hi) if n % 12 in ch["pcs"] and n != last]
                m = tones[int(self.rng.integers(len(tones)))]
                last = m
                self.play_note(p.get("bell", "celesta"), m, 0.5, p.get("v", 0.5) * (0.6 + 0.4 * self.rng.random()),
                               self.T(b, u), self.rng.uniform(-0.6, 0.6), p.get("g", 1.0) * self.dyn(sec, i / sec["bars"]))

    def part_perc(self, sb, sec, p):
        kit = self.perc_kit()
        for i in range(sec["bars"]):
            b = sb + i
            if b == self.nbars - 1 and not p.get("last", False):
                continue
            g = p.get("g", 1.0) * self.dyn(sec, i / sec["bars"])
            for name, pat in p["pat"].items():
                step = self.BU / len(pat)
                for k, c in enumerate(pat):
                    if c == ".":
                        continue
                    v = (1.0 if c.isupper() else 0.55) * (0.85 + 0.25 * self.rng.random())
                    st = "perc_low" if name == "dum" else "perc_hi"
                    pan = {"dum": -0.1, "tek": 0.25, "shk": 0.45}[name]
                    self.add(st, self.T(b, k * step) + self.rng.normal(0, 0.005), kit[name], pan, v * g)

    def render_pads(self):
        """Sustained instruments (strings, choir, horns, cello roots, drone) across the whole song:
        notes that continue into the next chord or section are tied, gain is automated per bar."""
        for key, inst in PAD_INSTS.items():
            gains = np.zeros(self.nbars + 1)
            present = [None] * self.nbars
            for sb, sec in self.secs:
                for p in sec["parts"]:
                    if p["inst"] == key:
                        for i in range(sec["bars"]):
                            present[sb + i] = p
                            gains[sb + i] = p.get("g", 0.3) * self.dyn(sec, i / sec["bars"])
            if not any(present):
                continue
            for b in range(self.nbars + 1):  # keep the level for release tails
                if b > 0 and (b == self.nbars or present[b] is None):
                    gains[b] = gains[b - 1]
            self.auto[PAD_INSTS[key]] = gains
            active = {}  # midi -> start time
            prev = None

            def flush(keep, t_end):
                for m in list(active):
                    if m not in keep:
                        self.pad_note(key, m, active.pop(m), t_end)

            for b in range(self.nbars):
                p = present[b]
                if p is None:
                    flush(set(), self.T(b))
                    prev = None
                    continue
                chs = self.bar_chords[b]
                for ci, ch in enumerate(chs):
                    t = self.T(b, ci * self.BU / len(chs))
                    if key == "drone":
                        v = [p.get("note", 40)] + ([p.get("note", 40) + 7] if p.get("fifth") else [])
                    elif key == "cello_bass":
                        lo = p.get("lo", 36)
                        v = [lo + ((ch["bass"] - lo) % 12)]
                    else:
                        v = voice_chord(ch, prev, p.get("lo", 52), p.get("hi", 72))
                        prev = v
                    flush(set(v), t)
                    for m in v:
                        active.setdefault(m, t)
            flush(set(), self.T(self.nbars) + self.bar * 1.5)

    def pad_note(self, key, m, t0, t1):
        dur = t1 - t0
        if key == "strings":
            x = self.bowed(m, dur, 0.8, 3, 11, 0.9, 1.2, 0.07, 0.5)
            st, pans = "strings", (-0.5 + (m % 7) / 7.0)
        elif key == "choir":
            x, st, pans = self.choir_voice(m, dur, 0.8), "choir", (0.4 - (m % 5) / 5.0)
        elif key == "horns":
            x, st, pans = self.horn(m, dur, 0.45), "horn_pad", -0.3
        elif key == "cello_bass":
            x, st, pans = self.bowed(m, dur, 0.8, 2, 6, 0.5, 0.8, 0.08, 0.6), "cello_bass", 0.1
        else:
            if self.s.get("drone_kind") == "bowed":  # hurdy-gurdy drone strings
                x, st, pans = self.bowed(m, dur, 0.7, 2, 4, 1.5, 2.0, 0.0), "gurdy_drone", (m % 2) * 0.4 - 0.2
            else:
                x, st, pans = self.drone_voice(m, dur, 0.8), "drone", 0.0
        self.add(st, t0, x, pans, 1.0)

    # ----------------------------------------------------------------------- render + mix
    def render(self):
        for sb, sec in self.secs:
            for p in sec["parts"]:
                inst = p["inst"]
                if inst in PAD_INSTS:
                    continue
                if inst == "perc":
                    self.part_perc(sb, sec, p)
                elif inst == "sparkle":
                    self.part_sparkle(sb, sec, p)
                elif inst == "strum":
                    self.part_strum(sb, sec, p)
                elif inst == "gliss":
                    self.part_gliss(sb, sec, p)
                elif "pat" in p:
                    self.part_arp(sb, sec, p)
                else:
                    self.part_melody(sb, sec, p)
        self.render_pads()
        self.mix()

    def mix(self):
        s = self.s
        out = np.zeros((2, self.N))
        rev_in = np.zeros((2, self.N))
        levels = dict(STEM_LEVEL)
        levels.update(s.get("levels", {}))
        for name in list(self.stems):
            x = self.stems.pop(name).astype(np.float64)
            eq, send = STEM_FX[name]
            if name in ("choir", "choir_mel"):
                h = formant_fir(s.get("choir_vowel", "ah") if name == "choir" else s.get("choir_mel_vowel", "ah"))
            else:
                h = eq_curve(eq, 2047)
            x = np.stack([filt(x[c], h) for c in range(2)])
            if name in self.auto:
                gb = self.auto[name]
                x *= np.interp(np.arange(self.N) / SR, np.arange(len(gb)) * self.bar, gb)
            x *= levels[name]
            out += x
            rev_in += x * send
        rng = np.random.default_rng(5)
        rt = s.get("rev_time", 3.4)
        n = int(rt * 1.3 * SR)
        t = np.arange(n) / SR
        wet = np.zeros((2, self.N))
        for c in range(2):
            low = filt(rng.standard_normal(n), eq_curve([(100, -18), (250, 0), (1500, 0), (3500, -14), (7000, -40)], 511))
            high = filt(rng.standard_normal(n), eq_curve([(500, -40), (1500, -6), (3000, 0), (6000, 0), (9000, -26)], 511))
            ir = low * np.exp(-6.9 * t / rt) + 0.45 * high * np.exp(-6.9 * t / (0.4 * rt))
            ir *= np.minimum(1, t / 0.07)
            for _ in range(8):  # a few early reflections
                k = int(rng.uniform(0.008, 0.07) * SR)
                ir[k] += rng.uniform(0.15, 0.4) * np.sqrt(np.sum(ir[:4000] ** 2) / 4000) * 40 * rng.choice([-1, 1])
            ir = np.concatenate([np.zeros(int(0.024 * SR)), ir])
            ir /= np.sqrt(np.sum(ir ** 2))
            wet[c] = fftconv(rev_in[c], ir)[:self.N]
        out = out + wet * s.get("rev_gain", 0.55)
        h = eq_curve(s.get("master_eq", AIR), 1025)  # a touch of air so the soft mix is not muffled
        out = np.stack([filt(out[c], h) for c in range(2)])
        out -= out.mean(axis=1, keepdims=True)
        env = np.abs(out).max(axis=0)
        last = np.nonzero(env > 1e-3 * env.max())[0][-1]
        out = out[:, :min(self.N, last + int(0.3 * SR))]
        fi = int(0.02 * SR)
        out[:, :fi] *= np.linspace(0, 1, fi)
        fo = int(4.0 * SR)
        out[:, -fo:] *= np.linspace(1, 0, fo) ** 2
        self.out = out


def P(inst, **kw):
    kw["inst"] = inst
    return kw


def _lantern_road():
    harp = P("harp", pat="R5oto5", v=0.5)
    harp2 = P("harp", pat="R5tofo", v=0.5)
    return dict(
        file="05_the_lantern_road", title="The Lantern Road", seed=55, bpm=63, beat_units=3, meter=6,
        key=2, scale=[0, 2, 3, 5, 7, 9, 10], rev_time=3.4, rev_gain=0.5,
        progs={
            "intro1": "Dm C G/B Dm", "intro2": "Dm F C Am",
            "A": "Dm C G/B Dm Dm F C Am Dm C G/B Dm Dm F C Dm",
            "B": "F C G Dm F C G A F C G Dm F C G Dm",
            "inter": "F C G Dm F C G A",
            "bridge": "Bb F C Dm Bb F Gm A Bb F C Dm Bb F Gm A",
            "outro": "Dm C G/B Dm Dm F Dm Dm",
        },
        themes={
            "A1": "D5:3 F5:2 E5:1 | E5:2 D5:1 C5:3 | D5:2 B4:1 G4:2 A4:1 | A4:5 r:1 | D5:3 F5:2 G5:1 | A5:3 G5:2 F5:1 | E5:2 G5:1 E5:2 C5:1 | E5:3 r:1 A4:1 C5:1",
            "A2": "D5:3 F5:2 E5:1 | E5:2 D5:1 C5:3 | D5:2 B4:1 G4:2 A4:1 | A4:5 r:1 | D5:3 F5:2 G5:1 | A5:3 G5:2 F5:1 | E5:2 D5:1 C5:2 E5:1 | D5:5 r:1",
            "B1": "A4:3 C5:2 A4:1 | G4:3 E4:3 | D4:2 G4:1 B4:3 | A4:5 r:1 | A4:2 G4:1 F4:2 A4:1 | G4:2 E4:1 C4:3 | D4:2 E4:1 F4:2 G4:1 | E4:3 C#4:2 r:1",
            "B2": "A4:3 C5:2 A4:1 | G4:3 E4:3 | D4:2 G4:1 B4:3 | A4:5 r:1 | A4:2 G4:1 F4:2 A4:1 | G4:2 E4:1 C4:3 | B4:2 C5:1 D5:2 E5:1 | D5:5 r:1",
            "C": "D4:3 C4:2 Bb3:1 | A3:3 F3:3 | G3:2 A3:1 C4:3 | A3:5 r:1 | D4:3 F4:2 D4:1 | C4:3 A3:3 | Bb3:2 A3:1 G3:2 Bb3:1 | A3:5 r:1",
            "Afrag": "D5:3 F5:2 E5:1 | E5:2 D5:1 C5:3 | D5:2 B4:1 G4:2 A4:1 | A4:6",
        },
        sections=[
            dict(name="intro1", bars=4, prog="intro1", parts=[harp]),
            dict(name="intro2", bars=4, prog="intro2", parts=[harp, P("strings", g=0.22, lo=50, hi=69),
                                                              P("sparkle", density=0.1, v=0.45)]),
            dict(name="A", bars=16, prog="A", parts=[P("flute", play=["A1", "A2"], v=0.72), harp,
                                                    P("strings", g=0.26, lo=50, hi=69), P("cello_bass", g=0.3, lo=38)]),
            dict(name="B", bars=16, prog="B", parts=[P("flute", play=["B1", "B2"], v=0.75, orn=0.2), harp2,
                                                    P("strings", g=0.3, lo=52, hi=72), P("choir", g=0.18, lo=55, hi=72),
                                                    P("cello_bass", g=0.3, lo=38),
                                                    P("perc", pat={"dum": "D.....", "tek": "....t."}, g=0.35)]),
            dict(name="A2", bars=16, prog="A", parts=[P("ocarina", play=["A1"], oct=-1, v=0.75),
                                                     P("flute", play=[8, "A2"], v=0.7, orn=0.45),
                                                     P("celesta", play=["A1", "A2"], delay=3, v=0.5, g=0.35, pan=0.4),
                                                     harp, P("strings", g=0.28, lo=50, hi=69), P("cello_bass", g=0.3, lo=38),
                                                     P("perc", pat={"dum": "D.....", "shk": "s.ss.s"}, g=0.3)]),
            dict(name="interlude", bars=8, prog="inter", parts=[P("harp", pat="R5ofto", v=0.5),
                                                               P("sparkle", density=0.22, v=0.45),
                                                               P("choir", g=0.2, lo=55, hi=72), P("strings", g=0.18, lo=50, hi=69)]),
            dict(name="bridge", bars=16, prog="bridge", parts=[P("cello", play=["C"], v=0.72, pan=0.15),
                                                              P("flute", play=[8, "C"], tr=12, v=0.7, orn=0.3),
                                                              harp, P("choir", g=0.24, lo=53, hi=70),
                                                              P("strings", g=0.24, lo=50, hi=69)]),
            dict(name="A3", bars=16, prog="A", dyn=(0.92, 1.0), parts=[
                P("flute", play=["A1", "A2"], v=0.75, orn=0.35), P("strings_mel", play=["A1", "A2"], oct=-1, v=0.6, g=0.7),
                harp2, P("choir", g=0.26, lo=55, hi=72), P("strings", g=0.26, lo=50, hi=67),
                P("cello_bass", g=0.33, lo=38), P("perc", pat={"dum": "D..d..", "tek": "....t."}, g=0.35)]),
            dict(name="outro", bars=8, prog="outro", dyn=(1.0, 0.6), parts=[
                P("flute", play=["Afrag"], v=0.6), harp, P("strings", g=0.22, lo=50, hi=69),
                P("cello_bass", g=0.26, lo=38), P("sparkle", density=0.08, v=0.4)]),
        ],
    )


def _hollow():
    return dict(
        file="06_hollow_of_the_old_spells", title="Hollow of the Old Spells", seed=66, bpm=66, beat_units=2, meter=8,
        key=4, scale=[0, 1, 3, 5, 7, 8, 10], rev_time=4.2, rev_gain=0.62, choir_vowel="oo",
        levels={"bells": 0.5},
        progs={
            "intro": "Em F Em F Em Em", "A1": "Em F Em Dm C F Em Em", "A2": "Em F Em Dm Am F Dm|F Em",
            "B": "Am C F Em Am C Dm E", "C": "C D Bm Em C D B7 Em", "outro": "Em F Em Dm Em Em",
        },
        themes={
            "A1": "B4:4 C5:2 B4:2 | A4:4 C5:4 | B4:8 | A4:4 F4:2 G4:2 | E4:4 G4:4 | F4:2 G4:2 A4:4 | G4:4 F4:2 E4:2 | E4:6 r:2",
            "A2": "B4:4 C5:2 B4:2 | A4:4 C5:4 | B4:8 | A4:4 F4:2 G4:2 | C5:4 B4:2 A4:2 | A4:6 C5:2 | D5:4 C5:4 | B4:6 r:2",
            "B": "E5:1 A5:1 B5:1 C6:3 B5:1 A5:1 | G5:3 E5:1 G5:2 C6:2 | A5:1 G5:1 F5:2 C5:4 | B4:2 E5:2 G5:3 F5:1 | E5:1 A5:1 B5:1 C6:3 D6:1 E6:1 | D6:2 C6:1 B5:1 G5:4 | F5:2 A5:2 D6:2 C6:1 A5:1 | G#5:3 F5:1 E5:4",
            "C": "E5:3 D5:1 C5:2 B4:2 | A4:4 F#4:4 | B4:3 A4:1 F#4:2 D4:2 | E4:6 r:2 | G4:2 A4:2 B4:2 C5:2 | D5:3 E5:1 F#5:4 | D#5:4 B4:2 A4:2 | G4:2 F#4:2 E4:4",
            "frag": "B4:1 E5:1 F5:1 G5:3 F5:1 E5:1 | C5:4 A4:4 | r:8 | B4:1 E5:1 F5:1 G5:3 F5:1 E5:1 | B4:8",
        },
        sections=[
            dict(name="intro", bars=6, prog="intro", dyn=(0.7, 1.0), parts=[
                P("drone", note=40, g=0.5), P("choir", g=0.2, lo=52, hi=67), P("sparkle", density=0.07, v=0.45, range=(76, 93))]),
            dict(name="A", bars=8, prog="A1", parts=[
                P("choir_mel", play=["A1"], v=0.7, g=0.9), P("drone", note=40, g=0.45), P("strings", g=0.16, lo=48, hi=64),
                P("sparkle", density=0.07, v=0.45, range=(76, 93))]),
            dict(name="B", bars=8, prog="B", parts=[
                P("celesta", play=["B"], v=0.6, pan=0.2), P("choir", g=0.24, lo=52, hi=67), P("drone", note=40, g=0.4),
                P("harp", pat="R.......", v=0.45, base=36), P("perc", pat={"dum": "D.......d......."}, g=0.25)]),
            dict(name="A2", bars=8, prog="A2", parts=[
                P("cello", play=["A2"], oct=-1, v=0.72), P("celesta", play=["A2"], oct=1, delay=4, v=0.4, g=0.5, pan=-0.3),
                P("choir", g=0.24, lo=52, hi=67), P("drone", note=40, g=0.4),
                P("perc", pat={"dum": "D.......d......."}, g=0.25)]),
            dict(name="bridge", bars=8, prog="C", parts=[
                P("ocarina", play=["C"], v=0.7), P("strings", g=0.24, lo=48, hi=66), P("choir", g=0.2, lo=52, hi=67),
                P("cello_bass", g=0.3, lo=36), P("harp", pat="R...5...", v=0.4, base=36)]),
            dict(name="swell", bars=8, prog="A2", dyn=(0.85, 1.0), parts=[
                P("choir_mel", play=["A2"], v=0.75, g=0.95), P("cello", play=["A2"], oct=-1, v=0.55, g=0.8),
                P("strings", g=0.28, lo=48, hi=66), P("choir", g=0.22, lo=52, hi=67), P("drone", note=40, g=0.4),
                P("sparkle", density=0.12, v=0.45, range=(76, 93)), P("perc", pat={"dum": "D.......d.....d."}, g=0.3)]),
            dict(name="B2", bars=8, prog="B", parts=[
                P("celesta", play=["B"], v=0.55, pan=0.2), P("ocarina", play=["B"], oct=-1, v=0.45, g=0.7),
                P("choir", g=0.22, lo=52, hi=67), P("drone", note=40, g=0.4)]),
            dict(name="outro", bars=6, prog="outro", dyn=(1.0, 0.5), parts=[
                P("celesta", play=["frag"], v=0.5), P("drone", note=40, g=0.45), P("choir", g=0.2, lo=52, hi=67)]),
        ],
    )


def _procession():
    harp = P("harp", pat="R5o5to5o", v=0.42)
    frame = P("perc", pat={"dum": "D.......d......."}, g=0.3)
    return dict(
        file="07_procession_to_the_peaks", title="Procession to the Peaks", seed=77, bpm=72, beat_units=2, meter=8,
        key=10, scale=[0, 2, 4, 6, 7, 9, 10], rev_time=3.8, rev_gain=0.55, levels={"harp": 0.75},
        progs={
            "intro": "Bb C/Bb Bb C/Bb",
            "A": "Bb C/Bb Bb C/Bb Eb F Gm F Bb C/Bb Bb C/Bb Ab Eb F Bb",
            "B": "Gm Eb Bb F Gm Eb Ab F", "C": "Gm Eb Cm F Gm Eb Cm D", "outro": "Bb C/Bb Bb C/Bb Eb Bb",
        },
        themes={
            "A1": "F4:3 Bb4:1 D5:4 | E5:3 D5:1 C5:4 | D5:2 F5:2 Bb4:3 C5:1 | E5:2 C5:2 G4:4 | G4:3 Bb4:1 Eb5:4 | F5:3 Eb5:1 D5:2 C5:2 | D5:3 C5:1 Bb4:2 G4:2 | F4:2 A4:2 C5:3 r:1",
            "A2": "F4:3 Bb4:1 D5:4 | E5:3 D5:1 C5:4 | D5:2 F5:2 Bb4:3 C5:1 | E5:2 C5:2 G4:4 | Ab4:3 C5:1 Eb5:4 | G5:3 F5:1 Eb5:2 D5:2 | F5:3 Eb5:1 D5:2 C5:2 | Bb4:6 r:2",
            "B": "D5:4 Bb4:2 G4:2 | G4:2 Bb4:2 Eb5:3 D5:1 | D5:4 F5:4 | C5:6 A4:2 | Bb4:2 D5:2 G5:4 | G5:3 F5:1 Eb5:2 Bb4:2 | C5:3 Eb5:1 Ab5:4 | F5:4 Eb5:2 C5:2",
            "C": "Bb5:4 A5:2 G5:2 | G5:6 Bb5:2 | C6:3 Bb5:1 G5:2 Eb5:2 | F5:6 r:2 | D5:2 G5:2 Bb5:4 | Bb5:3 A5:1 G5:4 | G5:2 Eb5:2 C5:4 | A5:4 F#5:4",
            "hint": "F4:3 Bb4:1 D5:4 | E5:3 D5:1 C5:4",
        },
        sections=[
            dict(name="intro", bars=4, prog="intro", dyn=(0.75, 1.0), parts=[
                P("horn", play=["hint"], v=0.45), P("choir", g=0.18, lo=53, hi=70), P("cello_bass", g=0.28, lo=34),
                P("strings", g=0.18, lo=50, hi=67), P("perc", pat={"dum": "D..............."}, g=0.25)]),
            dict(name="A", bars=16, prog="A", parts=[
                P("horn", play=["A1", "A2"], v=0.6), P("strings", g=0.26, lo=50, hi=67), harp,
                P("cello_bass", g=0.32, lo=34), frame]),
            dict(name="B", bars=8, prog="B", parts=[
                P("strings_mel", play=["B"], v=0.62), P("horns", g=0.16, lo=50, hi=65), P("choir", g=0.22, lo=53, hi=70),
                harp, P("cello_bass", g=0.3, lo=34), P("perc", pat={"dum": "D..............."}, g=0.25)]),
            dict(name="bridge", bars=8, prog="C", parts=[
                P("flute", play=["C"], oct=-1, v=0.68, orn=0.3), P("harp", pat="R5otfto5", v=0.42),
                P("choir", g=0.22, lo=53, hi=70), P("strings", g=0.22, lo=50, hi=67), P("cello_bass", g=0.24, lo=34)]),
            dict(name="A2", bars=16, prog="A", dyn=(0.88, 1.0), parts=[
                P("strings_mel", play=["A1"], v=0.62), P("horns", g=0.15, lo=50, hi=65),
                P("horn", play=[8, "A2"], v=0.62), P("strings_mel", play=[8, "A2"], oct=-1, v=0.42, g=0.8),
                P("choir", g=0.24, lo=53, hi=70), harp, P("cello_bass", g=0.33, lo=34), frame,
                P("sparkle", bell="glock", density=0.08, v=0.4, range=(77, 91))]),
            dict(name="B2", bars=8, prog="B", parts=[
                P("horn", play=["B"], oct=-1, v=0.6), P("celesta", play=["B"], delay=2, v=0.4, g=0.45, pan=0.35),
                P("strings", g=0.26, lo=50, hi=67), harp, P("cello_bass", g=0.3, lo=34), frame]),
            dict(name="outro", bars=6, prog="outro", dyn=(1.0, 0.55), parts=[
                P("horn", play=["hint"], v=0.45), harp, P("strings", g=0.22, lo=50, hi=67), P("choir", g=0.18, lo=53, hi=70),
                P("cello_bass", g=0.28, lo=34)]),
        ],
    )


def _embers():
    pick = P("lute", pat="Rotf5oto", v=0.5, base=40)
    light = P("lute", pat="R.o.5.t.", v=0.42, base=40)
    return dict(
        file="08_embers_under_snow", title="Embers Under Snow", seed=88, bpm=64, beat_units=2, meter=8,
        key=9, scale=[0, 2, 3, 5, 7, 8, 10], rev_time=3.0, rev_gain=0.45,
        master_eq=[(1500, 0), (3500, 1), (7000, 2), (10000, 0), (14000, -12)],
        progs={
            "intro": "Am F C E", "A1": "Am F C G Am F Dm E", "A2": "Am F C G Am F Dm|E Am",
            "B": "F C G Am F C Dm E", "C": "F G Em Am Dm G C E", "outro": "Am F Am Am",
        },
        themes={
            "A1": "A4:2 C5:2 E5:3 D5:1 | C5:4 A4:2 C5:2 | G4:3 E4:1 G4:2 C5:2 | D5:2 B4:2 G4:4 | A4:2 C5:2 E5:3 F5:1 | A5:3 G5:1 F5:2 E5:2 | D5:3 F5:1 E5:2 D5:2 | E5:2 B4:2 G#4:3 r:1",
            "A2": "A4:2 C5:2 E5:3 D5:1 | C5:4 A4:2 C5:2 | G4:3 E4:1 G4:2 C5:2 | D5:2 B4:2 G4:4 | A4:2 C5:2 E5:3 F5:1 | A5:3 G5:1 F5:2 E5:2 | F5:2 D5:2 B4:2 G#4:2 | A4:6 r:2",
            "B": "A4:4 C5:2 F5:2 | E5:4 D5:2 C5:2 | D5:3 B4:1 G4:4 | C5:2 B4:2 A4:4 | A4:2 C5:2 F5:3 G5:1 | E5:4 G5:4 | F5:3 E5:1 D5:2 C5:2 | B4:6 r:2",
            "C1": "A3:3 C4:1 F4:4 | G4:3 F4:1 D4:4 | E4:2 G4:2 B4:3 A4:1 | A4:6 r:2",
            "C2": "F5:3 E5:1 D5:2 A4:2 | B4:2 D5:2 G5:4 | E5:3 D5:1 C5:2 G4:2 | G#4:4 B4:2 E5:2",
            "frag": "A4:2 C5:2 E5:3 D5:1 | C5:4 A4:2 C5:2 | r:8 | A4:8",
        },
        sections=[
            dict(name="intro", bars=4, prog="intro", parts=[pick]),
            dict(name="A", bars=8, prog="A1", parts=[P("lute", play=["A1"], v=0.75, pan=0.1), light]),
            dict(name="A2", bars=8, prog="A2", parts=[P("cello", play=["A2"], oct=-1, v=0.72, pan=0.2), pick]),
            dict(name="B", bars=8, prog="B", parts=[P("cello", play=["B"], oct=-1, v=0.72, pan=0.2), pick]),
            dict(name="B2", bars=8, prog="B", parts=[P("lute", play=["B"], v=0.75, pan=0.1), light,
                                                    P("cello_bass", g=0.32, lo=33), P("strings", g=0.15, lo=52, hi=69)]),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C1"], v=0.72, pan=0.2),
                                                        P("lute", play=[4, "C2"], v=0.75, pan=0.1), light,
                                                        P("strings", g=0.22, lo=52, hi=69)]),
            dict(name="A3", bars=8, prog="A2", dyn=(0.9, 1.0), parts=[
                P("cello", play=["A2"], oct=-1, v=0.66, pan=0.2), P("strings_mel", play=["A2"], v=0.45, g=0.85),
                P("strings", g=0.22, lo=52, hi=69), pick]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.6), parts=[
                P("lute", play=["frag"], v=0.65), light, P("cello_bass", g=0.28, lo=33), P("strings", g=0.15, lo=52, hi=69)]),
        ],
    )


FANTASY = [_lantern_road(), _hollow(), _procession(), _embers()]

# ============================================================================= tavern set
# Tracks 9-17: nine more calm pieces in the manner of "Embers Under Snow" - tavern-like but
# mystical: fingerpicked lute or harp, cello, soft strings, flute / ocarina, now and then a low
# choir or a drone, a hand drum or no percussion at all.
#
#   9  The Slow Jig of Mistfall Pass     - D Mixolydian, 6/8 at 58, flute + lute, soft hand drum
#  10  Candlelight Waltz at the Waystation - G minor, 3/4 at 80, flute and cello over lute + harp
#  11  The Lamplighter's Ballad          - A Dorian, 70 bpm, lute ballad, low choir in the bridge
#  12  Smoke over the Old Shrine         - D Phrygian, 72 bpm, drone, lute ostinato, low choir
#  13  The Wheel-Fiddler of Greyhollow   - G Mixolydian, 76 bpm, hurdy-gurdy-like tune on G-D drone
#  14  Lanterns in Two Voices            - F major, 72 bpm, flute and lute call and answer, harp
#  15  Lament for a Fallen Lantern       - C minor, 60 bpm, cello lament, ends on a C major chord
#  16  Hearthfire at the Last Inn        - Eb major, 76 bpm, warm hearth song
#  17  Round of the Seven Lanterns       - E minor, 66 bpm, a four-voice round over a ground


def _mistfall_jig():
    # Opens with a bodhran-style hand drum alone, then a strummed lute; the bed is strummed, not picked.
    strum = P("strum", pat="D.uD.u", v=0.45, base=38, lo=50, hi=66)
    strum_l = P("strum", pat="d.....", v=0.4, base=38, lo=50, hi=66)
    drum = P("perc", pat={"dum": "D..d..", "tek": "..t..t"}, g=0.24)
    pizz = P("pizz", pat="R..5..", v=0.55, base=38)
    return dict(
        file="09_the_slow_jig_of_mistfall_pass", title="The Slow Jig of Mistfall Pass", seed=909, bpm=58,
        beat_units=3, meter=6, key=2, scale=[0, 2, 4, 5, 7, 9, 10], rev_time=2.8, rev_gain=0.42,
        master_eq=[(1500, 0), (3500, 2), (7000, 3), (10000, 0), (14000, -12)],
        progs={
            "drum": "D D", "pre": "C D", "A": "D C D G D C Em Am D C D G D C C D", "A2": "D C D G D C C D",
            "B": "G D C D G Em Am D G D C D G Em C D", "C": "Bm G A D Bm G C D", "outro": "D C D G D C D D",
        },
        themes={
            "A1": "A5:3 F#5:2 D5:1 | E5:2 G5:1 C5:3 | F#5:2 E5:1 D5:2 A4:1 | B4:3 G4:3 | A5:3 F#5:2 A5:1 | G5:2 E5:1 C5:2 E5:1 | D5:2 B4:1 G4:2 B4:1 | A4:3 C5:2 E5:1",
            "A2": "A5:3 F#5:2 D5:1 | E5:2 G5:1 C5:3 | F#5:2 E5:1 D5:2 A4:1 | B4:3 G4:3 | A5:3 F#5:2 A5:1 | G5:2 E5:1 C5:2 E5:1 | E5:2 D5:1 C5:2 A4:1 | D5:5 r:1",
            "B1": "B4:3 A4:2 G4:1 | F#4:3 D4:3 | E4:2 G4:1 C5:2 E5:1 | D5:5 r:1 | B4:2 D5:1 G5:2 D5:1 | E5:2 D5:1 B4:2 G4:1 | A4:2 C5:1 E5:2 C5:1 | D5:3 C5:2 A4:1",
            "B2": "B4:3 A4:2 G4:1 | F#4:3 D4:3 | E4:2 G4:1 C5:2 E5:1 | D5:5 r:1 | B4:2 D5:1 G5:2 D5:1 | E5:2 D5:1 B4:2 G4:1 | C5:2 E5:1 G5:2 E5:1 | D5:6",
            "C": "F#5:3 D5:2 B4:1 | G4:3 B4:2 D5:1 | E5:3 C#5:2 A4:1 | D5:5 r:1 | B4:2 D5:1 F#5:3 | G5:2 F#5:1 E5:2 D5:1 | E5:3 C5:3 | D5:3 A4:3",
            "frag": "A5:3 F#5:2 D5:1 | E5:2 G5:1 C5:3 | F#5:2 E5:1 D5:2 A4:1 | B4:3 G4:3 | r:6 | r:6 | r:6 | D5:6",
        },
        sections=[
            dict(name="drum", bars=2, prog="drum", parts=[P("perc", pat={"dum": "D.tD.t", "tek": "..t..t"}, g=0.3)]),
            dict(name="strum-in", bars=2, prog="pre", parts=[strum, drum]),
            dict(name="A", bars=16, prog="A", parts=[P("flute", play=["A1", "A2"], v=0.7, orn=0.25), strum, drum]),
            dict(name="B", bars=16, prog="B", parts=[P("lute", play=["B1", "B2"], v=0.75, pan=0.1), pizz, strum_l, drum]),
            dict(name="A2", bars=16, prog="A", parts=[P("lute", play=["A1"], v=0.75, pan=0.1),
                                                     P("flute", play=[8, "A2"], v=0.7, orn=0.4), strum_l,
                                                     P("cello_bass", g=0.3, lo=38), P("strings", g=0.14, lo=50, hi=69), drum]),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C"], oct=-1, v=0.72, pan=0.2),
                                                        P("drone", note=38, g=0.35), P("strings", g=0.18, lo=50, hi=69)]),
            dict(name="B2", bars=16, prog="B", parts=[P("flute", play=["B1", "B2"], v=0.7, orn=0.3), strum, pizz, drum]),
            dict(name="A3", bars=8, prog="A2", dyn=(0.92, 1.0), parts=[
                P("flute", play=["A2"], v=0.72, orn=0.3), P("strings_mel", play=["A2"], oct=-1, v=0.45, g=0.8),
                strum, P("cello_bass", g=0.32, lo=38), drum]),
            dict(name="outro", bars=8, prog="outro", dyn=(1.0, 0.6), parts=[
                P("lute", play=["frag"], v=0.7, pan=0.1), strum_l, P("strings", g=0.14, lo=50, hi=69)]),
        ],
    )


def _candlelight_waltz():
    # Opens with a harp glissando; the waltz bed is pizzicato strings (bass on 1, chords on 2 and 3).
    waltz = [P("pizz", pat="R.....", v=0.6, base=36), P("strum", pat="..x.x.", v=0.42, lo=55, hi=70, **{"with": "pizz"})]
    return dict(
        file="10_candlelight_waltz_at_the_waystation", title="Candlelight Waltz at the Waystation", seed=1010,
        bpm=80, beat_units=2, meter=6, key=7, scale=[0, 2, 3, 5, 7, 8, 10], rev_time=3.0, rev_gain=0.5,
        progs={
            "intro": "Gm D", "A": "Gm Cm F Bb Eb Cm Cm D Gm Cm F Bb Eb Cm D Gm",
            "B": "Bb F Gm Dm Eb Bb Cm D", "C": "Eb Bb Cm G Ab Eb Cm D", "outro": "Gm Cm F Bb Eb Cm D Gm",
        },
        themes={
            "A1": "D5:4 Bb4:2 | C5:2 Eb5:2 G5:2 | F5:4 C5:2 | D5:6 | G5:4 Eb5:2 | C5:4 Eb5:2 | Eb5:2 D5:2 C5:2 | D5:4 r:2",
            "A2": "D5:4 Bb4:2 | C5:2 Eb5:2 G5:2 | F5:4 C5:2 | D5:6 | G5:4 Eb5:2 | C5:4 Eb5:2 | C5:2 A4:2 F#4:2 | G4:4 r:2",
            "B": "F5:4 D5:2 | C5:4 A4:2 | Bb4:2 D5:2 G5:2 | F5:6 | G5:4 Bb4:2 | D5:4 F5:2 | Eb5:2 D5:2 C5:2 | A4:4 r:2",
            "C": "G3:4 Bb3:2 | F4:4 D4:2 | Eb4:4 G4:2 | B3:6 | C4:4 Eb4:2 | G4:4 Bb3:2 | C4:2 Eb4:2 G4:2 | F#4:6",
            "frag": "D5:4 Bb4:2 | C5:2 Eb5:2 G5:2 | F5:4 C5:2 | D5:6 | r:6 | r:6 | r:6 | G4:6",
        },
        sections=[
            dict(name="intro", bars=2, prog="intro", parts=[P("gliss", lo=55, hi=86, dur=1.6, v=0.5)] + waltz),
            dict(name="A", bars=16, prog="A", parts=[P("flute", play=["A1", "A2"], v=0.7, orn=0.2)] + waltz),
            dict(name="B", bars=8, prog="B", parts=[P("cello", play=["B"], oct=-1, v=0.72, pan=0.2),
                                                   P("strings", g=0.16, lo=50, hi=69), P("harp", pat="..o.t.", v=0.32, base=36)]
                 + waltz),
            dict(name="A2", bars=16, prog="A", parts=[P("cello", play=["A1"], oct=-1, v=0.72, pan=0.2),
                                                     P("flute", play=[8, "A2"], v=0.7, orn=0.35),
                                                     P("strings", g=0.16, lo=50, hi=69)] + waltz),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C"], v=0.72, pan=0.2),
                                                        P("strings", g=0.24, lo=50, hi=69),
                                                        P("gliss", lo=60, hi=84, dur=1.2, v=0.35, down=True)]),
            dict(name="B2", bars=8, prog="B", parts=[P("flute", play=["B"], v=0.7, orn=0.3),
                                                    P("celesta", play=["B"], oct=1, delay=3, v=0.35, g=0.35, pan=0.4)]
                 + waltz),
            dict(name="A3", bars=16, prog="A", dyn=(0.9, 1.0), parts=[
                P("strings_mel", play=["A1"], v=0.5, g=0.85), P("flute", play=[8, "A2"], v=0.72, orn=0.3),
                P("cello", play=[8, "A2"], oct=-1, v=0.55, g=0.8, pan=0.2), P("strings", g=0.18, lo=50, hi=69)] + waltz),
            dict(name="outro", bars=8, prog="outro", dyn=(1.0, 0.6), parts=[
                P("flute", play=["frag"], v=0.6), P("strings", g=0.14, lo=50, hi=69),
                P("harp", pat="R.o.t.", v=0.36, base=36)]),
        ],
    )


def _lamplighter():
    # Opens with an unaccompanied flute call; the lute sings over sustained strings and a pizzicato
    # walking bass instead of picking its own arpeggio.
    walk = P("pizz", pat="R.3.5.o.", v=0.55, base=36)
    sparse = P("lute", pat="R...t.5.", v=0.4, base=40)
    return dict(
        file="11_the_lamplighters_ballad", title="The Lamplighter's Ballad", seed=1111, bpm=70, beat_units=2,
        meter=8, key=9, scale=[0, 2, 3, 5, 7, 9, 10], rev_time=3.0, rev_gain=0.45, choir_vowel="oo",
        master_eq=[(1500, 0), (3500, 1), (7000, 2), (10000, 0), (14000, -12)],
        progs={
            "call": "Am Am", "A1": "Am D Am G C G D Am", "A2": "Am D Am G Em D Em|D Am",
            "B": "C G D Am C G D E", "C": "F G Am Em F G Am E", "outro": "Am D Am Am",
        },
        themes={
            "call": "A5:6 G5:2 | E5:4 D5:2 B4:2",
            "A1": "r:2 E5:1 F#5:3 E5:2 | D5:2 F#4:2 A4:4 | C5:3 B4:1 A4:2 E4:2 | G4:2 B4:2 D5:4 | E5:2 G5:2 F#5:1 E5:1 C5:2 | D5:4 B4:2 G4:2 | F#4:2 A4:2 D5:2 C5:2 | A4:6 r:2",
            "A2": "r:2 E5:1 F#5:3 E5:2 | D5:2 F#4:2 A4:4 | C5:3 B4:1 A4:2 E4:2 | G4:2 B4:2 D5:4 | B4:3 C5:1 D5:2 E5:2 | F#5:4 E5:2 D5:2 | E5:2 B4:2 A4:2 F#4:2 | A4:8",
            "B": "G4:2 C5:2 E5:4 | D5:3 B4:1 G4:4 | A4:2 D5:2 F#5:4 | E5:6 r:2 | E5:2 G5:2 E5:2 C5:2 | D5:2 B4:2 G4:4 | A4:3 B4:1 C5:2 D5:2 | B4:4 G#4:4",
            "C": "A3:4 C4:4 | B3:4 D4:4 | C4:3 B3:1 A3:4 | G3:4 B3:4 | C4:4 F4:4 | D4:4 G4:2 F4:2 | E4:4 C4:4 | B3:6 r:2",
            "frag": "r:2 E5:1 F#5:3 E5:2 | D5:2 F#4:2 A4:4 | r:8 | A4:8",
        },
        sections=[
            dict(name="call", bars=2, prog="call", parts=[P("flute", play=["call"], v=0.62, orn=0.5)]),
            dict(name="A", bars=8, prog="A1", parts=[P("lute", play=["A1"], v=0.78, pan=0.1), walk,
                                                    P("strings", g=0.16, lo=50, hi=67)]),
            dict(name="A2", bars=8, prog="A2", parts=[P("lute", play=["A2"], v=0.78, pan=0.1), walk,
                                                     P("strings", g=0.18, lo=50, hi=67)]),
            dict(name="B", bars=8, prog="B", parts=[P("lute", play=["B"], v=0.78, pan=0.1), walk,
                                                   P("strings", g=0.2, lo=52, hi=69)]),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C"], v=0.72, pan=0.2),
                                                        P("choir", g=0.2, lo=48, hi=62), sparse]),
            dict(name="A3", bars=8, prog="A1", parts=[P("flute", play=["A1"], v=0.68, orn=0.3), sparse, walk]),
            dict(name="B2", bars=8, prog="B", parts=[P("flute", play=["B"], v=0.68, orn=0.3),
                                                    P("lute", play=["B"], oct=-1, v=0.6, pan=0.1),
                                                    P("strings", g=0.16, lo=52, hi=69), walk]),
            dict(name="A4", bars=8, prog="A2", dyn=(0.92, 1.0), parts=[
                P("lute", play=["A2"], v=0.78, pan=0.1), P("cello", play=["A2"], oct=-1, v=0.5, g=0.8, pan=0.25),
                P("strings", g=0.18, lo=52, hi=69), P("choir", g=0.14, lo=48, hi=62), walk]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.6), parts=[
                P("lute", play=["frag"], v=0.68), P("strings", g=0.14, lo=50, hi=67)]),
        ],
    )


def _old_shrine():
    ost = P("lute", pat="R.o.f.o.", v=0.45, base=38)
    drum = P("perc", pat={"dum": "D.......d.......", "tek": "......t.....t.t."}, g=0.2)
    return dict(
        file="12_smoke_over_the_old_shrine", title="Smoke over the Old Shrine", seed=1212, bpm=72, beat_units=2,
        meter=8, key=2, scale=[0, 1, 3, 5, 7, 8, 10], rev_time=3.8, rev_gain=0.58, choir_vowel="oo",
        choir_mel_vowel="oo",
        progs={
            "intro": "Dm Eb Dm Dm", "A1": "Dm Eb Dm Bb Eb Dm Eb D", "A2": "Dm Eb Dm Bb Eb Dm Cm Dm",
            "B": "Gm Eb Bb F Gm Eb Cm D", "C": "Dm Eb Dm Eb Gm Eb Dm D", "outro": "Dm Eb Dm Dm",
        },
        themes={
            "A1": "A4:3 Bb4:1 A4:2 F4:2 | G4:2 Bb4:2 Eb5:3 D5:1 | D5:4 A4:4 | D5:3 C5:1 Bb4:4 | Bb4:3 G4:1 Eb5:4 | F5:3 Eb5:1 D5:4 | G5:2 F5:2 Eb5:2 D5:2 | F#4:2 A4:2 D5:4",
            "A2": "A4:3 Bb4:1 A4:2 F4:2 | G4:2 Bb4:2 Eb5:3 D5:1 | D5:4 A4:4 | D5:3 C5:1 Bb4:4 | Bb4:3 G4:1 Eb5:4 | F5:3 Eb5:1 D5:4 | Eb5:2 D5:2 C5:2 G4:2 | D5:6 r:2",
            "B": "D4:4 G4:4 | Bb4:6 G4:2 | F4:4 D4:4 | C4:4 F4:4 | G4:4 Bb4:4 | Bb4:3 C5:1 Bb4:2 G4:2 | G4:4 Eb4:4 | F#4:6 r:2",
            "C": "D5:1 Eb5:1 F5:2 Eb5:2 D5:2 | G5:4 Bb4:4 | A4:2 D5:2 F5:3 Eb5:1 | Eb5:4 G4:4 | Bb4:2 D5:2 G5:4 | G5:2 F5:2 Eb5:4 | D5:3 C5:1 A4:4 | F#4:4 A4:4",
            "frag": "A4:3 Bb4:1 A4:2 F4:2 | G4:2 Bb4:2 Eb5:3 D5:1 | r:8 | D4:8",
        },
        sections=[
            dict(name="intro", bars=4, prog="intro", dyn=(0.75, 1.0), parts=[P("drone", note=38, g=0.45), ost]),
            dict(name="A", bars=8, prog="A1", parts=[P("lute", play=["A1"], v=0.75, pan=0.1), ost,
                                                    P("drone", note=38, g=0.4), drum]),
            dict(name="A2", bars=8, prog="A2", parts=[P("ocarina", play=["A2"], v=0.7), ost,
                                                     P("drone", note=38, g=0.4), drum]),
            dict(name="B", bars=8, prog="B", parts=[P("choir_mel", play=["B"], v=0.7, g=0.9),
                                                   P("cello_bass", g=0.3, lo=36), P("strings", g=0.16, lo=50, hi=67),
                                                   P("harp", pat="R...5...", v=0.4, base=36)]),
            dict(name="bridge", bars=8, prog="C", parts=[P("flute", play=["C"], v=0.66, orn=0.4),
                                                        P("drone", note=38, g=0.42), ost, drum]),
            dict(name="A3", bars=8, prog="A1", dyn=(0.9, 1.0), parts=[
                P("lute", play=["A1"], v=0.75, pan=0.1), P("cello", play=["A1"], oct=-1, v=0.5, g=0.8, pan=0.25),
                P("choir", g=0.2, lo=48, hi=62), P("drone", note=38, g=0.4), ost, drum]),
            dict(name="B2", bars=8, prog="B", parts=[P("cello", play=["B"], v=0.68, pan=0.2),
                                                    P("choir", g=0.2, lo=48, hi=62), P("cello_bass", g=0.26, lo=36),
                                                    P("harp", pat="R...5...", v=0.4, base=36)]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.55), parts=[
                P("ocarina", play=["frag"], v=0.6), P("drone", note=38, g=0.4), ost]),
        ],
    )


def _wheel_fiddler():
    harp = P("harp", pat="R.o.5.o.", v=0.38, base=43)
    drum = P("perc", pat={"dum": "D...d...", "tek": "..t...t."}, g=0.18)
    drone = P("drone", note=43, fifth=True, g=0.5)
    return dict(
        file="13_the_wheel_fiddler_of_greyhollow", title="The Wheel-Fiddler of Greyhollow", seed=1313, bpm=76,
        beat_units=2, meter=8, key=7, scale=[0, 2, 4, 5, 7, 9, 10], rev_time=2.8, rev_gain=0.45,
        drone_kind="bowed",
        master_eq=[(1500, 0), (3500, 1), (7000, 2), (10000, 0), (14000, -12)],
        progs={
            "intro": "G F G G", "A": "G F G C G F C D G F G C G F F G",
            "B": "Em C G D Em Am C D", "C": "C G Am Em F C Am D", "outro": "G F G G",
        },
        themes={
            "A1": "D5:2 B4:1 C5:1 D5:2 G5:2 | F5:2 E5:1 D5:1 C5:4 | B4:2 D5:2 G4:2 B4:2 | C5:3 B4:1 A4:2 G4:2 | D5:2 G5:2 F5:2 D5:2 | C5:2 F5:2 A4:4 | E5:2 G5:2 E5:2 C5:2 | D5:6 r:2",
            "A2": "D5:2 B4:1 C5:1 D5:2 G5:2 | F5:2 E5:1 D5:1 C5:4 | B4:2 D5:2 G4:2 B4:2 | C5:3 B4:1 A4:2 G4:2 | D5:2 G5:2 F5:2 D5:2 | C5:2 F5:2 A4:4 | A4:2 C5:2 F5:2 E5:1 D5:1 | G4:6 r:2",
            "B": "B4:4 E5:2 G5:2 | G5:3 E5:1 C5:4 | D5:2 B4:2 G4:2 B4:2 | A4:6 r:2 | E5:2 G5:2 B5:3 A5:1 | A5:4 E5:4 | G5:2 E5:2 C5:2 E5:2 | D5:6 r:2",
            "C": "E5:4 G4:4 | B4:4 D5:4 | C5:6 B4:2 | B4:8 | A4:4 C5:4 | E5:4 G5:4 | E5:3 D5:1 C5:2 A4:2 | A4:8",
            "hint": "D5:2 B4:1 C5:1 D5:2 G5:2 | F5:2 E5:1 D5:1 C5:4 | B4:2 D5:2 G4:2 B4:2 | G4:8",
        },
        sections=[
            dict(name="intro", bars=4, prog="intro", dyn=(0.8, 1.0), parts=[drone, P("gurdy", play=["hint"], v=0.6)]),
            dict(name="A", bars=16, prog="A", parts=[P("gurdy", play=["A1", "A2"], v=0.7), drone, harp, drum]),
            dict(name="B", bars=8, prog="B", parts=[P("gurdy", play=["B"], v=0.68), P("lute", pat="Rotf5oto", v=0.45, base=40),
                                                   P("cello_bass", g=0.26, lo=36), drum]),
            dict(name="A2", bars=16, prog="A", parts=[P("flute", play=["A1"], v=0.68, orn=0.3),
                                                     P("gurdy", play=[8, "A2"], v=0.68), drone, harp, drum]),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C"], oct=-1, v=0.7, pan=0.2),
                                                        P("strings", g=0.2, lo=50, hi=69), harp]),
            dict(name="B2", bars=8, prog="B", dyn=(0.92, 1.0), parts=[
                P("gurdy", play=["B"], v=0.68), P("flute", play=["B"], oct=-1, v=0.5, g=0.8),
                P("lute", pat="Rotf5oto", v=0.45, base=40), P("cello_bass", g=0.28, lo=36), drum]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.55), parts=[drone, P("gurdy", play=["hint"], v=0.55), harp]),
        ],
    )


def _two_voices():
    # Opens with the lute alone, no accompaniment: it calls with a falling run, the flute answers.
    # Later a harp ostinato and a pizzicato bass join; the last duet is bare again.
    harp = P("harp", pat="Ro5oRo5o", v=0.34, base=41)
    walk = P("pizz", pat="R.3.5.3.", v=0.55, base=36)
    return dict(
        file="14_lanterns_in_two_voices", title="Lanterns in Two Voices", seed=1414, bpm=72, beat_units=2, meter=8,
        key=5, scale=[0, 2, 4, 5, 7, 9, 11], rev_time=3.0, rev_gain=0.48, levels={"flute": 0.42, "lute": 2.8},
        progs={
            "A1": "F C Dm Bb F C Bb C", "A2": "F C Dm Bb F C Bb|C F",
            "B": "Dm Am Bb F Gm Dm Bb C", "C": "Bb C Am Dm Gm C F F", "outro": "F C Bb F",
        },
        themes={
            "Lc": "C5:1 Bb4:1 A4:1 G4:1 F4:4 | E4:2 G4:2 C5:4 | r:16 | C5:1 Bb4:1 A4:1 G4:1 A4:2 C5:2 | E5:2 D5:2 C5:4 | r:16",
            "Fa1": "r:16 | F5:3 E5:1 D5:2 A4:2 | Bb4:2 D5:2 F5:4 | r:16 | D5:2 F5:2 Bb4:2 D5:2 | E5:2 G5:2 C5:4",
            "Fa2": "r:16 | F5:3 E5:1 D5:2 A4:2 | Bb4:2 D5:2 F5:4 | r:16 | D5:2 F5:2 C5:2 E5:2 | F5:6 r:2",
            "B": "F5:4 E5:2 D5:2 | C5:4 E5:4 | D5:3 C5:1 Bb4:4 | A4:6 r:2 | Bb4:2 D5:2 G5:4 | F5:3 E5:1 D5:4 | Bb4:2 D5:2 F5:3 E5:1 | E5:6 r:2",
            "C": "F4:2 Bb4:2 D5:4 | E5:3 D5:1 C5:4 | C5:2 E5:2 A5:4 | F5:4 D5:4 | D5:2 Bb4:2 G4:4 | E4:2 G4:2 C5:2 E5:2 | F5:4 C5:4 | A4:6 r:2",
            "frag": "C5:1 Bb4:1 A4:1 G4:1 F4:4 | E4:2 G4:2 C5:4 | r:8 | F4:8",
        },
        sections=[
            dict(name="A", bars=8, prog="A1", parts=[P("lute", play=["Lc"], v=0.8, pan=0.25),
                                                    P("flute", play=["Fa1"], v=0.7, orn=0.2, pan=-0.2)]),
            dict(name="A2", bars=8, prog="A2", parts=[P("lute", play=["Lc"], v=0.8, pan=0.25),
                                                     P("flute", play=["Fa2"], v=0.7, orn=0.35, pan=-0.2), harp,
                                                     P("cello_bass", g=0.24, lo=36)]),
            dict(name="B", bars=8, prog="B", parts=[P("flute", play=["B"], v=0.7, orn=0.3, pan=-0.2), walk,
                                                   P("lute", pat="R...o...", v=0.4, base=41)]),
            dict(name="bridge", bars=8, prog="C", parts=[P("lute", play=["C"], v=0.8, pan=0.2), harp,
                                                        P("strings", g=0.16, lo=50, hi=69)]),
            dict(name="A3", bars=8, prog="A2", parts=[P("lute", play=["Lc"], v=0.8, pan=0.25),
                                                     P("flute", play=["Fa2"], v=0.7, orn=0.35, pan=-0.2), harp,
                                                     P("strings", g=0.16, lo=50, hi=69), walk]),
            dict(name="B2", bars=8, prog="B", dyn=(0.92, 1.0), parts=[
                P("flute", play=["B"], v=0.7, orn=0.3, pan=-0.2), P("lute", play=["B"], oct=-1, v=0.65, pan=0.25),
                harp, P("strings", g=0.18, lo=50, hi=69), walk]),
            dict(name="A4", bars=8, prog="A2", dyn=(0.9, 0.9), parts=[
                P("lute", play=["Lc"], v=0.75, pan=0.25), P("flute", play=["Fa2"], v=0.65, orn=0.3, pan=-0.2)]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.7), parts=[P("lute", play=["frag"], v=0.7, pan=0.1)]),
        ],
    )


def _lament():
    # Opens with silence and a single bell, then a solo cello pickup (G-Ab-B) that becomes the motif.
    # The cello sings over a low drone; the harp only appears in the B section and the bridge.
    return dict(
        file="15_lament_for_a_fallen_lantern", title="Lament for a Fallen Lantern", seed=1515, bpm=60, beat_units=2,
        meter=8, key=0, scale=[0, 2, 3, 5, 7, 8, 10], rev_time=3.8, rev_gain=0.58, choir_vowel="oo",
        progs={
            "intro": "Cm G", "A1": "Cm Ab Fm G Cm Eb Fm G", "A2": "Cm Ab Fm G Cm Ab Fm|G Cm",
            "B": "Eb Bb Cm Ab Fm Bb Eb G", "C": "Ab Bb Gm Cm Fm Bb Ab G", "outro": "Cm Ab G C",
        },
        themes={
            "bell": "r:4 G5:4 | r:8",
            "pick": "r:8 | r:5 G3:1 Ab3:1 B3:1",
            "A1": "C4:6 Eb4:2 | Eb4:3 C4:1 Ab3:4 | F4:3 Ab4:1 G4:2 F4:2 | D4:4 r:1 G3:1 Ab3:1 B3:1 | C4:2 Eb4:2 G4:4 | Bb4:3 Ab4:1 G4:4 | Ab4:3 G4:1 F4:2 C4:2 | D4:4 r:1 G3:1 Ab3:1 B3:1",
            "A2": "C4:6 Eb4:2 | Eb4:3 C4:1 Ab3:4 | F4:3 Ab4:1 G4:2 F4:2 | D4:4 r:1 G3:1 Ab3:1 B3:1 | C4:2 Eb4:2 G4:4 | C5:4 Ab4:4 | F4:2 Ab4:2 G4:2 B3:2 | C4:6 r:2",
            "B": "G4:4 Bb4:4 | F4:4 D4:4 | Eb4:3 F4:1 G4:4 | C5:6 r:2 | Ab4:4 F4:2 C4:2 | D4:4 F4:2 Bb4:2 | G4:4 Eb4:4 | D4:4 B3:4",
            "C": "C5:4 Eb5:4 | D5:4 Bb4:4 | Bb4:4 G4:4 | C5:6 r:2 | Ab4:2 C5:2 F5:4 | F5:3 Eb5:1 D5:4 | C5:4 Eb4:4 | D5:4 B4:4",
            "frag": "C4:6 Eb4:2 | Eb4:3 C4:1 Ab3:4 | r:8 | C4:8",
            "endbell": "r:8 | r:8 | r:8 | r:4 G5:4",
        },
        sections=[
            dict(name="intro", bars=2, prog="intro", parts=[P("celesta", play=["bell"], v=0.55, pan=0.2),
                                                           P("cello", play=["pick"], v=0.7, pan=0.15)]),
            dict(name="A", bars=8, prog="A1", parts=[P("cello", play=["A1"], v=0.74, pan=0.15),
                                                    P("drone", note=36, g=0.32)]),
            dict(name="A2", bars=8, prog="A2", parts=[P("cello", play=["A2"], v=0.72, pan=0.15),
                                                     P("drone", note=36, g=0.3), P("strings", g=0.2, lo=50, hi=67)]),
            dict(name="B", bars=8, prog="B", parts=[P("ocarina", play=["B"], v=0.62),
                                                   P("cello_bass", g=0.3, lo=36), P("harp", pat="R...5...", v=0.38, base=36),
                                                   P("strings", g=0.16, lo=50, hi=67)]),
            dict(name="bridge", bars=8, prog="C", dyn=(0.88, 1.0), parts=[
                P("strings_mel", play=["C"], v=0.5, g=0.9), P("cello", play=["C"], oct=-1, v=0.6, g=0.8, pan=0.2),
                P("choir", g=0.2, lo=48, hi=62), P("harp", pat="R.5.o.t.", v=0.36, base=36)]),
            dict(name="A3", bars=8, prog="A2", parts=[P("cello", play=["A2"], v=0.7, pan=0.15),
                                                     P("strings", g=0.22, lo=50, hi=67), P("choir", g=0.16, lo=48, hi=62),
                                                     P("drone", note=36, g=0.28)]),
            dict(name="outro", bars=4, prog="outro", dyn=(1.0, 0.65), parts=[
                P("cello", play=["frag"], v=0.62, pan=0.15), P("strings", g=0.16, lo=50, hi=67),
                P("celesta", play=["endbell"], v=0.45, pan=0.2)]),
        ],
    )


def _hearthfire():
    # Opens with warm string chords swelling over a pizzicato walking bass, then the flute comes in on
    # a long-short G-F-G-Bb figure over off-beat harp; the lute "chuck" (a tavern oom-chuck) only joins
    # in the B sections.
    walk = P("pizz", pat="R.3.5.3.", v=0.58, base=34)
    chuck = P("strum", pat="..x...x.", v=0.42, lo=53, hi=67)
    drum = P("perc", pat={"shk": "..s...s...s...s."}, g=0.22)
    return dict(
        file="16_hearthfire_at_the_last_inn", title="Hearthfire at the Last Inn", seed=1616, bpm=76, beat_units=2,
        meter=8, key=3, scale=[0, 2, 4, 5, 7, 9, 11], rev_time=2.8, rev_gain=0.45,
        master_eq=[(1500, 0), (3500, 2), (7000, 3), (10000, 0), (14000, -12)],
        progs={
            "intro": "Eb Bb", "A": "Eb Bb Cm Ab Eb Bb Ab Bb Eb Bb Cm Ab Eb Bb Ab|Bb Eb",
            "A2": "Eb Bb Cm Ab Eb Bb Ab|Bb Eb", "B": "Ab Eb Fm Bb Ab Eb Fm Bb", "C": "Cm Gm Ab Eb Cm Gm F Bb",
            "outro": "Eb Bb Cm Ab Eb Ab Eb Eb",
        },
        themes={
            "A1": "G5:3 F5:1 G5:2 Bb5:2 | F5:3 D5:1 Bb4:4 | C5:2 Eb5:2 G5:3 F5:1 | Eb5:6 r:2 | G5:3 F5:1 Eb5:2 Bb4:2 | D5:2 F5:2 Bb4:4 | C5:3 Bb4:1 Ab4:2 C5:2 | Bb4:6 r:2",
            "A2": "G5:3 F5:1 G5:2 Bb5:2 | F5:3 D5:1 Bb4:4 | C5:2 Eb5:2 G5:3 F5:1 | Eb5:6 r:2 | G5:3 F5:1 Eb5:2 Bb4:2 | D5:2 F5:2 Bb4:4 | C5:2 Ab4:2 D5:2 F5:2 | Eb5:6 r:2",
            "B": "Ab4:2 C5:2 Eb5:4 | G5:4 Eb5:4 | F5:3 Eb5:1 C5:4 | D5:6 r:2 | C5:2 Eb5:2 Ab5:4 | G5:3 F5:1 Eb5:4 | Ab4:2 C5:2 F5:2 Eb5:2 | D5:6 r:2",
            "C": "Eb5:4 C5:4 | D5:4 Bb4:4 | C5:3 Bb4:1 Ab4:4 | G4:6 r:2 | G4:2 C5:2 Eb5:4 | D5:2 G5:2 F5:4 | A4:4 C5:4 | Bb4:6 r:2",
            "frag": "G5:3 F5:1 G5:2 Bb5:2 | F5:3 D5:1 Bb4:4 | C5:2 Eb5:2 G5:3 F5:1 | Eb5:6 r:2 | r:8 | r:8 | r:8 | Eb5:8",
        },
        sections=[
            dict(name="intro", bars=2, prog="intro", dyn=(0.4, 1.0), parts=[P("strings", g=0.3, lo=51, hi=70), walk]),
            dict(name="A", bars=16, prog="A", parts=[P("flute", play=["A1"], v=0.7, orn=0.25),
                                                    P("lute", play=[8, "A2"], oct=-1, v=0.78, pan=0.1), walk,
                                                    P("harp", pat="..o...t.", v=0.34, base=39),
                                                    P("strings", g=0.14, lo=51, hi=70), drum]),
            dict(name="B", bars=8, prog="B", parts=[P("cello", play=["B"], oct=-1, v=0.72, pan=0.2), walk, chuck,
                                                   P("strings", g=0.16, lo=51, hi=70)]),
            dict(name="A2", bars=8, prog="A2", parts=[P("flute", play=["A2"], v=0.7, orn=0.35),
                                                     P("strings_mel", play=["A2"], oct=-1, v=0.42, g=0.8),
                                                     walk, P("harp", pat="..o...t.", v=0.34, base=39), drum]),
            dict(name="bridge", bars=8, prog="C", parts=[P("lute", play=["C"], v=0.78, pan=0.1),
                                                        P("strings", g=0.22, lo=51, hi=70), P("choir", g=0.14, lo=50, hi=65),
                                                        P("cello_bass", g=0.26, lo=36)]),
            dict(name="B2", bars=8, prog="B", dyn=(0.92, 1.0), parts=[
                P("flute", play=["B"], v=0.7, orn=0.3), P("cello", play=["B"], oct=-1, v=0.55, g=0.8, pan=0.2),
                walk, chuck, P("strings", g=0.18, lo=51, hi=70), drum]),
            dict(name="outro", bars=8, prog="outro", dyn=(1.0, 0.6), parts=[
                P("lute", play=["frag"], oct=-1, v=0.75, pan=0.1), walk, P("strings", g=0.14, lo=51, hi=70)]),
        ],
    )


def _round():
    # Opens mid-canon with no intro: flute and lute start together on different phrases of the round,
    # as if it had been going on for a while; cello and a low choir join. The harp waits for round two.
    harp = P("harp", pat="R5otfto5", v=0.34, base=40)
    return dict(
        file="17_round_of_the_seven_lanterns", title="Round of the Seven Lanterns", seed=1717, bpm=66, beat_units=2,
        meter=8, key=4, scale=[0, 2, 3, 5, 7, 8, 10], rev_time=3.6, rev_gain=0.55, choir_vowel="oo",
        choir_mel_vowel="oo", levels={"flute": 0.36, "lute": 3.2, "choir_mel": 1.8},
        progs={"loop": "Em C G D", "C": "Am Em C B Am Em C B", "end": "Em C G Em"},
        themes={
            # the round: three 4-bar phrases over the same 4-bar ground, so every entry fits every other
            "P1": "B4:8 | C5:8 | B4:4 D5:4 | A4:8",
            "P2": "E5:2 G5:2 E5:2 B4:2 | E5:2 G5:2 C5:4 | D5:2 B4:2 G4:4 | F#4:2 A4:2 D5:4",
            "P3": "G4:1 A4:1 B4:2 E4:2 G4:2 | E4:1 F#4:1 G4:2 C5:2 G4:2 | D4:2 G4:2 B4:2 G4:2 | A4:2 F#4:2 D4:4",
            "C": "C4:4 E4:4 | G4:4 B3:4 | E4:3 F#4:1 G4:4 | F#4:6 r:2 | A4:4 C5:4 | B4:4 G4:4 | G4:2 E4:2 C4:4 | D#4:4 F#4:4",
            "end": "B4:8 | C5:8 | B4:4 D5:4 | B4:8",
        },
        sections=[
            dict(name="round", bars=24, prog="loop", parts=[
                P("flute", play=["P2", "P3", "P1", "P2", "P3", "P1"], v=0.66, pan=-0.3),
                P("lute", play=["P3", "P1", "P2", "P3", "P1", "P2"], v=0.72, pan=0.3),
                P("cello", play=[8, "P1", "P2", "P3", "P1"], oct=-1, v=0.6, pan=0.1),
                P("choir_mel", play=[12, "P1", "P2", "P3"], oct=-1, v=0.55, g=0.8)]),
            dict(name="bridge", bars=8, prog="C", parts=[P("cello", play=["C"], v=0.7, pan=0.15),
                                                        P("strings", g=0.22, lo=50, hi=67), P("choir", g=0.18, lo=48, hi=62),
                                                        P("harp", pat="R...5...", v=0.36, base=40)]),
            dict(name="round2", bars=16, prog="loop", dyn=(0.9, 1.0), parts=[
                P("strings_mel", play=["P1", "P2", "P3", "P1"], v=0.48, g=0.85),
                P("flute", play=[4, "P1", "P2", "P3"], v=0.64, pan=-0.3),
                P("lute", play=[8, "P1", "P2"], v=0.72, pan=0.3),
                P("ocarina", play=[12, "P1"], oct=-1, v=0.55, g=0.8, pan=0.15), harp, P("cello_bass", g=0.26, lo=36)]),
            dict(name="outro", bars=4, prog="end", dyn=(1.0, 0.6), parts=[
                P("flute", play=["end"], v=0.6, pan=-0.3), harp, P("strings", g=0.14, lo=50, hi=67)]),
        ],
    )


def decoded_peak(path):
    """Sample peak of an encoded file after decoding (Vorbis can overshoot the PCM it was given)."""
    r = subprocess.run([FFMPEG, "-v", "error", "-i", path, "-f", "f32le", "-"], capture_output=True)
    return float(np.abs(np.frombuffer(r.stdout, dtype=np.float32)).max())


TAVERN = [_mistfall_jig(), _candlelight_waltz(), _lamplighter(), _old_shrine(), _wheel_fiddler(), _two_voices(),
          _lament(), _hearthfire(), _round()]
for _spec in TAVERN:
    _spec.setdefault("ceiling", 0.85)  # plucked lute and harp attacks: leave headroom for the Vorbis encode
ALL_SONGS = SONGS + FANTASY + TAVERN  # 1-4: the original set, 5-8: calm fantasy, 9-17: tavern set


def check_themes(spec):
    """Every theme must fill whole bars."""
    for name, th in spec["themes"].items():
        units = sum(d for _, d in parse_theme(th))
        assert units % spec["meter"] == 0, (spec["title"], name, units)


def main():
    os.makedirs(OUT, exist_ok=True)
    args = sys.argv[1:]
    pick = []
    while args:
        a = args.pop(0)
        if a == "--set":
            which = args.pop(0)
            pick += {"original": [1, 2, 3, 4], "fantasy": [5, 6, 7, 8], "tavern": list(range(9, 18))}[which]
        else:
            pick.append(int(a))
    pick = pick or list(range(1, len(ALL_SONGS) + 1))
    for n in pick:
        spec = ALL_SONGS[n - 1]
        if n > len(SONGS):
            check_themes(spec)
            song = FantasySong(spec)
            song.render()
            wav = os.path.join(OUT, spec["file"] + ".wav")
            lufs, peak = master_calm(song.out, wav, spec.get("ceiling", 0.9))
        else:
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
        if n > len(SONGS) + len(FANTASY) and decoded_peak(ogg) > 0.97:  # tavern set: keep decoded peaks < 0.98
            subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", wav, "-af", "volume=0.94", "-c:a", "libvorbis",
                            "-q:a", "4", "-metadata", "title=" + spec["title"], "-metadata", "artist=Hushward", ogg],
                           check=True)
        os.remove(wav)
        print("%-28s %5.1f s  %.1f LUFS  peak %.2f  %.1f MB" % (
            spec["title"], song.out.shape[1] / SR, lufs or 0, peak, os.path.getsize(ogg) / 1e6))


if __name__ == "__main__":
    main()
