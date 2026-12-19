"""Draws MarketPulse's icon (amber pulse line on a dark tile) as PNGs with only the stdlib."""
import os
import struct
import sys
import zlib

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
SS = 4  # supersampling for smooth edges


def in_rrect(x, y, x0, y0, x1, y1, r):
    if not (x0 <= x <= x1 and y0 <= y <= y1):
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


PULSE = [(0.12, 0.60), (0.32, 0.60), (0.42, 0.40), (0.52, 0.76), (0.63, 0.26), (0.72, 0.52), (0.88, 0.52)]


def pixel(u, v):
    """u, v in 0..1. Returns RGBA: a rising pulse line on a dark tile with an amber glow."""
    if not in_rrect(u, v, 0.02, 0.02, 0.98, 0.98, 0.22):
        return (0, 0, 0, 0)
    d = min(seg_dist(u, v, *PULSE[i], *PULSE[i + 1]) for i in range(len(PULSE) - 1))
    if d < 0.055:
        return (251, 191, 36, 255)
    glow = max(0.0, 1 - (d - 0.055) / 0.12)
    base = tuple(int(a + (b - a) * v) for a, b in zip((30, 36, 48), (12, 15, 20)))
    return tuple(int(c + (g - c) * glow * 0.35) for c, g in zip(base, (217, 119, 6))) + (255,)


def render(size):
    rows = []
    n = size * SS
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(SS):
                for sx in range(SS):
                    p = pixel((x * SS + sx + 0.5) / n, (y * SS + sy + 0.5) / n)
                    a = p[3]
                    acc[0] += p[0] * a
                    acc[1] += p[1] * a
                    acc[2] += p[2] * a
                    acc[3] += a
            a = acc[3]
            if a:
                row += bytes([acc[0] // a, acc[1] // a, acc[2] // a, a // (SS * SS)])
            else:
                row += bytes(4)
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for s in (16, 32, 48, 128):
        with open(os.path.join(OUT, f"icon{s}.png"), "wb") as f:
            f.write(render(s))
    print("icons written to", os.path.abspath(OUT), file=sys.stderr)
