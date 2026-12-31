"""
The home page's pictures: the crew in a rendered Himalaya, by Cycles. Everything in them is made here.

    blender -b --factory-startup -P scripts/yeti/scenes.py -- <hero|hero-tall|world|battle|royale|thaw|thaw-ice> [...] [--scale 1] [--samples 128] [--strands 1] [--out DIR]
"""
import argparse
import json
import sys
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render as R  # noqa: E402
import sculpt as S  # noqa: E402

FEET = 0.987  # how far a yeti's soles are below its origin
SKY = ("#e3f2ff", "#9accfa", "#3f86e0")  # at the horizon, above it, overhead

# --------------------------------------------------------------------------- noise


def noise(x, y, seed=0):
    """Smooth value noise, 0..1."""
    table = np.random.default_rng(seed).random((256, 256))
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    u, v = x - i, y - j
    u, v = u * u * u * (u * (u * 6 - 15) + 10), v * v * v * (v * (v * 6 - 15) + 10)
    at = lambda a, b: table[a % 256, b % 256]
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v


def fbm(x, y, octaves=5, seed=0, ridged=False):
    total, amp, norm = 0, 1.0, 0
    for k in range(octaves):
        n = noise(x * 2**k + 17.3 * k, y * 2**k - 9.1 * k, seed + k)
        n = 1 - np.abs(2 * n - 1) if ridged else n
        total, norm, amp = total + n * amp, norm + amp, amp * 0.5
    return total / norm


# --------------------------------------------------------------------------- materials


def hazy(m, near, far, most=0.9, colour=SKY[0]):
    """Fades a material into the sky with distance."""
    t = m.node_tree
    out = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
    shader = out.inputs["Surface"].links[0].from_socket
    view, span, glow, mix = (t.nodes.new(k) for k in ("ShaderNodeCameraData", "ShaderNodeMapRange", "ShaderNodeEmission", "ShaderNodeMixShader"))
    span.inputs["From Min"].default_value, span.inputs["From Max"].default_value = near, far
    span.inputs["To Max"].default_value = most
    span.interpolation_type = "SMOOTHERSTEP"
    glow.inputs[0].default_value = (*R.linear(colour), 1)
    t.links.new(view.outputs["View Distance"], span.inputs[0])
    t.links.new(span.outputs[0], mix.inputs[0])
    t.links.new(shader, mix.inputs[1])
    t.links.new(glow.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs["Surface"])
    return m


def grain(t, b, scale, distance, strength=0.5, detail=5):
    """Roughens a material's surface."""
    where, n, bump = (t.nodes.new(k) for k in ("ShaderNodeTexCoord", "ShaderNodeTexNoise", "ShaderNodeBump"))
    n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = scale, detail
    bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = strength, distance
    t.links.new(where.outputs["Object"], n.inputs[0])
    t.links.new(n.outputs[0], bump.inputs["Height"])
    t.links.new(bump.outputs[0], b.inputs["Normal"])


def snow(name="snow", tint=False):
    m, t, b = R.material(name, Base_Color=(0.9, 0.945, 1.0, 1), Roughness=0.62, Subsurface_Weight=0.55, Subsurface_Scale=0.05, Sheen_Weight=0.25, Specular_IOR_Level=0.35)
    b.inputs["Subsurface Radius"].default_value = (0.35, 0.6, 1.0)
    n = lambda k: t.nodes.new(k)
    where, clumps, wind, stretch, fine, soft, speck, few, dull = n("ShaderNodeTexCoord"), n("ShaderNodeTexNoise"), n("ShaderNodeTexNoise"), n("ShaderNodeMapping"), n("ShaderNodeBump"), n("ShaderNodeBump"), n("ShaderNodeTexVoronoi"), n("ShaderNodeMath"), n("ShaderNodeMapRange")
    clumps.inputs["Scale"].default_value, clumps.inputs["Detail"].default_value = 26, 9
    # Low ridges the wind left, long one way.
    stretch.inputs["Scale"].default_value = (1.1, 3.6, 2.0)
    stretch.inputs["Rotation"].default_value = (0, 0, 0.5)
    wind.inputs["Scale"].default_value, wind.inputs["Detail"].default_value, wind.inputs["Distortion"].default_value = 1.3, 5, 0.6
    soft.inputs["Strength"].default_value, soft.inputs["Distance"].default_value = 0.35, 0.11
    fine.inputs["Strength"].default_value, fine.inputs["Distance"].default_value = 0.5, 0.022
    for a, c in ((where.outputs["Object"], clumps.inputs[0]), (where.outputs["Object"], stretch.inputs[0]), (stretch.outputs[0], wind.inputs[0]), (wind.outputs[0], soft.inputs["Height"]), (soft.outputs[0], fine.inputs["Normal"]), (clumps.outputs[0], fine.inputs["Height"]), (fine.outputs[0], b.inputs["Normal"]), (where.outputs["Object"], speck.inputs[0]), (speck.outputs["Color"], few.inputs[0]), (few.outputs[0], dull.inputs[0]), (dull.outputs[0], b.inputs["Roughness"])):
        t.links.new(a, c)
    # One crystal in fifty lies flat to the light.
    speck.inputs["Scale"].default_value = 170
    few.operation = "GREATER_THAN"
    few.inputs[1].default_value = 0.72
    dull.inputs["To Min"].default_value, dull.inputs["To Max"].default_value = 0.62, 0.16
    if tint:
        c = t.nodes.new("ShaderNodeVertexColor")
        c.layer_name = "tint"
        t.links.new(c.outputs[0], b.inputs["Base Color"])
    return m


def ice(name="ice", colour="#9fd6fb"):
    """Clear blue ice with a few faint cracks in it, and the white frost for its chipped edges."""
    m, t, b = R.material(name, Roughness=0.07, IOR=1.31, Transmission_Weight=0.78, Coat_Weight=0.6, Coat_Roughness=0.04, Subsurface_Weight=0.35, Subsurface_Scale=0.3)
    b.inputs["Subsurface Radius"].default_value = (0.2, 0.6, 1.0)
    n = lambda k: t.nodes.new(k)
    where, cells, crack, mix, bump, cloud, bend, lift = n("ShaderNodeTexCoord"), n("ShaderNodeTexVoronoi"), n("ShaderNodeMapRange"), n("ShaderNodeMix"), n("ShaderNodeBump"), n("ShaderNodeTexNoise"), n("ShaderNodeVectorMath"), n("ShaderNodeMath")
    cells.feature = "DISTANCE_TO_EDGE"
    cells.inputs["Scale"].default_value = 1.7
    cloud.inputs["Scale"].default_value, cloud.inputs["Detail"].default_value = 1.6, 3
    bend.operation = "MULTIPLY_ADD"
    bend.inputs[1].default_value = (0.4,) * 3
    t.links.new(cloud.outputs[1], bend.inputs[0])
    t.links.new(where.outputs["Object"], cloud.inputs[0])
    t.links.new(where.outputs["Object"], bend.inputs[2])
    t.links.new(bend.outputs[0], cells.inputs[0])
    crack.inputs["From Min"].default_value, crack.inputs["From Max"].default_value = 0.022, 0.0
    crack.inputs["To Max"].default_value = 0.5
    t.links.new(cells.outputs["Distance"], crack.inputs[0])
    # Milkier in patches.
    lift.operation = "MULTIPLY_ADD"
    lift.inputs[1].default_value, lift.inputs[2].default_value = 0.35, 0.0
    t.links.new(cloud.outputs[0], lift.inputs[0])
    add = n("ShaderNodeMath")
    t.links.new(lift.outputs[0], add.inputs[0])
    t.links.new(crack.outputs[0], add.inputs[1])
    mix.data_type = "RGBA"
    mix.inputs[6].default_value = (*R.linear(colour), 1)
    mix.inputs[7].default_value = (0.95, 0.98, 1, 1)
    t.links.new(add.outputs[0], mix.inputs[0])
    t.links.new(mix.outputs[2], b.inputs["Base Color"])
    bump.inputs["Distance"].default_value, bump.inputs["Strength"].default_value = 0.05, 0.4
    t.links.new(cloud.outputs[0], bump.inputs["Height"])
    t.links.new(bump.outputs[0], b.inputs["Normal"])
    frost, t, b = R.material("frost", Base_Color=(0.52, 0.8, 0.98, 1), Roughness=0.22, IOR=1.31, Transmission_Weight=0.5, Subsurface_Weight=0.5, Subsurface_Scale=0.15, Coat_Weight=0.6, Coat_Roughness=0.08)
    grain(t, b, 9, 0.03, 0.6, 6)
    return m, frost


