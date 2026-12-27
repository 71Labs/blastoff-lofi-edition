"""
The yeti's shape: Lofi as drawn on lofitheyeti.com, as a solid. Everything is a signed distance
function on numpy arrays, so the same sculpt makes the film-quality renders (render.py) and the
game's own model (build.py).

Units are the game model's: y up, facing +z, the body about 2 units tall, the head round (0, 0.7, 0).
"""
from functools import cache

import numpy as np

FUR, SKIN, PALE = 0, 1, 2  # what a point of the surface is


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


# --------------------------------------------------------------------------- shapes


def oval(p, c, r):
    c, r = np.array(c, float), np.array(r, float)
    q = (p - c) / r
    k0, k1 = np.linalg.norm(q, axis=-1), np.linalg.norm(q / r, axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def boxy(p, c, r, e=3.0):
    """An oval with squarer shoulders the higher `e` is."""
    q = np.abs((p - np.array(c, float)) / np.array(r, float))
    k = (q**e).sum(-1) ** (1 / e)
    return (k - 1) * min(r)


def seg(p, a, b, ra, rb):
    a, b = np.array(a, float), np.array(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)


def path(p, points, radii):
    """A bent roll through many points."""
    d = np.full(p.shape[:-1], 9.0)
    for a, b, ra, rb in zip(points[:-1], points[1:], radii[:-1], radii[1:]):
        d = np.minimum(d, seg(p, a, b, ra, rb))
    return d


def join(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * h * k / 6


def cut(a, b, k):
    """`a` with `b` taken out of it."""
    return -join(-a, b, k)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# --------------------------------------------------------------------------- the head

EYE_X, EYE_Y, EYE_Z, EYE_R = 0.102, 0.742, 0.178, 0.1
EYE_W = 0.097
LIP_W = 0.212


def eyelids(x, sleepy=0.0):
    """The eye's opening at `x` across it (-1 at the nose, 1 at the temple): its lower and upper edge."""
    x = np.clip(x, -1, 1)
    corner = -0.002 - 0.01 * x
    top = (0.037 - 0.014 * sleepy) * (1 - np.abs(x) ** 2.6)
    low = -0.04 * (1 - np.abs(x) ** 2.2)
    return corner + low, corner + top


def mouth(t):
    """The line between the lips: across (-1..1) to a point."""
    a = np.abs(t)
    return np.stack([LIP_W * np.sin(t * np.pi / 2 * 0.98), 0.571 + 0.007 * np.cos(t * np.pi * 2.6) - 0.004 * a**4, 0.304 - 0.15 * a**3.1], -1)


def lips(p):
    t = np.linspace(-1, 1, 25)
    m, a = mouth(t), np.abs(t)
    wave = 0.006 * np.cos(t * np.pi * 3.1)
    fat = 1 - 0.42 * a**5
    up = path(p, m + np.stack([0 * t, 0.0255 * fat + wave, 0.004 - 0.004 * a], -1), 0.0268 * fat)
    low = path(p, m + np.stack([0 * t, -0.0265 * fat - wave * 0.4, -0.001 - 0.004 * a], -1), 0.0288 * fat)
    return up, low


def ear(p, x):
    """A round ear on the side, cupped a little forward."""
    c = np.array((0.272 * x, 0.69, -0.012))
    turn = 0.38 * x
    q = p - c
    q = np.stack([q[..., 0] * np.cos(turn) - q[..., 2] * np.sin(turn), q[..., 1], q[..., 0] * np.sin(turn) + q[..., 2] * np.cos(turn)], -1)
    d = oval(q, (0, 0, 0), (0.036, 0.1, 0.084))
    d = cut(d, oval(q, (0.04 * x, 0.0, 0.004), (0.03, 0.07, 0.056)), 0.018)
    fold = [(0.018 * x, 0.045 * np.sin(a) + 0.004, 0.036 * np.cos(a) + 0.004) for a in np.linspace(0.3, 3.6, 9)]
    return join(d, path(q, fold, [0.007, 0.01, 0.012, 0.013, 0.013, 0.012, 0.012, 0.01, 0.007]), 0.018)


def horn(p, x):
    points = [(0.122 * x, 0.925, 0.075), (0.142 * x, 0.975, 0.078), (0.166 * x, 1.012, 0.078), (0.198 * x, 1.036, 0.074)]
    return path(p, points, [0.034, 0.029, 0.018, 0.0045])


def bare_face(p):
    """The head's big shapes: skull, jaw, brow, lids and bags."""
    m = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
    d = join(boxy(p, (0, 0.715, 0.005), (0.252, 0.262, 0.232), 2.5), boxy(p, (0, 0.56, 0.085), (0.222, 0.135, 0.2), 3.2), 0.09)
    # The brow: two domes that meet in a notch over the nose.
    d = join(d, oval(m, (0.108, 0.808, 0.142), (0.132, 0.092, 0.125)), 0.045)
    # The heavy lids stand proud of the face, and the bags under them.
    d = join(d, oval(m, (EYE_X + 0.002, EYE_Y - 0.004, EYE_Z), (0.118, 0.098, 0.113)), 0.026)
    d = join(d, oval(m, (0.112, 0.683, 0.162), (0.108, 0.036, 0.098)), 0.022)
    return cut(d, seg(m, (0, 0.92, 0.262), (0, 0.765, 0.302), 0.006, 0.013), 0.03)


def head(p, sleepy=0.0, detail=True):
    """
    Everything but the eyeballs and horns: distance, what each point is made of, and how far it is
    from a crease. `detail` off leaves the creases out.
    """
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    ax = np.abs(x)
    m = np.stack([ax, y, z], -1)  # the face is the same on both sides
    d = bare_face(p)
    nose = join(seg(m, (0, 0.745, 0.262), (0, 0.672, 0.312), 0.017, 0.031), oval(m, (0.034, 0.652, 0.309), (0.029, 0.026, 0.031)), 0.022)
    d = join(d, nose, 0.02)
    d = cut(d, oval(m, (0.0245, 0.646, 0.3435), (0.0115, 0.0105, 0.015)), 0.005)
    up, low = lips(p)
    lip = np.minimum(up, low)
    if detail:
        d = cut(d, seg(m, (0, 0.505, 0.33), (0.13, 0.515, 0.29), 0.022, 0.012), 0.05)
    d = join(d, np.minimum(join(up, 0 * up + 9, 0.001), low), 0.012)
    # The seam of the mouth.
    t = np.linspace(-0.98, 0.98, 25)
    seam = path(p, mouth(t) + np.stack([0 * t, 0 * t, 0.024 - 0.006 * np.abs(t)], -1), [0.004] * 25)
    d = cut(d, seam, 0.008)
    dark = seam - 0.002
    if detail:
        # Creases: two over each eye, one under.
        for line, r in creases():
            line = path(m, line, r)
            d, dark = cut(d, line, 0.005), np.minimum(dark, line)
    # The eye's opening: through the lids to the eyeball.
    across = (ax - EYE_X) / EYE_W
    lo, hi = eyelids(across, sleepy)
    open_ = np.maximum(np.maximum(y - EYE_Y - hi, lo - (y - EYE_Y)) * 0.86, (np.abs(across) - 1) * EYE_W)
    open_ = np.maximum(open_, EYE_Z + 0.02 - z)
    d = cut(d, open_, 0.006)
    ball = np.linalg.norm(m - (EYE_X, EYE_Y, EYE_Z), axis=-1)
    d = np.where((open_ < 0.02) & (z > EYE_Z), np.maximum(d, EYE_R - 0.012 - ball), d)
    for s in (1, -1):
        d = join(d, ear(p, s), 0.014)
    # What it's made of: blue round the eyes, nose, lips and ears; a pale muzzle; fur for the rest.
    plate = face_plate(p)
    ears = np.minimum(ear(p, 1), ear(p, -1))
    kind = np.where(plate < 0, PALE, FUR)
    blue = np.minimum(np.minimum(eye_mask(m), nose - 0.004), np.minimum(lip - 0.0035, seam - 0.012))
    kind = np.where((plate < 0) & (blue < 0), SKIN, kind)
    kind = np.where(ears < 0.006, SKIN, kind)
    return d, kind, np.minimum(dark, np.abs(open_) - 0.001)


@cache
def creases():
    u = np.linspace(-1, 1, 21)
    lines = [
        (np.stack([EYE_X + 0.004 + EYE_W * wide * u, EYE_Y + lift - 0.05 * np.abs(u) ** 2.2 - 0.006 * u, 0 * u + 0.28], -1), r * (1 - 0.8 * np.abs(u) ** 3))
        for lift, wide, r in ((0.064, 0.96, 0.0052), (0.092, 0.74, 0.0044))
    ]
    lines.append((np.stack([0.122 + 0.038 * u, 0.686 + 0.004 * u, 0 * u + 0.27], -1), 0.0042 * (1 - 0.8 * np.abs(u) ** 3)))
    return [(on_surface(line, bare_face), r) for line, r in lines]


def face_plate(p):
    """Inside (< 0) where the face is bare: a tall rounded box seen from the front, wrapping round the sides a little."""
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    w = 0.205 + 0.02 * smooth(0.75, 0.6, y)
    q = np.abs(np.stack([x / w, (y - 0.665) / 0.232], -1))
    d = ((q**4.2).sum(-1) ** (1 / 4.2) - 1) * 0.2
    dip = 0.02 * np.exp(-((x / 0.03) ** 2))  # the fur comes down between the brows
    d = np.maximum(d, y - (0.893 - dip))
    return np.maximum(d, 0.075 - z)


def eye_mask(m):
    """The blue round the eyes, down to under the bags."""
    x, y = m[..., 0], m[..., 1]
    return (0.667 + 0.03 * smooth(0.12, 0.23, x) + 0.012 * smooth(0.07, 0.0, x)) - y


def on_surface(points, f, steps=6):
    """Points moved in or out along z until they lie on f = 0."""
    points = np.array(points, float)
    for _ in range(steps):
        e = 1e-3
        g = (f(points + (0, 0, e)) - f(points - (0, 0, e))) / (2 * e)
        points[:, 2] -= np.clip(f(points) / np.where(np.abs(g) < 0.2, 0.2, g), -0.03, 0.03)
    return points


# --------------------------------------------------------------------------- the body

# Where the joints are, standing at ease.
STAND = {
    "hips": (0, -0.12, 0.0), "chest": (0, 0.24, 0.0), "neck": (0, 0.42, 0.01),
    "l_arm": (0.23, 0.3, 0), "l_elbow": (0.38, 0.03, -0.03), "l_hand": (0.44, -0.24, 0.05),
    "r_arm": (-0.23, 0.3, 0), "r_elbow": (-0.38, 0.03, -0.03), "r_hand": (-0.44, -0.24, 0.05),
    "l_leg": (0.1, -0.2, 0), "l_knee": (0.135, -0.54, 0.035), "l_foot": (0.15, -0.88, -0.02), "l_toe": (0.19, -0.95, 0.17),
    "r_leg": (-0.1, -0.2, 0), "r_knee": (-0.135, -0.54, 0.035), "r_foot": (-0.15, -0.88, -0.02), "r_toe": (-0.19, -0.95, 0.17),
}


def body(p, pose):
    """The furry part: slim, long in the limb."""
    J = {k: np.array(v, float) for k, v in pose.items()}
    up = unit(J["neck"] - J["hips"])
    d = seg(p, J["hips"], J["chest"] - up * 0.05, 0.158, 0.17)
    d = join(d, oval(p, J["chest"], (0.24, 0.16, 0.155)), 0.1)
    d = join(d, seg(p, J["chest"] + up * 0.05, J["neck"] + up * 0.09, 0.15, 0.15), 0.1)
    for s in ("l_", "r_"):
        d = join(d, seg(p, J[s + "arm"], J[s + "elbow"], 0.1, 0.076), 0.07)
        d = join(d, seg(p, J[s + "elbow"], J[s + "hand"], 0.076, 0.07), 0.03)
        d = join(d, seg(p, J[s + "leg"], J[s + "knee"], 0.122, 0.09), 0.06)
        d = join(d, seg(p, J[s + "knee"], J[s + "foot"], 0.09, 0.082), 0.035)
    return d


def hand(p, wrist, toward, back, side, grip=0.0):
    """
    Three fat fingers and a thumb. `toward` runs out along the hand, `back` is the way its back
    faces, `side` is 1 for the left hand; `grip` curls it from open (0) to a fist (1).
    """
    toward = unit(toward)
    back = unit(np.asarray(back, float) - toward * (np.asarray(back, float) @ toward))
    across = np.cross(toward, back) * side
    q = p - np.asarray(wrist, float)
    size = 1.22
    q = np.stack([q @ across, q @ toward, q @ back], -1) / size
    d = oval(q, (0, 0.062, 0), (0.066, 0.078, 0.046))
    for i, o in enumerate((-0.043, 0.0, 0.043)):
        long = (0.056, 0.064, 0.056)[i]
        a, points = np.array((o, 0.112, 0.004)), []
        points.append(a)
        bend = 0.35 + 1.45 * grip
        turn = 0.0
        for k in range(3):
            turn += bend * (0.55 if k == 0 else 1)
            a = a + np.array((o * 0.16 * (1 - grip), np.cos(turn) * long * 0.78, -np.sin(turn) * long * 0.78))
            points.append(a)
        d = join(d, path(q, points, [0.028, 0.0275, 0.026, 0.022]), 0.012)
    thumb = [(0.045, 0.035, -0.005), (0.085, 0.07, -0.02), (0.088 - 0.03 * grip, 0.112, -0.035 - 0.035 * grip)]
    return join(d, path(q, thumb, [0.03, 0.028, 0.023]), 0.014) * size


def foot(p, ankle, toe, up=(0, 1.0, 0)):
    """A broad bare foot with four round toes, flat on whatever `up` is up from."""
    ankle, toe, up = (np.asarray(v, float) for v in (ankle, toe, up))
    fwd = unit(toe - ankle - up * ((toe - ankle) @ up))
    side = np.cross(up, fwd)
    q = p - ankle
    q = np.stack([q @ side, q @ up, q @ fwd], -1)
    d = seg(q, (0, 0.03, 0), (0, -0.035, 0.0), 0.075, 0.072)
    d = join(d, boxy(q, (0, -0.062, 0.095), (0.088, 0.05, 0.13), 2.5), 0.05)
    for i, o in enumerate((-0.066, -0.023, 0.022, 0.066)):
        long = (0.2, 0.222, 0.225, 0.212)[i]
        d = join(d, oval(q, (o * 1.05, -0.074, long), (0.0265, 0.031, 0.04)), 0.009)
    return np.maximum(d, -0.107 - q[..., 1])


# --------------------------------------------------------------------------- solid to mesh


def gradient(f, p, e=1e-3):
    return np.stack([f(p + np.eye(3)[i] * e) - f(p - np.eye(3)[i] * e) for i in range(3)], -1) / (2 * e)


def surface(f, lo, hi, cell, snap=3):
    """Surface nets: vertices, outward quads. `f` takes (..., 3) points and gives a distance."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = np.ceil((hi - lo) / cell).astype(int) + 1
    axes = [lo[i] + cell * np.arange(n[i]) for i in range(3)]
    v = np.empty(n, np.float32)
    for i in range(0, n[0], 16):  # in slabs, to keep the memory down
        g = np.stack(np.meshgrid(axes[0][i : i + 16], axes[1], axes[2], indexing="ij"), -1)
        v[i : i + 16] = f(g)
    inside = v < 0
    m = n - 1
    corner = np.stack([inside[i : m[0] + i, j : m[1] + j, k : m[2] + k] for i in (0, 1) for j in (0, 1) for k in (0, 1)])
    mixed = corner.any(0) & ~corner.all(0)
    ids = np.full(mixed.shape, -1)
    cells = np.argwhere(mixed)
    ids[mixed] = np.arange(len(cells))
    p = lo + (cells + 0.5) * cell
    for _ in range(snap):
        g = gradient(f, p, cell * 0.25)
        move = (f(p) / np.maximum((g * g).sum(-1), 0.2))[:, None] * g
        p = p - np.clip(move, -cell * 0.6, cell * 0.6)
    quads = []
    for ax in range(3):
        o1, o2 = (ax + 1) % 3, (ax + 2) % 3
        a, b = [slice(None)] * 3, [slice(None)] * 3
        a[ax], b[ax] = slice(0, -1), slice(1, None)
        c = np.argwhere(inside[tuple(a)] != inside[tuple(b)])
        c = c[(c[:, o1] > 0) & (c[:, o2] > 0) & (c[:, o1] < m[o1]) & (c[:, o2] < m[o2])]
        q = []
        for d1, d2 in ((0, 0), (1, 0), (1, 1), (0, 1)):
            i = c.copy()
            i[:, o1] -= d1
            i[:, o2] -= d2
            q.append(ids[i[:, 0], i[:, 1], i[:, 2]])
        q = np.stack(q, -1)
        flip = ~inside[c[:, 0], c[:, 1], c[:, 2]]
        q[flip] = q[flip][:, ::-1]
        quads.append(q[(q >= 0).all(1)])
    return p, np.concatenate(quads)
