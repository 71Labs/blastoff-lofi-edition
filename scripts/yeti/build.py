"""
Builds the game's yetis: apps/web/public/models/yeti.glb.

One body and a wardrobe on the crew's 24-bone skeleton (it and its clips come from rig.glb beside
this file). The head, the gear and both textures are the sculpt's own (sculpt.py), boiled down by
bake.py. Each vertex carries a region (fur, skin, ink, gear...) in its texture coordinate; the game
paints regions from a small palette per character (game/actors/yeti.ts), so the whole crew shares
one mesh. A second coordinate places the face and fur textures. The ink outline is another,
inside-out shell in the same mesh, which the material pushes out.

    python3 scripts/yeti/build.py
"""
import io
import json
import struct
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

import sculpt

HERE = Path(__file__).parent
OUT = HERE.parent.parent / "apps/web/public/models/yeti.glb"
BAKED = np.load(HERE / "baked/yeti.npz")
FACE_AT, FACE_SPAN, FUR_SPAN = np.array((0, 0.665)), 0.52, 0.4  # as in bake.py
HEAD_AT, HEAD_SIZE = np.array((0, 0.40, 0.07)), 0.88
FUR, FUR_SHADE, SKIN, SKIN_DARK, INK, WHITE, GEAR_A, GEAR_B = range(8)

# --------------------------------------------------------------------------- the skeleton

raw = (HERE / "rig.glb").read_bytes()
json_len = struct.unpack("<I", raw[12:16])[0]
RIG = json.loads(raw[20 : 20 + json_len])
RIG_BIN = raw[28 + json_len :]
JOINTS = [RIG["nodes"][n]["name"] for n in RIG["skins"][0]["joints"]]
J = {name: i for i, name in enumerate(JOINTS)}

# Where each joint rests (bind pose, y up, facing +z, the body 2 units tall).
REST = {
    "Hips": (0.004, -0.12, 0.024), "Spine02": (0.004, -0.01, 0.037), "Spine01": (0.004, 0.099, 0.05), "Spine": (0.004, 0.209, 0.063),
    "neck": (0, 0.338, 0.073), "Head": (0, 0.418, 0.08),
}
for side, x in (("Left", 1), ("Right", -1)):
    REST |= {
        side + "UpLeg": (0.107 * x, -0.175, 0.026), side + "Leg": (0.154 * x, -0.395, 0.035), side + "Foot": (0.186 * x, -0.79, -0.063),
        side + "ToeBase": (0.243 * x, -0.958, 0.085), side + "Arm": (0.199 * x, 0.23, 0.045), side + "ForeArm": (0.377 * x, 0, -0.037), side + "Hand": (0.489 * x, -0.188, 0.011),
    }
R = {k: np.array(v, float) for k, v in REST.items()}

# --------------------------------------------------------------------------- a mesh in parts


class Part:
    def __init__(self, pos, nrm, tri, region, joints, weights, outline=True):
        self.pos, self.nrm, self.tri = np.asarray(pos, float), np.asarray(nrm, float), np.asarray(tri, int)
        n = len(self.pos)
        self.region = np.full(n, region)
        self.joints, self.weights = np.broadcast_to(joints, (n, 4)).copy(), np.broadcast_to(weights, (n, 4)).copy()
        # True: an ink line all round. "fur": only where nothing is close behind it, so the inside stays clean.
        self.outline, self.push = outline, None


def on(*bones):
    """Rigid to a bone, or shared: on(("Head", .7), ("neck", .3))."""
    bones = [(b, 1.0) if isinstance(b, str) else b for b in bones] + [("Hips", 0.0)] * (4 - len(bones))
    return [J[b] for b, _ in bones], [w for _, w in bones]


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def frame(d):
    """Two directions across `d`."""
    d = unit(d)
    a = unit(np.cross(d, (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)))
    return a, np.cross(d, a), d


def ellipsoid(c, r, region, bones, u=10, v=7, axis=None, outline=True):
    """An ellipsoid; `axis` turns its y toward a direction."""
    c, r = np.array(c, float), np.array(r, float)
    p, n, t = [(0, 1, 0)], [(0, 1, 0)], []
    for i in range(1, v):
        a = np.pi * i / v
        for j in range(u):
            b = 2 * np.pi * (j + 0.5 * (i % 2)) / u
            p.append((np.sin(a) * np.cos(b), np.cos(a), np.sin(a) * np.sin(b)))
    p.append((0, -1, 0))
    p = np.array(p)
    ring = lambda i, j: 1 + (i - 1) * u + j % u
    for j in range(u):
        t.append((0, ring(1, j + 1), ring(1, j)))
        t.append((len(p) - 1, ring(v - 1, j), ring(v - 1, j + 1)))
        for i in range(1, v - 1):
            t += [(ring(i, j), ring(i, j + 1), ring(i + 1, j)), (ring(i, j + 1), ring(i + 1, j + 1), ring(i + 1, j))]
    n = unit(p / r)
    p = p * r
    if axis is not None:
        a, b, d = frame(axis)
        m = np.stack([b, d, a])
        p, n = p @ m, n @ m
    j, w = on(*bones)
    return Part(p + c, n, t, region, j, w, outline)


