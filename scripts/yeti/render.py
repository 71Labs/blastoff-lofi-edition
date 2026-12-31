"""
Film-quality pictures of the yetis: the sculpt (sculpt.py) with real fur, in Blender's Cycles.

    blender -b --factory-startup -P scripts/yeti/render.py -- <shot> [...] [--size 640] [--samples 64] [--out DIR]
"""
import argparse
import hashlib
import sys
import tempfile
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import sculpt as S  # noqa: E402

FINE, STRANDS = 0.0045, 1.0

# --------------------------------------------------------------------------- into Blender


def turned(p):
    """The game's y-up, +z-forward to Blender's z-up, -y-forward."""
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def link(name, data, *materials):
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    for m in materials:
        data.materials.append(m)
    return o


def solid(name, points, faces, material, colour=None, subdivide=0):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(turned(points).tolist(), [], np.asarray(faces).tolist())
    mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
    if colour is not None:
        a = mesh.color_attributes.new("tint", "FLOAT_COLOR", "POINT")
        a.data.foreach_set("color", np.c_[colour, np.ones(len(colour))].astype(np.float32).ravel())
    o = link(name, mesh, material)
    if subdivide:
        s = o.modifiers.new("smooth", "SUBSURF")
        s.levels = s.render_levels = subdivide
    return o


