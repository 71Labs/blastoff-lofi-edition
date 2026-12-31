"""
Boils the sculpt down for the game: a light head and wardrobe, and two textures drawn by Cycles
from the full thing (the face, and a tile of the fur). build.py puts them on the skeleton.

    blender -b --factory-startup -P scripts/yeti/bake.py && python3 scripts/yeti/build.py

Named pieces of gear are added to what's baked already, and nothing else changes: `-- helmet` after bake.py.
"""
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import render as R  # noqa: E402
import sculpt as S  # noqa: E402

OUT = HERE / "baked"
# What the face texture covers, seen from the front: a square `FACE_SPAN` wide round this point.
FACE_AT, FACE_SPAN, FACE_PX = (0.0, 0.665), 0.52, 512
FUR_SPAN, FUR_PX = 0.4, 512


def light_mesh(f, box, cell, faces):
    """The surface of `f` in about `faces` triangles, most of them where it bends."""
    p, q = S.surface(f, *box, cell)
    mesh = bpy.data.meshes.new("light")
    mesh.from_pydata(p.tolist(), [], q.tolist())
    o = R.link("light", mesh)
    m = o.modifiers.new("fewer", "DECIMATE")
    m.ratio = min(1.0, faces / (2 * len(q)))
    done = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    done.calc_loop_triangles()
    pos, tri = np.empty(len(done.vertices) * 3), np.empty(len(done.loop_triangles) * 3, int)
    done.vertices.foreach_get("co", pos)
    done.loop_triangles.foreach_get("vertices", tri)
    bpy.data.objects.remove(o)
    pos, tri = pos.reshape(-1, 3), tri.reshape(-1, 3)
    # Collapsing drifts off the shape a little: back onto it.
    for _ in range(3):
        g = S.gradient(f, pos, 0.001)
        pos = pos - np.clip((f(pos) / np.maximum((g * g).sum(-1), 0.2))[:, None] * g, -0.004, 0.004)
    return pos, tri, S.unit(S.gradient(f, pos, 0.004))


def ortho(at, span):
    R.camera((at[0], at[1], 3.0), (at[0], at[1], 0.0), 50)
    c = bpy.context.scene.camera
    c.data.type, c.data.ortho_scale = "ORTHO", span
    # Looking straight along the axis leaves which way is up to chance: say so.
    c.matrix_world = Matrix.Translation(c.matrix_world.translation) @ Matrix.Rotation(np.pi / 2, 4, "X")


def shoot(name):
    s = bpy.context.scene
    s.render.filepath = str(OUT / f"{name}.png")
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(s.render.filepath)
    image.colorspace_settings.name = "Non-Color"
    px = np.empty(len(image.pixels), np.float32)
    image.pixels.foreach_get(px)
    w, h = image.size
    bpy.data.images.remove(image)
    Path(s.render.filepath).unlink()
    return px.reshape(h, w, 4)[::-1]


def flat(name):
    """Shows the vertex colour as it is, unlit."""
    m = bpy.data.materials.new(name)
    if m.node_tree is None:
        m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out, glow, tint = (t.nodes.new(k) for k in ("ShaderNodeOutputMaterial", "ShaderNodeEmission", "ShaderNodeVertexColor"))
    tint.layer_name = "tint"
    t.links.new(tint.outputs[0], glow.inputs[0])
    t.links.new(glow.outputs[0], out.inputs[0])
    return m


def sweep():
    for o in list(bpy.context.scene.collection.all_objects):
        bpy.data.objects.remove(o)


def eyes(mat, tints):
    """Eyeball, pupil and glint, each a flat tint."""
    white, black, glint = tints
    n = 33 * 64
    for s in (1, -1):
        c = np.array((S.EYE_X * s, S.EYE_Y, S.EYE_Z))
        look_at = S.unit((-0.1 * s, -0.03, 1.0))
        for tint, o in ((white, R.ball("eye", c, (S.EYE_R - 0.006,) * 3, mat)), (black, R.ball("pupil", c + look_at * 0.0115, (0.0855,) * 3, mat, cap=(look_at, 0.06))), (glint, R.ball("glint", c + S.unit((0.17, 0.1, 1.0)) * 0.0975, (0.0105,) * 3, mat))):
            a = o.data.color_attributes.new("tint", "FLOAT_COLOR", "POINT")
            a.data.foreach_set("color", np.tile(np.array((*tint, 1), np.float32), n))