def tinted(name, rough=0.8, **sockets):
    m, t, b = R.material(name, Roughness=rough, **sockets)
    c = t.nodes.new("ShaderNodeVertexColor")
    c.layer_name = "tint"
    t.links.new(c.outputs[0], b.inputs["Base Color"])
    return m, t, b


# --------------------------------------------------------------------------- the land


def grid(xs, zs):
    x, z = np.meshgrid(xs, zs, indexing="ij")
    a, b = x.shape
    i = (np.arange(a - 1)[:, None] * b + np.arange(b - 1)).ravel()
    return x.ravel(), z.ravel(), np.stack([i, i + 1, i + b + 1, i + b], -1)


def land(height, half=26, near=6, back=-60, step=0.05):
    """Snow over `height(x, z)`: fine close by, coarse far off."""
    grow = [0.0]
    while grow[-1] < 80:
        grow.append(grow[-1] + step * (1 + 0.09 * max(0, grow[-1] - 2.5)))
    g = np.array(grow)
    xs = np.r_[-g[1:][g[1:] < half][::-1], g[g < half]]
    zs = np.r_[-g[1:][g[1:] < -back][::-1], g[g < near]]
    x, z, q = grid(xs, zs)
    R.solid("land", np.stack([x, height(x, z), z], -1), q, hazy(snow(), 12, 70, 0.8))


def prints(x, z, steps):
    """How far the snow is pressed down (m) by feet at `steps`: (x, z, the way they point)."""
    y = np.zeros(np.broadcast(x, z).shape)
    for sx, sz, turn in steps:
        dx, dz = x - sx, z - sz
        across, along = dx * np.cos(turn) - dz * np.sin(turn), dx * np.sin(turn) + dz * np.cos(turn)
        r = np.hypot(across / (0.125 + 0.03 * along / 0.2), along / 0.2)
        y = y - 0.085 * S.smooth(1.12, 0.72, r) + 0.022 * np.exp(-(((r - 1.3) / 0.2) ** 2))
    return y


def mountains(peaks, seed=3, z0=-34, z1=-120, half=95):
    """A jagged range: `peaks` are (x, z, height, spread); snow lies where it isn't too steep."""
    shape = (1900, 860)
    x, z, q = grid(np.linspace(-half, half, shape[0]), np.linspace(z1, z0, shape[1]))
    wx, wz = x + 7 * (fbm(x / 16, z / 16, 3, 40) - 0.5), z + 7 * (fbm(x / 16, z / 16, 3, 50) - 0.5)
    ridge = fbm(wx / 17, wz / 17, 9, seed, ridged=True)
    y = np.full(len(x), -4.0)
    for px, pz, h, w in peaks:
        # A pyramid with sharp arêtes, not a bell.
        dx, dz = (wx - px) / w, (wz - pz) / w
        a = np.arctan2(dz, dx)
        r = np.hypot(dx, dz) * (1 + 0.2 * np.cos(3 * a + px))
        y = np.maximum(y, h * (1 - r) * (0.72 + 0.4 * ridge) + 2.4 * (ridge - 0.5))
    p = np.stack([x, y, z], -1)
    # How steep the slope is over a metre or so, not each crag.
    broad = y.reshape(shape)
    for axis in (0, 1):
        for _ in range(3):
            broad = (np.roll(broad, 2, axis) + np.roll(broad, 1, axis) + broad + np.roll(broad, -1, axis) + np.roll(broad, -2, axis)) / 5
    gy = np.gradient(broad, 2 * half / (shape[0] - 1), (z0 - z1) / (shape[1] - 1))
    steep = np.hypot(gy[0], gy[1]).ravel()
    # Bare rock breaks through in ribs that run down the slope, with hard edges.
    fine = np.gradient(y.reshape(shape), 2 * half / (shape[0] - 1), (z0 - z1) / (shape[1] - 1))
    lies = S.smooth(2.35, 2.05, 0.72 * steep + 0.28 * np.hypot(fine[0], fine[1]).ravel() + 1.5 * (fbm(x / 1.5, y / 4.5, 7, 9) - 0.5))
    rock = R.linear("#5877a6")[None] * (0.55 + 0.9 * fbm(x / 1.4, y / 0.45, 6, 21))[:, None]
    m, t, b = tinted("mountain", 0.85)
    grain(t, b, 1.6, 0.5, 0.5, 8)
    R.solid("mountains", p, q, hazy(m, 20, 130, 0.8, "#cfe6fd"), rock * (1 - lies[:, None]) + np.array((0.9, 0.95, 1.0)) * lies[:, None])


def hull(points, mat, bevel=0.02, name="ice"):
    """A chipped block: the convex hull of `points`, its edges knocked off."""
    b = bmesh.new()
    for p in R.turned(points):
        b.verts.new(p)
    got = bmesh.ops.convex_hull(b, input=b.verts)
    bmesh.ops.delete(b, geom=list({v for v in got["geom_interior"] + got["geom_unused"] if isinstance(v, bmesh.types.BMVert)}), context="VERTS")
    bmesh.ops.dissolve_limit(b, angle_limit=0.12, verts=b.verts, edges=b.edges)
    mesh = bpy.data.meshes.new(name)
    b.to_mesh(mesh)
    b.free()
    o = R.link(name, mesh, *mat)
    v = o.modifiers.new("chip", "BEVEL")
    v.width, v.segments, v.limit_method, v.material = bevel, 3, "ANGLE", 1
    # Its faces are never quite flat, nor its edges quite straight.
    fine = o.modifiers.new("fine", "SUBSURF")
    fine.subdivision_type, fine.levels, fine.render_levels = "SIMPLE", 5, 5
    for kind, size, by in (("CLOUDS", 0.32, 0.05), ("VORONOI", 0.16, 0.022)):
        chips = bpy.data.textures.new(kind.lower(), kind)
        chips.noise_scale = size
        d = o.modifiers.new(kind.lower(), "DISPLACE")
        d.texture, d.strength, d.mid_level, d.texture_coords = chips, by, 0.5, "GLOBAL"
    for f in o.data.polygons:
        f.use_smooth = True
    return o


def block(at, size, mat, seed=0, sides=7, bevel=0.022, taper=1.15):
    """An ice block whose flat top is centred on `at`."""
    rng = np.random.default_rng(seed)
    w, h, d = size
    p = []
    for y, grow, jitter in ((0, 1.0, 0.0), (-0.35 * h, taper, 0.12), (-0.8 * h, taper * 1.04, 0.1), (-h, taper * 0.95, 0.1)):
        a = np.arange(sides) / sides * 2 * np.pi + rng.uniform(-0.28, 0.28, sides) + rng.uniform(0, 1)
        r = grow * rng.uniform(0.86, 1.08, sides)
        p.append(np.stack([np.cos(a) * r * w / 2, y + jitter * h * rng.uniform(-1, 1, sides), np.sin(a) * r * d / 2], -1))
    return hull(np.concatenate(p) + np.array(at), mat, bevel)


def capped(at, size, mat, seed, sides=6):
    """A block with snow on it."""
    block(at, size, mat, seed, sides)
    drift_on((at[0], at[1] + 0.01, at[2]), (size[0] * 0.8, size[2] * 0.8), seed, 0.035 + 0.05 * min(size[0], 1.2))


