"""
Paints the arena's five tiling textures: apps/web/public/textures/arena/*.webp.

Packed snow for the floor, planks for the ramps, ice blocks for the walls, a woven band for the
warnings and a snow cap melting over ice for the edges. Flat tones with hard steps, like the rest
of the game. Every one repeats without a seam (the edge band only sideways).

    python3 scripts/arena/textures.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/textures/arena"
N = 1024


def rgb(hex_: str) -> np.ndarray:
    return np.array([int(hex_[i : i + 2], 16) for i in (1, 3, 5)], float)


def noise(shape: tuple[int, int], cells: tuple[int, int], seed: int) -> np.ndarray:
    """Smooth noise in 0..1 that wraps: `cells` is how many bumps fit across (rows, columns)."""
    grid = np.random.default_rng(seed).random(cells)
    axes = []
    for n, c in zip(shape, cells):
        t = np.arange(n) / n * c
        i = t.astype(int)
        f = t - i
        axes.append((i % c, (i + 1) % c, f * f * (3 - 2 * f)))
    (r0, r1, fr), (c0, c1, fc) = axes
    fr = fr[:, None]
    top = grid[np.ix_(r0, c0)] * (1 - fc) + grid[np.ix_(r0, c1)] * fc
    low = grid[np.ix_(r1, c0)] * (1 - fc) + grid[np.ix_(r1, c1)] * fc
    return top * (1 - fr) + low * fr


def step(x: np.ndarray, at: float, soft: float = 0.012) -> np.ndarray:
    t = np.clip((x - at) / soft + 0.5, 0, 1)
    return (t * t * (3 - 2 * t))[..., None]


def lay(under: np.ndarray, colour: str, mask: np.ndarray) -> np.ndarray:
    return under + (rgb(colour) - under) * mask


def save(name: str, pixels: np.ndarray, quality: int = 82) -> None:
    image = Image.fromarray(np.clip(pixels, 0, 255).astype(np.uint8))
    image.save(OUT / f"{name}.webp", quality=quality, method=6)
    print(f"{name}: {image.width}x{image.height}, {(OUT / f'{name}.webp').stat().st_size / 1024:.0f} KB")


def floor() -> None:
    """Snow trodden flat: near white, soft blue hollows, wind ripples, and ice showing where it's worn through."""
    s = (N, N)
    base = np.broadcast_to(rgb("#f6faff"), (N, N, 3)).copy()
    big = noise(s, (5, 5), 1) * 0.6 + noise(s, (11, 11), 2) * 0.3 + noise(s, (29, 29), 3) * 0.1
    out = lay(base, "#e6f0fd", step(big, 0.52, 0.03))
    out = lay(out, "#d8e7fb", step(big, 0.63, 0.02))
    # Ripples the wind left, only on the high snow.
    y = np.arange(N)[:, None] / N
    x = np.arange(N)[None, :] / N
    bend = noise(s, (4, 4), 5) * 0.5 + noise(s, (9, 9), 6) * 0.16
    ripple = np.sin((y * 13 + x * 4 + bend * 3) * 2 * np.pi)
    out = lay(out, "#dfebfc", step(ripple, 0.86, 0.1) * (1 - step(big, 0.5, 0.06)))
    # Ice, worn through.
    worn = noise(s, (4, 4), 11) * 0.62 + noise(s, (13, 13), 12) * 0.38
    ice = step(worn, 0.71, 0.01)
    rim = step(worn, 0.695, 0.01)
    out = lay(out, "#ffffff", rim)
    out = lay(out, "#b9dcfb", ice)
    out = lay(out, "#a2cff8", ice * step(noise(s, (17, 17), 13), 0.55, 0.05))
    # Boot scuffs and pits.
    pits = noise(s, (90, 90), 21)
    out = lay(out, "#cfe0f8", step(pits, 0.93, 0.03) * 0.8)
    save("floor_panel", out)