def linear(hex_):
    c = np.array([int(hex_[i : i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# --------------------------------------------------------------------------- materials


def material(name, **sockets):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    n = m.node_tree.nodes
    shader = next(x for x in n if x.type == "BSDF_PRINCIPLED")
    for key, value in sockets.items():
        shader.inputs[key.replace("_", " ")].default_value = value
    return m, m.node_tree, shader


def skin_material(shadow):
    """Soft, thick hide: light goes a little way in, a sheen on top, the finest pores."""
    m, t, b = material("skin", Roughness=0.46, Subsurface_Weight=0.35, Subsurface_Scale=0.02, Coat_Weight=0.12, Coat_Roughness=0.35)
    b.inputs["Subsurface Radius"].default_value = (0.5, 0.7, 1.0)
    tint = t.nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "tint"
    t.links.new(tint.outputs[0], b.inputs["Base Color"])
    noise, bump = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeBump")
    noise.inputs["Scale"].default_value = 90
    noise.inputs["Detail"].default_value = 4
    bump.inputs["Strength"].default_value = 0.09
    bump.inputs["Distance"].default_value = 0.004
    t.links.new(noise.outputs[0], bump.inputs["Height"])
    t.links.new(bump.outputs[0], b.inputs["Normal"])
    return m


def fur_material(colour):
    """Each strand carries its own shade (`tone`), darker at the root."""
    m = bpy.data.materials.new("fur")
    if m.node_tree is None:
        m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out = t.nodes.new("ShaderNodeOutputMaterial")
    a = t.nodes.new("ShaderNodeAttribute")
    a.attribute_name = "tone"
    a.attribute_type = "GEOMETRY"
    ramp = t.nodes.new("ShaderNodeMix")
    ramp.data_type = "RGBA"
    c = linear(colour) ** 0.8  # strands shade each other: a little lighter than the paint
    root = c * np.array((0.8, 0.86, 0.96))
    ramp.inputs[6].default_value = (*root, 1)
    ramp.inputs[7].default_value = (*np.minimum(c, 0.98), 1)
    t.links.new(a.outputs["Fac"], ramp.inputs[0])
    hair = t.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.model = "CHIANG"
    hair.parametrization = "COLOR"
    hair.inputs["Roughness"].default_value = 0.42
    hair.inputs["Radial Roughness"].default_value = 0.75
    t.links.new(ramp.outputs[2], hair.inputs["Color"])
    soft = t.nodes.new("ShaderNodeBsdfDiffuse")
    t.links.new(ramp.outputs[2], soft.inputs["Color"])
    mix = t.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = 0.42
    t.links.new(hair.outputs[0], mix.inputs[1])
    t.links.new(soft.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs["Surface"])
    return m


# --------------------------------------------------------------------------- fur


def scatter(points, quads, weight, count, rng):
    """`count` spots on a surface, thicker where `weight` (per vertex) is higher."""
    tri = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    a, b, c = (points[tri[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) * weight[tri].mean(1)
    pick = rng.choice(len(tri), count, p=area / area.sum())
    r1, r2 = np.sqrt(rng.random(count))[:, None], rng.random(count)[:, None]
    w = np.concatenate([1 - r1, r1 * (1 - r2), r1 * r2], 1)
    return (points[tri[pick]] * w[..., None]).sum(1), tri[pick], w


def groom(name, points, quads, normals, weight, flow, length, density, mat, rng, clump=0.05, tuck=0.8, lift=0.55, droop=0.35, radius=0.0016, steps=7, wrap=0.0):
    """
    Fur over a surface. `flow` (per vertex) is the way it lies, `length` (per vertex) its length;
    strands gather into locks about `clump` across, which is what makes the ragged edge. With `wrap`
    the patch repeats every that far across and down, for a texture that tiles.
    """
    tri = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    area = (np.linalg.norm(np.cross(points[tri[:, 1]] - points[tri[:, 0]], points[tri[:, 2]] - points[tri[:, 0]]), axis=1) / 2 * weight[tri].mean(1)).sum()
    count = int(area * density * STRANDS)
    root, at, w = scatter(points, quads, weight, count, rng)
    mix = lambda values: (values[at] * (w[..., None] if values.ndim == 2 else w)).sum(1)
    n, d, long = S.unit(mix(normals)), mix(flow), mix(length)
    # The locks: a guide each, bent and sized its own way.
    guides, gat, gw = scatter(points, quads, weight, max(8, int(area / (clump * clump) * 1.5)), rng)
    gmix = lambda values: (values[gat] * (gw[..., None] if values.ndim == 2 else gw)).sum(1)
    gn, gd, glong = S.unit(gmix(normals)), gmix(flow), gmix(length)
    g_size = rng.uniform(0.72, 1.3, len(guides))
    g_bend = rng.normal(0, 0.28, (len(guides), 3))
    around = np.array([(x * wrap, y * wrap, 0) for x in (-1, 0, 1) for y in (-1, 0, 1)]) if wrap else np.zeros((1, 3))
    if wrap:
        guides = (guides[None] + around[:, None]).reshape(-1, 3)
        gn, gd, g_bend = (np.tile(v, (9, 1)) for v in (gn, gd, g_bend))
        glong, g_size = np.tile(glong, 9), np.tile(g_size, 9)
    tree = KDTree(len(guides))
    for i, g in enumerate(guides):
        tree.insert(g, i)
    tree.balance()
    near = np.fromiter((tree.find(Vector(r))[1] for r in root), int, count)

    def lay(start, n, d, long, wild):
        """A strand from its root: up out of the skin, then over along the flow, then down with its weight."""
        flat = S.unit(d - n * (d * n).sum(-1, keepdims=True) + wild)
        go = S.unit(flat + n * lift)
        out, p = [start], start.copy()
        for k in range(1, steps):
            u = k / (steps - 1)
            step = S.unit(go * (1 - 0.35 * u) + flat * 0.55 * u + np.array((0, -droop * u, 0)))
            p = p + step * (long / (steps - 1))[:, None]
            out.append(p)
        return np.stack(out, 1)

    guide = lay(guides, gn, gd, glong * g_size, g_bend)
    own = lay(root, n, d, long * g_size[near] * rng.uniform(0.78, 1.06, count), g_bend[near] * 0.8 + rng.normal(0, 0.09, (count, 3)))
    u = np.linspace(0, 1, steps)[None, :, None]
    # Most of a lock comes to its point; the rest stands loose round it.
    loyal = np.clip(rng.normal(0.8, 0.22, count), 0.1, 1.0)[:, None, None]
    line = own + (guide[near] - own) * (tuck * u**1.9) * loyal
    # A little wave, and flyaways.
    line += np.sin(u * 8 + rng.uniform(0, 6.28, (count, 1, 3))) * 0.0026 * u

    shade = np.clip(0.3 + 0.95 * u[..., 0] + rng.normal(0, 0.09, (count, 1)) + (g_size[near] - 1)[:, None] * 0.12, 0, 1)
    thick = radius * (1 - 0.82 * u[..., 0] ** 1.6) * rng.uniform(0.8, 1.25, (count, 1))
    if wrap:
        line = (line[None] + around[:, None, None]).reshape(-1, steps, 3)
        shade, thick = np.tile(shade, (9, 1)), np.tile(thick, (9, 1))
        count *= 9
    curves = bpy.data.hair_curves.new(name)
    curves.add_curves([steps] * count)
    curves.attributes["position"].data.foreach_set("vector", turned(line).astype(np.float32).ravel())
    r = curves.attributes.get("radius") or curves.attributes.new("radius", "FLOAT", "POINT")
    r.data.foreach_set("value", thick.astype(np.float32).ravel())
    tone = curves.attributes.new("tone", "FLOAT", "POINT")
    tone.data.foreach_set("value", shade.astype(np.float32).ravel())
    print(f"  {name}: {count} strands in {len(guides)} locks")
    return link(name, curves, mat)


# --------------------------------------------------------------------------- the wardrobe


def cloth(name, colour, bump="knit"):
    """Knitted wool, felt or straw: rough, with its weave raised."""
    m, t, b = material(name, Base_Color=(*linear(colour), 1), Roughness=0.85, Sheen_Weight=0.5, Sheen_Roughness=0.5)
    where = t.nodes.new("ShaderNodeTexCoord")
    lift = t.nodes.new("ShaderNodeBump")
    lift.inputs["Distance"].default_value = 0.004
    lift.inputs["Strength"].default_value = 0.6
    if bump == "knit":
        # Little v-stitches: two slanting waves crossed.
        rows = []
        for tilt in (0.7, -0.7):
            turn, wave = t.nodes.new("ShaderNodeMapping"), t.nodes.new("ShaderNodeTexWave")
            turn.inputs["Rotation"].default_value = (0, tilt, 0.6)
            wave.inputs["Scale"].default_value = 26
            wave.inputs["Distortion"].default_value = 0.6
            t.links.new(where.outputs["Object"], turn.inputs[0])
            t.links.new(turn.outputs[0], wave.inputs[0])
            rows.append(wave)
        both = t.nodes.new("ShaderNodeMath")
        both.operation = "MAXIMUM"
        t.links.new(rows[0].outputs[1], both.inputs[0])
        t.links.new(rows[1].outputs[1], both.inputs[1])
        height = both.outputs[0]
    else:
        noise = t.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 160 if bump == "felt" else 70
        noise.inputs["Detail"].default_value = 5
        t.links.new(where.outputs["Object"], noise.inputs[0])
        height = noise.outputs[0]
        if bump == "straw":
            wave = t.nodes.new("ShaderNodeTexWave")
            wave.wave_type, wave.rings_direction = "RINGS", "Z"
            wave.inputs["Scale"].default_value = 22
            wave.inputs["Distortion"].default_value = 1.2
            t.links.new(where.outputs["Object"], wave.inputs[0])
            height = wave.outputs[1]
    t.links.new(height, lift.inputs["Height"])
    t.links.new(lift.outputs[0], b.inputs["Normal"])
    return m


def shiny(name, colour, metal=0.0, rough=0.25):
    return material(name, Base_Color=(*linear(colour), 1), Metallic=metal, Roughness=rough, Coat_Weight=0.6, Coat_Roughness=0.08)[0]


def brim_plane(p):
    """Height over a hat's rim, which sits higher at the front."""
    return p[..., 1] - (0.862 + 0.17 * p[..., 2])


def dome(p, up=0.2, grow=0.0):
    return S.oval(p, (0, 0.85, -0.005), (0.268 + grow, up + grow, 0.252 + grow))


def around(p):
    return np.arctan2(p[..., 2], p[..., 0])


def band(p, h0, h1, thick, out=0.0, soft=0.008, wall=None):
    """A strip round the head between two heights over the rim."""
    o = (dome(p) if wall is None else wall) - out
    h = brim_plane(p)
    return np.hypot(np.maximum(np.abs(o) - thick + soft, 0), np.maximum(np.abs(h - (h0 + h1) / 2) - (h1 - h0) / 2 + soft, 0)) - soft


HAT = ((-0.4, 0.72, -0.4), (0.4, 1.2, 0.46))


def beanie(a, b, add):
    ribs = lambda p: 0.0045 * np.abs(np.sin(around(p) * 13))
    add("beanie", lambda p: np.maximum(dome(p, 0.225) - ribs(p), -brim_plane(p)), HAT, cloth("knit a", a))
    add("cuff", lambda p: band(p, -0.02, 0.062, 0.02, 0.012 + 0.0035 * np.abs(np.sin(around(p) * 26)), 0.016), HAT, cloth("knit b", b))
    return [("pom", (0, 1.09, -0.005), 0.052, b, 0.05)]


def cap(a, b, add):
    seams = lambda p: 0.003 * np.exp(-((np.sin(around(p) * 3) / 0.05) ** 2))
    add("cap", lambda p: np.maximum(dome(p, 0.2) + seams(p), -brim_plane(p)), HAT, cloth("felt a", a, "felt"))

    def peak(p):
        q = p - np.array((0, 0.9, 0.2))
        q = np.stack([q[..., 0], q[..., 1] + 0.9 * q[..., 0] ** 2 + 0.18 * q[..., 2], q[..., 2]], -1)
        flat = S.oval(q * (1, 0, 1), (0, 0, 0.03), (0.215, 1, 0.215))
        return np.maximum(np.hypot(np.maximum(flat + 0.006, 0), np.maximum(np.abs(q[..., 1]) - 0.004, 0)) - 0.006, -0.02 - q[..., 2])

    add("peak", peak, ((-0.3, 0.7, 0.1), (0.3, 1.0, 0.5)), cloth("felt b", b, "felt"))
    add("button", lambda p: S.oval(p, (0, 1.05, -0.005), (0.024, 0.014, 0.024)), ((-0.05, 1.0, -0.06), (0.05, 1.1, 0.05)), cloth("felt b", b, "felt"))
    return []


def straw_hat(a, b, add):
    def hat(p):
        rho = np.hypot(p[..., 0], p[..., 2] + 0.005)
        h = brim_plane(p) - 0.008 + 0.32 * np.maximum(rho - 0.24, 0) ** 1.4
        brim = np.hypot(np.maximum(rho - 0.462, 0), np.maximum(np.abs(h) - 0.004, 0)) - 0.007
        top = np.maximum(S.boxy(p, (0, 0.86, -0.005), (0.266, 0.2, 0.25), 2.6), -brim_plane(p))
        return S.join(brim, top, 0.02)

    add("straw", hat, ((-0.52, 0.66, -0.52), (0.52, 1.1, 0.52)), cloth("straw", a, "straw"))
    wall = lambda p: S.boxy(p, (0, 0.86, -0.005), (0.266, 0.2, 0.25), 2.6)
    add("ribbon", lambda p: band(p, 0.012, 0.062, 0.012, 0.004, 0.006, wall(p)), HAT, cloth("felt b", b, "felt"))
    return []


def helmet(a, b, add):
    """A miner's: a hard shell with a ridge and a short brim, and a lamp on the front that's lit."""
    ridge = lambda p: 0.012 * S.smooth(0.045, 0.02, np.abs(p[..., 0])) * S.smooth(0.0, 0.05, brim_plane(p))
    shell = shiny("shell", a, rough=0.4)
    add("helmet", lambda p: np.maximum(dome(p, 0.215, 0.012) - ridge(p), -brim_plane(p)), HAT, shell)

    def brim(p):
        flat = S.oval(p * (1, 0, 1), (0, 0, 0.022), (0.318, 1, 0.332))
        h = brim_plane(p) - 0.004 + 0.9 * np.maximum(np.hypot(p[..., 0], p[..., 2]) - 0.25, 0) ** 1.3
        return np.hypot(np.maximum(flat + 0.008, 0), np.maximum(np.abs(h) - 0.005, 0)) - 0.009

    add("brim", brim, ((-0.4, 0.72, -0.4), (0.4, 1.0, 0.42)), shell)

    # Along the lamp, a touch upward, and out from its middle.
    def lamp_at(p):
        q = p - np.array((0, 0.985, 0.235))
        return np.hypot(q[..., 0], q[..., 1] * 0.98 - q[..., 2] * 0.2), q[..., 2] * 0.98 + q[..., 1] * 0.2

    def tube(p, r, z0, z1, soft):
        out, along = lamp_at(p)
        return np.hypot(np.maximum(out - r + soft, 0), np.maximum(np.abs(along - (z0 + z1) / 2) - (z1 - z0) / 2 + soft, 0)) - soft

    box = ((-0.12, 0.86, 0.1), (0.12, 1.12, 0.36))
    add("housing", lambda p: S.cut(tube(p, 0.079, -0.06, 0.062, 0.012), tube(p, 0.062, 0.03, 0.12, 0.004), 0.006), box, shiny("housing", "#1b2547", 0.4, 0.35))
    lit = material("lens", Base_Color=(*linear(b), 1), Emission_Color=(*linear(b), 1), Emission_Strength=3.0, Roughness=0.2)[0]
    add("lens", lambda p: tube(p, 0.064, 0.0, 0.05, 0.012), box, lit)
    return []


def goggles(a, b, add):
    add("strap", lambda p: band(p, 0.026, 0.066, 0.012, 0.02), HAT, cloth("felt a", a, "felt"))

    def eye(p, grow):
        q = np.stack([np.abs(p[..., 0]) - 0.088, p[..., 1] - 0.937, p[..., 2] - 0.232], -1)
        q = np.stack([q[..., 0], q[..., 1] * 0.95 + q[..., 2] * 0.3, q[..., 2] * 0.95 - q[..., 1] * 0.3], -1)
        flat = S.boxy(q * (1, 1, 0) + (0, 0, 1e-6), (0, 0, 0), (0.082 + grow, 0.06 + grow, 1), 2.6)
        return flat, q[..., 2]

    def frame(p):
        flat, z = eye(p, 0.0)
        ring = np.hypot(np.maximum(np.abs(flat) - 0.006, 0), np.maximum(np.abs(z) - 0.026, 0)) - 0.008
        return S.join(ring, S.seg(p, (-0.03, 0.94, 0.245), (0.03, 0.94, 0.245), 0.013, 0.013), 0.015)

    def lens(p):
        flat, z = eye(p, 0.0)
        return np.maximum(flat, np.abs(z - 0.012 + (flat + 0.06) * 0.0) - 0.008 - np.maximum(-flat, 0) * 0.22)

    box = ((-0.2, 0.84, 0.14), (0.2, 1.04, 0.32))
    add("frame", frame, box, shiny("frame", a, rough=0.35))
    add("lens", lens, box, shiny("lens", b, 0.55, 0.06))
    return []


def headphones(a, b, add):
    arch = [(np.cos(t) * 0.292, 0.72 + np.sin(t) * 0.35, -0.01) for t in np.linspace(0, np.pi, 25)]
    wide = lambda p: np.stack([p[..., 0], p[..., 1], p[..., 2] * 0.5 - 0.005], -1)
    add("arch", lambda p: S.path(wide(p), arch, [0.015] * 25), ((-0.36, 0.66, -0.1), (0.36, 1.14, 0.1)), shiny("shell", a))

    def cup(p, r, x0, x1, soft):
        q = np.stack([np.abs(p[..., 0]), p[..., 1] - 0.692, p[..., 2] + 0.012], -1)
        flat = np.hypot(q[..., 1] * 0.88, q[..., 2]) - r + soft
        return np.hypot(np.maximum(flat, 0), np.maximum(np.abs(q[..., 0] - (x0 + x1) / 2) - (x1 - x0) / 2 + soft, 0)) - soft

    box = ((-0.4, 0.55, -0.15), (0.4, 0.84, 0.13))
    add("cushion", lambda p: cup(p, 0.108, 0.26, 0.312, 0.022), box, shiny("cushion", "#22306b", rough=0.6))
    add("cup", lambda p: S.cut(cup(p, 0.094, 0.3, 0.348, 0.014), cup(p, 0.05, 0.34, 0.4, 0.006), 0.008), box, shiny("shell", a))
    add("badge", lambda p: cup(p, 0.044, 0.31, 0.345, 0.006), box, shiny("badge", b, rough=0.3))
    return []


def earmuffs(a, b, add):
    arch = [(np.cos(t) * 0.286, 0.72 + np.sin(t) * 0.335, -0.01) for t in np.linspace(0, np.pi, 25)]
    add("arch", lambda p: S.path(np.stack([p[..., 0], p[..., 1], p[..., 2] * 0.6 - 0.004], -1), arch, [0.011] * 25), ((-0.36, 0.66, -0.1), (0.36, 1.1, 0.1)), shiny("shell", b))
    return [("muff", (0.292 * x, 0.692, -0.012), 0.078, a, 0.04) for x in (1, -1)]


def big_horns(a, b, add):
    def horns(p):
        m = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
        points = np.array([(0.13, 0.9, 0.045), (0.19, 0.965, 0.04), (0.245, 1.03, 0.036), (0.272, 1.105, 0.04), (0.262, 1.18, 0.052), (0.232, 1.235, 0.07)])
        d = S.path(m, points, [0.056, 0.052, 0.044, 0.034, 0.021, 0.005])
        return d - 0.0028 * np.sin((m[..., 1] + m[..., 0] * 0.6) * 150)

    add("horns", horns, ((-0.36, 0.82, -0.05), (0.36, 1.27, 0.15)), material("bone", Base_Color=(*linear(a), 1), Roughness=0.4, Coat_Weight=0.3, Subsurface_Weight=0.3, Subsurface_Scale=0.03)[0])
    return []


def scarf(a, b, add):
    def wrap(p):
        d = np.full(p.shape[:-1], 9.0)
        for y, rx, rz, r, tilt in ((0.372, 0.245, 0.225, 0.062, 0.1), (0.43, 0.222, 0.21, 0.056, -0.08)):
            t = np.arctan2(p[..., 2] / rz, p[..., 0] / rx)
            ring = np.stack([rx * np.cos(t), y + tilt * 0.3 * np.cos(t) - 0.02 * np.sin(t), rz * np.sin(t) + 0.03], -1)
            q = p - ring
            d = S.join(d, np.linalg.norm(q * (1, 0.86, 1), axis=-1) - r - 0.004 * np.sin(t * 9 + y * 60), 0.012)
        return d

    def tail(p, x, low, z):
        top, foot = np.array((x, 0.37, z)), np.array((x + 0.03, low, z - 0.005))
        t = np.clip((p[..., 1] - foot[1]) / (top[1] - foot[1]), 0, 1)[..., None]
        q = p - (foot + (top - foot) * t)
        return np.hypot(np.hypot(np.maximum(np.abs(q[..., 0]) - 0.052, 0), np.maximum(np.abs(q[..., 2] + 0.05 * np.abs(q[..., 0])) - 0.008, 0)), np.maximum(np.abs(q[..., 1]) - 0.001, 0)) - 0.016

    box = ((-0.36, -0.02, -0.28), (0.36, 0.56, 0.42))
    wool, trim = cloth("knit a", a), cloth("knit b", b)
    add("scarf", lambda p: np.minimum(wrap(p), np.minimum(tail(p, 0.085, 0.1, 0.285), tail(p, 0.17, 0.17, 0.262))), box, wool)
    stripe = lambda p, y: np.maximum(np.minimum(tail(p, 0.085, 0.1, 0.285), tail(p, 0.17, 0.17, 0.262)) - 0.003, np.abs(p[..., 1] - y) - 0.014)
    add("stripes", lambda p: np.minimum(np.minimum(stripe(p, 0.145), stripe(p, 0.195)), stripe(p, 0.245)), box, trim)
    return []


def pack(a, b, add):
    tanks = lambda p: S.seg(np.stack([np.abs(p[..., 0]) - 0.098, p[..., 1], p[..., 2]], -1), (0, 0.02, -0.27), (0, 0.34, -0.26), 0.092, 0.092)
    add("tanks", tanks, ((-0.25, -0.12, -0.42), (0.25, 0.5, -0.12)), shiny("shell", a))

    def straps(p):
        m = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
        line = [(0.13, 0.32, -0.2), (0.14, 0.425, -0.08), (0.145, 0.43, 0.06), (0.145, 0.36, 0.17), (0.14, 0.24, 0.225), (0.135, 0.1, 0.225), (0.15, -0.02, 0.2)]
        d = np.full(p.shape[:-1], 9.0)
        for o in np.linspace(-0.022, 0.022, 5):
            d = np.minimum(d, S.path(m - (o, 0, 0), line, [0.011] * 7))
        return d

    add("straps", straps, ((-0.24, -0.1, -0.28), (0.24, 0.5, 0.3)), cloth("felt b", b, "felt"))
    return []


def belt(a, b, add):
    def strap(p):
        o = S.oval(p * (1, 0, 1), (0, 0, 0.0), (0.222, 1, 0.205))
        return np.hypot(np.maximum(np.abs(o) - 0.008, 0), np.maximum(np.abs(p[..., 1] + 0.12) - 0.024, 0)) - 0.007

    box = ((-0.34, -0.26, -0.3), (0.34, 0.0, 0.32))
    add("belt", strap, box, cloth("felt a", a, "felt"))
    add("buckle", lambda p: S.cut(S.boxy(p, (0, -0.12, 0.215), (0.045, 0.036, 0.014), 5), S.boxy(p, (0, -0.12, 0.225), (0.026, 0.018, 0.02), 5), 0.004), box, shiny("brass", b, 0.8, 0.25))
    add("pouch", lambda p: S.boxy(p, (0.2, -0.15, 0.12), (0.055, 0.06, 0.04), 4), box, cloth("felt b", b, "felt"))
    return []


ON_HEAD = {"beanie": beanie, "cap": cap, "straw-hat": straw_hat, "helmet": helmet, "goggles": goggles, "headphones": headphones, "earmuffs": earmuffs, "horns": big_horns}
ON_BODY = {"scarf": scarf, "pack": pack, "belt": belt}
HATS = {"beanie", "cap", "straw-hat", "helmet"}

# --------------------------------------------------------------------------- a yeti


def looks():
    """The crew, from the game's own palettes (actors/yeti.ts)."""
    import re

    text = (HERE.parents[1] / "apps/web/src/game/actors/yeti.ts").read_text()
    row = r'^  (\w+): \{ fur: "(#\w+)", skin: "(#\w+)", gear: \["(#\w+)", "(#\w+)"\], wears: \[([^\]]*)\]'
    return {m[0]: {"fur": m[1], "skin": m[2], "gear": (m[3], m[4]), "wears": re.findall(r'"([\w-]+)"', m[5])} for m in re.findall(row, text, re.M)}


def place(crew, who):
    """Where they are in the crew: it seeds how they stand and how their fur falls. The Miner is Lofi dressed up, so he has Lofi's."""
    return sorted(w for w in crew if w != "miner").index("lofi" if who == "miner" else who)


def tinted(kind, crease, look):
    skin, fur = linear(look["skin"]), linear(look["fur"])
    pale = fur * 0.55 + np.array((0.8, 0.84, 0.9)) * 0.45
    c = np.where((kind == S.SKIN)[:, None], skin, np.where((kind == S.PALE)[:, None], pale, fur * 0.8))
    # Darker down in the creases, as if drawn.
    return c * (1 - 0.78 * S.smooth(0.003, -0.001, crease))[:, None]


def kept(key, make):
    """Arrays worked out once and kept between runs, until the sculpt changes."""
    stamp = hashlib.sha1((HERE / "sculpt.py").read_bytes() + key.encode()).hexdigest()[:16]
    file = Path(tempfile.gettempdir()) / f"yeti-{stamp}.npz"
    if not file.exists():
        part = file.with_suffix(f".{time.time_ns()}.npz")
        np.savez(part, *make())
        part.rename(file)
    with np.load(file) as data:
        return [data[k] for k in data.files]


def make_yeti(look, pose=None, bust=False, sleepy=0.0, seed=4, tilt=(0, 0, 0), at=(0, 0, 0), turn=0.0, density=1.0, held=None):
    """
    One yeti. `pose` moves joints (sculpt.STAND); `tilt` nods, turns and leans the head (radians);
    `held` is how each hand is held: {"l": (toward, back, grip), "r": ...}.
    """
    rng = np.random.default_rng(seed)
    pose = {**S.STAND, **(pose or {})}
    skin, fur = skin_material(look), fur_material(look["fur"])
    before = set(bpy.context.scene.collection.objects)
    shapes = {"head": [], "body": []}
    puffs = []

    def add(where):
        def put(name, f, box, mat, cell=0.005):
            shapes[where].append(f)
            size = np.abs(np.subtract(box[1], box[0])).max()
            p, q = S.surface(f, *box, max(cell, size / 170))
            solid(name, p, q, mat, None, 1)

        return put

    wears = look.get("wears", [])
    for name in wears:
        if name in ON_HEAD:
            puffs += ON_HEAD[name](*look["gear"], add("head"))

    def the_head():
        f = lambda p: S.head(p, sleepy)[0]
        p, q = S.surface(f, (-0.36, 0.38, -0.3), (0.36, 1.02, 0.42), FINE)
        n = S.unit(S.gradient(f, p, 0.002))
        _, kind, crease = S.head(p + n * -0.0005, sleepy)
        return p, q, n, kind, crease, S.face_plate(p), np.minimum(S.ear(p, 1), S.ear(p, -1))

    p, q, n, kind, crease, plate, ears = kept(f"head {sleepy} {FINE}", the_head)
    solid("head", p, q, skin, tinted(kind, crease, look), 1)
    # Fur everywhere but the face and ears, thinning at its edge, and none under a hat.
    bare = S.smooth(-0.004, 0.012, plate) * S.smooth(0.004, 0.012, ears)
    for f in shapes["head"]:
        bare = bare * S.smooth(0.0, 0.02, f(p))
    if HATS & set(wears):
        bare = bare * S.smooth(0.03, 0.0, brim_plane(p))
    x, y, z = p.T
    crown, jaw = S.smooth(0.82, 0.94, y), S.smooth(0.62, 0.48, y)
    # Up and out over the crown, back along the sides, down and out at the jaw: a ruff.
    flow = np.stack([x * (1.4 + 2.6 * crown) + np.sign(x) * 0.12 * jaw, -0.55 + 1.75 * crown - 0.8 * jaw, -0.55 * (1 - crown) - 0.1 * crown + 0.5 * jaw * (z > 0.05)], -1)
    length = 0.056 + 0.03 * crown + 0.09 * jaw
    length = length * (0.55 + 0.45 * S.smooth(0, 0.05, plate))
    if "shock" in wears:
        crest = bare * S.smooth(0.1, 0.05, np.abs(x)) * S.smooth(0.86, 0.93, y + 0.1 * (z < 0))
        up = np.stack([x * 1.2, 1.0 + 0 * x, 0.25 - 1.6 * np.maximum(-z, 0) - 0.4 * (z < 0.05)], -1)
        groom("crest", p, q, n, crest, up, np.full(len(p), 0.2), 120_000 * density, fur_material(look["gear"][0]), rng, clump=0.05, tuck=0.85, lift=1.1, droop=-0.1, radius=0.0018)
        bare = bare * (1 - crest)
    groom("fur head", p, q, n, bare, flow, length, 260_000 * density, fur, rng, clump=0.032, tuck=0.74, lift=0.75, droop=0.15, radius=0.0013 / density**0.4)
    for name, c, r, colour, long in puffs:
        bp, bq = S.surface(lambda p: S.oval(p, c, (r, r, r)), np.array(c) - r * 1.3, np.array(c) + r * 1.3, r / 14)
        bn = S.unit(bp - np.array(c))
        wool = fur_material(colour)
        solid(name, bp, bq, cloth("felt", colour, "felt"))
        groom(name, bp, bq, bn, np.ones(len(bp)), bn * 0.2 + rng.normal(0, 0.4, bn.shape), np.full(len(bp), long), 420_000 * density, wool, rng, clump=0.024, tuck=0.5, lift=2.2, droop=0.05, radius=0.0014)

    # Eyes: a white ball and a black pupil that nearly fills the opening, with its glint painted on
    # (so the lamps' own reflections are kept dull).
    white = material("eye", Base_Color=(0.93, 0.95, 1, 1), Roughness=0.4, Specular_IOR_Level=0.3)[0]
    black = material("pupil", Base_Color=(0.0015, 0.0015, 0.003, 1), Roughness=0.6, Specular_IOR_Level=0.12)[0]
    glint = bpy.data.materials.new("glint")
    if glint.node_tree is None:
        glint.use_nodes = True
    glint.node_tree.nodes.clear()
    o, e = glint.node_tree.nodes.new("ShaderNodeOutputMaterial"), glint.node_tree.nodes.new("ShaderNodeEmission")
    e.inputs[1].default_value = 1.15
    glint.node_tree.links.new(e.outputs[0], o.inputs[0])
    for s in (1, -1):
        c = np.array((S.EYE_X * s, S.EYE_Y, S.EYE_Z))
        ball("eye", c, (S.EYE_R - 0.006,) * 3, white)
        look_at = S.unit((-0.1 * s, -0.03, 1.0))
        ball("pupil", c + look_at * 0.0115, (0.0855,) * 3, black, cap=(look_at, 0.06))
        ball("glint", c + S.unit((0.17, 0.1, 1.0)) * 0.0975, (0.0095,) * 3, glint)
    if not (HATS | {"horns", "shock"}) & set(wears):
        for s in (1, -1):
            hp, hq = S.surface(lambda p: S.horn(p, s), (min(0.05 * s, 0.24 * s), 0.86, 0.0), (max(0.05 * s, 0.24 * s), 1.06, 0.16), 0.004)
            solid("horn", hp, hq, skin, np.repeat(linear(look["skin"])[None] * 0.9, len(hp), 0), 1)

    J = {k: np.array(v, float) for k, v in pose.items()}
    # The head rides on the neck.
    on_neck = bpy.data.objects.new("neck", None)
    bpy.context.scene.collection.objects.link(on_neck)
    rest = Vector(turned(S.STAND["neck"]))
    pitch, yaw, roll = tilt
    spin = Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(pitch, 4, "X") @ Matrix.Rotation(roll, 4, "Y")
    for o in set(bpy.context.scene.collection.objects) - before - {on_neck}:
        o.parent = on_neck
    on_neck.matrix_world = Matrix.Translation(Vector(turned(J["neck"]))) @ spin @ Matrix.Translation(-rest)

    # The body, and its hands and feet.
    for name in wears:
        if name in ON_BODY and not (bust and name == "belt"):
            ON_BODY[name](*look["gear"], add("body"))
    g = lambda p: S.body(p, pose)
    joints = np.stack(list(J.values()))
    lo, hi = joints.min(0) - 0.3, joints.max(0) + 0.3
    if bust:
        lo[1] = -0.34
    p, q = S.surface(g, lo, hi, 0.012)
    n = S.unit(S.gradient(g, p, 0.004))
    x, y, z = p.T
    solid("body", p, q, skin, np.repeat(linear(look["fur"])[None] * 0.75, len(p), 0), 1)
    flow = np.stack([x * 0.5, np.full(len(p), -1.0), z * 0.2], -1)
    weight = np.ones(len(p))
    for f in shapes["body"]:
        weight = weight * S.smooth(-0.004, 0.012, f(p + n * 0.02))
    long = np.full(len(p), 0.1)
    for s in ("l_", "r_"):
        for a, b, r in ((s + "arm", s + "elbow", 0.13), (s + "elbow", s + "hand", 0.13), (s + "leg", s + "knee", 0.14), (s + "knee", s + "foot", 0.14)):
            near = S.smooth(0.03, -0.02, S.seg(p, J[a], J[b], r * 0.8, r * 0.7))[:, None]
            flow = flow * (1 - near) + (S.unit(J[b] - J[a]) * 1.0 + np.array((0, -0.35, 0))) * near
        for end, r in (("hand", 0.16), ("foot", 0.12)):
            long = long * (1 - 0.42 * S.smooth(r, r * 0.4, np.linalg.norm(p - J[s + end], axis=1)))
    groom("fur body", p, q, n, weight, flow, long, 130_000 * density, fur, rng, clump=0.045 if bust else 0.034, tuck=0.74 if bust else 0.66, lift=0.7, droop=0.4, radius=0.0015 / density**0.4)
    if not bust:
        colour = linear(look["skin"])
        for s, x in (("l_", 1), ("r_", -1)):
            toward = S.unit(J[s + "hand"] - J[s + "elbow"])
            way, back, grip = (held or {}).get(s[0], (toward, (x, 0, 0.2), 0.45))
            w = J[s + "hand"] + toward * 0.03
            hp, hq = S.surface(lambda p: S.hand(p, w, way, back, x, grip), w - 0.3, w + 0.3, 0.006)
            solid("hand", hp, hq, skin, np.repeat(colour[None], len(hp), 0), 1)
            k, toe = J[s + "foot"], J[s + "toe"]
            fp, fq = S.surface(lambda p: S.foot(p, k, toe), k - 0.32, k + 0.32, 0.006)
            solid("foot", fp, fq, skin, np.repeat(colour[None], len(fp), 0), 1)

    # The whole of them, turned and put where they stand.
    stand = bpy.data.objects.new("yeti", None)
    bpy.context.scene.collection.objects.link(stand)
    for o in set(bpy.context.scene.collection.objects) - before - {stand}:
        if o.parent is None:
            o.parent = stand
    stand.matrix_world = Matrix.Translation(Vector(turned(at))) @ Matrix.Rotation(turn, 4, "Z")
    return stand


def ball(name, c, r, mat, cap=None):
    """A smooth ball; with `cap` = (axis, half width) only the round patch of it that way."""
    u, v = 64, 32
    a = np.linspace(0, 2 * np.pi, u, endpoint=False)
    top = np.pi if cap is None else np.arcsin(min(0.999, cap[1] / r[0]))
    axis = np.array((0, 1.0, 0)) if cap is None else cap[0]
    side = S.unit(np.cross(axis, (0.3, 0.2, 1) if abs(axis[2]) < 0.9 else (0, 1.0, 0)))
    other = np.cross(axis, side)
    pts, faces = [], []
    for i in range(v + 1):
        t = top * i / v
        pts.append(np.cos(t) * axis + np.sin(t) * (np.cos(a)[:, None] * side + np.sin(a)[:, None] * other))
    pts = np.concatenate(pts) * np.array(r) + np.array(c)
    for i in range(v):
        for j in range(u):
            faces.append((i * u + j, (i + 1) * u + j, (i + 1) * u + (j + 1) % u, i * u + (j + 1) % u))
    return solid(name, pts, faces, mat)


# --------------------------------------------------------------------------- light and camera


def stage(size, samples, transparent=True):
    s = bpy.context.scene
    for o in list(s.collection.all_objects):
        bpy.data.objects.remove(o)
    s.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    c = s.cycles
    c.device = "GPU"
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.008
    c.use_denoising = True
    # Clean guides first, so the denoiser keeps every strand.
    c.denoiser, c.denoising_prefilter, c.denoising_quality, c.denoising_input_passes = "OPENIMAGEDENOISE", "ACCURATE", "HIGH", "RGB_ALBEDO_NORMAL"
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces, c.transparent_max_bounces = 12, 6, 4, 10, 12
    s.render.resolution_x, s.render.resolution_y = size
    s.render.film_transparent = transparent
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.exposure = 0.0
    w = s.world or bpy.data.worlds.new("sky")
    s.world = w
    if w.node_tree is None:
        w.use_nodes = True
    back = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    back.inputs[0].default_value = (*linear("#cfe4fb"), 1)
    back.inputs[1].default_value = 0.85


def lamp(name, at, to, size, power, colour):
    d = bpy.data.lights.new(name, "AREA")
    d.shape, d.size, d.energy, d.color = "DISK", size, power, linear(colour)
    o = link(name, d)
    at, to = Vector(turned(at)), Vector(turned(to))
    o.matrix_world = Matrix.Translation(at) @ (to - at).to_track_quat("-Z", "Y").to_matrix().to_4x4()
    return o


def lights(to=(0, 0.6, 0), reach=1.0):
    t = np.array(to, float)
    lamp("key", t + np.array((1.5, 1.7, 2.2)) * reach, to, 1.1 * reach, 75 * reach**2, "#fff3e2")
    lamp("fill", t + np.array((-2.4, 0.3, 1.6)) * reach, to, 2.2 * reach, 17 * reach**2, "#a9cbff")
    lamp("rim", t + np.array((-1.4, 1.5, -2.0)) * reach, to, 0.9 * reach, 70 * reach**2, "#d8ecff")
    lamp("rim warm", t + np.array((1.9, 0.6, -1.7)) * reach, to, 0.8 * reach, 30 * reach**2, "#ffe2c0")


def camera(at, to, lens):
    d = bpy.data.cameras.new("camera")
    d.lens, d.clip_start = lens, 0.01
    o = link("camera", d)
    at, to = Vector(turned(at)), Vector(turned(to))
    o.matrix_world = Matrix.Translation(at) @ (to - at).to_track_quat("-Z", "Y").to_matrix().to_4x4()
    bpy.context.scene.camera = o


def main():
    global FINE, STRANDS
    a = argparse.ArgumentParser()
    a.add_argument("shots", nargs="+")
    a.add_argument("--size", type=int, default=640)
    a.add_argument("--samples", type=int, default=48)
    a.add_argument("--fine", type=float, default=FINE)
    a.add_argument("--strands", type=float, default=1.0)
    a.add_argument("--out", default="/tmp")
    a = a.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    FINE, STRANDS = a.fine, a.strands
    stage((a.size, a.size), a.samples)
    crew = looks()
    for shot in crew if a.shots == ["crew"] else a.shots:
        who, _, view = shot.partition(":")
        for o in list(bpy.context.scene.collection.all_objects):
            bpy.data.objects.remove(o)
        t = time.time()
        full = view == "full"
        n = place(crew, who) + 4
        mood = np.random.default_rng(n * 7)
        tilt = (0, 0, 0) if view else (mood.uniform(-0.05, 0.05), mood.uniform(-0.16, 0.12), mood.uniform(-0.09, 0.09))
        make_yeti(crew[who], bust=not full, seed=n, tilt=tilt, sleepy=round(mood.uniform(0, 0.9) * 2) / 2 if who not in ("lofi", "miner") else 0.0)
        to = np.array((0, 0.05, 0.03) if full else (0, 0.675, 0.03))
        lights(to if full else (0, 0.6, 0), 1.8 if full else 1.0)
        camera(to + {"front": (0.0, 0.03, 3.3), "side": (-3.2, 0.05, 0.6), "full": (-2.4, 0.3, 6.6)}.get(view, (-1.25, 0.06, 3.0)), to + (0, 0.02, 0), 99)
        built = time.time() - t
        bpy.context.scene.render.filepath = f"{a.out}/{shot.replace(':', '-')}.png"
        t = time.time()
        bpy.ops.render.render(write_still=True)
        print(f"{shot}: built in {built:.1f} s, drawn in {time.time() - t:.1f} s")


if __name__ == "__main__":
    main()