def drift_on(at, size, seed, thick=0.07):
    """A cap of snow on a flat top."""
    x, y, z = at
    w, d = size[0] / 2, size[-1] / 2
    off = seed * 3.7

    def f(p):
        q = p - np.array(at)
        a = np.arctan2(q[..., 2], q[..., 0])
        rim = 1 + 0.2 * (noise(a * 1.6 + off, 0 * a + off, seed) - 0.5) + 0.12 * np.sin(a * 5 + off)
        r = np.hypot(q[..., 0] / w, q[..., 2] / d) / rim
        top = thick * (1 - 0.35 * r * r) + 0.03 * (fbm(q[..., 0] * 3 + off, q[..., 2] * 3, 3, seed) - 0.5)
        return np.maximum(np.maximum((r - 1) * min(w, d) + np.maximum(q[..., 1], 0) * 0.8, q[..., 1] - top), -q[..., 1] - 0.045)

    p, q = S.surface(f, (x - w * 1.3, y - 0.12, z - d * 1.3), (x + w * 1.3, y + thick * 1.8, z + d * 1.3), max(0.012, w / 45))
    R.solid("cap", p, q, snow("cap"), None, 1)


def pine_parts(seed=0):
    """A snow-laden pine, 1 unit tall: needled boughs, the snow on them, the trunk. Its data is shared by every copy."""
    rng = np.random.default_rng(seed)
    parts = []
    before = set(bpy.context.scene.collection.objects)
    needles = hazy(R.fur_material("#2f7d78"), 8, 75, 0.75, "#bfdcf8")
    dark = hazy(R.material("bough", Base_Color=(*R.linear("#1c5560"), 1), Roughness=0.9)[0], 8, 75, 0.75, "#bfdcf8")
    white = hazy(snow("bough snow"), 12, 75, 0.7)
    tiers = 8
    for k in range(tiers):
        f = k / (tiers - 1)
        y, wide, drop = 0.2 + 0.72 * f**0.94, 0.275 * (1 - f) ** 0.86 + 0.03, 0.13 * (1 - 0.45 * f)
        n, rows = 96, 14
        lies = min(1.0, wide / 0.17)  # less snow on less bough
        a = np.arange(n) / n * 2 * np.pi
        lobes = 7 if f < 0.6 else 5
        phase = rng.uniform(0, 7)
        edge = 1 + 0.17 * np.cos(lobes * a + phase) + 0.1 * np.cos((lobes + 4) * a + 2 * phase)
        for what in ("bough", "snow"):
            p, u = [], np.linspace(0.04, 1, rows)
            for t in u:
                if what == "bough":
                    r, h = wide * t * edge, y + drop * (0.55 - 1.1 * t**1.7) - 0.03 * (edge - 1) * t
                else:
                    lump = fbm(np.cos(a) * (2.2 + 3 * t) + 9 * k, np.sin(a) * (2.2 + 3 * t) + 3 * seed, 4, 31)
                    e = (0.86 if k < tiers - 1 else 0.6) + 1.0 * (edge - 1) + 0.24 * (lump - 0.5) * t
                    r = wide * t * e
                    h = y + drop * (0.55 - 1.1 * (t * e) ** 1.7) + lies * (0.034 * (1 - t**5) + 0.05 * (lump - 0.4) * (1 - t**3)) + 0.008
                p.append(np.stack([np.cos(a) * r, np.broadcast_to(h, a.shape), np.sin(a) * r], -1))
            if what == "snow":
                p.append(p[-1] * (0.93, 1, 0.93) - (0, 0.02, 0))
            else:
                p.append(p[-1] * (0.35, 1, 0.35) + (0, 0.012, 0))
            m = len(p)
            p = np.concatenate(p)
            i = (np.arange(m - 1)[:, None] * n + np.arange(n)).ravel()
            j = (np.arange(m - 1)[:, None] * n + (np.arange(n) + 1) % n).ravel()
            q = np.stack([i, i + n, j + n, j], -1)[:, ::-1]
            o = R.solid(what, p, q, dark if what == "bough" else white, None, 1)
            if what == "bough":
                out = S.unit(p * (1, 0, 1) + 1e-6)
                nrm = S.unit(out * 0.6 + (0, 1.0, 0))
                w = S.smooth(0.3, 0.75, np.repeat(np.r_[u, 0], n)) if k < tiers - 1 else np.ones(len(p))
                R.groom("needles", p, q, nrm, w, out * 1.0 + (0, -0.75, 0), np.full(len(p), 0.05), int(60_000), needles, rng, clump=0.012, tuck=0.45, lift=0.5, droop=0.2, radius=0.0011, steps=4)
    # The leading shoot.
    p, q = S.surface(lambda p: S.seg(p, (0, 0.9, 0), (0, 1.0, 0), 0.012, 0.003), (-0.03, 0.87, -0.03), (0.03, 1.02, 0.03), 0.004)
    R.solid("bough", p, q, dark, None, 1)
    out = S.unit(p * (1, 0, 1) + 1e-6)
    R.groom("needles", p, q, out, np.ones(len(p)), out * 0.6 + (0, 1.0, 0), np.full(len(p), 0.045), 6_000, needles, rng, clump=0.008, tuck=0.3, lift=0.5, droop=0.05, radius=0.0011, steps=4)
    R.solid("trunk", *S.surface(lambda p: S.seg(p, (0, -0.05, 0), (0, 0.5, 0), 0.032, 0.014), (-0.06, -0.1, -0.06), (0.06, 0.56, 0.06), 0.01), hazy(R.material("bark", Base_Color=(*R.linear("#6a4636"), 1), Roughness=0.9)[0], 8, 75, 0.75))
    for o in set(bpy.context.scene.collection.objects) - before:
        parts.append((o.data, [(m.name, m.type) for m in o.modifiers]))
        bpy.data.objects.remove(o)
    return parts


def plant(parts, at, tall, turn=0.0):
    for data, mods in parts:
        o = bpy.data.objects.new("pine", data)
        bpy.context.scene.collection.objects.link(o)
        for name, kind in mods:
            m = o.modifiers.new(name, kind)
            m.levels = m.render_levels = 1
        o.matrix_world = Matrix.Translation(Vector(R.turned(at))) @ Matrix.Rotation(turn, 4, "Z") @ Matrix.Scale(tall, 4)


def flakes(count, lo, hi, size=(0.006, 0.017), seed=8):
    """Snow in the air."""
    rng = np.random.default_rng(seed)
    m = R.material("flake", Base_Color=(1, 1, 1, 1), Roughness=0.8)[0]
    m.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 1, 1, 1)
    m.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 0.35
    b = bmesh.new()
    bmesh.ops.create_icosphere(b, subdivisions=2, radius=1)
    mesh = bpy.data.meshes.new("flake")
    b.to_mesh(mesh)
    b.free()
    mesh.materials.append(m)
    for p in rng.uniform(lo, hi, (count, 3)):
        o = bpy.data.objects.new("flake", mesh)
        bpy.context.scene.collection.objects.link(o)
        o.matrix_world = Matrix.Translation(Vector(R.turned(p))) @ Matrix.Scale(rng.uniform(*size), 4)


# --------------------------------------------------------------------------- things


def footprint(x, y):
    """How far a point is from the Flurry's mark, a yeti's footprint about 1 tall: negative inside."""
    o = lambda cx, cy, rx, ry: (np.hypot((x - cx) / rx, (y - cy) / ry) - 1) * min(rx, ry)
    d = S.join(o(0, -0.13, 0.25, 0.27), o(0.0, -0.33, 0.18, 0.17), 0.08)
    for cx, cy, r in ((-0.245, 0.2, 0.085), (-0.09, 0.305, 0.1), (0.09, 0.31, 0.105), (0.255, 0.215, 0.09)):
        d = np.minimum(d, o(cx, cy, r, r * 1.22))
    return d


