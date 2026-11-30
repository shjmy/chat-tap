#!/usr/bin/env python3
"""Writes Chat Tap's card effects as BUSY Bar animations (.anim), which the bar itself plays at 25 frames a second.

Run: python3 tools/make-anims.py  (writes src/animations/fx_*.anim). Standard library only.

One file per card colour: tiers 2 to 5, the thank-you card and the first-time chatter's hello. Each file has
three sections:
  enter  the build-up (bigger tiers wait longer), the card opening from the middle rows, a flash that fades,
         and sparks that fly out, slow down and fall. Ends on the resting border.
  idle   the resting border, looped while the card is held. Tiers 4 and 5: two comets chase around it.
  close  the card closes to a line that pulls into a dot.
The art is transparent where the card shows through: the app draws the name, amount and icon underneath.

All art here is drawn by code written for Chat Tap. The file layout follows the BUSY Bar's documented
animation container (a "bicycle1" header, named frame ranges, and per frame a change mask with the pixels
that changed, stored as BGRA).
"""
import math
import random
import struct
from pathlib import Path

W, H, FPS = 72, 16, 25
OUT = Path(__file__).resolve().parent.parent / "src" / "animations"
WHITE = (255, 255, 255)

# Main colours, the same as src/core/tiers.ts (tiers) and src/views/icons.ts (thanks, first).
# tests/anims.test.ts checks that these stay in step with the app.
PALETTES = {
    "t2": "#B07CFF",
    "t3": "#3ADCB4",
    "t4": "#5AA0FF",
    "t5": "#FF6464",
    "thanks": "#FF7AA8",
    "first": "#7CE05A",
}
# Build-up frames before the card opens (40 ms each). Greetings never wait.
CHARGE = {"t2": 5, "t3": 8, "t4": 10, "t5": 10, "thanks": 0, "first": 0}
# Sparks at the reveal.
SPARKS = {"t2": 0, "t3": 10, "t4": 16, "t5": 22, "thanks": 8, "first": 6}
OPEN_FRAMES = 24
CLOSE_FRAMES = 14
IDLE_FRAMES = 50  # 2 s loop for the comet border


def hexrgb(h):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def scale(c, k):
    return tuple(min(255, round(v * k)) for v in c)


def clamp01(t):
    return max(0.0, min(1.0, t))


def ease_out(t):
    return 1 - (1 - clamp01(t)) ** 3


def ease_in(t):
    return clamp01(t) ** 3


def steps(v, n):
    """Quantise a fade, so fewer pixels change from frame to frame (smaller file, calmer on LEDs)."""
    return round(v * n) / n


class Frame:
    """A 72x16 canvas of straight-alpha RGBA pixels."""

    def __init__(self, fill=(0, 0, 0, 0)):
        self.px = [fill] * (W * H)

    def set(self, x, y, rgba):
        if 0 <= x < W and 0 <= y < H:
            self.px[y * W + x] = rgba

    def put(self, x, y, rgb, a):
        """Paint `rgb` with opacity `a` over what is there."""
        if not (0 <= x < W and 0 <= y < H) or a <= 0:
            return
        a = min(1.0, a)
        r, g, b, ua = self.px[y * W + x]
        ua /= 255
        oa = a + ua * (1 - a)
        under = (r, g, b)
        rgb_out = tuple(round((rgb[i] * a + under[i] * ua * (1 - a)) / oa) for i in range(3))
        self.px[y * W + x] = rgb_out + (round(oa * 255),)

    def pixels(self):
        # Transparent pixels are stored as zeros, so an empty area never counts as changed.
        return [p if p[3] else (0, 0, 0, 0) for p in self.px]


def ring():
    """The border's pixels, clockwise from the top left."""
    pts = [(x, 0) for x in range(W)] + [(W - 1, y) for y in range(1, H)]
    pts += [(x, H - 1) for x in range(W - 2, -1, -1)] + [(0, y) for y in range(H - 2, 0, -1)]
    return pts


RING = ring()


