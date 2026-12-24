"""Generate Starlight Score PWA icons from the favicon's design.

Run: python scripts/generate-pwa-icons.py
Outputs PNGs under public/icons/ (normal 192/512, maskable 512, Apple 180).
No third-party artwork: the star mark derives from public/favicon.svg.
"""
from __future__ import annotations

import os
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "icons")
SIZE = 1024

STAR = [
    (32, 11), (37.3, 23.1), (51, 25.4), (41.4, 34), (44.3, 48),
    (32, 40.7), (19.7, 48), (22.6, 34), (13, 25.4), (26.7, 23.1),
]
DOT = (48, 15, 3)


def gradient() -> Image.Image:
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    t = (xx + yy) / (2 * (SIZE - 1))
    c0 = np.array([0xFF, 0x82, 0xB4], dtype=float)
    c1 = np.array([0xEF, 0x4B, 0x93], dtype=float)
    c2 = np.array([0x75, 0x57, 0xF2], dtype=float)
    out = np.empty((SIZE, SIZE, 3), dtype=np.uint8)
    first = t <= 0.52
    s1 = t[first] / 0.52
    out[first] = (c0 * (1 - s1[:, None]) + c1 * s1[:, None]).astype(np.uint8)
    s2 = (t[~first] - 0.52) / 0.48
    out[~first] = (c1 * (1 - s2[:, None]) + c2 * s2[:, None]).astype(np.uint8)
    return Image.fromarray(out, "RGB")


def draw_mark(image: Image.Image, scale: float = 1.0) -> None:
    draw = ImageDraw.Draw(image)
    cx = cy = 32
    pts = [
        ((cx + (x - cx) * scale) / 64 * SIZE, (cy + (y - cy) * scale) / 64 * SIZE)
        for x, y in STAR
    ]
    draw.polygon(pts, fill=(255, 255, 255, 255))
    dx, dy, dr = DOT
    r = dr * scale / 64 * SIZE
    px, py = (cx + (dx - cx) * scale) / 64 * SIZE, (cy + (dy - cy) * scale) / 64 * SIZE
    draw.ellipse((px - r, py - r, px + r, py + r), fill=(0xFF, 0xE0, 0x8A, 255))


def normal_icon(size: int) -> Image.Image:
    bg = gradient().convert("RGBA")
    mark = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw_mark(mark)
    bg = Image.alpha_composite(bg, mark)
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, SIZE - 1, SIZE - 1), radius=288, fill=255)
    bg.putalpha(mask)
    return bg.resize((size, size), Image.Resampling.LANCZOS)


def full_bleed_icon(size: int, mark_scale: float = 1.0) -> Image.Image:
    bg = gradient().convert("RGBA")
    mark = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw_mark(mark, mark_scale)
    return Image.alpha_composite(bg, mark).convert("RGB").resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    normal_icon(192).save(os.path.join(OUT, "icon-192.png"))
    normal_icon(512).save(os.path.join(OUT, "icon-512.png"))
    full_bleed_icon(512, 0.88).save(os.path.join(OUT, "icon-maskable-512.png"))
    full_bleed_icon(180, 0.92).save(os.path.join(OUT, "apple-touch-icon.png"))
    print("wrote icons to", OUT)


if __name__ == "__main__":
    main()