def flag(top, way, size, colour="#ffd23f", mark="#17224f", wind=1.0):
    """A flag hung from `top`, streaming along `way`."""
    w, h = size
    way = S.unit(np.array(way, float))
    out = np.cross(way, (0, 1.0, 0))
    u, v, q = grid(np.linspace(0, 1, 300), np.linspace(0, 1, 200))
    # The free end is notched and a little torn.
    end = 1 - 0.17 * (1 - np.abs(2 * v - 1)) - 0.02 * (noise(v * 13, 0 * v, 4) - 0.5) * 2
    s = u * end
    lift = wind * (0.10 * np.sin(s * 7.2 - 1.1 * v) + 0.045 * np.sin(s * 14 + 2.2 * v)) * s**0.65
    sag = -0.13 * s**1.6 + 0.05 * np.sin(s * 5.5 + 0.6) * s
    p = np.array(top, float) + (s * w * 0.95)[:, None] * way + (-v * h * (1 - 0.06 * s) + sag * w)[:, None] * np.array((0, 1, 0)) + (lift * w)[:, None] * out
    m, t, b = tinted("flag", 0.8, Sheen_Weight=0.4)
    d = footprint((s - 0.42) * w / (h * 0.72), (0.5 - v) / 0.72)
    on = S.smooth(0.006, -0.006, d)[:, None]
    # Light comes through it.
    thin, mix = t.nodes.new("ShaderNodeBsdfTranslucent"), t.nodes.new("ShaderNodeMixShader")
    tint = next(n for n in t.nodes if n.type == "VERTEX_COLOR")
    mix.inputs[0].default_value = 0.3
    out_node = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
    t.links.new(tint.outputs[0], thin.inputs[0])
    t.links.new(b.outputs[0], mix.inputs[1])
    t.links.new(thin.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out_node.inputs["Surface"])
    grain(t, b, 220, 0.002, 0.5)
    o = R.solid("flag", p, q, m, R.linear(colour)[None] * (1 - on) + R.linear(mark)[None] * on)
    thick = o.modifiers.new("thick", "SOLIDIFY")
    thick.thickness = 0.006


def pole(a, b, r=0.034):
    a, b = np.array(a, float), np.array(b, float)
    t = np.linspace(0, 1, 12)
    rng = np.random.default_rng(2)
    pts = a + (b - a) * t[:, None] + rng.normal(0, 0.007, (12, 3)) * (1, 0, 1)
    f = lambda p: S.join(S.path(p, pts, list(r * (1.08 - 0.2 * t))), np.linalg.norm((p - b) * (1, 0.85, 1), axis=-1) - r * 1.75, 0.015)
    lo, hi = np.minimum(a, b) - 0.1, np.maximum(a, b) + 0.1
    p, q = S.surface(f, lo, hi, 0.009)
    m, tr, s = R.material("wood", Roughness=0.7)
    where, wave, ramp = (tr.nodes.new(k) for k in ("ShaderNodeTexCoord", "ShaderNodeTexNoise", "ShaderNodeMix"))
    turn = tr.nodes.new("ShaderNodeMapping")
    turn.inputs["Scale"].default_value = (30, 30, 1.6)
    wave.inputs["Detail"].default_value = 6
    ramp.data_type = "RGBA"
    ramp.inputs[6].default_value, ramp.inputs[7].default_value = (*R.linear("#7a4526"), 1), (*R.linear("#c98a55"), 1)
    tr.links.new(where.outputs["Object"], turn.inputs[0])
    tr.links.new(turn.outputs[0], wave.inputs[0])
    tr.links.new(wave.outputs[0], ramp.inputs[0])
    tr.links.new(ramp.outputs[2], s.inputs["Base Color"])
    bump = tr.nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.01
    tr.links.new(wave.outputs[0], bump.inputs["Height"])
    tr.links.new(bump.outputs[0], s.inputs["Normal"])
    R.solid("pole", p, q, m, None, 1)


def snowball(at, r=0.1, seed=0, rough=0.22):
    f = lambda p: np.linalg.norm(p - at, axis=-1) - r * (1.03 - rough / 2 + rough * fbm((p[..., 0] - at[0]) / r + seed, (p[..., 1] - at[1]) / r + (p[..., 2] - at[2]) / r, 3, seed))
    at = np.array(at, float)
    p, q = S.surface(f, at - r * 1.4, at + r * 1.4, r / 12)
    R.solid("snowball", p, q, snow("ball"), None, 1)


def crumbs(ground, spots, seed=0):
    """Small lumps of broken snow lying about."""
    rng = np.random.default_rng(seed)
    for i, (x, z, many) in enumerate(spots):
        for k in range(many):
            px, pz, r = x + rng.normal(0, 0.16), z + rng.normal(0, 0.11), rng.uniform(0.016, 0.06)
            snowball((px, float(ground(np.array(px), np.array(pz))) + r * 0.05, pz), r, i * 7 + k, 0.95)


def rocket(at, tall, a, b="#f4f9ff", turn=0.0):
    """A toy rocket: a fat body, a coloured nose, fins and a round window."""
    at = np.array(at, float)
    turned = lambda p: np.stack([p[..., 0] * np.cos(turn) - p[..., 2] * np.sin(turn), p[..., 1], p[..., 0] * np.sin(turn) + p[..., 2] * np.cos(turn)], -1)
    local = lambda f: (lambda p: f(turned((p - at) / tall)) * tall)
    box = (at - np.array((0.42, 0.05, 0.42)) * tall, at + np.array((0.42, 1.06, 0.42)) * tall)
    put = lambda name, f, mat, cell=0.008: R.solid(name, *S.surface(local(f), *box, cell * tall), mat, None, 1)
    wide = lambda y: 0.2 * np.sqrt(np.clip(1 - np.abs((y - 0.42) / 0.6) ** 2.3, 1e-4, 1))
    shell = lambda p: (np.hypot(p[..., 0], p[..., 2]) - wide(p[..., 1])) * 0.8
    paint, trim, glass, dark = R.shiny("paint", b, rough=0.32), R.shiny("trim", a, rough=0.3), R.shiny("glass", "#8fd0ff", rough=0.08), R.shiny("engine", "#3a4a78", 0.6, 0.35)
    put("rocket", lambda p: np.maximum(np.maximum(shell(p), 0.1 - p[..., 1]), p[..., 1] - 0.76), paint)
    put("nose", lambda p: np.maximum(shell(p) - 0.006, 0.76 - p[..., 1]), trim)
    put("band", lambda p: np.maximum(np.abs(p[..., 1] - 0.2) - 0.03, shell(p) - 0.007), trim)
    put("engine", lambda p: np.maximum(np.hypot(p[..., 0], p[..., 2]) - 0.1 - 0.35 * np.maximum(0.1 - p[..., 1], 0), np.abs(p[..., 1] - 0.055) - 0.05), dark)
    ring = lambda p, r, thick: np.hypot(np.hypot(p[..., 0], p[..., 1] - 0.56) - r, p[..., 2] - 0.185) - thick
    put("window ring", lambda p: ring(p, 0.075, 0.02), trim)
    put("window", lambda p: S.oval(p, (0, 0.56, 0.172), (0.078, 0.078, 0.03)), glass)

    def fins(p):
        d = 9 + 0 * p[..., 0]
        for k in range(4):
            c, s = np.cos(k * np.pi / 2 + np.pi / 4), np.sin(k * np.pi / 2 + np.pi / 4)
            u, v, y = p[..., 0] * c + p[..., 2] * s, -p[..., 0] * s + p[..., 2] * c, p[..., 1]
            slab = np.maximum(np.maximum(np.abs(v) - 0.018, 0.12 - u), np.maximum(u - 0.36, np.maximum(y - 0.42 + 0.95 * (u - 0.12), 0.0 - y + 0.5 * np.maximum(0.3 - u, 0))))
            d = np.minimum(d, slab - 0.008)
        return d

    put("fins", fins, trim)


# --------------------------------------------------------------------------- light and camera


def sky():
    w = bpy.context.scene.world
    t = w.node_tree
    back = next(n for n in t.nodes if n.type == "BACKGROUND")
    where, split, ramp = (t.nodes.new(k) for k in ("ShaderNodeTexCoord", "ShaderNodeSeparateXYZ", "ShaderNodeValToRGB"))
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (*R.linear(SKY[0]), 1)
    e[1].position, e[1].color = 0.55, (*R.linear(SKY[2]), 1)
    m = e.new(0.15)
    m.color = (*R.linear(SKY[1]), 1)
    t.links.new(where.outputs["Generated"], split.inputs[0])
    t.links.new(split.outputs[2], ramp.inputs[0])
    t.links.new(ramp.outputs[0], back.inputs[0])
    back.inputs[1].default_value = 0.95


def sun(way, power=3.6, colour="#ffeed6", soft=0.05):
    d = bpy.data.lights.new("sun", "SUN")
    d.energy, d.color, d.angle = power, R.linear(colour), soft
    o = R.link("sun", d)
    o.matrix_world = Vector(R.turned(np.array(way, float))).to_track_quat("Z", "Y").to_matrix().to_4x4()


