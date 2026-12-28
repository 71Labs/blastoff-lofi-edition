"""
The Royale's five snow guns, modelled, textured and baked.

    blender -b --factory-startup -P scripts/guns/build.py -- <out folder> [gun ...] [--preview]

Each gun comes out as <out>/<gun>.glb with three meshes (body, mag, bolt) sharing one set of textures:
colour (its alpha says how much of the gun's rarity colour shows), occlusion/roughness/metalness, and
normals. --preview renders each one instead of baking it. scripts/guns/pack.mjs makes the site's file.

Frame, in metres, as the game holds them (apps/web/src/game/royale/scene/gun-models.ts): the muzzle
toward +z, up +y, the ejection port on -x; the trigger hand's palm at (0, .08, -.23), the support
hand's at (0, .11, .1). mag and bolt are made about their own seats.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index("--") + 1:]
OUT = Path(args[0]).resolve()
OUT.mkdir(parents=True, exist_ok=True)
PREVIEW = "--preview" in args
SIZE = 2048
pi = math.pi


def P(x, y, z):
    """The game's axes to Blender's (z up), as the glTF exporter undoes them."""
    return Vector((x, -z, y))


# ------------------------------------------------------------------ materials

def material(name, base, rough, metal, wear=None, wear_metal=1.0, grain=0.0, rarity=0.0, frost=0.0, pebble=0.0, camo=None, glow=False):
    """A surface: its colour with grime in the corners, bare edges where hands and slings rub, frost on top."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    n, l = t.nodes, t.links
    n.clear()
    out = n.new("ShaderNodeOutputMaterial")
    bsdf = n.new("ShaderNodeBsdfPrincipled")
    coord = n.new("ShaderNodeTexCoord").outputs["Object"]

    def noise(scale, detail=6, rough_=0.6, stretch=None):
        node = n.new("ShaderNodeTexNoise")
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = detail
        node.inputs["Roughness"].default_value = rough_
        if stretch:
            mapping = n.new("ShaderNodeMapping")
            mapping.inputs["Scale"].default_value = stretch
            l.new(coord, mapping.inputs["Vector"])
            l.new(mapping.outputs["Vector"], node.inputs["Vector"])
        else:
            l.new(coord, node.inputs["Vector"])
        return node.outputs["Fac"]

    def ramp(value, a, b, lo=0.0, hi=1.0):
        node = n.new("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHSTEP"
        for key, v in zip(("From Min", "From Max", "To Min", "To Max"), (a, b, lo, hi)):
            node.inputs[key].default_value = v
        l.new(value, node.inputs["Value"])
        return node.outputs["Result"]

    def maths(op, a, b):
        node = n.new("ShaderNodeMath")
        node.operation = op
        for i, v in enumerate((a, b)):
            if isinstance(v, (int, float)):
                node.inputs[i].default_value = v
            else:
                l.new(v, node.inputs[i])
        return node.outputs[0]

    def mix(fac, a, b, kind="RGBA", blend="MIX"):
        node = n.new("ShaderNodeMix")
        node.data_type = kind
        if kind == "RGBA":
            node.blend_type = blend
        i = 6 if kind == "RGBA" else 2
        for at, v in ((0, fac), (i, a), (i + 1, b)):
            if isinstance(v, (int, float, tuple)):
                node.inputs[at].default_value = v
            else:
                l.new(v, node.inputs[at])
        return node.outputs[2 if kind == "RGBA" else 0]

    colour = (*base, 1)
    if camo:
        patches = ramp(noise(13, 3, 0.5), 0.49, 0.505)
        colour = mix(patches, colour, (*camo[0], 1))
        patches = ramp(noise(9, 4, 0.55, (1.4, 1, 1.9)), 0.555, 0.57)
        colour = mix(patches, colour, (*camo[1], 1))
    tone = ramp(noise(38), 0.3, 0.7, 0.86, 1.1)
    colour = mix(1.0, colour, n_rgb(n, l, tone), blend="MULTIPLY")
    # Corners hold grime.
    ao = n.new("ShaderNodeAmbientOcclusion")
    ao.inputs["Distance"].default_value = 0.012
    ao.samples = 8
    cavity = ramp(ao.outputs["AO"], 0.35, 0.95)
    colour = mix(maths("MULTIPLY", maths("SUBTRACT", 1, cavity), 0.72), colour, (0.018, 0.02, 0.026, 1))
    r = mix(ramp(noise(70, 8), 0.35, 0.7), max(0, rough - 0.09), min(1, rough + 0.11), "FLOAT")
    me = metal
    # Edges: where a rounded normal and the real one part.
    if wear:
        geo = n.new("ShaderNodeNewGeometry")
        bevel = n.new("ShaderNodeBevel")
        bevel.samples = 8
        bevel.inputs["Radius"].default_value = 0.0022
        dot = n.new("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        l.new(bevel.outputs["Normal"], dot.inputs[0])
        l.new(geo.outputs["Normal"], dot.inputs[1])
        edge = ramp(dot.outputs["Value"], 0.985, 0.90)
        edge = maths("MULTIPLY", edge, ramp(noise(55, 8, 0.7), 0.42, 0.62))
        scratch = ramp(noise(26, 10, 0.75, (9, 1.2, 9)), 0.70, 0.735, 0, 0.65)
        edge = maths("MAXIMUM", edge, scratch)
        colour = mix(edge, colour, (*wear, 1))
        r = mix(edge, r, 0.32 if wear_metal else 0.6, "FLOAT")
        me = mix(edge, float(metal), wear_metal, "FLOAT")
    # Frost settles on what faces up.
    if frost:
        geo = n.new("ShaderNodeNewGeometry")
        split = n.new("ShaderNodeSeparateXYZ")
        l.new(geo.outputs["Normal"], split.inputs[0])
        cover = maths("MULTIPLY", ramp(split.outputs["Z"], 0.45, 0.95), ramp(noise(60, 9, 0.72), 0.5, 0.66))
        cover = maths("MULTIPLY", cover, frost)
        colour = mix(cover, colour, (0.83, 0.9, 1, 1))
        r = mix(cover, r, 0.85, "FLOAT")
        me = mix(cover, me, 0.0, "FLOAT")
    l.new(colour, bsdf.inputs["Base Color"])
    for v, key in ((r, "Roughness"), (me, "Metallic")):
        if isinstance(v, float) or isinstance(v, int):
            bsdf.inputs[key].default_value = v
        else:
            l.new(v, bsdf.inputs[key])
    if grain or pebble:
        bump = n.new("ShaderNodeBump")
        bump.inputs["Distance"].default_value = 0.0006
        bump.inputs["Strength"].default_value = pebble or grain
        if pebble:
            cells = n.new("ShaderNodeTexVoronoi")
            cells.inputs["Scale"].default_value = 420
            l.new(coord, cells.inputs["Vector"])
            l.new(cells.outputs["Distance"], bump.inputs["Height"])
        else:
            l.new(noise(900, 2), bump.inputs["Height"])
        l.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    l.new(bsdf.outputs[0], out.inputs[0])
    m["rarity"] = rarity
    return m


def n_rgb(n, l, value):
    node = n.new("ShaderNodeCombineColor")
    for i in range(3):
        l.new(value, node.inputs[i])
    return node.outputs[0]


def materials():
    steel = (0.55, 0.57, 0.6)
    return {
        # Hard-anodised receivers, parkerised barrels, bright bolts.
        "black": material("black", (0.026, 0.028, 0.033), 0.46, 0.55, wear=steel, grain=0.12, frost=0.5),
        "gun": material("gun", (0.075, 0.08, 0.09), 0.36, 0.95, wear=(0.62, 0.64, 0.67), grain=0.1, frost=0.35),
        "steel": material("steel", (0.5, 0.52, 0.55), 0.24, 1.0, wear=(0.8, 0.82, 0.85), grain=0.05),
        # Moulded furniture in snow camouflage; its paint rubs through to the dark plastic.
        "white": material("white", (0.66, 0.71, 0.76), 0.52, 0.0, wear=(0.06, 0.065, 0.075), wear_metal=0.0, grain=0.35, frost=0.25, camo=((0.33, 0.39, 0.46), (0.11, 0.135, 0.165))),
        "poly": material("poly", (0.03, 0.032, 0.037), 0.62, 0.0, wear=(0.13, 0.135, 0.145), wear_metal=0.0, grain=0.45, frost=0.35),
        "grip": material("grip", (0.022, 0.023, 0.027), 0.74, 0.0, pebble=0.9),
        "rubber": material("rubber", (0.014, 0.014, 0.016), 0.86, 0.0, grain=0.5),
        # Anodised in its rarity's colour (the game paints it).
        "rare": material("rare", (0.72, 0.72, 0.72), 0.3, 0.75, wear=(0.8, 0.82, 0.85), grain=0.05, rarity=1.0),
        "brass": material("brass", (0.72, 0.46, 0.16), 0.3, 1.0, wear=(0.85, 0.66, 0.35)),
        "glass": material("glass", (0.05, 0.16, 0.26), 0.05, 0.6),
        "snow": material("snow", (0.86, 0.92, 1.0), 0.78, 0.0, grain=1.0),
        "ink": material("ink", (0.85, 0.87, 0.9), 0.6, 0.0),
    }


# --------------------------------------------------------------------- shapes

M = {}
parts = []


def keep(mesh, name, mat, bevel=0.0016, segments=2, smooth=True):
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    ob.data.materials.append(M[mat])
    if bevel:
        mod = ob.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = segments
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(32)
        mod.harden_normals = True
    parts.append(ob)
    return ob


def mesh_of(bm, name="part"):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    return mesh


def side(points, width, mat, x=0.0, bevel=0.0018, taper=None):
    """A side view, (z, y) points, given a width across. `taper` narrows it: (y or z axis, at, share)."""
    bm = bmesh.new()
    rings = []
    for s in (-1, 1):
        ring = []
        for z, y in points:
            half = width / 2
            if taper:
                half *= taper(z, y)
            ring.append(bm.verts.new(P(x + s * half, y, z)))
        rings.append(ring)
    bm.faces.new(rings[0])
    bm.faces.new(rings[1])
    count = len(points)
    for i in range(count):
        j = (i + 1) % count
        bm.faces.new((rings[0][i], rings[0][j], rings[1][j], rings[1][i]))
    return keep(mesh_of(bm), "side", mat, bevel)


def box(w, h, d, x, y, z, mat, tilt=0.0, bevel=0.0014, roll=0.0, turn=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    turned = Matrix.Rotation(tilt, 4, "X") @ Matrix.Rotation(roll, 4, "Y") @ Matrix.Rotation(turn, 4, "Z")
    bmesh.ops.transform(bm, matrix=Matrix.Translation(P(x, y, z)) @ turned @ Matrix.Diagonal((w, d, h, 1)), verts=bm.verts)
    return keep(mesh_of(bm), "box", mat, bevel)


def lathe(rings, mat, x=0.0, y=0.0, z=0.0, axis="z", sides=40, bevel=0.0, closed=True):
    """A turned part: (along, radius) from one end to the other."""
    bm = bmesh.new()
    loops = []
    for along, radius in rings:
        loop = []
        for k in range(sides):
            a = 2 * pi * k / sides
            c, s = math.cos(a) * radius, math.sin(a) * radius
            at = {"z": (x + c, y + s, z + along), "x": (x + along, y + c, z + s), "y": (x + c, y + along, z + s)}[axis]
            loop.append(bm.verts.new(P(*at)))
        loops.append(loop)
    for a, b in zip(loops, loops[1:]):
        for k in range(sides):
            j = (k + 1) % sides
            bm.faces.new((a[k], a[j], b[j], b[k]))
    if closed:
        bm.faces.new(loops[0])
        bm.faces.new(loops[-1])
    ob = keep(mesh_of(bm), "lathe", mat, bevel or 0.0007, 1)
    return ob


def tube(z0, z1, radius, mat, y=0.0, x=0.0, inner=None, sides=40, chamfer=0.0012):
    """A pipe along the gun; `inner` opens its front end (the bore) that wide."""
    c = min(chamfer, radius * 0.4)
    rings = [(z0, radius - c), (z0 + c, radius), (z1 - c, radius), (z1, radius - c)]
    if inner:
        rings += [(z1, inner), (z1 - 0.03, inner)]
    return lathe(rings, mat, x, y, 0, "z", sides)


def cut(ob, *tools):
    """Cuts the tools out of a part, then throws them away."""
    bpy.context.view_layer.objects.active = ob
    for tool in tools:
        parts.remove(tool)
        for mod in list(tool.modifiers):
            tool.modifiers.remove(mod)
        mod = ob.modifiers.new("cut", "BOOLEAN")
        mod.object = tool
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        # Cuts come before the edges are rounded, so their rims are rounded too.
        ob.modifiers.move(len(ob.modifiers) - 1, 0)
        bpy.ops.object.modifier_apply(modifier="cut")
        bpy.data.objects.remove(tool)
    return ob


def slot(length, height, x, y, z, depth=0.02):
    """A rounded slot through a side, along the gun."""
    r = height / 2
    pts = []
    for k in range(9):
        a = -pi / 2 + pi * k / 8
        pts.append((z + length / 2 - r + math.cos(a) * r, y + math.sin(a) * r))
    for k in range(9):
        a = pi / 2 + pi * k / 8
        pts.append((z - length / 2 + r + math.cos(a) * r, y + math.sin(a) * r))
    return side(pts, depth, "black", x, bevel=0)


def rail(z0, z1, y, width=0.0212, mat="black"):
    """A Picatinny rail: its bed, then its teeth."""
    side([(z0, y), (z1, y), (z1, y + 0.0045), (z0, y + 0.0045)], width * 0.76, mat, bevel=0.0006)
    pitch, tooth = 0.01, 0.0054
    count = int((z1 - z0 - 0.004) / pitch)
    start = (z0 + z1) / 2 - (count - 1) * pitch / 2
    for i in range(count):
        z = start + i * pitch
        bm = bmesh.new()
        w = width / 2
        outline = [(-w * 0.8, y + 0.0035), (-w, y + 0.0062), (-w * 0.82, y + 0.0092), (w * 0.82, y + 0.0092), (w, y + 0.0062), (w * 0.8, y + 0.0035)]
        ends = [[bm.verts.new(P(x, yy, z + s * tooth / 2)) for x, yy in outline] for s in (-1, 1)]
        bm.faces.new(ends[0])
        bm.faces.new(ends[1])
        for a in range(6):
            b = (a + 1) % 6
            bm.faces.new((ends[0][a], ends[0][b], ends[1][b], ends[1][a]))
        keep(mesh_of(bm), "tooth", mat, 0.0004, 1)


def screw(sx, x, y, z, r=0.0034, mat="steel"):
    """A socket screw in a side (`sx` which way it faces)."""
    lathe([(-0.002, r), (0.0012, r), (0.0017, r * 0.82), (0.0017, r * 0.5), (0.0002, r * 0.45)], mat, x, y, z, "x", 18) if sx > 0 else lathe(
        [(0.002, r), (-0.0012, r), (-0.0017, r * 0.82), (-0.0017, r * 0.5), (-0.0002, r * 0.45)], mat, x, y, z, "x", 18)


def pins(half, spots, r=0.003, mat="steel"):
    for y, z in spots:
        for sx in (-1, 1):
            screw(sx, sx * half, y, z, r, mat)


def bar(path, r, mat, sides=10):
    """A bent wire through (x, y, z) points."""
    curve = bpy.data.curves.new("bar", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = r
    curve.bevel_resolution = max(1, sides // 4)
    curve.resolution_u = 6
    curve.use_fill_caps = True
    spline = curve.splines.new("BEZIER")
    spline.bezier_points.add(len(path) - 1)
    for p, at in zip(spline.bezier_points, path):
        p.co = P(*at)
        p.handle_left_type = p.handle_right_type = "AUTO"
    ob = bpy.data.objects.new("bar", curve)
    bpy.context.collection.objects.link(ob)
    mesh = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob)
    for p in mesh.polygons:
        p.use_smooth = True
    return keep(mesh, "bar", mat, 0)


def pistol_grip(top=0.156, drop=0.0):
    """The grip every gun shares, raked back round the palm at (.08, -.23), with finger swells; the trigger and its guard."""
    outline = [(-0.196, top), (-0.251, top), (-0.262, 0.128), (-0.271, 0.09), (-0.284, 0.045), (-0.287, 0.03 - drop), (-0.246, 0.019 - drop),
               (-0.24, 0.033), (-0.231, 0.05), (-0.232, 0.062), (-0.221, 0.08), (-0.222, 0.093), (-0.21, 0.112), (-0.207, 0.128)]
    side(outline, 0.034, "grip", bevel=0.0062, taper=lambda z, y: 1.0 if y > 0.05 else 0.94)
    side([(-0.289, 0.031 - drop), (-0.244, 0.018 - drop), (-0.246, 0.013 - drop), (-0.291, 0.026 - drop)], 0.036, "poly", bevel=0.0016)
    pins(0.0165, [(0.1, -0.243)], 0.0036, "black")
    bar([(0, top - 0.004, -0.123), (0, top - 0.032, -0.126), (0, top - 0.043, -0.152), (0, top - 0.04, -0.19), (0, top - 0.024, -0.212)], 0.0032, "black")
    bar([(0, top + 0.004, -0.163), (0, top - 0.012, -0.162), (0, top - 0.027, -0.155)], 0.0028, "steel")


def snow_window(points, width, mat="poly", window=None):
    """A magazine: its shell, a window in each side and the packed snow behind it."""
    shell = side(points, width, mat, bevel=0.0022)
    if window:
        for sx in (-1, 1):
            tool = side(window, 0.006, "black", sx * width / 2, bevel=0)
            cut(shell, tool)
        side(window, width - 0.0045, "snow", bevel=0.0012)
    return shell


def red_dot(z, y):
    """A small enclosed sight on its riser."""
    side([(z - 0.026, y), (z + 0.026, y), (z + 0.022, y + 0.012), (z - 0.022, y + 0.012)], 0.024, "black")
    lathe([(-0.034, 0.0165), (-0.032, 0.0185), (0.03, 0.0185), (0.036, 0.0205), (0.044, 0.0205), (0.044, 0.0172), (0.036, 0.0168)], "black", 0, y + 0.03, z, "z", 44)
    lathe([(0.0365, 0.0001), (0.0365, 0.017)], "glass", 0, y + 0.03, z, "z", 44, closed=False)
    lathe([(-0.0345, 0.0165), (-0.0345, 0.0001)], "glass", 0, y + 0.03, z, "z", 44, closed=False)
    lathe([(0.016, 0.0088), (0.026, 0.0088), (0.028, 0.0075)], "black", 0, y + 0.03, z + 0.002, "y", 24)
    lathe([(0.016, 0.0082), (0.024, 0.0082), (0.026, 0.007)], "black", 0, y + 0.03, z + 0.002, "x", 24)
    lathe([(0.0255, 0.0052), (0.0268, 0.0052)], "rare", 0, y + 0.03, z + 0.002, "x", 20)
    pins(0.012, [(y + 0.006, z - 0.012), (y + 0.006, z + 0.012)], 0.0032)


def chiller(z0, z1, x, y, r=0.0112):
    """The cold bottle that packs the snow: a frosted cylinder, its valve and its line."""
    lathe([(z0, r * 0.4), (z0 + 0.004, r * 0.85), (z0 + 0.011, r), (z1 - 0.014, r), (z1 - 0.006, r * 0.8), (z1, r * 0.45)], "white", x, y, 0, "z", 32)
    tube(z1 - 0.002, z1 + 0.009, r * 0.42, "brass", y, x, sides=20)
    for z in (z0 + 0.022, z1 - 0.026):
        tube(z - 0.0035, z + 0.0035, r * 1.13, "black", y, x, sides=32)
    lathe([(z0 + 0.034, r * 1.012), (z0 + 0.042, r * 1.012)], "rare", x, y, 0, "z", 32, closed=False)


# ---------------------------------------------------------------------- guns
# Each returns its body, mag and bolt as lists of parts.

def take():
    global parts
    held, parts = parts, []
    return held


def assault():
    lower = side([(-0.236, 0.2), (-0.236, 0.166), (-0.212, 0.156), (-0.116, 0.151), (-0.113, 0.124), (-0.042, 0.119), (-0.038, 0.152), (0.018, 0.166), (0.028, 0.178), (0.028, 0.2)], 0.044, "black")
    cut(lower, box(0.03, 0.05, 0.058, 0, 0.12, -0.078, "black", bevel=0))
    upper = side([(-0.238, 0.2), (0.028, 0.2), (0.028, 0.243), (-0.22, 0.243), (-0.238, 0.234)], 0.0415, "black")
    cut(upper, box(0.012, 0.019, 0.062, -0.0195, 0.22, -0.05, "black", bevel=0))
    box(0.004, 0.017, 0.06, -0.0145, 0.22, -0.05, "steel", bevel=0.001)
    side([(-0.093, 0.213), (-0.083, 0.213), (-0.083, 0.23), (-0.097, 0.232)], 0.012, "black", -0.022)
    lathe([(-0.034, 0.006), (-0.0295, 0.0072), (-0.019, 0.0072)], "black", 0, 0.226, -0.121, "x", 24)
    side([(-0.082, 0.206), (-0.018, 0.206), (-0.018, 0.2025), (-0.082, 0.2025)], 0.047, "black", bevel=0.0005)
    pins(0.0222, [(0.176, -0.152), (0.177, -0.196), (0.186, 0.014), (0.187, -0.224)])
    # Selector, magazine catch, bolt catch.
    lathe([(0.021, 0.0056), (0.0252, 0.0056)], "black", 0, 0.179, -0.174, "x", 24)
    side([(-0.176, 0.1765), (-0.152, 0.177), (-0.152, 0.181), (-0.176, 0.1822)], 0.004, "black", 0.0262, bevel=0.0009)
    box(0.004, 0.007, 0.011, -0.0238, 0.163, -0.106, "steel")
    side([(-0.108, 0.17), (-0.099, 0.168), (-0.097, 0.189), (-0.106, 0.192)], 0.004, "steel", 0.0238)
    box(0.0008, 0.0045, 0.03, 0.0224, 0.166, -0.155, "ink", bevel=0)
    # Handguard: eight sided, vented, a rail along the top.
    r = 0.0305
    bm_pts = [(math.cos(pi / 8 + k * pi / 4) * r * 1.08, math.sin(pi / 8 + k * pi / 4) * r * 1.08) for k in range(8)]
    bm = bmesh.new()
    ends = [[bm.verts.new(P(x, 0.205 + y, z)) for x, y in bm_pts] for z in (0.029, 0.252)]
    bm.faces.new(ends[0]); bm.faces.new(ends[1])
    for a in range(8):
        b = (a + 1) % 8
        bm.faces.new((ends[0][a], ends[0][b], ends[1][b], ends[1][a]))
    guard = keep(mesh_of(bm), "guard", "white", 0.0018)
    cut(guard, *[slot(0.038, 0.0082, 0, 0.205, z, 0.09) for z in (0.066, 0.118, 0.17, 0.222)])
    tube(0.03, 0.25, 0.0175, "gun", 0.205)
    for z in (0.036, 0.2445):
        tube(z - 0.0045, z + 0.0045, 0.0342, "rare" if z > 0.1 else "black", 0.205, sides=8, chamfer=0.0015)
    side([(-0.232, 0.2425), (0.25, 0.2425), (0.25, 0.238), (-0.232, 0.238)], 0.016, "black")
    rail(-0.232, 0.25, 0.2425)
    side([(0.072, 0.176), (0.132, 0.176), (0.125, 0.166), (0.116, 0.155), (0.109, 0.112), (0.098, 0.104), (0.086, 0.108), (0.083, 0.126), (0.08, 0.158)], 0.028, "grip", bevel=0.006)
    # Barrel, gas block, muzzle brake.
    tube(0.25, 0.29, 0.0098, "gun", 0.205)
    brake = tube(0.283, 0.334, 0.0142, "gun", 0.205, inner=0.0062)
    cut(brake, *[box(0.05, 0.0065, 0.0062, 0, 0.206, z, "black", bevel=0) for z in (0.298, 0.309, 0.32)])
    # Buffer tube and stock.
    tube(-0.39, -0.234, 0.0148, "black", 0.211)
    tube(-0.246, -0.236, 0.0195, "black", 0.211, sides=8)
    stock = side([(-0.474, 0.232), (-0.33, 0.232), (-0.322, 0.224), (-0.322, 0.193), (-0.338, 0.187), (-0.378, 0.181), (-0.43, 0.126), (-0.446, 0.104), (-0.474, 0.104)], 0.038, "white", bevel=0.0045)
    cut(stock, side([(-0.452, 0.19), (-0.396, 0.186), (-0.448, 0.134)], 0.06, "black", bevel=0))
    side([(-0.486, 0.234), (-0.473, 0.236), (-0.473, 0.099), (-0.483, 0.102)], 0.041, "rubber", bevel=0.004)
    for y in (0.12, 0.14, 0.16, 0.18, 0.2, 0.22):
        box(0.0425, 0.0035, 0.004, 0, y, -0.4855, "rubber", bevel=0.0008)
    side([(-0.42, 0.233), (-0.345, 0.233), (-0.35, 0.243), (-0.415, 0.244)], 0.034, "poly", bevel=0.005)
    pins(0.019, [(0.207, -0.352)], 0.0042, "black")
    pistol_grip()
    red_dot(-0.1, 0.2515)
    side([(0.215, 0.2515), (0.239, 0.2515), (0.232, 0.266), (0.222, 0.266)], 0.018, "black")
    chiller(0.055, 0.2, 0.0445, 0.193)
    body = take()
    # A curved magazine, its snow showing.
    curve = []
    for k in range(9):
        t = k / 8
        curve.append((t, -0.002 - 0.165 * t, 0.034 * t * t))
    front = [(0.0285 + dz, y + 0.004 * t) for t, y, dz in curve]
    back = [(-0.0285 + dz, y - 0.012 * t) for t, y, dz in reversed(curve)]
    window = [(0.0155 + dz, y) for t, y, dz in curve[2:8]] + [(-0.0155 + dz, y - 0.004) for t, y, dz in reversed(curve[2:8])]
    snow_window([(0.0285, 0.026), *front, *back, (-0.0285, 0.026)], 0.0275, "poly", window)
    side([(0.069, -0.16), (0.066, -0.17), (0.0, -0.187), (0.001, -0.176)], 0.032, "rare", bevel=0.0018)
    mag = take()
    box(0.02, 0.0075, 0.015, 0.0, 0, 0, "steel")
    lathe([(-0.016, 0.0052), (-0.004, 0.0052), (0.004, 0.0042)], "steel", 0, 0, 0, "x", 20)
    return body, mag, take(), dict(magSeat=(0, 0.152, -0.08), boltSeat=(-0.0265, 0.2295, -0.02), boltTravel=(0, 0, -0.05), muzzle=(0, 0.205, 0.335), eject=(-0.03, 0.22, -0.05), ejectDir=(-1, 0.65, -0.3))


def smg():
    frame = side([(-0.262, 0.236), (-0.262, 0.168), (-0.21, 0.155), (-0.128, 0.151), (-0.125, 0.122), (-0.074, 0.12), (-0.071, 0.152), (0.03, 0.157), (0.092, 0.17), (0.1, 0.182), (0.1, 0.236), (0.092, 0.243), (-0.25, 0.243)], 0.046, "white", bevel=0.004)
    cut(frame, box(0.012, 0.018, 0.05, -0.0225, 0.224, -0.085, "black", bevel=0), *[slot(0.024, 0.007, 0, 0.215, z, 0.08) for z in (0.02, 0.05, 0.08)])
    box(0.004, 0.016, 0.048, -0.0175, 0.224, -0.085, "steel", bevel=0.001)
    side([(-0.258, 0.19), (0.096, 0.19), (0.096, 0.1865), (-0.258, 0.1865)], 0.0472, "black", bevel=0.0005)
    side([(-0.258, 0.2435), (0.096, 0.2435), (0.096, 0.239), (-0.258, 0.239)], 0.02, "black")
    rail(-0.25, 0.094, 0.2425)
    pins(0.0232, [(0.172, -0.144), (0.173, -0.2), (0.175, -0.246), (0.171, 0.02), (0.2, -0.13)])
    lathe([(0.022, 0.0058), (0.0268, 0.0058)], "black", 0, 0.176, -0.172, "x", 24)
    side([(-0.174, 0.1735), (-0.15, 0.174), (-0.15, 0.178), (-0.174, 0.179)], 0.004, "rare", 0.0276, bevel=0.0009)
    box(0.004, 0.008, 0.012, -0.0242, 0.158, -0.118, "steel")
    # A stubby vented barrel shroud and its compensator.
    tube(0.03, 0.14, 0.0165, "gun", 0.21)
    shroud = tube(0.099, 0.152, 0.0208, "black", 0.21)
    cut(shroud, *[box(0.06, 0.0055, 0.0115, 0, 0.21, z, "black", bevel=0) for z in (0.113, 0.131)], *[box(0.0055, 0.06, 0.0115, 0, 0.21, z, "black", bevel=0) for z in (0.113, 0.131)])
    tube(0.15, 0.158, 0.0215, "rare", 0.21)
    tube(0.156, 0.202, 0.0152, "gun", 0.21, inner=0.0066)
    # A vertical grip, ribbed.
    lathe([(0, 0.0165), (-0.012, 0.0165), (-0.016, 0.0145), (-0.03, 0.0158), (-0.034, 0.0145), (-0.048, 0.0158), (-0.052, 0.0145), (-0.066, 0.0162), (-0.076, 0.016), (-0.08, 0.012)], "grip", 0, 0.166, 0.068, "y", 28)
    # A folding wire stock.
    for x in (0.016, -0.016):
        bar([(x, 0.214, -0.258), (x, 0.214, -0.33), (x, 0.212, -0.395)], 0.0042, "gun")
    box(0.042, 0.026, 0.014, 0, 0.214, -0.264, "black", bevel=0.003)
    side([(-0.408, 0.235), (-0.394, 0.232), (-0.392, 0.17), (-0.398, 0.136), (-0.41, 0.136)], 0.038, "poly", bevel=0.005)
    side([(-0.4175, 0.236), (-0.407, 0.236), (-0.407, 0.134), (-0.4155, 0.136)], 0.04, "rubber", bevel=0.003)
    pistol_grip(0.158)
    red_dot(-0.13, 0.2515)
    side([(0.066, 0.2515), (0.086, 0.2515), (0.08, 0.264), (0.071, 0.264)], 0.016, "black")
    chiller(-0.03, 0.082, 0.0345, 0.2)
    body = take()
    snow_window([(0.0185, 0.03), (0.0205, -0.19), (-0.0175, -0.196), (-0.0195, 0.03)], 0.0235, "poly", [(0.0095, -0.035), (0.0105, -0.168), (-0.0085, -0.171), (-0.0095, -0.035)])
    for k in range(5):
        side([(0.0215, -0.05 - k * 0.028), (0.0215, -0.054 - k * 0.028), (-0.0198, -0.056 - k * 0.028), (-0.0198, -0.052 - k * 0.028)], 0.0248, "poly", bevel=0.0006)
    side([(0.0235, -0.187), (0.0235, -0.198), (-0.0205, -0.205), (-0.0205, -0.194)], 0.028, "rare", bevel=0.0018)
    mag = take()
    lathe([(-0.024, 0.0062), (-0.008, 0.0062), (0.004, 0.0044)], "steel", 0, 0, 0, "x", 20)
    return body, mag, take(), dict(magSeat=(0, 0.152, -0.1), boltSeat=(-0.0215, 0.229, -0.045), boltTravel=(0, 0, -0.04), muzzle=(0, 0.21, 0.203), eject=(-0.03, 0.224, -0.085), ejectDir=(-1, 0.65, -0.3))


def shotgun():
    receiver = side([(-0.255, 0.23), (-0.25, 0.17), (-0.215, 0.157), (-0.03, 0.155), (-0.022, 0.162), (-0.022, 0.246), (-0.2, 0.246), (-0.236, 0.24)], 0.043, "black", bevel=0.004)
    cut(receiver, box(0.012, 0.023, 0.072, -0.021, 0.219, -0.105, "black", bevel=0), box(0.022, 0.012, 0.075, 0, 0.155, -0.08, "black", bevel=0))
    box(0.004, 0.02, 0.07, -0.0162, 0.219, -0.105, "steel", bevel=0.001)
    pins(0.0217, [(0.178, -0.15), (0.178, -0.19), (0.19, -0.04)], 0.0036)
    # The barrel with its ribbed top, the tube under it, their clamp.
    tube(-0.024, 0.33, 0.0148, "gun", 0.226, inner=0.0112)
    for k in range(13):
        box(0.005, 0.006, 0.0045, 0, 0.2425, 0.0 + k * 0.025, "gun", bevel=0.0006)
    side([(-0.02, 0.2445), (0.318, 0.2445), (0.318, 0.2475), (-0.02, 0.2475)], 0.0074, "black", bevel=0.0007)
    tube(-0.024, 0.276, 0.0128, "gun", 0.186)
    tube(0.274, 0.292, 0.0142, "rare", 0.186)
    side([(0.248, 0.246), (0.262, 0.246), (0.262, 0.17), (0.248, 0.17)], 0.032, "black", bevel=0.006)
    pins(0.016, [(0.206, 0.255)], 0.0034)
    lathe([(0, 0.0014), (0.006, 0.0026), (0.0085, 0.0018)], "brass", 0, 0.247, 0.31, "y", 16)
    # A heat shield over the barrel.
    shield = lathe([(0.02, 0.0205), (0.165, 0.0205), (0.165, 0.0188), (0.02, 0.0188)], "black", 0, 0.226, 0, "z", 40)
    cut(shield, box(0.09, 0.04, 0.2, 0, 0.203, 0.09, "black", bevel=0), *[slot(0.026, 0.007, 0, 0.231, z, 0.08) for z in (0.045, 0.085, 0.125)])
    # Five shells in a carrier on the left.
    side([(-0.216, 0.216), (-0.066, 0.216), (-0.066, 0.19), (-0.216, 0.19)], 0.007, "poly", 0.0245, bevel=0.0016)
    for k in range(5):
        z = -0.198 + k * 0.0285
        lathe([(-0.034, 0.0094), (-0.032, 0.0101), (0.022, 0.0101), (0.024, 0.0084)], "snow" if k % 2 else "rare", 0.0372, 0.205, z, "y", 24)
        lathe([(-0.036, 0.0108), (-0.034, 0.0112), (-0.022, 0.0104)], "brass", 0.0372, 0.205, z, "y", 24)
    # Stock.
    stock = side([(-0.5, 0.226), (-0.3, 0.228), (-0.25, 0.236), (-0.244, 0.176), (-0.262, 0.166), (-0.31, 0.17), (-0.5, 0.098)], 0.04, "white", bevel=0.008)
    cut(stock, slot(0.05, 0.013, 0, 0.172, -0.445, 0.08))
    side([(-0.522, 0.229), (-0.499, 0.229), (-0.499, 0.094), (-0.518, 0.097)], 0.043, "rubber", bevel=0.006)
    side([(-0.42, 0.226), (-0.32, 0.228), (-0.327, 0.24), (-0.413, 0.239)], 0.034, "poly", bevel=0.006)
    pistol_grip(0.162)
    rail(-0.2, -0.045, 0.2445)
    lathe([(-0.012, 0.0085), (-0.0095, 0.0095), (0.004, 0.0095), (0.004, 0.0062), (-0.011, 0.0056)], "black", 0, 0.265, -0.186, "z", 28)
    body = take()
    lathe([(-0.028, 0.0088), (-0.026, 0.0096), (0.024, 0.0096), (0.026, 0.0078)], "snow", 0, -0.012, 0, "z", 24)
    lathe([(-0.031, 0.0104), (-0.029, 0.0108), (-0.016, 0.0101)], "brass", 0, -0.012, 0, "z", 24)
    mag = take()
    # The pump: ribbed and flared.
    rings = [(-0.066, 0.0195), (-0.062, 0.023)]
    for k in range(6):
        z = -0.052 + k * 0.019
        rings += [(z, 0.0232), (z + 0.004, 0.0205), (z + 0.01, 0.0205), (z + 0.014, 0.0232)]
    rings += [(0.064, 0.0235), (0.068, 0.0205)]
    lathe(rings, "poly", 0, -0.002, 0, "z", 36)
    for x in (0.0145, -0.0145):
        side([(-0.13, 0.006), (-0.06, 0.006), (-0.06, 0.0), (-0.13, 0.0)], 0.003, "steel", x, bevel=0.0005)
    return body, mag, take(), dict(magSeat=(0, 0.152, -0.08), boltSeat=(0, 0.186, 0.1), boltTravel=(0, 0, -0.085), muzzle=(0, 0.226, 0.331), eject=(-0.03, 0.219, -0.105), ejectDir=(-1, 0.75, -0.15))


def sniper():
    # A chassis stock: thumbhole, cheek piece on two posts.
    chassis = side([(-0.545, 0.206), (-0.33, 0.21), (-0.25, 0.205), (-0.24, 0.196), (0.24, 0.196), (0.286, 0.19), (0.29, 0.172), (0.24, 0.158), (0.02, 0.15), (-0.036, 0.149), (-0.038, 0.12), (-0.118, 0.12), (-0.12, 0.151), (-0.2, 0.156), (-0.262, 0.157), (-0.35, 0.15), (-0.43, 0.115), (-0.47, 0.09), (-0.545, 0.088)], 0.047, "white", bevel=0.006)
    cut(chassis, box(0.032, 0.06, 0.066, 0, 0.12, -0.078, "black", bevel=0), side([(-0.505, 0.18), (-0.395, 0.184), (-0.355, 0.171), (-0.42, 0.139), (-0.462, 0.114), (-0.505, 0.112)], 0.08, "black", bevel=0),
        *[slot(0.034, 0.009, 0, 0.174, z, 0.09) for z in (0.07, 0.125, 0.18, 0.235)])
    for z in (-0.44, -0.36):
        tube_y = lathe([(0.2, 0.0045), (0.235, 0.0045)], "steel", 0, 0, z, "y", 18)
    side([(-0.48, 0.226), (-0.322, 0.226), (-0.312, 0.236), (-0.328, 0.248), (-0.47, 0.248), (-0.482, 0.238)], 0.036, "poly", bevel=0.007)
    for z, w in ((-0.549, 0.05), (-0.558, 0.052), (-0.567, 0.05)):
        side([(z - 0.004, 0.212), (z + 0.004, 0.212), (z + 0.004, 0.083), (z - 0.004, 0.083)], w, "rubber", bevel=0.0022)
    # Action and heavy fluted barrel.
    action = lathe([(-0.25, 0.0185), (-0.246, 0.0205), (0.03, 0.0205), (0.034, 0.019)], "gun", 0, 0.212, 0, "z", 44)
    cut(action, box(0.022, 0.019, 0.078, -0.018, 0.221, -0.096, "black", bevel=0))
    tube(-0.14, -0.05, 0.0135, "steel", 0.212)
    barrel = lathe([(0.03, 0.0165), (0.09, 0.0158), (0.12, 0.0132), (0.44, 0.0118), (0.455, 0.0118)], "gun", 0, 0.212, 0, "z", 48)
    flutes = []
    for k in range(6):
        a = pi / 6 + k * pi / 3
        flutes.append(lathe([(0.13, 0.0001), (0.145, 0.0035), (0.4, 0.0035), (0.415, 0.0001)], "black", math.cos(a) * 0.0142, 0.212 + math.sin(a) * 0.0142, 0, "z", 12, bevel=0.0001))
    cut(barrel, *flutes)
    tube(0.434, 0.446, 0.0152, "rare", 0.212)
    brake = side([(0.446, 0.2305), (0.516, 0.229), (0.527, 0.222), (0.527, 0.202), (0.516, 0.195), (0.446, 0.1935)], 0.036, "gun", bevel=0.003)
    cut(brake, lathe([(0.4, 0.0072), (0.54, 0.0072)], "black", 0, 0.212, 0, "z", 24, bevel=0.0001),
        *[box(0.06, 0.019, 0.0085, 0, 0.212, z, "black", bevel=0, turn=0) for z in (0.466, 0.485, 0.504)])
    # The scope: rail, two rings, a long tube, bells, turrets.
    side([(-0.236, 0.236), (0.026, 0.236), (0.026, 0.229), (-0.236, 0.229)], 0.017, "black")
    rail(-0.236, 0.03, 0.2355)
    sy = 0.289
    lathe([(-0.262, 0.0195), (-0.258, 0.0212), (-0.222, 0.0212), (-0.21, 0.0158), (-0.2, 0.0152), (0.02, 0.0152), (0.052, 0.0265), (0.06, 0.028), (0.116, 0.028), (0.119, 0.0265), (0.119, 0.0245), (0.108, 0.024)], "black", 0, sy, 0, "z", 56)
    lathe([(0.1085, 0.0001), (0.1085, 0.0245)], "glass", 0, sy, 0, "z", 48, closed=False)
    lathe([(-0.2625, 0.0195), (-0.2625, 0.0001)], "glass", 0, sy, 0, "z", 48, closed=False)
    lathe([(0.098, 0.0284), (0.104, 0.0284)], "rare", 0, sy, 0, "z", 56, closed=False)
    for k in range(9):
        z = -0.254 + k * 0.0035
        lathe([(z, 0.0216), (z + 0.0018, 0.0216)], "rubber", 0, sy, 0, "z", 44)
    for z in (-0.172, -0.012):
        lathe([(z - 0.0085, 0.0185), (z + 0.0085, 0.0185)], "gun", 0, sy, 0, "z", 44, bevel=0.0012)
        side([(z - 0.0085, 0.246), (z + 0.0085, 0.246), (z + 0.0085, sy - 0.008), (z - 0.0085, sy - 0.008)], 0.027, "gun")
        side([(z - 0.0085, sy + 0.002), (z + 0.0085, sy + 0.002), (z + 0.0085, sy - 0.004), (z - 0.0085, sy - 0.004)], 0.044, "gun")
        pins(0.0135, [(0.252, z)], 0.004)
        for x in (0.0192, -0.0192):
            lathe([(0.002, 0.0024), (0.0042, 0.0024)], "steel", x, sy, z, "y", 14)
    for axis in "xy":
        lathe([(0.013, 0.0108), (0.02, 0.0108), (0.0205, 0.0122), (0.034, 0.0122), (0.0352, 0.011)], "black", 0, sy, -0.092, axis, 36)
        lathe([(0.0208, 0.0124), (0.0222, 0.0124)], "ink", 0, sy, -0.092, axis, 36, closed=False)
    # Folded bipod.
    box(0.034, 0.014, 0.03, 0, 0.15, 0.262, "black", bevel=0.003)
    for x in (0.0215, -0.0215):
        tube(0.09, 0.255, 0.0052, "gun", 0.149, x, sides=20)
        tube(0.062, 0.1, 0.0068, "black", 0.149, x, sides=20)
        tube(0.05, 0.064, 0.0082, "rubber", 0.149, x, sides=20)
    pins(0.0238, [(0.178, -0.015), (0.178, -0.2), (0.18, 0.045)], 0.0044, "black")
    chiller(-0.02, 0.05, 0.0335, 0.179, 0.0098)
    pistol_grip(0.158)
    body = take()
    snow_window([(0.033, 0.026), (0.034, -0.082), (-0.033, -0.088), (-0.033, 0.026)], 0.03, "poly", [(0.02, -0.018), (0.021, -0.066), (-0.02, -0.069), (-0.02, -0.018)])
    side([(0.037, -0.078), (0.037, -0.09), (-0.036, -0.096), (-0.036, -0.084)], 0.0345, "rare", bevel=0.002)
    mag = take()
    lathe([(-0.0, 0.0075), (-0.012, 0.0075), (-0.014, 0.005)], "steel", 0, 0, 0, "x", 24)
    bar([(-0.008, 0, 0), (-0.026, -0.008, -0.004), (-0.042, -0.022, -0.009)], 0.0042, "steel")
    lathe([(-0.012, 0.004), (-0.009, 0.0085), (0.006, 0.0105), (0.012, 0.0075), (0.014, 0.003)], "poly", -0.046, -0.028, -0.01, "y", 28)
    return body, mag, take(), dict(magSeat=(0, 0.152, -0.08), boltSeat=(-0.0185, 0.212, -0.19), boltTravel=(0, 0, -0.085), muzzle=(0, 0.212, 0.53), eject=(-0.03, 0.221, -0.096), ejectDir=(-1, 0.7, -0.2))


def pistol():
    gy, gz = 0.08, -0.23
    frame = side([(gz - 0.03, gy + 0.086), (gz + 0.215, gy + 0.086), (gz + 0.218, gy + 0.066), (gz + 0.12, gy + 0.062), (gz + 0.04, gy + 0.066), (gz + 0.018, gy + 0.06), (gz - 0.026, gy + 0.062), (gz - 0.044, gy + 0.078), (gz - 0.05, gy + 0.09), (gz - 0.036, gy + 0.092)], 0.031, "poly", bevel=0.003)
    for k in range(3):
        cut(frame, box(0.05, 0.0042, 0.005, 0, gy + 0.0645, gz + 0.148 + k * 0.014, "black", bevel=0))
    outline = [(gz + 0.02, gy + 0.068), (gz - 0.03, gy + 0.07), (gz - 0.04, gy + 0.05), (gz - 0.048, gy + 0.01), (gz - 0.058, gy - 0.036), (gz - 0.06, gy - 0.05), (gz - 0.012, gy - 0.058),
               (gz - 0.008, gy - 0.036), (gz + 0.0, gy - 0.016), (gz - 0.001, gy - 0.004), (gz + 0.009, gy + 0.014), (gz + 0.008, gy + 0.026), (gz + 0.016, gy + 0.044)]
    side(outline, 0.033, "grip", bevel=0.006)
    side([(gz - 0.022, gy + 0.03), (gz - 0.008, gy + 0.028), (gz - 0.02, gy - 0.026), (gz - 0.037, gy - 0.023)], 0.0352, "rare", bevel=0.0016)
    bar([(0, gy + 0.064, gz + 0.092), (0, gy + 0.04, gz + 0.09), (0, gy + 0.026, gz + 0.068), (0, gy + 0.026, gz + 0.034), (0, gy + 0.034, gz + 0.013)], 0.0034, "poly")
    bar([(0, gy + 0.068, gz + 0.05), (0, gy + 0.052, gz + 0.051), (0, gy + 0.038, gz + 0.058)], 0.003, "steel")
    pins(0.0156, [(gy + 0.072, gz + 0.052), (gy + 0.075, gz + 0.008)], 0.0026)
    side([(gz + 0.028, gy + 0.081), (gz + 0.056, gy + 0.081), (gz + 0.056, gy + 0.086), (gz + 0.026, gy + 0.087)], 0.0045, "steel", 0.0172, bevel=0.0008)
    side([(gz - 0.012, gy + 0.082), (gz + 0.006, gy + 0.082), (gz + 0.003, gy + 0.09), (gz - 0.014, gy + 0.09)], 0.0045, "steel", 0.0172, bevel=0.0008)
    tube(gz + 0.02, gz + 0.232, 0.0098, "steel", gy + 0.104, inner=0.0068)
    # A small light under the rail.
    box(0.027, 0.02, 0.05, 0, gy + 0.051, gz + 0.178, "black", bevel=0.004)
    tube(gz + 0.2, gz + 0.222, 0.012, "black", gy + 0.051, inner=0.0098)
    lathe([(gz + 0.219, 0.0001), (gz + 0.219, 0.0099)], "glass", 0, gy + 0.051, 0, "z", 28, closed=False)
    body = take()
    # In the grip: its floor plate shows.
    side([(0.016, 0.02), (-0.018, 0.02), (-0.046, -0.108), (-0.012, -0.114)], 0.022, "gun", bevel=0.001)
    side([(-0.004, -0.112), (-0.007, -0.123), (-0.056, -0.114), (-0.054, -0.103)], 0.034, "rare", bevel=0.0024)
    mag = take()
    # The slide, seated at (gy + .11, gz + .1).
    slide = side([(-0.14, -0.022), (0.12, -0.022), (0.124, -0.014), (0.118, 0.016), (0.108, 0.02), (-0.132, 0.02), (-0.14, 0.013)], 0.0305, "white", bevel=0.0032)
    cut(slide, box(0.022, 0.018, 0.042, -0.009, 0.014, -0.02, "black", bevel=0),
        *[box(0.05, 0.026, 0.0032, 0, 0.001, -0.128 + k * 0.0072, "black", bevel=0, tilt=0.18) for k in range(6)],
        *[box(0.05, 0.02, 0.0032, 0, 0.001, 0.078 + k * 0.0072, "black", bevel=0, tilt=0.18) for k in range(4)],
        slot(0.034, 0.011, 0, 0.0, 0.034, 0.08))
    box(0.0245, 0.032, 0.236, 0, -0.003, -0.01, "gun", bevel=0.002)
    side([(-0.128, 0.0195), (-0.112, 0.0195), (-0.114, 0.0275), (-0.126, 0.0275)], 0.021, "black", bevel=0.001)
    side([(0.098, 0.0195), (0.109, 0.0195), (0.106, 0.0265), (0.101, 0.0265)], 0.0046, "black", bevel=0.0006)
    for x in (0.0062, -0.0062):
        lathe([(-0.1285, 0.0016), (-0.1275, 0.0016)], "rare", x, 0.0238, 0, "z", 12)
    return body, mag, take(), dict(magSeat=(0, gy + 0.06, gz + 0.002), boltSeat=(0, gy + 0.11, gz + 0.1), boltTravel=(0, 0, -0.04), muzzle=(0, gy + 0.104, gz + 0.234), eject=(-0.018, gy + 0.125, gz + 0.08), ejectDir=(-1, 0.85, -0.2))


GUNS = {"pistol": pistol, "smg": smg, "assault": assault, "shotgun": shotgun, "sniper": sniper}


# ----------------------------------------------------------------- finishing

def join(objects, name):
    """Applies what's left to apply and makes one mesh of them."""
    graph = bpy.context.evaluated_depsgraph_get()
    for ob in objects:
        mesh = bpy.data.meshes.new_from_object(ob.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph)
        ob.modifiers.clear()
        ob.data = mesh
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    return ob


def unwrap(objects):
    """
    Lays all three out on one picture: runs of faces that face about the same way, each laid flat,
    turned to its narrowest and packed in rows, all at one scale. (Blender 5.1's own UV tools crash
    on these meshes.)
    """
    charts = []
    for ob in objects:
        mesh = ob.data
        while mesh.uv_layers:
            mesh.uv_layers.remove(mesh.uv_layers[0])
        uv = mesh.uv_layers.new(name="UVMap")
        uv.active = uv.active_render = True
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bm.faces.ensure_lookup_table()
        seen = [False] * len(bm.faces)
        for seed in sorted(bm.faces, key=lambda f: -f.calc_area()):
            if seen[seed.index]:
                continue
            seen[seed.index] = True
            normal, stack, faces = seed.normal.copy(), [seed], []
            while stack:
                face = stack.pop()
                faces.append(face)
                for edge in face.edges:
                    for near in edge.link_faces:
                        if not seen[near.index] and near.normal.dot(normal) > 0.64:
                            seen[near.index] = True
                            stack.append(near)
            side_ = normal.orthogonal().normalized()
            up = normal.cross(side_)
            loops = np.array([l.index for f in faces for l in f.loops])
            flat = np.array([(l.vert.co.dot(side_), l.vert.co.dot(up)) for f in faces for l in f.loops])
            best = None
            for k in range(24):
                c, s_ = math.cos(k * pi / 48), math.sin(k * pi / 48)
                turned = flat @ np.array([[c, -s_], [s_, c]])
                turned -= turned.min(0)
                w, h = turned.max(0)
                if best is None or w * h < best[0]:
                    best = (w * h, turned if w >= h else turned[:, ::-1] * (1, -1) + (0, w))
            charts.append((mesh, loops, best[1], best[1].max(0)))
        bm.free()
    charts.sort(key=lambda c: -c[3][1])
    gap = 5 / SIZE

    def rows(scale):
        x = y = row = 0.0
        at = []
        for _, _, _, (w, h) in charts:
            w, h = w * scale + gap, h * scale + gap
            if x + w > 1:
                x, y, row = 0.0, y + row, 0.0
            at.append((x, y))
            x += w
            row = max(row, h)
            if w > 1 or y + row > 1:
                return None
        return at

    low, high = 0.05, 40.0
    for _ in range(40):
        middle = (low + high) / 2
        low, high = (middle, high) if rows(middle) else (low, middle)
    values = {}
    for (mesh, loops, flat, _), at in zip(charts, rows(low)):
        whole = values.setdefault(mesh.name, (mesh, np.zeros((len(mesh.loops), 2))))[1]
        whole[loops] = flat * low + np.array(at) + gap / 2
    for mesh, whole in values.values():
        mesh.uv_layers["UVMap"].data.foreach_set("uv", whole.astype(np.float32).ravel())
    print(f"{len(charts)} charts, {low * SIZE / 1000:.2f} pixels a millimetre", flush=True)
    return objects


def lighter(objects, spots, name, triangles):
    """The whole gun as one simpler piece, on the same textures."""
    copies = []
    for ob, seat in zip(objects, ((0, 0, 0), spots["magSeat"], spots["boltSeat"])):
        copy = ob.copy()
        copy.data = ob.data.copy()
        copy.data.transform(Matrix.Translation(P(*seat)))
        bpy.context.collection.objects.link(copy)
        copies.append(copy)
    whole = join(copies, name)
    count = sum(len(p.vertices) - 2 for p in whole.data.polygons)
    mod = whole.modifiers.new("less", "DECIMATE")
    mod.ratio = min(1, triangles / count)
    bpy.context.view_layer.objects.active = whole
    bpy.ops.object.modifier_apply(modifier="less")
    return whole


def sockets(material):
    tree = material.node_tree
    out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    return tree, out, bsdf


def bake(objects, name, what):
    """Bakes one thing about the surface into a picture."""
    image = bpy.data.images.new(f"{name}-{what}", SIZE, SIZE, alpha=False, float_buffer=False)
    image.colorspace_settings.name = "sRGB" if what == "colour" else "Non-Color"
    undo = []
    for m in M.values():
        tree, out, bsdf = sockets(m)
        target = tree.nodes.new("ShaderNodeTexImage")
        target.image = image
        tree.nodes.active = target
        emit = None
        if what in ("colour", "roughness", "metal", "rarity"):
            emit = tree.nodes.new("ShaderNodeEmission")
            if what == "rarity":
                emit.inputs[0].default_value = (m["rarity"],) * 3 + (1,)
            else:
                source = bsdf.inputs[{"colour": "Base Color", "roughness": "Roughness", "metal": "Metallic"}[what]]
                if source.is_linked:
                    tree.links.new(source.links[0].from_socket, emit.inputs[0])
                elif what == "colour":
                    emit.inputs[0].default_value = source.default_value
                else:
                    emit.inputs[0].default_value = (source.default_value,) * 3 + (1,)
            tree.links.new(emit.outputs[0], out.inputs[0])
        undo.append((tree, out, bsdf, target, emit))
    scene = bpy.context.scene
    scene.cycles.samples = {"normal": 16, "ao": 64, "rarity": 1}.get(what, 24)
    bpy.ops.object.select_all(action="DESELECT")
    for i, ob in enumerate(objects):
        bpy.ops.object.select_all(action="DESELECT")
        ob.select_set(True)
        bpy.context.view_layer.objects.active = ob
        kind = {"normal": "NORMAL", "ao": "AO"}.get(what, "EMIT")
        # The magazine and the bolt sit at their own origin, inside nothing: each is baked by itself.
        for other in objects:
            other.hide_render = other is not ob
        bpy.ops.object.bake(type=kind, margin=6, use_clear=i == 0)
    for ob in objects:
        ob.hide_render = False
    for tree, out, bsdf, target, emit in undo:
        tree.nodes.remove(target)
        if emit:
            tree.nodes.remove(emit)
            tree.links.new(bsdf.outputs[0], out.inputs[0])
    image.filepath_raw = str(OUT / f"{name}-{what}.png")
    image.file_format = "PNG"
    image.save()


def cycles():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == "METAL"
        scene.cycles.device = "GPU"
    except TypeError:
        pass
    return scene


def preview(objects, spots, name):
    """The gun from its left, lit like a shop picture."""
    scene = cycles()
    scene.cycles.samples = 96
    scene.render.resolution_x, scene.render.resolution_y = 1600, 800
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("w")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.35, 0.45, 0.6, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.5
    objects[1].location = P(*spots["magSeat"])
    objects[2].location = P(*spots["boltSeat"])
    for at, size, power in (((0.9, 1.2, 0.3), 0.9, 22), ((-0.8, 0.5, -0.8), 0.5, 14), ((0.6, 0.1, 0.9), 0.35, 9)):
        light = bpy.data.lights.new("l", "AREA")
        light.energy, light.size = power, size
        ob = bpy.data.objects.new("l", light)
        ob.location = P(*at)
        ob.rotation_euler = (P(0, 0.18, -0.08) - ob.location).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(ob)
    cam = bpy.data.cameras.new("c")
    cam.lens = 66
    ob = bpy.data.objects.new("c", cam)
    for tag, at in (("a", (1.55, 0.42, 0.62)), ("b", (-1.5, 0.5, 0.75))):
        ob.location = P(*at)
        ob.rotation_euler = (P(0, 0.165, -0.08) - ob.location).to_track_quat("-Z", "Y").to_euler()
        if ob.name not in scene.collection.objects:
            scene.collection.objects.link(ob)
        scene.camera = ob
        scene.render.filepath = str(OUT / f"{name}-{tag}.png")
        bpy.ops.render.render(write_still=True)


import json

names = [a for a in args[1:] if a in GUNS] or list(GUNS)
for name in names:
    # Start empty.
    bpy.data.batch_remove([*bpy.data.objects, *bpy.data.materials, *bpy.data.meshes, *bpy.data.images])
    parts = []
    M = materials()
    *made, spots = GUNS[name]()
    objects = [join(ob, part) for ob, part in zip(made, ("body", "mag", "bolt"))]
    print(name, flush=True) or print(name, {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objects})
    if PREVIEW:
        preview(objects, spots, name)
        continue
    cycles()
    objects = unwrap(objects)
    for what in ("colour", "roughness", "metal", "rarity", "normal", "ao"):
        bake(objects, name, what)
    plain = bpy.data.materials.new("gun")
    for ob in objects:
        ob.data.materials.clear()
        ob.data.materials.append(plain)
    lighter(objects, spots, "mid", 5200)
    lighter(objects, spots, "far", 1100)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(filepath=str(OUT / f"{name}.glb"), export_format="GLB", use_selection=True, export_apply=True, export_tangents=False, export_animations=False)
    (OUT / f"{name}.json").write_text(json.dumps(spots))