def capsule(a, b, ra, rb, region, bones, u=7, rings=2, outline=True):
    """A rounded limb from a to b."""
    a, b = np.array(a, float), np.array(b, float)
    x, y, d = frame(b - a)
    rows = [(a, ra, -np.pi / 2 * (1 - i / rings)) for i in range(1, rings + 1)] + [(b, rb, np.pi / 2 * i / rings) for i in range(rings)]
    p, n = [a - d * ra], [-d]
    for c, r, t in rows:
        for j in range(u):
            q = 2 * np.pi * j / u
            m = (x * np.cos(q) + y * np.sin(q)) * np.cos(t) + d * np.sin(t)
            p.append(c + m * r)
            n.append(m)
    p.append(b + d * rb)
    n.append(d)
    t, k = [], len(rows)
    for j in range(u):
        g = lambda i, jj: 1 + i * u + jj % u
        t += [(0, g(0, j + 1), g(0, j)), (len(p) - 1, g(k - 1, j), g(k - 1, j + 1))]
        for i in range(k - 1):
            t += [(g(i, j), g(i, j + 1), g(i + 1, j)), (g(i, j + 1), g(i + 1, j + 1), g(i + 1, j))]
    jo, w = on(*bones)
    return Part(p, n, t, region, jo, w, outline)


def tuft(base, tip, width, flat, up, region, joints, weights, outline=True):
    """A lock of fur: a flat pyramid from `base` to `tip`, thin along `up`."""
    base, tip, up = np.array(base, float), np.array(tip, float), unit(up)
    d = unit(tip - base)
    side = unit(np.cross(d, up))
    up = np.cross(side, d)
    ring = [side * width, up * width * flat, -side * width, -up * width * flat]
    p = [base + r for r in ring] + [tip]
    n = [unit(unit(r) + d * 0.35 + up * 0.4) for r in ring] + [unit(d + up)]
    return Part(p, n, [((i + 1) % 4, i, 4) for i in range(4)], region, joints, weights, outline)


def ring_strip(rows, region, bones, closed=True, outline=True):
    """A skin through rings of points (each the same length)."""
    rows = np.array(rows, float)
    k, u = rows.shape[:2]
    p = rows.reshape(-1, 3)
    t = []
    for i in range(k - 1):
        for j in range(u if closed else u - 1):
            a, b, c, d = i * u + j, i * u + (j + 1) % u, (i + 1) * u + j, (i + 1) * u + (j + 1) % u
            t += [(a, b, c), (b, d, c)]
    t = np.array(t)
    n = np.zeros_like(p)
    f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    for i in range(3):
        np.add.at(n, t[:, i], f)
    j, w = on(*bones)
    return Part(p, unit(n), t, region, j, w, outline)


# --------------------------------------------------------------------------- fur: smooth shapes