def shot(size, samples, at, to, lens, focus=None, stop=2.8):
    R.camera(at, to, lens)
    c = bpy.context.scene.camera.data
    if focus is not None:
        c.dof.use_dof, c.dof.focus_distance, c.dof.aperture_fstop = True, float(np.linalg.norm(np.subtract(focus, at))), stop


def grip(wrist, toward, back, x):
    """Where the middle of a closed hand is, and which way what it holds runs."""
    toward = S.unit(np.array(toward, float))
    back = S.unit(np.array(back, float) - toward * (np.array(back, float) @ toward))
    return np.array(wrist, float) + toward * 0.118 - back * 0.062, np.cross(toward, back) * x


# --------------------------------------------------------------------------- the pictures


def stand(crew, who, at, turn=0.0, density=1.0, **more):
    name = "lofi" if who == "miner" else who
    return R.make_yeti(crew[who], at=np.array(at, float) + (0, FEET, 0), turn=turn, density=density, seed=len(name) * 5 + ord(name[0]), **more)


WAVE = {"r_elbow": (-0.47, 0.2, 0.05), "r_hand": (-0.52, 0.5, 0.12)}
CHEER = {"l_elbow": (0.42, 0.32, 0.03), "l_hand": (0.46, 0.62, 0.08), "r_elbow": (-0.42, 0.32, 0.03), "r_hand": (-0.46, 0.62, 0.08)}


def hero(crew, density, tall=False):
    ground = lambda x, z: -1.5 + 0.55 * (fbm(x / 5, z / 5, 4, 3) - 0.5) + 0.05 * (fbm(x * 1.4, z * 1.4, 4, 13) - 0.5) + 0.45 * S.smooth(1.6, 4.5, np.abs(x + 0.2)) * S.smooth(3, -4, z) + 0.05 * np.maximum(-z - 7, 0) + 0.7 * np.exp(-((x / 1.7) ** 2 + (z / 1.5) ** 2))
    land(ground)
    mountains([(-44, -84, 9, 24), (-20, -92, 10.5, 24), (2, -80, 12, 17), (22, -88, 23, 23), (48, -92, 19, 24), (-66, -90, 16, 26)])
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(-11.5, -25, 3.1), (-14.5, -26, 3.6), (-8.6, -29, 3.2), (-17.5, -28, 3.9), (-5.6, -30, 3.1), (4.6, -6.5, 4.3), (6.9, -9.5, 5.2), (4.1, -12, 4.2), (8.9, -13, 5), (-2.4, -27, 3.2), (2, -18.5, 4.4), (-20, -31, 4), (11.5, -17, 5.6), (6, -19, 4.6), (-12.6, -34, 3.6), (-7, -36, 3.6), (9, -25, 5)]):
        plant(trees[i % 2], (x, float(ground(np.array(x), np.array(z))) - 0.05, z), h, i * 1.3)
    blue = ice()
    block((0.02, -0.02, -0.05), (1.75, 1.75, 1.45), blue, 4, 8)
    block((-0.36, 0.215, 0.34), (0.72, 0.9, 0.66), blue, 9, 6)
    for i, (x, z, w, h) in enumerate([(1.25, 0.55, 0.75, 0.75), (-1.2, 0.35, 0.65, 0.62), (0.75, 1.05, 0.42, 0.42), (-0.85, 1.0, 0.36, 0.33), (2.0, -0.2, 0.5, 0.5)]):
        y = float(ground(np.array(x), np.array(z)))
        capped((x, y + h * 0.72, z), (w, h * 1.4, w * 0.9), blue, 20 + i, 6)
    drift_on((0.3, -0.03, -0.32), (1.0, 0.72), 3, 0.05)
    # Lofi, one foot up, the flag in his hand.
    toward, back = (-0.25, 0.05, 1.0), (1.0, 0.0, 0.25)
    wrist = np.array((0.60, 0.33, 0.16))
    pose = {"l_elbow": (0.47, 0.08, 0.02), "l_hand": tuple(wrist), "r_elbow": (-0.5, 0.05, -0.12), "r_hand": (-0.285, -0.17, 0.05), "r_leg": (-0.1, -0.19, 0.02), "r_knee": (-0.23, -0.36, 0.3), "r_foot": (-0.27, -0.663, 0.27), "r_toe": (-0.33, -0.733, 0.46), "l_knee": (0.13, -0.54, 0.02)}
    stand(crew, "lofi", (0, 0, 0), density=density, pose=pose, tilt=(-0.05, -0.12, 0.03), held={"l": (toward, back, 0.95), "r": ((0.75, -0.45, 0.5), (-0.35, 0.3, 0.9), 0.35)})
    # Where make_yeti puts the wrist, then the pole through the fist.
    held = wrist + S.unit(wrist - np.array(pose["l_elbow"])) * 0.03 + (0, FEET, 0)
    c, along = grip(held, toward, back, 1)
    along = along * np.sign(along[1])
    pole(c - along * (c[1] + 0.12) / along[1], c + along * 1.32)
    flag(c + along * 1.27 + (0.02, 0, 0), (0.95, 0.0, -0.32), (1.36, 0.86))
    # His family below.
    for who, x, z, turn, more in [("tashi", 2.2, -1.5, -0.25, {"pose": CHEER, "tilt": (-0.15, 0, 0.05)}), ("boulder", -1.75, -1.7, 0.2, {"pose": WAVE, "tilt": (-0.1, 0, 0)}), ("shiver", 3.2, -2.8, -0.35, {"tilt": (-0.1, 0.1, 0)}), ("drift", 2.0, -3.5, -0.1, {"pose": WAVE, "tilt": (-0.1, 0, 0)}), ("pema", -1.0, -3.2, 0.1, {"pose": CHEER, "tilt": (-0.12, 0, 0)})]:
        stand(crew, who, (x, float(ground(np.array(x), np.array(z))) - 0.05, z), turn, density * 0.6, sleepy=0.5, **more)
    flakes(260, (-5, -1.4, -6), (5, 4, 3.5))
    sun((-0.75, 0.95, 0.9), 3.4)
    R.lamp("bounce", (2.5, 0.3, 4), (0, 1, 0), 3, 60, "#a9cbff")
    R.lamp("rim", (2.6, 3.2, -3.0), (0, 1.2, 0), 1.6, 330, "#d8ecff")
    if tall:
        return (0.28, 0.65, 9.4), (0.36, 0.55, 0), 53, (0, 1.3, 0.2)
    return (-0.95, 0.75, 8.7), (-1.12, 0.93, 0), 45, (0, 1.3, 0.2)