def face():
    """
    The face from the front: red is skin, green the pale muzzle, both the white of an eye, neither
    fur; blue is the light on it (and black in the pupils).
    """
    p, q = S.surface(lambda p: S.head(p)[0], (-0.36, 0.38, -0.3), (0.36, 1.02, 0.42), 0.0034)
    n = S.unit(S.gradient(lambda p: S.head(p)[0], p, 0.002))
    _, kind, crease = S.head(p + n * -0.0005)
    masks = np.stack([kind == S.SKIN, kind == S.PALE, 0 * kind], -1).astype(float)
    R.stage((FACE_PX, FACE_PX), 16)
    s = bpy.context.scene
    s.view_settings.view_transform = "Standard"
    s.cycles.use_denoising = False
    ortho(FACE_AT, FACE_SPAN)
    mat = flat("flat")
    R.solid("head", p, q, mat, masks)
    eyes(mat, ((1, 1, 0), (0, 0, 0), (1, 1, 0)))
    mask = shoot("mask")

    sweep()
    R.stage((FACE_PX, FACE_PX), 128)
    s.view_settings.view_transform = "Standard"
    ortho(FACE_AT, FACE_SPAN)
    clay = R.skin_material(None)
    dark = (1 - 0.8 * S.smooth(0.003, -0.001, crease))[:, None]
    R.solid("head", p, q, clay, 0.82 * np.repeat(dark, 3, 1), 1)
    eyes(R.skin_material(None), ((0.95,) * 3, (0,) * 3, (1,) * 3))
    R.lamp("key", (0.5, 2.6, 2.4), (0, 0.66, 0.1), 1.6, 34, "#ffffff")
    R.lamp("front", (0, 0.8, 3.0), (0, 0.66, 0.1), 2.4, 15, "#ffffff")
    back = next(n for n in s.world.node_tree.nodes if n.type == "BACKGROUND")
    back.inputs[0].default_value = (1, 1, 1, 1)
    back.inputs[1].default_value = 0.35
    light = shoot("light")[..., :3].mean(-1)
    sweep()
    lit = np.percentile(light[mask[..., 1] > 0.5], 90)
    light = np.clip(light / lit, 0, 1)
    # Pupils are black and their glints white, whatever the light.
    eye = (mask[..., 0] > 0.5) & (mask[..., 1] > 0.5)
    pupil = (mask[..., 0] < 0.5) & (mask[..., 1] < 0.5) & eyeward()
    light = np.where(pupil, 0, light)
    rgb = np.stack([mask[..., 0], mask[..., 1], light], -1)
    rgb[..., 2] = np.where(eye, np.maximum(rgb[..., 2], 0.8), rgb[..., 2])
    bare = mask[..., 3] < 0.5
    rgb[bare] = (0, 0, 1)
    return rgb


def eyeward():
    """Which pixels are within an eye's opening."""
    t = (np.arange(FACE_PX) + 0.5) / FACE_PX - 0.5
    x, y = np.meshgrid(np.abs(t * FACE_SPAN), FACE_AT[1] - t * FACE_SPAN)
    return (np.hypot((x - S.EYE_X) / S.EYE_W, (y - S.EYE_Y) / 0.055)) < 1


def fur():
    """A tile of combed fur seen from straight above, lying downward, lit from the top."""
    rng = np.random.default_rng(11)
    R.stage((FUR_PX, FUR_PX), 160)
    s = bpy.context.scene
    s.view_settings.view_transform = "Standard"
    ortho((0, 0), FUR_SPAN)
    k = 24
    g = np.stack(np.meshgrid(np.linspace(-0.5, 0.5, k + 1), np.linspace(-0.5, 0.5, k + 1), indexing="ij"), -1).reshape(-1, 2) * FUR_SPAN
    p = np.c_[g, np.zeros(len(g))]
    i = (np.arange(k)[:, None] * (k + 1) + np.arange(k)).ravel()
    q = np.stack([i, i + k + 1, i + k + 2, i + 1], -1)
    up = np.tile((0, 0, 1.0), (len(p), 1))
    coat = R.fur_material("#ffffff")
    R.groom("tile", p, q, up, np.ones(len(p)), np.tile((0, -1.0, 0), (len(p), 1)), np.full(len(p), 0.085), 240_000, coat, rng, clump=0.034, tuck=0.7, lift=0.5, droop=0.05, radius=0.0014, wrap=FUR_SPAN)
    R.solid("ground", p * 4 - (0, 0, 0.002), q, R.shiny("ground", "#8fa6cc", rough=1.0))
    R.lamp("key", (0.4, 2.4, 1.7), (0, 0, 0), 0.7, 60, "#ffffff")
    light = shoot("fur")[..., :3].mean(-1)
    sweep()
    lo, hi = np.percentile(light, (2, 97))
    return np.clip((light - lo) / (hi - lo), 0, 1)