def ice_wall() -> None:
    """Blocks of ice in courses: a lit top edge, clear faces with streaks caught in them, snow in the joints."""
    k = 2
    n = N * k
    image = Image.new("RGB", (n, n), "#d9ecff")
    d = ImageDraw.Draw(image)
    rows = 4
    h = n / rows
    faces = ["#8ec6f7", "#7bb8f3", "#9ccffa", "#86bff5"]
    for r in range(rows):
        cuts = np.array([[0.0, 0.36, 0.7], [0.18, 0.52, 0.86], [0.06, 0.44, 0.74], [0.24, 0.6, 0.92]][r])
        for i, u in enumerate(cuts):
            w = ((np.roll(cuts, -1)[i] - u) % 1) * n
            for wrap in (0, -n):
                x0, y0 = u * n + wrap, r * h
                x1, y1 = x0 + w, y0 + h
                g = 13 * k
                c = 26 * k
                box = [(x0 + g + c, y0 + g), (x1 - g - c * 0.6, y0 + g), (x1 - g, y0 + g + c), (x1 - g, y1 - g - c * 0.8), (x1 - g - c, y1 - g), (x0 + g + c * 0.5, y1 - g), (x0 + g, y1 - g - c), (x0 + g, y0 + g + c * 0.7)]
                d.polygon(box, fill="#3f7fd0")
                t = 7 * k
                inner = [(x + (t if x < (x0 + x1) / 2 else -t), y + (t if y < (y0 + y1) / 2 else -t * 1.6)) for x, y in box]
                d.polygon(inner, fill=faces[(r * 2 + i) % 4])
                # The lit bevel along the top, the dark one at the foot.
                d.polygon([inner[0], inner[1], (inner[1][0] - 18 * k, inner[1][1] + 26 * k), (inner[0][0] + 10 * k, inner[0][1] + 26 * k)], fill="#dff1ff")
                d.polygon([inner[5], inner[4], (inner[4][0] - 14 * k, inner[4][1] - 22 * k), (inner[5][0] + 20 * k, inner[5][1] - 22 * k)], fill="#5f9fe6")
                # Facets and streaks.
                a = 0.24 + 0.4 * ((r * 3 + i) % 3) / 2
                fx = x0 + w * a
                d.polygon([(fx, y0 + g + t + 26 * k), (fx + w * 0.2, y0 + g + t + 26 * k), (fx + w * 0.02, y1 - g - t * 1.6 - 22 * k), (fx - w * 0.1, y1 - g - t * 1.6 - 22 * k)], fill="#a9d8fc")
                for q in range(2):
                    sx = x0 + w * (0.68 + 0.12 * q)
                    d.line([(sx, y0 + h * 0.34), (sx - h * 0.16, y0 + h * (0.6 + 0.08 * q))], fill="#e9f6ff", width=6 * k)
    save("wall_panel", np.asarray(image.resize((N, N), Image.LANCZOS), float))