def world(crew, density):
    path = lambda z: 0.9 * np.sin(z * 0.32 + 0.4) + 0.03 * z
    # The way each of them came.
    walked = lambda x0, z0, dx, dz, n: [(x0 + dx * i + (0.13 if i % 2 else -0.13), z0 + dz * i, np.arctan2(-dx, -dz)) for i in range(1, n)]
    trail = walked(0.4, 0.0, 0.14, -0.62, 9) + walked(1.5, -1.6, 0.2, -0.6, 7) + walked(-0.75, -2.5, -0.05, -0.6, 7)
    smooth = lambda x, z: 0.8 * (fbm(x / 6, z / 6, 4, 5) - 0.5) + 0.05 * (fbm(x * 1.4, z * 1.4, 4, 13) - 0.5) - 0.06 * np.exp(-(((x - path(z)) / 0.5) ** 2)) - 0.11 * np.maximum(-z - 3, 0) * S.smooth(3, -3, x) - 0.02 * np.maximum(-z, 0)
    ground = lambda x, z: smooth(x, z) + prints(x, z, trail)
    at = lambda x, z: float(smooth(np.array(float(x)), np.array(float(z))))
    land(ground, step=0.03)
    mountains([(-40, -76, 17, 24), (-15, -84, 27, 25), (9, -92, 17, 20), (30, -82, 22, 22), (60, -92, 20, 26)], 6)
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(3.6, -4.5, 3.6), (5.2, -6.5, 4.6), (3.7, -9.5, 4), (6.8, -11, 5), (-6.5, -9, 3.8), (-8.4, -12, 4.6), (-4.7, -14, 4), (-10.5, -16, 5), (1.7, -16, 4), (4.6, -18, 5), (-7, -21, 5), (-2, -24, 5), (9.5, -17, 5.4), (8, -24, 5.5)]):
        plant(trees[i % 2], (x, at(x, z) - 0.05, z), h, i * 1.7)
    blue = ice()
    for i, (x, z, w, h) in enumerate([(-2.9, -1.6, 1.0, 1.0), (-3.7, -2.5, 1.3, 1.9), (-2.6, -3.0, 0.8, 1.5), (3.0, -0.4, 0.7, 0.5)]):
        capped((x, at(x, z) + h * 0.8, z), (w, h * 1.5, w * 0.9), blue, 40 + i, 6)
    stride = {"l_leg": (0.1, -0.2, 0.02), "l_knee": (0.13, -0.5, 0.24), "l_foot": (0.14, -0.83, 0.28), "l_toe": (0.17, -0.87, 0.48), "r_knee": (-0.12, -0.54, -0.04), "r_foot": (-0.13, -0.85, -0.24), "r_toe": (-0.16, -0.95, -0.07), "l_elbow": (0.36, 0.02, -0.14), "l_hand": (0.38, -0.2, -0.05), "r_elbow": (-0.37, 0.04, 0.05), "r_hand": (-0.36, -0.13, 0.27)}
    other = {("r" if k[0] == "l" else "l") + k[1:]: (-v[0], v[1], v[2]) for k, v in stride.items()}
    for who, x, z, turn, pose, more in [("lofi", 0.35, 0.35, -0.3, stride, {"tilt": (0.02, 0.05, 0.04)}), ("momo", 1.45, -1.35, -0.4, other, {"tilt": (0, -0.1, -0.05), "sleepy": 0.5}), ("nima", -0.75, -2.2, -0.1, {**other, **WAVE}, {"tilt": (-0.06, 0.1, 0.05), "sleepy": 0.5})]:
        stand(crew, who, (x, at(x, z) - 0.02, z), turn, density * (1 if who == "lofi" else 0.7), pose=pose, **more)
    crumbs(ground, [(0.62, 0.95, 6), (-1.9, 1.3, 7), (2.1, 1.6, 6), (-0.6, 2.2, 5), (-2.6, -0.6, 6), (1.1, 2.7, 4)])
    flakes(200, (-5, 0, -6), (5, 4, 3))
    sun((0.9, 0.75, 0.75), 3.6, "#ffe8c8")
    R.lamp("rim", (-2.6, 3.0, -3.0), (0, 1.2, 0), 1.6, 260, "#d8ecff")
    return (-0.6, 1.05, 6.6), (-0.42, 1.22, 0), 42, (0.35, 1.4, 0.5)


def battle(crew, density):
    ground = lambda x, z: 0.04 * (fbm(x * 1.3, z * 1.3, 4, 13) - 0.5) + 0.5 * (fbm(x / 5, z / 5, 3, 5) - 0.4) * S.smooth(-3.5, -9, z) + 0.12 * np.maximum(-z - 9, 0) + 0.05 * np.maximum(np.abs(x) - 5, 0)
    at = lambda x, z: float(ground(np.array(float(x)), np.array(float(z))))
    land(ground)
    mountains([(-46, -78, 18, 24), (-20, -86, 22, 23), (3, -80, 15, 18), (25, -84, 24, 24), (56, -92, 19, 26)], 9)
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(-7.2, -8, 4.4), (-5.3, -11, 4.2), (-9.4, -11, 5), (7.2, -8, 4.4), (5.4, -11.5, 4.3), (9.5, -11, 5), (-2.6, -14, 4), (0.4, -15, 4.2), (3, -14, 4)]):
        plant(trees[i % 2], (x, at(x, z) - 0.05, z), h, i * 1.7)
    blue = ice()
    for i, (x, z, w, h) in enumerate([(-0.42, -1.2, 0.95, 0.62), (0.55, -1.45, 0.85, 0.5), (0.1, -1.35, 0.7, 1.05), (-4.0, 0.2, 0.8, 0.5), (4.1, 0.1, 0.8, 0.55)]):
        capped((x, h, z), (w, h * 1.5, w * 0.8), blue, 60 + i, 6)
    rocket((-3.0, at(-3.0, -5.2), -5.2), 5.0, "#3d8bff", turn=0.25)
    rocket((3.0, at(3.0, -5.2), -5.2), 5.0, "#ff6b5b", turn=-0.25)
    # Faces the other side; a quarter to us.
    throw = {"r_elbow": (-0.44, 0.33, -0.14), "r_hand": (-0.42, 0.62, -0.1), "l_elbow": (0.36, 0.16, 0.22), "l_hand": (0.32, 0.2, 0.5), "l_knee": (0.16, -0.5, 0.17), "l_foot": (0.18, -0.86, 0.22), "l_toe": (0.23, -0.94, 0.41), "r_knee": (-0.17, -0.52, -0.03), "r_foot": (-0.2, -0.88, -0.2), "r_toe": (-0.26, -0.95, -0.02)}
    lefty = {("r" if k[0] == "l" else "l") + k[1:]: (-v[0], v[1], v[2]) for k, v in throw.items()}
    guard = {"l_elbow": (0.38, 0.05, 0.1), "l_hand": (0.24, 0.02, 0.36), "r_elbow": (-0.38, 0.05, 0.1), "r_hand": (-0.24, 0.02, 0.36)}
    up, down = {"r": ((0.1, 1, 0.1), (0, 0.1, -1), 0.5), "l": ((0, 0.1, 1), (0.6, 0.8, 0), 0.2)}, {"l": ((-0.1, 1, 0.1), (0, 0.1, -1), 0.5), "r": ((0, 0.1, 1), (-0.6, 0.8, 0), 0.2)}
    for who, x, z, turn, pose, more in [
        ("lofi", -1.55, 0.35, 0.72, throw, {"tilt": (0, 0.12, 0.06), "held": up}),
        ("boulder", -2.75, -0.9, 0.62, guard, {"tilt": (0, 0, -0.04), "sleepy": 0.5}),
        ("tashi", -1.35, -2.4, 0.5, lefty, {"held": down, "sleepy": 0.5}),
        ("howl", 1.6, 0.3, -0.72, lefty, {"tilt": (0, -0.12, -0.06), "held": down}),
        ("shiver", 2.8, -0.9, -0.62, guard, {"tilt": (0, 0, 0.04), "sleepy": 0.5}),
        ("static", 1.4, -2.4, -0.5, throw, {"held": up, "sleepy": 0.5}),
    ]:
        stand(crew, who, (x, at(x, z) - 0.02, z), turn, density * 0.8, pose=pose, **more)
    for i, (p, r) in enumerate([((-0.42, 1.86, 0.5), 0.15), ((0.4, 1.42, 0.3), 0.13), ((0.1, 2.25, -1.1), 0.12), ((-0.05, 1.05, 1.0), 0.1), ((-1.86, 1.8, 0.62), 0.13), ((1.9, 1.76, 0.56), 0.13)]):
        snowball(p, r, i)
    crumbs(ground, [(-0.9, 1.5, 7), (1.2, 1.7, 6), (0.2, 0.7, 7), (-2.4, 0.9, 5), (2.6, 0.8, 5), (0.1, 2.6, 4)], 1)
    flakes(200, (-5, 0, -6), (5, 4, 3))
    sun((-0.7, 0.9, 0.9), 3.5)
    R.lamp("rim", (0, 3.6, -3.4), (0, 1.2, 0), 2.2, 330, "#d8ecff")
    return (0.0, 1.15, 7.7), (0, 1.32, 0), 43, (0, 1.4, 0.4)