def wardrobe(names=None):
    """Every piece of gear (or those named), light: its triangles and which of the two colours each is."""
    out = {}
    budget = {"straw": 420, "straw-hat": 420}
    for name, make in {**R.ON_HEAD, **R.ON_BODY}.items():
        if names and name not in names:
            continue
        pieces = []

        def add(part, f, box, mat):
            colour = mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value
            second = 2 if part == "housing" else 1 if colour[0] > 0.5 else 2 if colour[2] > 0.5 else 0
            size = np.abs(np.subtract(box[1], box[0])).max()
            small = part in ("button", "badge", "buckle", "stripes", "ribbon", "lens", "housing")
            pos, tri, nrm = light_mesh(f, box, max(0.0065, size / 130), budget.get(part, 130 if small else 300))
            pieces.append((pos, tri, nrm, second))

        # Red for the first colour, blue for the second: read back above.
        for c, r, colour, _ in [(c, r, colour, 0) for _, c, r, colour, _ in make("#000000", "#ff0000", add)]:
            pos, tri, nrm = light_mesh(lambda p: S.oval(p, c, (r * 1.25,) * 3), (np.array(c) - r * 1.5, np.array(c) + r * 1.5), r / 6, 90)
            pieces.append((pos, tri, nrm, 3 + (colour == "#ff0000")))
        out[name] = pieces
        print(f"  {name}: {sum(len(t) for _, t, _, _ in pieces)} triangles")
    return out


def packed(name, pieces):
    out = {}
    for i, (pos, tri, nrm, second) in enumerate(pieces):
        out |= {f"gear/{name}/{i}/pos": pos, f"gear/{name}/{i}/tri": tri, f"gear/{name}/{i}/nrm": nrm, f"gear/{name}/{i}/colour": np.array(second)}
    return out


def main():
    OUT.mkdir(exist_ok=True)
    names = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if names:
        with np.load(OUT / "yeti.npz") as held:
            data = {k: held[k] for k in held.files if not k.startswith(tuple(f"gear/{n}/" for n in names))}
        for name, pieces in wardrobe(names).items():
            data |= packed(name, pieces)
        np.savez_compressed(OUT / "yeti.npz", **data)
        return
    # The head: the face keeps its shape, the skull under the fur doesn't need to. The eyes are filled in.
    ball = lambda p: np.linalg.norm(np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1) - (S.EYE_X, S.EYE_Y, S.EYE_Z), axis=-1) - S.EYE_R + 0.006
    f = lambda p: np.minimum(S.head(p, detail=False)[0], ball(p))
    box = ((-0.36, 0.38, -0.3), (0.36, 1.02, 0.42))
    data = {}
    data["head_pos"], data["head_tri"], data["head_nrm"] = light_mesh(f, box, 0.008, 2800)
    pos, tri, nrm = light_mesh(lambda p: np.minimum(S.horn(p, 1), S.horn(p, -1)), ((-0.24, 0.86, 0.0), (0.24, 1.06, 0.16)), 0.007, 90)
    data["nubs_pos"], data["nubs_tri"], data["nubs_nrm"] = pos, tri, nrm
    for name, pieces in wardrobe().items():
        data |= packed(name, pieces)
    data["face"] = np.round(face() * 255).astype(np.uint8)
    data["fur"] = np.round(fur() * 255).astype(np.uint8)
    np.savez_compressed(OUT / "yeti.npz", **data)
    print(f"head {len(data['head_tri'])} triangles; baked {(OUT / 'yeti.npz').stat().st_size / 1024:.0f} KB")


main()