def seg(p, a, b, ra, rb):
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def oval(p, c, r):
    c, r = np.array(c, float), np.array(r, float)
    k0, k1 = np.linalg.norm((p - c) / r, axis=-1), np.linalg.norm((p - c) / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def blend(ds, k):
    """A smooth union of many shapes."""
    ds = np.stack(ds)
    m = ds.min(0)
    return m - k * np.log(np.exp(-(ds - m) / k).sum(0))


def skin_of(shapes, k, cell, region, reach=0.045):
    """Surface nets over the union; each vertex follows the bones of the shapes nearest it."""
    f = lambda p: blend([s(p) for s, _ in shapes], k)
    lo, hi = np.array([-0.75, -1.05, -0.45]), np.array([0.75, 1.2, 0.55])
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    axes = [lo[i] + cell * np.arange(n[i]) for i in range(3)]
    g = np.stack(np.meshgrid(*axes, indexing="ij"), -1)
    v = f(g)
    inside = v < 0
    corner = np.stack([inside[i : n[0] - 1 + i, j : n[1] - 1 + j, l : n[2] - 1 + l] for i in (0, 1) for j in (0, 1) for l in (0, 1)])
    mixed = corner.any(0) & ~corner.all(0)
    ids = -np.ones(mixed.shape, int)
    cells = np.argwhere(mixed)
    ids[mixed] = np.arange(len(cells))
    p = lo + (cells + 0.5) * cell

    def grad(p):
        e = 1e-3
        return np.stack([f(p + np.eye(3)[i] * e) - f(p - np.eye(3)[i] * e) for i in range(3)], -1) / (2 * e)

    for _ in range(4):
        q = grad(p)
        p = p - (f(p) / np.maximum((q * q).sum(-1), 1e-6))[:, None] * q
    tri = []
    for ax in range(3):
        o1, o2 = (ax + 1) % 3, (ax + 2) % 3
        a, b = [slice(None)] * 3, [slice(None)] * 3
        a[ax], b[ax] = slice(0, -1), slice(1, None)
        for c in np.argwhere(inside[tuple(a)] != inside[tuple(b)]):
            if c[o1] == 0 or c[o2] == 0:
                continue
            q = []
            for d1, d2 in ((0, 0), (1, 0), (1, 1), (0, 1)):
                i = c.copy()
                i[o1] -= d1
                i[o2] -= d2
                q.append(ids[tuple(i)] if (i < np.array(ids.shape)).all() else -1)
            if min(q) < 0:
                continue
            if not inside[tuple(c)]:
                q.reverse()
            tri += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
    nrm = unit(grad(p))
    w = np.zeros((len(p), len(JOINTS)))
    ds = np.stack([s(p) for s, _ in shapes])
    pull = np.exp(-(ds - ds.min(0)) / reach)
    for (_, bones), row in zip(shapes, pull):
        for b, bw in [(b, 1.0) if isinstance(b, str) else b for b in bones]:
            w[:, J[b]] += row * bw
    top = np.argsort(-w, 1)[:, :4]
    tw = np.take_along_axis(w, top, 1)
    return Part(p, nrm, tri, region, top, tw / tw.sum(1, keepdims=True)), f, grad


def downy(p, bone):
    """Which way the fur lies at `p`: down the limb it's on, down the back and chest."""
    for s in ("Left", "Right"):
        for a, b in (("Arm", "ForeArm"), ("ForeArm", "Hand")):
            if bone == s + a:
                return unit(R[s + b] - R[s + a]) + np.array((0, -0.25, 0))
    return np.array((0.35 * p[0], -1.0, 0.0))


def curl(base, d, n, long, wide, lift, joints, weights, bend=0.35):
    """A lock that rises off the skin and curls back toward it, as drawn fur does."""
    d, n = unit(d), unit(n)
    side = unit(np.cross(d, n))
    n = np.cross(side, d)
    mid, tip = base + d * long * 0.5 + n * lift, base + d * long * (1 - bend * 0.2) - n * long * bend * 0.35 + n * lift * 0.4
    points = [base - side * wide, base + n * wide * 0.6, base + side * wide, mid - side * wide * 0.72, mid + n * wide * 0.4, mid + side * wide * 0.72, tip]
    shade = [unit(n - side * 0.35), n, unit(n + side * 0.35)] * 2 + [unit(n + d * 0.4)]
    tri = [(0, 1, 4), (0, 4, 3), (1, 2, 5), (1, 5, 4), (2, 0, 3), (2, 3, 5), (3, 4, 6), (4, 5, 6), (5, 3, 6)]
    a, b, c = (np.array(points[i]) for i in tri[0])
    if np.cross(b - a, c - a) @ (n * 1.0 - side) < 0:
        tri = [t[::-1] for t in tri]
    q = Part(points, shade, tri, FUR, joints, weights, "fur")
    q.push = np.array([unit(-side - n * 0.2), n, unit(side - n * 0.2)] * 2 + [unit(d + n * 0.4)])
    return q


def coat(parts, fur, f, grad, flow, gap, length, width, lift, keep, rng, sway=0.25):
    """
    Locks all over a furry shape, about `gap` apart, lying along `flow` with their tips lifted off
    it: from any side the edge is ragged. They shade like the skin under them (their own way only a
    little), so the inside stays clean and the shadow's edge breaks up.
    """
    a, b, c = (fur.pos[fur.tri[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    pick = rng.choice(len(area), 9000, p=area / area.sum())
    r1, r2 = np.sqrt(rng.random(9000))[:, None], rng.random(9000)[:, None]
    spots = (1 - r1) * a[pick] + r1 * (1 - r2) * b[pick] + r1 * r2 * c[pick]
    spots = spots[keep(spots)]
    kept = np.zeros((0, 3))
    for p in spots:
        if len(kept) == 0 or ((kept - p) ** 2).sum(1).min() > gap * gap:
            kept = np.vstack([kept, p])
    normals = unit(grad(kept))
    near = np.argmin(((fur.pos[None] - kept[:, None]) ** 2).sum(-1), 1)
    for p, n, i in zip(kept, normals, near):
        bone = JOINTS[fur.joints[i][0]]
        d = np.asarray(flow(p, bone), float)
        d = unit(d - n * (d @ n))
        side = np.cross(d, n)
        d = unit(d + side * rng.uniform(-sway, sway))
        side = np.cross(d, n)
        long, wide = length * rng.uniform(0.8, 1.25), width * rng.uniform(0.85, 1.15)
        root = p - d * long * 0.3 - n * 0.012
        points = [root - side * wide, root + n * wide * 0.55, root + side * wide, p + d * long * 0.7 + n * lift * rng.uniform(0.7, 1.3)]
        shade = [unit(n * 1.0 - side * 0.35), n, unit(n + side * 0.35), unit(n + d * 0.45)]
        q = Part(points, shade, [(0, 1, 3), (1, 2, 3), (2, 0, 3)], FUR, fur.joints[i], fur.weights[i], "fur")
        # The outline pushes out along the lock's own shape, not the skin's.
        q.push = np.array([unit(-side - n * 0.2), n, unit(side - n * 0.2), unit(d + n * 0.6)])
        parts.append(q)


def body():
    parts, rng = [], np.random.default_rng(7)
    shapes = [
        (lambda p: oval(p, (0, -0.11, 0.03), (0.20, 0.19, 0.165)), ["Hips"]),
        (lambda p: oval(p, (0, 0.03, 0.04), (0.215, 0.20, 0.175)), ["Spine02", "Spine01"]),
        (lambda p: oval(p, (0, 0.18, 0.04), (0.27, 0.155, 0.175)), ["Spine"]),
        (lambda p: seg(p, (0, 0.27, 0.045), (0, 0.40, 0.07), 0.155, 0.12), ["neck", "Spine"]),
    ]
    for s, x in (("Left", 1), ("Right", -1)):
        at = lambda b: R[s + b]
        shapes += [
            (lambda p, a=at("Arm"), b=at("ForeArm"): seg(p, a + (0.014 * x, 0.004, 0), b, 0.142, 0.1), [s + "Arm"]),
            (lambda p, a=at("ForeArm"), b=at("Hand"): seg(p, a, b, 0.1, 0.098), [s + "ForeArm"]),
            (lambda p, a=at("UpLeg"), b=at("Leg"): seg(p, a + (0, 0.02, 0), b, 0.142, 0.118), [s + "UpLeg"]),
            (lambda p, a=at("Leg"), b=at("Foot"): seg(p, a, b + (0, 0.05, 0.01), 0.118, 0.118), [s + "Leg"]),
        ]
    fur, f, grad = skin_of(shapes, 0.022, 0.074, FUR)
    fur.outline = "fur"
    parts.append(fur)
    coat(parts, fur, f, grad, downy, 0.07, 0.125, 0.052, 0.034, lambda p: p[:, 1] < 0.4, rng)

    def cuff(c, d, r, count, length, bones):
        """A shaggy ring of long locks where the fur ends."""
        a, b, d = frame(d)
        jo, we = on(*bones)
        for ring, (back, long) in enumerate(((0.0, 1.0), (0.045, 0.9))):
            for i in range(count):
                q = 2 * np.pi * (i + 0.5 * ring) / count
                out = a * np.cos(q) + b * np.sin(q)
                base = c + out * r - d * back
                tip = base + unit(d + out * 0.28) * length * long * rng.uniform(0.85, 1.25)
                side = np.cross(d, out)
                w = 1.25 * np.pi * r / count
                lock = Part([base - side * w, base + out * 0.03, base + side * w, tip], [unit(out - side * 0.4), out, unit(out + side * 0.4), unit(out + d * 0.5)], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], FUR, jo, we, "fur")
                lock.push = np.array([-side, out, side, unit(d + out * 0.4)])
                parts.append(lock)

    for s, x in (("Left", 1), ("Right", -1)):
        toward = unit(R[s + "Hand"] - R[s + "ForeArm"])
        cuff(R[s + "Hand"] - toward * 0.01, toward, 0.088, 9, 0.105, [(s + "ForeArm", 0.7), (s + "Hand", 0.3)])
        cuff(R[s + "Foot"] + (0, 0.03, 0.01), np.array((0, -1.0, 0.05)), 0.112, 11, 0.105, [(s + "Leg", 0.7), (s + "Foot", 0.3)])
    # The jaw's shadow on the neck and chest, its edge as ragged as the locks.
    shaded = lambda p: (p[:, 1] > 0.3 + 1.4 * p[:, 0] ** 2) & (np.abs(p[:, 0]) < 0.2)
    for q in parts:
        root = q.pos if len(q.pos) > 8 else np.repeat(q.pos[1:2], len(q.pos), 0)
        q.region = np.where(shaded(root), FUR_SHADE, q.region)
    return parts


def baked(key):
    return tuple(BAKED[f"{key}{k}"] for k in ("pos", "tri", "nrm"))


def split(pos, tri, nrm, region):
    """Vertices of its own for each region: `region` is one per triangle."""
    parts = []
    for r in np.unique(region):
        t = tri[region == r]
        used, t = np.unique(t, return_inverse=True)
        parts.append((pos[used], t.reshape(-1, 3), nrm[used], r))
    return parts


def head():
    parts, rng = [], np.random.default_rng(3)
    jo, we = on("Head")
    pos, tri, nrm = baked("head_")
    mid = pos[tri].mean(1)
    ears = np.minimum(sculpt.ear(mid, 1), sculpt.ear(mid, -1)) < 0.008
    # The face's picture is laid on from the front, so only what looks that way takes it.
    front = (mid[:, 2] > 0.075) & (nrm[tri].mean(1)[:, 2] > 0.12) & (sculpt.face_plate(mid) < 0.03)
    for p, t, n, r in split(pos, tri, nrm, np.where(ears, SKIN, np.where(front, 99, FUR))):
        q = Part(p, n, t, SKIN if r == 99 else r, jo, we, True if r == SKIN else "fur")
        q.face = r == 99
        parts.append(q)

    f = lambda p: sculpt.bare_face(p)
    grad = lambda p: sculpt.gradient(f, p)
    fur = next(q for q in parts if q.region[0] == FUR)

    def flow(p, bone):
        # Up and out over the crown, back along the sides, down and out at the jaw.
        crown, jaw = sculpt.smooth(0.82, 0.94, p[1]), sculpt.smooth(0.62, 0.48, p[1])
        return np.array((p[0] * (1.4 + 2.6 * crown) + np.sign(p[0]) * 0.15 * jaw, -0.55 + 1.75 * crown - 0.8 * jaw, -0.55 * (1 - crown)))

    # None on the face or ears, nor under where a hat goes: crown() has those.
    clear = lambda p: (sculpt.face_plate(p) > 0.004) & (np.minimum(sculpt.ear(p, 1), sculpt.ear(p, -1)) > 0.012) & (p[:, 1] < 0.86 + 0.17 * p[:, 2])
    coat(parts, fur, f, grad, flow, 0.062, 0.105, 0.045, 0.036, clear, rng, 0.35)
    # The ruff under the chin, out over the chest.
    for ring, (y, r, count, long) in enumerate(((0.47, 0.195, 13, 0.13), (0.425, 0.17, 13, 0.15))):
        for i in range(count):
            a = np.pi * ((i + 0.5 * (ring % 2)) / (count - 1) * 1.5 - 0.25)
            out = np.array((np.cos(a), 0, np.sin(a)))
            base = np.array((0, y, 0.045)) + out * r * (1.1, 0, 1.0)
            tip = base + unit(out * 0.55 + (0, -1.0, 0)) * long * rng.uniform(0.8, 1.2)
            side = np.cross(unit(tip - base), out)
            w = 0.05
            lock = Part([base - side * w, base + out * 0.028, base + side * w, tip], [unit(out - side * 0.4), out, unit(out + side * 0.4), unit(out - (0, 0.4, 0))], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], FUR, jo, we, "fur")
            lock.push = np.array([-side, out, side, unit(out - (0, 1.0, 0))])
            parts.append(lock)
    return parts


def hands_and_feet():
    parts = []
    for s, x in (("Left", 1), ("Right", -1)):
        hand, toward = R[s + "Hand"], unit(R[s + "Hand"] - R[s + "ForeArm"])
        B = [s + "Hand"]
        palm = hand + toward * 0.085
        parts.append(ellipsoid(palm, (0.078, 0.095, 0.066), SKIN, B, 9, 6, axis=toward))
        fwd = unit(np.array((0, 0, 1.0)) - toward * toward[2])
        out = np.cross(toward, fwd) * x
        for i, o in enumerate((-0.052, 0.0, 0.052)):
            a = palm + toward * 0.05 + fwd * o
            parts.append(capsule(a, a + toward * (0.068 - 0.01 * abs(i - 1)) - out * 0.0 + fwd * o * 0.25, 0.034, 0.03, SKIN, B, 5, 2))
        thumb = palm + fwd * 0.055 - toward * 0.01
        parts.append(capsule(thumb, thumb + fwd * 0.045 + toward * 0.045, 0.032, 0.027, SKIN, B, 5, 2))
        ankle, toe = R[s + "Foot"], R[s + "ToeBase"]
        flat = unit(np.array((toe[0] - ankle[0], 0, toe[2] - ankle[2])))
        side = np.cross((0, 1.0, 0), flat)
        parts.append(ellipsoid((ankle[0], -0.86, ankle[2] + 0.02), (0.1, 0.1, 0.1), SKIN, [s + "Foot"], 9, 6))
        mid = np.array((ankle[0], -0.915, ankle[2])) + flat * 0.115
        parts.append(ellipsoid(mid, (0.115, 0.082, 0.155), SKIN, [(s + "Foot", 0.6), (s + "ToeBase", 0.4)], 11, 7))
        for i, o in enumerate((-0.078, -0.026, 0.028, 0.08)):
            c = mid + flat * (0.125 - 0.05 * abs(o + 0.02 * x) / 0.08 * 0.6) + side * o
            parts.append(ellipsoid((c[0], -0.945, c[2]), (0.034, 0.042, 0.045), SKIN, [s + "ToeBase"], 6, 4))
    return parts


# --------------------------------------------------------------------------- the wardrobe

ON_BODY = {"scarf": [("neck", 0.6), ("Spine", 0.4)], "pack": [("Spine", 0.6), ("Spine01", 0.4)], "belt": ["Hips"]}
# The game's body is a touch broader and its neck lower than the renders': gear worn on it, moved to fit.
FIT = {"scarf": (0, -0.05, 0.0), "pack": (0, -0.075, -0.01), "belt": (0, 0.0, 0.03)}


def gear(name):
    """A piece the renders wear too, light."""
    parts, i = [], 0
    while f"gear/{name}/{i}/pos" in BAKED:
        pos, tri, nrm = baked(f"gear/{name}/{i}/")
        colour = int(BAKED[f"gear/{name}/{i}/colour"])
        region = GEAR_B if colour in (1, 4) else INK if colour == 2 else GEAR_A
        jo, we = on(*ON_BODY.get(name, ["Head"]))
        if name == "belt":  # over the fur's locks, not in them
            pos = pos * (1.1, 1, 1.16)
        part = Part(pos + FIT.get(name, (0, 0, 0)), nrm, tri, region, jo, we)
        parts.append(part)
        if colour >= 3:  # a ball of wool: locks all round it
            c = part.pos.mean(0)
            for k in range(26):
                z = 1 - 2 * (k + 0.5) / 26
                a = k * 2.39996
                d = np.array((np.sqrt(1 - z * z) * np.cos(a), z, np.sqrt(1 - z * z) * np.sin(a)))
                r = np.linalg.norm(part.pos - c, axis=1).mean()
                parts.append(tuft(c + d * r * 0.86, c + d * r * 1.42, 0.032, 0.8, np.cross(d, (0.3, 0.5, 0.8)), region, jo, we))
        i += 1
    return parts


def crown():
    """The hair on top of a yeti with no hat."""
    jo, we = on("Head")
    rng, out = np.random.default_rng(5), []
    for x, z, dx, dz, l in ((-0.19, 0.08, -1.3, 0.0, 0.12), (-0.13, 0.13, -0.9, 0.2, 0.13), (-0.065, 0.165, -0.35, 0.25, 0.13), (0.0, 0.17, 0.2, 0.25, 0.14), (0.065, 0.165, 0.6, 0.2, 0.13), (0.13, 0.13, 1.0, 0.2, 0.13), (0.19, 0.08, 1.4, 0.0, 0.12), (-0.12, 0.02, -0.8, -0.4, 0.14), (-0.04, 0.05, -0.2, -0.3, 0.15), (0.05, 0.05, 0.45, -0.3, 0.15), (0.12, 0.02, 0.9, -0.4, 0.14), (-0.17, -0.06, -1.1, -0.8, 0.14), (-0.07, -0.08, -0.4, -1.0, 0.15), (0.02, -0.07, 0.1, -1.0, 0.15), (0.09, -0.08, 0.5, -1.0, 0.15), (0.17, -0.06, 1.1, -0.8, 0.14), (-0.1, -0.16, -0.6, -1.6, 0.14), (0.0, -0.17, 0.0, -1.6, 0.14), (0.1, -0.16, 0.6, -1.6, 0.14)):
        b = np.array((x, 1.05, z))
        for _ in range(8):
            b[1] -= sculpt.bare_face(b[None])[0]
        n = unit(sculpt.gradient(sculpt.bare_face, b[None])[0])
        d = unit((dx, 1.0, dz))
        # The curl's back is to the middle of the head, so it hooks outward.
        out.append(curl(b - d * 0.035, d, unit(np.array((-dx, 0.2, -dz if dz < 0 else 0.6))), l * rng.uniform(0.9, 1.15), 0.048, 0.02, jo, we, 0.5))
    return out


def nubs():
    """His two little horns."""
    pos, tri, nrm = baked("nubs_")
    return [Part(pos, nrm, tri, SKIN, *on("Head"))]


def shock():
    """A tall crest."""
    jo, we = on("Head")
    out = []
    for x, z, dx, dz, l in ((-0.05, 0.16, -0.3, 0.45, 0.17), (0.05, 0.16, 0.3, 0.45, 0.17), (0, 0.11, 0, 0.3, 0.22), (-0.055, 0.05, -0.3, 0.05, 0.21), (0.055, 0.05, 0.3, 0.05, 0.21), (0, -0.01, 0, -0.25, 0.23), (-0.05, -0.08, -0.25, -0.6, 0.2), (0.05, -0.08, 0.25, -0.6, 0.2), (0, -0.14, 0, -1.1, 0.19)):
        b = np.array((x, 0.945 - 1.6 * max(0, abs(z) - 0.08) ** 1.5, z))
        out.append(tuft(b, b + unit((dx, 1, dz)) * l, 0.06, 0.8, (0, 0, 1), GEAR_A, jo, we))
    return out


WARDROBE = {"crown": crown, "nubs": nubs, "shock": shock, **{n: (lambda n=n: gear(n)) for n in ("scarf", "beanie", "headphones", "goggles", "horns", "cap", "earmuffs", "straw-hat", "belt", "pack", "helmet")}}

# --------------------------------------------------------------------------- the file


def lay_textures(q):
    """
    Each triangle its own corners, and where in the face or fur texture they fall: the face from the
    front, the fur down whichever side it mostly looks out of. Fur is counted in eighths of a tile.
    """
    if getattr(q, "face", False):
        return np.c_[(q.pos[:, 0] - FACE_AT[0]) / FACE_SPAN + 0.5, 0.5 - (q.pos[:, 1] - FACE_AT[1]) / FACE_SPAN]
    if q.region[0] not in (FUR, FUR_SHADE) and q.region[-1] not in (FUR, FUR_SHADE):
        return np.zeros((len(q.pos), 2))
    if len(q.pos) <= 8:  # a lock: its own strip of fur, root to tip
        at = np.abs(np.sin(q.pos[0] @ np.array(((12.9, 78.2), (37.7, 11.1), (45.2, 93.9))) * 43.7))
        d = unit(q.pos[-1] - q.pos[1])
        side = unit(np.cross(d, q.nrm[1]))
        return ((np.c_[(q.pos - q.pos[1]) @ side, (q.pos - q.pos[1]) @ d] / FUR_SPAN + at) / 8 + 0.25) % 1
    corner = q.tri.reshape(-1)
    n = np.abs(np.repeat(q.nrm[q.tri].sum(1), 3, 0))
    p = q.pos[corner]
    across = np.where((n[:, 0] > n[:, 2]) & (n[:, 0] > n[:, 1]), p[:, 2], p[:, 0])
    down = np.where((n[:, 1] > n[:, 0]) & (n[:, 1] > n[:, 2]), p[:, 2], -p[:, 1])
    q.pos, q.nrm, q.region, q.joints, q.weights = p, q.nrm[corner], q.region[corner], q.joints[corner], q.weights[corner]
    q.push = None if q.push is None else q.push[corner]
    uv = (np.c_[across, down] / FUR_SPAN) / 8 + 0.5
    # Corners that match share a vertex again.
    _, first, back = np.unique(np.round(np.c_[p, uv, q.region], 5), axis=0, return_index=True, return_inverse=True)
    q.pos, q.nrm, q.region, q.joints, q.weights = (v[first] for v in (q.pos, q.nrm, q.region, q.joints, q.weights))
    q.push = None if q.push is None else q.push[first]
    q.tri = back.reshape(-1, 3)
    return uv[first]


def join(parts):
    """One mesh: every part's faces, then the outlined parts again inside out (region INK, v past a half)."""
    pos, nrm, uv, lay, jo, we, tri, shell, n = [], [], [], [], [], [], [], [], 0
    smooth = [(q.pos, q.nrm if q.push is None else q.push, q.joints, q.weights, q.tri) for q in parts]
    for q in parts:
        lay.append(lay_textures(q))
        pos.append(q.pos), nrm.append(q.nrm), jo.append(q.joints), we.append(q.weights)
        # v: a quarter for the face's picture; below that, how far along its lock a point of fur is.
        along = np.full(len(q.pos), 0.25 if getattr(q, "face", False) else 0.08)
        if len(q.pos) <= 8 and not getattr(q, "face", False):
            along = np.zeros(len(q.pos))
            along[-1] = 0.16
        uv.append(np.stack([(q.region + 0.5) / 8, along], -1))
        tri.append(q.tri + n)
        n += len(q.pos)
    for q, (p, push, j, w, t) in zip(parts, smooth):
        if not q.outline:
            continue
        pos.append(p), nrm.append(push), jo.append(j), we.append(w), lay.append(np.zeros((len(p), 2)))
        uv.append(np.stack([np.full(len(p), (INK + 0.5) / 8), np.full(len(p), 0.75 if q.outline == "fur" else 1.0)], -1))
        shell.append(t[:, ::-1] + n)
        n += len(p)
    return [np.concatenate(v) for v in (pos, nrm, uv, lay, jo, we, tri, shell)]


def main():
    views, accessors, blob = [], [], bytearray()

    def view(data, target=None, **extra):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), **({"target": target} if target else {}), **extra})
        blob.extend(data)
        return len(views) - 1

    def accessor(a, kind, comp, norm=False, target=34962, stride=None, bounds=False):
        a = np.ascontiguousarray(a)
        extra = {"byteStride": a.dtype.itemsize * a.shape[1]} if a.ndim == 2 and target == 34962 else {}
        acc = {"bufferView": view(a.tobytes(), target, **extra), "componentType": comp, "count": len(a), "type": kind, **({"normalized": True} if norm else {})}
        if bounds:
            acc |= {"min": a.min(0)[:3].tolist(), "max": a.max(0)[:3].tolist()}
        accessors.append(acc)
        return len(accessors) - 1

    def mesh(name, parts):
        pos, nrm, uv, lay, jo, we, tri, shell = join(parts)
        # The head and all it wears, drawn in at the size its features read well at, then set smaller.
        on_head = (jo[:, 0] == J["Head"]) & (we[:, 0] > 0.99)
        pos[on_head] = HEAD_AT + (pos[on_head] - HEAD_AT) * HEAD_SIZE
        # Positions run a little past 1 (hats): stored at 1/1.5 and scaled back by the bind matrices.
        q = np.zeros((len(pos), 4), np.int16)
        q[:, :3] = np.round(np.clip(pos / 1.5, -1, 1) * 32767)
        nn = np.zeros((len(pos), 4), np.int8)
        nn[:, :3] = np.round(unit(nrm) * 127)
        w = np.round(we * 255).astype(int)
        w[:, 0] += 255 - w.sum(1)
        idx = np.concatenate([tri, shell]).astype(np.uint16)
        assert len(pos) < 65536
        prim = {
            "attributes": {
                "POSITION": accessor(q, "VEC3", 5122, True, bounds=True), "NORMAL": accessor(nn, "VEC3", 5120, True), "TEXCOORD_0": accessor(np.round(uv * 65535).astype(np.uint16), "VEC2", 5123, True),
                "TEXCOORD_1": accessor(np.round(np.clip(lay, 0, 1) * 65535).astype(np.uint16), "VEC2", 5123, True),
                "JOINTS_0": accessor(jo.astype(np.uint8), "VEC4", 5121), "WEIGHTS_0": accessor(w.astype(np.uint8), "VEC4", 5121, True),
            },
            "indices": accessor(idx.reshape(-1), "SCALAR", 5123, target=34963), "material": 0,
        }
        print(f"{name:12} {len(pos):6} vertices {len(tri):6} faces {len(shell):6} outline")
        return {"name": name, "primitives": [prim], "extras": {"faces": int(len(tri))}}

    for name, group in (("body", body()), ("head", head()), ("hands, feet", hands_and_feet())):
        print(f"  {name:12} {sum(len(q.tri) for q in group)} faces in {len(group)} parts, the largest {sorted((len(q.tri) for q in group), reverse=True)[:6]}")
    meshes = [mesh("yeti", body() + head() + hands_and_feet())] + [mesh(name, make()) for name, make in WARDROBE.items()]

    # The skeleton: bind matrices rescaled for the stored positions.
    bind = np.array(RIG["extras"]["bind"], np.float32).reshape(-1, 4, 4)
    bind[:, :3, :] *= 1.5  # column-major rows 0..2 are the x, y, z columns
    ibm = accessor(bind.reshape(-1, 16).astype(np.float32), "MAT4", 5126, target=None)

    # The clips: copied as they are, compressed.
    remap = {}

    def carry(i):
        if i not in remap:
            a = dict(RIG["accessors"][i])
            v = json.loads(json.dumps(RIG["bufferViews"][a["bufferView"]]))
            e = v["extensions"]["EXT_meshopt_compression"]
            key = ("view", a["bufferView"])
            if key not in remap:
                data = RIG_BIN[e.get("byteOffset", 0) : e.get("byteOffset", 0) + e["byteLength"]]
                while len(blob) % 4:
                    blob.append(0)
                e["byteOffset"], e["buffer"] = len(blob), 0
                blob.extend(data)
                views.append({**v, "buffer": 1, "byteOffset": 0, "extensions": {"EXT_meshopt_compression": e}})
                remap[key] = len(views) - 1
            a["bufferView"] = remap[key]
            accessors.append(a)
            remap[i] = len(accessors) - 1
        return remap[i]

    clips = []
    for a in RIG["animations"]:
        a = json.loads(json.dumps(a))
        for s in a["samplers"]:
            s["input"], s["output"] = carry(s["input"]), carry(s["output"])
        clips.append(a)

    nodes = json.loads(json.dumps(RIG["nodes"]))
    skinned = next(i for i, n in enumerate(nodes) if n["name"] == "char1")
    nodes[skinned] = {"name": "yeti", "mesh": 0, "skin": 0}
    parent = next(n for n in nodes if skinned in n.get("children", []))
    for i in range(1, len(meshes)):
        nodes.append({"name": meshes[i]["name"], "mesh": i, "skin": 0})
        parent["children"].append(len(nodes) - 1)
    # The two textures: the face as it is, the fur as one channel of light.
    images = []
    for pixels, quality in ((BAKED["face"], 90), (BAKED["fur"], 72)):
        file = io.BytesIO()
        Image.fromarray(pixels).convert("RGB").save(file, "webp", quality=quality, method=6)
        images.append({"bufferView": view(file.getvalue()), "mimeType": "image/webp"})
        print(f"texture {pixels.shape[1]}x{pixels.shape[0]}: {len(file.getvalue()) / 1024:.0f} KB")
    # A stand-in buffer for the compressed clips' uncompressed size (never downloaded).
    fallback = max((v["byteOffset"] + v["byteLength"] for v in views if v["buffer"] == 1), default=4)
    doc = {
        "asset": {"version": "2.0", "generator": "scripts/yeti/build.py"},
        "extensionsUsed": ["EXT_meshopt_compression", "KHR_mesh_quantization", "EXT_texture_webp"], "extensionsRequired": ["EXT_meshopt_compression", "KHR_mesh_quantization", "EXT_texture_webp"],
        "scene": 0, "scenes": RIG["scenes"], "nodes": nodes, "meshes": meshes, "animations": clips,
        "skins": [{**RIG["skins"][0], "inverseBindMatrices": ibm}],
        "materials": [{"name": "yeti", "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 1, "baseColorTexture": {"index": 0}}, "occlusionTexture": {"index": 1}}],
        "images": images, "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}], "textures": [{"sampler": 0, "extensions": {"EXT_texture_webp": {"source": i}}} for i in (0, 1)],
        "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": 0}, {"byteLength": fallback, "extensions": {"EXT_meshopt_compression": {"fallback": True}}}],
    }
    while len(blob) % 4:
        blob.append(0)
    doc["buffers"][0]["byteLength"] = len(blob)
    head_json = json.dumps(doc, separators=(",", ":")).encode()
    head_json += b" " * (-len(head_json) % 4)
    size = 28 + len(head_json) + len(blob)
    OUT.write_bytes(struct.pack("<4sII", b"glTF", 2, size) + struct.pack("<I4s", len(head_json), b"JSON") + head_json + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob))
    print(f"{OUT.name}: {size / 1024:.0f} KB")
    subprocess.run(["node", HERE / "pack.mjs", OUT], check=True)


if __name__ == "__main__":
    main()