def blaster(name, at, way, up=(0, 1, 0), size=1.0):
    """One of the snow guns (scripts/guns), its foregrip-to-stock middle at `at`, pointing along `way`."""
    src = Path(__file__).resolve().parents[2] / "apps/web/public/models/guns.glb"
    folder = Path(GUNS) if GUNS else None
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(folder / f"{name}.glb" if folder else src))
    new = [o for o in bpy.data.objects if o not in before]
    if folder:
        spots = json.loads((folder / f"{name}.json").read_text())
        m, tree, shader = R.material(f"{name} blaster")
        def picture(what, colour=False):
            t = tree.nodes.new("ShaderNodeTexImage")
            t.image = bpy.data.images.load(str(folder / f"{name}-{what}.png"))
            if not colour:
                t.image.colorspace_settings.name = "Non-Color"
            return t.outputs["Color"]
        tree.links.new(picture("colour", True), shader.inputs["Base Color"])
        tree.links.new(picture("roughness"), shader.inputs["Roughness"])
        tree.links.new(picture("metal"), shader.inputs["Metallic"])
        bump = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(picture("normal"), bump.inputs["Color"])
        tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    z = S.unit(np.array(way, float))
    x = S.unit(np.cross(np.array(up, float), z))
    y = np.cross(z, x)
    game = lambda v: Vector((v[0], -v[2], v[1]))
    # The gun's own axes (x across, y up, z to the muzzle), where Blender's importer put them, to the world's.
    turn = Matrix((game(x), game(z) * -1, game(y))).transposed().to_4x4()
    place = Matrix.Translation(game(at)) @ turn @ Matrix.Scale(size, 4) @ Matrix.Translation(-game((0, 0.15, 0)))
    for o in new:
        # Its lighter copies, for far away in the game.
        if o.type != "MESH" or any(far in o.name for far in ("mid", "far")):
            bpy.data.objects.remove(o)
            continue
        part = o.name.split(".")[0].split("-")[-1]
        seat = game(spots[f"{part}Seat"]) if folder and part in ("mag", "bolt") and o.matrix_world.translation.length < 1e-4 else Vector((0, 0, 0))
        o.matrix_world = place @ Matrix.Translation(seat) @ o.matrix_world
        if folder:
            o.data.materials.clear()
            o.data.materials.append(m)


def round_of_snow(at, way, r=0.055, seed=0):
    """A round in the air: the ball, and the powder it leaves behind it."""
    snowball(at, r, seed, 0.3)
    way, rng = S.unit(np.array(way, float)), np.random.default_rng(seed + 50)
    for i in range(16):
        back = rng.random() ** 1.3 * 0.75
        snowball(np.array(at) - way * (back + r) + rng.normal(0, 0.012 + back * 0.05, 3), r * rng.uniform(0.1, 0.32) * (1.1 - back), seed * 20 + i, 0.4)


def royale(crew, density):
    """The Royale: Lofi with a rifle at his shoulder, two more behind him, and a rival under fire."""
    ground = lambda x, z: 0.04 * (fbm(x * 1.3, z * 1.3, 4, 13) - 0.5) + 0.5 * (fbm(x / 5, z / 5, 3, 5) - 0.4) * S.smooth(-4, -9, z) + 0.1 * np.maximum(-z - 9, 0) + 0.05 * np.maximum(np.abs(x) - 5, 0)
    at = lambda x, z: float(ground(np.array(float(x)), np.array(float(z))))
    land(ground)
    mountains([(-46, -80, 18, 24), (-18, -86, 24, 24), (8, -84, 17, 20), (30, -84, 24, 24), (58, -92, 20, 26)], 11)
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(-6.6, -6.5, 4.5), (-4.6, -9.5, 4.2), (-9.2, -10, 5.2), (6.4, -7.5, 4.6), (4.6, -11, 4.2), (9.0, -10, 5.2), (-2.0, -13, 4), (7.6, -14, 5), (-6.0, -15, 5)]):
        plant(trees[i % 2], (x, at(x, z) - 0.05, z), h, i * 1.7)
    blue = ice()
    for i, (x, z, w, h) in enumerate([(2.75, -0.9, 1.0, 0.62), (3.6, -1.2, 0.9, 0.95), (-3.4, 0.3, 0.8, 0.5), (-4.2, -0.6, 1.0, 0.9)]):
        capped((x, at(x, z) + h * 0.6, z), (w, h * 1.5, w * 0.8), blue, 80 + i, 6)
    rocket((0.9, at(0.9, -14), -14), 7.0, "#ff6b5b", turn=0.2)
    aim = {"r_elbow": (-0.4, 0.06, 0.12), "r_hand": (-0.2, 0.18, 0.3), "l_elbow": (0.27, 0.06, 0.36), "l_hand": (0.03, 0.2, 0.62), "l_knee": (0.16, -0.5, 0.17), "l_foot": (0.18, -0.86, 0.22), "l_toe": (0.23, -0.94, 0.41), "r_knee": (-0.17, -0.52, -0.03), "r_foot": (-0.2, -0.88, -0.2), "r_toe": (-0.26, -0.95, -0.02)}
    hold = {"r": ((0.25, 0.5, 0.8), (-0.9, 0.1, 0.3), 0.6), "l": ((-0.2, 0.75, 0.6), (0.2, -0.8, 0.5), 0.6)}
    armed = lambda who, x, z, turn, gun, **more: (stand(crew, who, (x, at(x, z) - 0.02, z), turn, density * 0.9, pose=aim, held=hold, **more), blaster(gun, np.array((x, at(x, z) - 0.02 + FEET, z)) + spin((-0.1, 0.25, 0.46), turn), spin((0.1, 0.02, 1), turn), size=1.75))
    armed("lofi", -0.95, 0.9, 0.62, "assault", tilt=(0, 0.1, 0.05))
    armed("juniper", -2.5, -0.8, 0.7, "shotgun", tilt=(0, 0.05, 0.04), sleepy=0.5)
    armed("howl", 2.35, -2.0, -0.75, "smg", tilt=(0, -0.05, -0.05), sleepy=0.5)
    # Coming in to land, arms out.
    fall = {"l_elbow": (0.5, 0.3, 0.0), "l_hand": (0.78, 0.46, 0.06), "r_elbow": (-0.5, 0.3, 0.0), "r_hand": (-0.78, 0.46, 0.06), "l_knee": (0.24, -0.42, 0.14), "l_foot": (0.32, -0.7, -0.12), "l_toe": (0.36, -0.84, 0.04), "r_knee": (-0.24, -0.42, 0.14), "r_foot": (-0.32, -0.7, -0.12), "r_toe": (-0.36, -0.84, 0.04)}
    stand(crew, "tashi", (3.1, 2.15, -4.2), -0.5, density * 0.7, pose=fall, tilt=(0.1, -0.1, 0.05), sleepy=0.5)
    for i, (p, w) in enumerate([((0.35, 1.36, 1.35), (0.8, 0.04, 0.6)), ((1.15, 1.42, 1.0), (0.85, 0.05, 0.4)), ((0.75, 1.5, -1.0), (-0.8, -0.03, 0.55)), ((-0.9, 1.6, -0.6), (0.8, 0.04, 0.5))]):
        round_of_snow(p, w, 0.06, i)
    crumbs(ground, [(-0.2, 2.0, 7), (1.6, 1.4, 6), (0.6, 0.4, 6), (-2.2, 1.3, 5), (2.6, 0.6, 5)], 2)
    flakes(220, (-5, 0, -6), (5, 4, 3))
    sun((-0.7, 0.9, 0.9), 3.5)
    R.lamp("rim", (0, 3.6, -3.4), (0, 1.2, 0), 2.2, 330, "#d8ecff")
    return (0.15, 1.25, 7.9), (0.15, 1.42, 0), 42, (-0.7, 1.5, 1.0)


def spin(v, turn):
    c, s = np.cos(turn), np.sin(turn)
    return np.array((v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c))


