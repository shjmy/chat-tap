"""Writes the app's chimes as raw 16-bit mono PCM at 44100 Hz (the BUSY Bar's .snd format).

Run: python3 tools/make-sounds.py  (writes src/sounds/*.snd). Soft bell tones, no samples from anywhere.
"""
import math
import struct
from pathlib import Path

RATE = 44100
OUT = Path(__file__).resolve().parent.parent / "src" / "sounds"


def bell(freq, start, length, gain=1.0):
    """One soft bell note: a sine with a quiet octave partial and an exponential decay."""
    return (freq, start, length, gain)


def render(notes, seconds, volume=0.35):
    n = int(RATE * seconds)
    buf = [0.0] * n
    for freq, start, length, gain in notes:
        s0 = int(start * RATE)
        for i in range(int(length * RATE)):
            j = s0 + i
            if j >= n:
                break
            t = i / RATE
            attack = min(1.0, t / 0.005)
            env = attack * math.exp(-t * 6.0 / length)
            v = math.sin(2 * math.pi * freq * t) + 0.25 * math.sin(2 * math.pi * freq * 2 * t)
            buf[j] += gain * env * v
    peak = max(1e-9, max(abs(x) for x in buf))
    scale = volume * 32767 / peak
    return b"".join(struct.pack("<h", int(x * scale)) for x in buf)


C6, E6, G6, C7, A5, E5, B6 = 1046.5, 1318.5, 1568.0, 2093.0, 880.0, 659.3, 1975.5

SOUNDS = {
    # First-time chatter: one short, quiet blip.
    "hi": render([bell(G6, 0, 0.18, 0.8)], 0.2, 0.25),
    # Small supporter moments (tiers 1-2): one bell.
    "chime": render([bell(E6, 0, 0.45)], 0.45),
    # Bigger moments (tier 3): three rising notes.
    "chime3": render([bell(C6, 0, 0.4), bell(E6, 0.1, 0.4), bell(G6, 0.2, 0.5)], 0.7),
    # Top tiers (4-5): an arpeggio that ends on a held high note.
    "fanfare": render([bell(C6, 0, 0.4), bell(E6, 0.09, 0.4), bell(G6, 0.18, 0.4), bell(C7, 0.27, 0.9), bell(B6, 0.45, 0.6, 0.4)], 1.2),
    # Mod signal: a distinct falling two-tone, so it is never mistaken for a supporter.
    "mod": render([bell(A5, 0, 0.25), bell(E5, 0.16, 0.35)], 0.5),
}

OUT.mkdir(parents=True, exist_ok=True)
for name, data in SOUNDS.items():
    (OUT / f"{name}.snd").write_bytes(data)
    print(f"{name}.snd {len(data)} bytes")