def border(f, main, light, phase, comets, strength=1.0):
    """A dim 1 px frame; with comets, two bright heads with fading tails chase around it (phase 0..1 = half a lap)."""
    dark = scale(main, 0.45)
    for x, y in RING:
        f.put(x, y, dark, 0.9 * strength)
    if not comets:
        return
    n = len(RING)
    for comet in (0, 1):
        head = (phase + comet) * n / 2
        for k in range(18):
            x, y = RING[int(head - k) % n]
            glow = (1 - k / 18) ** 1.8
            f.put(x, y, mix(light, WHITE, 0.6) if k < 2 else light, steps(glow, 8) * strength)


def charge(main, light, count):
    """Black; two sparks race in from the sides, speeding up, and meet in the middle as it warms up."""
    out = []
    for i in range(count):
        f = Frame((0, 0, 0, 255))
        t = (i + 1) / count
        reach = ease_in(t) * 0.75 + t * 0.25
        for side in (-1, 1):
            hx = 35.5 + side * 36 * (1 - reach)
            for k in range(14):
                x = round(hx + side * k)
                a = (1 - k / 14) ** 1.5
                col = WHITE if k == 0 else mix(light, main, k / 14)
                for y in (7, 8):
                    f.put(x, y, col, a)
        glow = t * t
        for dx in range(-2, 3):
            for y in (7, 8):
                f.put(35 + dx, y, light, glow * (1 - abs(dx) / 3))
        out.append(f)
    return out


def opening(name, main, light, comets):
    """The card opens from the middle rows (eased, with a bright lip), a flash fades, sparks fly and fall."""
    rnd = random.Random(name)
    sparks = []
    for _ in range(SPARKS[name]):
        ang = rnd.uniform(0, 2 * math.pi)
        sp = rnd.uniform(1.6, 5.2)
        sparks.append([35.5, 7.5, math.cos(ang) * sp * 1.9, math.sin(ang) * sp * 0.55, rnd.uniform(0.6, 1.0)])
    tier5 = name == "t5"
    out = []
    for i in range(OPEN_FRAMES):
        f = Frame()
        # The resting border fades in over the last frames, so "enter" runs straight into "idle".
        if i >= OPEN_FRAMES - 10:
            border(f, main, light, 0.0, comets, strength=steps((i - (OPEN_FRAMES - 10) + 1) / 10, 5))
        # Flash: bright in the middle rows, fading fast. Changes only every other frame (12.5 fps).
        flash = math.exp(-(i - i % 2) / 2.4)
        if flash > 0.08:
            col = mix(main, WHITE, min(1.0, flash * 1.3))
            # Only the middle rows light up; the edges stay calm (and the file stays small).
            for y in range(3, H - 3):
                d = abs(y - 7.5) / 5
                a = steps(flash * (1 - 0.7 * d) * 0.8, 4)
                for x in range(W):
                    f.put(x, y, col, a)
        # Tier 5: a light band sweeps across once after the flash.
        if tier5 and 6 <= i < 18:
            bx = round(-10 + (i - 6) / 11 * (W + 10))
            for x in range(bx, bx + 10):
                for y in range(H):
                    f.put(x, y, light, 0.55 * (1 - abs(x - bx - 5) / 6))
        # Sparks: drag and a little gravity; white heads fade to the tier colour.
        for s in sparks:
            life = s[4] - i / 24
            if life <= 0:
                continue
            col = WHITE if life > 0.6 else light if life > 0.4 else main if life > 0.2 else scale(main, 0.5)
            f.put(round(s[0]), round(s[1]), col, min(1.0, life * 3))
            f.put(round(s[0] - s[2] * 0.6), round(s[1] - s[3] * 0.6), main, min(1.0, life * 1.5) * 0.6)
            s[0] += s[2]
            s[1] += s[3]
            s[2] *= 0.86
            s[3] = s[3] * 0.9 + 0.09
        # Opening: black bars leave towards the top and bottom over the first 8 frames.
        gap = ease_out(i / 8) * 8.6
        if gap < 8.5:
            for y in range(H):
                d = abs(y - 7.5) + 0.5
                cover = clamp01(d - gap)
                if cover > 0:
                    for x in range(W):
                        f.set(x, y, (0, 0, 0, round(255 * cover)))
                elif d - gap > -1.0:
                    for x in range(W):
                        f.put(x, y, light, 0.8)
        out.append(f)
    return out