def thaw(crew, density, frozen):
    """The loading screen's pair: Lofi asleep in the ice, mid-wave, and the same Lofi awake with it gone. Nothing else moves."""
    ground = lambda x, z: 0.5 * (fbm(x / 6, z / 6, 4, 5) - 0.5) + 0.05 * (fbm(x * 1.4, z * 1.4, 4, 13) - 0.5) - 0.05 * np.maximum(-z - 3, 0) + 0.45 * S.smooth(2.2, 5, np.abs(x)) * S.smooth(1, -5, z)
    level = float(ground(np.array(0.0), np.array(0.0)))
    at = lambda x, z: float(ground(np.array(float(x)), np.array(float(z)))) - level
    land(lambda x, z: ground(x, z) - level)
    mountains([(-46, -80, 13, 24), (-20, -88, 21, 25), (4, -84, 12.5, 20), (30, -88, 22, 24), (58, -92, 22, 26)], 11)
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(2.7, -5, 3.6), (4.2, -7.5, 4.8), (3.0, -11, 4.2), (6.4, -11, 5.2), (-6.4, -11, 4), (-8.8, -14, 5), (-4.4, -17, 4.2), (-11, -18, 5), (1.2, -19, 4.4), (5, -20, 5.2), (-7, -23, 5), (9.5, -18, 5.5)]):
        plant(trees[i % 2], (x, at(x, z) - 0.05, z), h, i * 1.7)
    blue = ice()
    for i, (x, z, w, h) in enumerate([(-0.86, 0.42, 0.42, 0.3), (0.9, 0.3, 0.5, 0.42), (0.62, 0.72, 0.28, 0.2), (-0.5, 0.8, 0.22, 0.14), (1.5, -0.7, 0.8, 0.75)]):
        capped((x, at(x, z) + h * 0.75, z), (w, h * 1.5, w * 0.9), blue, 80 + i, 6)
    stand(crew, "lofi", (0, -0.02, 0), -0.12, density, pose=WAVE, tilt=(-0.05, 0.05, 0.05), sleepy=5.2 if frozen else 0.0)
    if frozen:
        clear, frost = ice("clear", "#bfe2ff")
        b = next(n for n in clear.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        for k, v in {"Transmission Weight": 0.95, "Subsurface Weight": 0.0, "IOR": 1.12, "Roughness": 0.03}.items():
            b.inputs[k].default_value = v
        # Four-square, so no edge crosses him.
        rng = np.random.default_rng(3)
        sides = np.array([(-0.7, -0.5), (0.68, -0.52), (0.72, 0.5), (-0.68, 0.52), (-0.5, 0.58), (0.55, 0.57)])
        rows = [np.stack([sides[:, 0] * k + rng.uniform(-0.03, 0.03, 6), np.full(6, y) + rng.uniform(-0.05, 0.05, 6) * (y < 2), sides[:, 1] * k + rng.uniform(-0.03, 0.03, 6)], -1) for y, k in ((2.2, 0.94), (1.1, 1.04), (-0.3, 1.1))]
        hull(np.concatenate(rows) + (-0.04, 0, 0.02), (clear, frost), 0.011)
        drift_on((-0.04, 2.19, 0.02), (1.1, 0.95), 5, 0.09)
    crumbs(lambda x, z: ground(x, z) - level, [(-1.5, 1.2, 6), (1.1, 1.3, 6), (0.2, 1.9, 5), (-2.6, 0.8, 5), (2.3, 1.5, 5)], 2)
    flakes(200, (-5, 0, -6), (5, 4, 3))
    sun((-0.8, 0.8, 0.85), 3.6, "#ffe8c8")
    R.lamp("rim", (2.6, 3.0, -3.0), (0, 1.2, 0), 1.6, 300, "#d8ecff")
    return (-1.0, 0.95, 8.0), (-0.86, 1.12, 0), 45, (0, 1.4, 0.4)


def stage(crew, density):
    """The place itself, with nobody in it: behind the crew you pick and behind how a battle ended. Its floor is flat to z = -6, so anyone can be stood on it."""
    ground = lambda x, z: 0.02 * (fbm(x * 1.3, z * 1.3, 4, 13) - 0.5) + 0.5 * (fbm(x / 5, z / 5, 3, 5) - 0.4) * S.smooth(-5.5, -10, z) + 0.1 * np.maximum(-z - 10, 0) + 0.08 * np.maximum(np.abs(x) - 5.5, 0) * S.smooth(1, -4, z)
    at = lambda x, z: float(ground(np.array(float(x)), np.array(float(z))))
    land(ground)
    mountains([(-50, -84, 18, 26), (-24, -84, 25, 25), (0, -88, 17, 20), (22, -84, 23, 23), (50, -92, 20, 26)], 15)
    trees = [pine_parts(1), pine_parts(2)]
    for i, (x, z, h) in enumerate([(-7.0, -6.5, 4.6), (-5.0, -9.5, 4.3), (-9.6, -9, 5.4), (7.0, -6.5, 4.7), (5.1, -9.5, 4.2), (9.7, -9, 5.3), (-1.7, -13, 4), (1.6, -13.5, 4.3), (-3.4, -15, 4.6), (3.6, -15, 4.4), (-12.5, -13, 5.5), (12.6, -13, 5.4)]):
        plant(trees[i % 2], (x, at(x, z) - 0.05, z), h, i * 1.7)
    blue = ice()
    for i, (x, z, w, h) in enumerate([(-4.6, -1.8, 1.1, 0.9), (-5.5, -2.6, 1.2, 1.7), (4.7, -1.9, 1.1, 0.8), (5.6, -2.8, 1.2, 1.6), (4.0, -1.0, 0.5, 0.35)]):
        capped((x, at(x, z) + h * 0.8, z), (w, h * 1.5, w * 0.9), blue, 100 + i, 6)
    crumbs(ground, [(-2.6, 1.6, 6), (2.7, 1.8, 6), (0.4, 2.6, 5), (-1.2, 2.9, 4)], 3)
    flakes(120, (-6, 0, -7), (6, 4.5, 1))
    sun(DAY, 3.6, "#ffe8c8")
    return EYE, (0, 1.25, 0), 40, (0, 1.2, -1)


# Whoever is stood on the stage (figures.py) is lit and seen the same way.
DAY, EYE = (-0.75, 0.85, 0.85), (0.0, 1.15, 8.2)

WIDE = (3840, 2160)
GUNS = ""  # scripts/guns/build.py's own folder, for its full-size textures; "" uses the packed guns the game loads
PICTURES = {"hero": (hero, WIDE), "hero-tall": (lambda c, d: hero(c, d, True), (1620, 2430)), "world": (world, WIDE), "battle": (battle, WIDE), "royale": (royale, WIDE), "stage": (stage, WIDE), "thaw": (lambda c, d: thaw(c, d, False), WIDE), "thaw-ice": (lambda c, d: thaw(c, d, True), WIDE)}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("pictures", nargs="+")
    a.add_argument("--scale", type=float, default=1.0)
    a.add_argument("--samples", type=int, default=160)
    a.add_argument("--fine", type=float, default=R.FINE)
    a.add_argument("--strands", type=float, default=1.4)
    a.add_argument("--stop", type=float, default=5.0, help="the lens: higher keeps more of the picture sharp")
    a.add_argument("--crop", default="", help="x0,y0,x1,y1 (0..1, from the bottom left): just that part, to try settings")
    a.add_argument("--guns", default="", help="build.py's folder of guns, for the royale picture")
    a.add_argument("--out", default="/tmp")
    global GUNS
    a = a.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    R.FINE, GUNS = a.fine, a.guns
    crew = R.looks()
    for name in a.pictures:
        make, size = PICTURES[name]
        t = time.time()
        R.stage([round(v * a.scale) for v in size], a.samples, False)
        sky()
        at, to, lens, focus = make(crew, a.strands)
        shot(size, a.samples, at, to, lens, focus, a.stop)
        # No flake between the camera and the face it's looking at.
        a0, way = np.array(at), np.subtract(focus, at)
        for o in [o for o in bpy.data.objects if o.name.startswith("flake")]:
            x, y, z = o.matrix_world.translation
            p = np.array((x, z, -y)) - a0
            along = np.clip(p @ way / (way @ way), 0, 1.02)
            if np.linalg.norm(p - way * along) < 0.42:
                bpy.data.objects.remove(o)
        s = bpy.context.scene
        s.render.image_settings.color_mode = "RGB"
        s.render.filepath = f"{a.out}/{name}.png"
        if a.crop:
            s.render.use_border = s.render.use_crop_to_border = True
            s.render.border_min_x, s.render.border_min_y, s.render.border_max_x, s.render.border_max_y = map(float, a.crop.split(","))
        built, t = time.time() - t, time.time()
        bpy.ops.render.render(write_still=True)
        print(f"{name}: built in {built:.1f} s, drawn in {time.time() - t:.1f} s")


if __name__ == "__main__":
    main()
