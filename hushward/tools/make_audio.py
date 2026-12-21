#!/usr/bin/env python3
"""Synthesises Hushward's sounds (no samples, no third-party audio). Writes 16-bit mono WAVs to
assets/audio/. Loops are built from whole cycles so they repeat without clicks.
Run: python3 tools/make_audio.py
"""
import os
import wave
import numpy as np

SR = 22050
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "audio")
rng = np.random.default_rng(7)


def write(name, x):
    x = np.clip(x, -1.0, 1.0)
    os.makedirs(OUT, exist_ok=True)
    with wave.open(os.path.join(OUT, name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32000).astype("<i2").tobytes())
    print(name, len(x) / SR, "s")


def lowpass(x, cutoff):
    # one-pole low-pass, run forward then backward (zero phase)
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    acc = 0.0
    for i in range(len(x) - 1, -1, -1):
        acc = (1 - a) * y[i] + a * acc
        y[i] = acc
    return y


def loop_crossfade(x, fade):
    """Make x loop seamlessly by crossfading its tail into its head."""
    n = len(x) - fade
    out = x[:n].copy()
    ramp = np.linspace(0, 1, fade)
    out[:fade] = x[:fade] * ramp + x[n:] * (1 - ramp)
    return out


# --- Pilgrim voices: a soft sung "oo" per pilgrim, each on a note of a D minor pentatonic chord.
# Loop length 8 s; vibrato and breathing at whole-cycle rates so the loop is seamless.
LOOP = 8.0
N = int(SR * LOOP)
t = np.arange(N) / SR
notes = [146.83, 174.61, 220.00, 261.63, 293.66, 349.23, 440.00, 196.00]  # D3 F3 A3 C4 D4 F4 A4 G3
for i, f0 in enumerate(notes):
    f = round(f0 * LOOP) / LOOP                       # whole cycles in the loop
    vib_rate = (4 + i % 3) / LOOP * 4                 # 2..3 Hz, whole cycles
    phase = 2 * np.pi * np.cumsum(f * (1 + 0.006 * np.sin(2 * np.pi * vib_rate * t))) / SR
    phase *= (f * LOOP * 2 * np.pi) / phase[-1] if phase[-1] else 1  # land exactly on a cycle
    # "oo" vowel: strong fundamental, weak 2nd/3rd, a little breath noise
    v = np.sin(phase) + 0.35 * np.sin(2 * phase) + 0.12 * np.sin(3 * phase) + 0.05 * np.sin(5 * phase)
    breath = lowpass(rng.standard_normal(N), 900) * 0.25
    # slow swell: each singer breathes on its own cycle (1 or 2 swells per loop)
    swells = 1 + (i % 2)
    env = 0.55 + 0.45 * np.sin(2 * np.pi * swells * t / LOOP + i) ** 2
    x = (v * 0.8 + breath * 0.3) * env
    write(f"voice_{i}.wav", x / np.max(np.abs(x)) * 0.5)

# --- Wind: band-limited noise with slow gusts, 12 s seamless loop
N2 = int(SR * 12.0)
noise = rng.standard_normal(N2 + SR)
wind = lowpass(noise, 380) - lowpass(noise, 60)
gust = 0.5 + 0.5 * np.sin(2 * np.pi * np.arange(N2 + SR) / SR / 6.0) ** 2
wind = loop_crossfade(wind * gust, SR)
write("wind.wav", wind / np.max(np.abs(wind)) * 0.6)

# --- Beacon bell: inharmonic partials, long decay
dur = 5.0
tt = np.arange(int(SR * dur)) / SR
partials = [(1.0, 1.0), (2.76, 0.5), (5.4, 0.25), (8.93, 0.12), (0.5, 0.35)]
bell = sum(a * np.sin(2 * np.pi * 293.66 * r * tt) * np.exp(-tt * (0.8 + r * 0.4)) for r, a in partials)
bell *= np.minimum(1, tt / 0.004)
write("bell.wav", bell / np.max(np.abs(bell)) * 0.8)

# --- Carve rumble: low crumbling noise burst
dur = 0.9
tt = np.arange(int(SR * dur)) / SR
r = lowpass(rng.standard_normal(len(tt)), 220) * np.exp(-tt * 5)
crackle = (rng.random(len(tt)) > 0.985) * rng.standard_normal(len(tt)) * np.exp(-tt * 8) * 0.4
rumble = r + lowpass(crackle, 2500)
write("rumble.wav", rumble / np.max(np.abs(rumble)) * 0.8)

# --- Raise: a deeper, softer grinding swell
dur = 1.0
tt = np.arange(int(SR * dur)) / SR
g = lowpass(rng.standard_normal(len(tt)), 140) * np.sin(np.pi * tt / dur)
write("grind.wav", g / np.max(np.abs(g)) * 0.7)

# --- Quieted: a voice falling away into nothing
dur = 3.0
tt = np.arange(int(SR * dur)) / SR
f = 293.66 * np.exp(-tt * 0.35)
ph = 2 * np.pi * np.cumsum(f) / SR
q = (np.sin(ph) + 0.3 * np.sin(2 * ph)) * np.exp(-tt * 1.3) * np.minimum(1, tt / 0.05)
q = lowpass(q, 1200)
write("quiet.wav", q / np.max(np.abs(q)) * 0.6)