def planks() -> None:
    """The ramps: planks laid across, worn pale down the middle, pegged at both ends, snow blown in from the sides."""
    count = 7
    out = np.zeros((N, N, 3))
    y = np.arange(N)
    x = np.arange(N)
    tones = ["#b5733f", "#a9683a", "#bf7d47", "#a5633a", "#b87641", "#ad6c3c", "#c08049"]
    row = (y * count / N).astype(int)
    along = (y * count / N) % 1
    for i in range(count):
        out[row == i] = rgb(tones[i])
    s = (N, N)
    grain = noise(s, (210, 5), 31) * 0.6 + noise(s, (420, 9), 32) * 0.4
    out = lay(out, "#8f5630", step(grain, 0.68, 0.06) * 0.75)
    out = lay(out, "#d29a63", step(1 - grain, 0.7, 0.06) * 0.6)
    middle = np.exp(-(((x / N - 0.5) / 0.23) ** 2))[None, :] + (noise(s, (7, 6), 33) - 0.5) * 0.5
    out = lay(out, "#d7a670", step(middle, 0.72, 0.05) * 0.4)
    a = np.broadcast_to(along[:, None], s)
    out = lay(out, "#e0b27c", ((a > 0.05) & (a < 0.1))[..., None] * 0.8)
    out = lay(out, "#4a2b20", ((a < 0.045) | (a > 0.965))[..., None] * 1.0)
    xx, yy = np.meshgrid(x, along * N / count)
    for px in (0.13, 0.87):
        out = lay(out, "#4a2b20", (np.hypot(xx - px * N, yy - N / count * 0.52) < 13)[..., None] * 1.0)
    # Snow drifted over both ends.
    edge = np.minimum(x, N - 1 - x)[None, :] / N
    drift = edge - 0.028 - 0.055 * noise(s, (14, 3), 34) - 0.02 * noise(s, (47, 3), 35)
    out = lay(out, "#c3d9f7", 1 - step(drift, 0.013, 0.004))
    out = lay(out, "#fbfdff", 1 - step(drift, 0.0, 0.004))
    save("ramp_grip", out)


def woven() -> None:
    """The warning band: yellow diamonds on deep blue, like the weave on a yak blanket. Reads the same in both directions."""
    y, x = np.mgrid[0:N, 0:N] / N * 4
    d = np.abs((x % 1) - 0.5) + np.abs((y % 1) - 0.5)
    thread = (np.sin(x * 2 * np.pi * 16) * 0.5 + np.sin(y * 2 * np.pi * 16) * 0.5) * 0.012
    d = d + thread
    out = np.broadcast_to(rgb("#23377f"), (N, N, 3)).copy()
    out = lay(out, "#ff6b5b", (1 - step(d, 0.47, 0.02)) * 1.0)
    out = lay(out, "#ffd23f", (1 - step(d, 0.38, 0.02)) * 1.0)
    out = lay(out, "#23377f", (1 - step(d, 0.17, 0.02)) * 1.0)
    out = lay(out, "#f7fbff", (1 - step(d, 0.09, 0.02)) * 1.0)
    save("hazard_stripe", out)


def trim() -> None:
    """The edges: a cap of snow with drips of ice running out from under it."""
    k = 2
    w, h = 1024 * k, 380 * k
    image = Image.new("RGB", (w, h), "#7fbcf4")
    d = ImageDraw.Draw(image)
    for i in range(9):
        x = i * w / 9
        c = ["#93cbf9", "#74b2f0", "#86c1f6"][i % 3]
        d.polygon([(x, 0), (x + w / 9, 0), (x + w / 9 + (30 if i % 2 else -34) * k * (i < 8), h), (x + (-34 if i % 2 else 30) * k * (i > 0), h)], fill=c)

    def drips(count: int, base: float, low: float, seed: int, colour: str, off: float) -> None:
        r = np.random.default_rng(seed)
        points = []
        for i in range(count):
            u = (i + off) / count
            deep = base + low * r.random() ** 1.6
            half = 0.5 / count
            for t in np.linspace(-1, 1, 17):
                points.append(((u + t * half) * w, (base + (deep - base) * (1 - abs(t) ** 2.2)) * h))
        for wrap in (-w, 0, w):
            shape = [(x + wrap, y) for x, y in points]
            d.polygon([(shape[0][0], -4), *shape, (shape[-1][0], -4)], fill=colour)

    drips(8, 0.5, 0.42, 3, "#4f8fdc", 0.5)
    drips(8, 0.46, 0.42, 3, "#d3eaff", 0.5)
    drips(13, 0.36, 0.3, 5, "#a9c8f3", 0.3)
    drips(13, 0.32, 0.3, 5, "#fbfdff", 0.3)
    save("edge_trim", np.asarray(image.resize((1024, 380), Image.LANCZOS), float))


if __name__ == "__main__":
    floor()
    ice_wall()
    planks()
    woven()
    trim()