def idle(main, light, comets):
    if not comets:
        f = Frame()
        border(f, main, light, 0.0, False)
        return [f]
    out = []
    for i in range(IDLE_FRAMES):
        f = Frame()
        border(f, main, light, (i - i % 2) / IDLE_FRAMES, True)  # moves every other frame
        out.append(f)
    return out


def closing(main, light, comets):
    """The card closes to a bright line, the line pulls into a dot, then black."""
    out = []
    shut = 9
    for i in range(CLOSE_FRAMES):
        if i < shut:
            f = Frame()
            gap = (1 - ease_in((i + 1) / shut)) * 8 + 1
            border(f, main, light, 0.0, comets, strength=max(0.0, 1 - i / 3))
            for y in range(H):
                d = abs(y - 7.5) + 0.5
                cover = clamp01(d - gap)
                if cover > 0:
                    for x in range(W):
                        f.set(x, y, (0, 0, 0, round(255 * cover)))
            if i >= shut - 3:
                k = (i - (shut - 3) + 1) / 3
                for x in range(W):
                    for y in (7, 8):
                        f.put(x, y, light, k)
        else:
            f = Frame((0, 0, 0, 255))
            t = (i - shut + 1) / (CLOSE_FRAMES - shut)
            half = (1 - ease_out(t)) * 36
            if i < CLOSE_FRAMES - 1:
                for x in range(W):
                    d = abs(x - 35.5)
                    if d <= half + 1:
                        a = min(1.0, half + 1 - d)
                        col = WHITE if d < 2 else light
                        for y in (7, 8):
                            f.put(x, y, col, a * (1 - t * 0.3))
        out.append(f)
    return out


# ---- the container ----

MASK_NONE, MASK_ALL, MASK_BITS = 0, 1, 4


def pack(frames, sections):
    """sections: [(name, first, last)]. A section's first frame is stored whole; others store only changed pixels."""
    secs = [("default", 0, len(frames) - 1)] + sections
    starts = {first for _, first, _ in secs}
    blobs = []
    prev = None
    max_mask = max_px = 0
    for i, frame in enumerate(frames):
        px = frame.pixels()
        if prev is None or i in starts:
            changed = [True] * len(px)
        else:
            changed = [a != b for a, b in zip(px, prev)]
        data = b"".join(bytes((p[2], p[1], p[0], p[3])) for p, c in zip(px, changed) if c)
        bits = 0
        mask = b""
        if not any(changed):
            kind = MASK_NONE
        elif all(changed):
            kind = MASK_ALL
        else:
            kind, bits = MASK_BITS, len(changed)
            mask = bytes(
                sum(128 >> k for k in range(8) if j + k < bits and changed[j + k]) for j in range(0, bits, 8)
            )
        blobs.append(struct.pack("<BHH", kind << 4, bits, len(data)) + mask + data)
        max_mask = max(max_mask, bits)
        max_px = max(max_px, len(data))
        prev = px
    table_len = sum(12 + len(n) + 1 for n, _, _ in secs)
    offsets, at = [], 34 + table_len
    for b in blobs:
        offsets.append(at)
        at += len(b)
    header = struct.pack(
        "<8sBBBBHHBBIIII", b"bicycle1", 0, W, H, 2, max_mask, max_px, FPS, 0,
        table_len, sum(map(len, blobs)), len(secs), len(frames),
    )
    table = b"".join(struct.pack("<III", a, b, offsets[a]) + n.encode() + b"\0" for n, a, b in secs)
    return header + table + b"".join(blobs)


def build(name, colour):
    main = hexrgb(colour)
    light = mix(main, WHITE, 0.45)
    comets = name in ("t4", "t5")
    enter = charge(main, light, CHARGE[name]) + opening(name, main, light, comets)
    rest = idle(main, light, comets)
    close = closing(main, light, comets)
    frames = enter + rest + close
    a, b = len(enter), len(enter) + len(rest)
    sections = [("enter", 0, a - 1), ("idle", a, b - 1), ("close", b, len(frames) - 1)]
    return pack(frames, sections), sections


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, colour in PALETTES.items():
        data, sections = build(name, colour)
        (OUT / f"fx_{name}.anim").write_bytes(data)
        spans = ", ".join(f"{n} {b - a + 1}" for n, a, b in sections)
        print(f"fx_{name}.anim  {len(data):6d} bytes  ({spans} frames)")


if __name__ == "__main__":
    main()
