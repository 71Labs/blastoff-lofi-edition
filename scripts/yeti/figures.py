"""
Everyone, head to foot, as cut-outs with their own shadow: standing ready, cheering, and gutted. They
stand on the empty "stage" picture (scenes.py), so both share its sun and its camera height.

    blender -b --factory-startup -P scripts/yeti/figures.py -- <who|all> [ready won lost] --out <folder>
"""
import argparse
import sys
import time
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import render as R  # noqa: E402
import scenes as P  # noqa: E402

mirrored = lambda pose: {("r" if k[0] == "l" else "l") + k[1:]: (-v[0], v[1], v[2]) for k, v in pose.items()}

# Each mood a few ways, so three side by side never match.
READY = [
    {"l_elbow": (0.47, 0.06, -0.1), "l_hand": (0.27, -0.17, 0.08), "r_elbow": (-0.4, 0.02, -0.04), "r_hand": (-0.42, -0.24, 0.1)},
    {"l_elbow": (0.36, 0.04, 0.14), "l_hand": (0.1, 0.1, 0.33), "r_elbow": (-0.36, 0.04, 0.14), "r_hand": (-0.1, 0.05, 0.36)},
    {},
]
WON = [
    P.CHEER,
    {"l_elbow": (0.4, 0.36, 0.05), "l_hand": (0.36, 0.72, 0.1), "r_elbow": (-0.47, 0.06, -0.1), "r_hand": (-0.27, -0.17, 0.08)},
    {**P.CHEER, "l_knee": (0.15, -0.44, 0.26), "l_foot": (0.15, -0.72, 0.08), "l_toe": (0.17, -0.86, 0.22)},
]
LOST = [
    {"l_elbow": (0.33, 0.0, 0.05), "l_hand": (0.27, -0.3, 0.17), "r_elbow": (-0.33, 0.0, 0.05), "r_hand": (-0.27, -0.32, 0.17)},
    {"l_elbow": (0.46, 0.44, 0.1), "l_hand": (0.3, 0.74, 0.16), "r_elbow": (-0.46, 0.44, 0.1), "r_hand": (-0.3, 0.74, 0.16)},
    {"l_elbow": (0.36, 0.05, 0.16), "l_hand": (0.12, 0.0, 0.33), "r_elbow": (-0.33, 0.0, 0.05), "r_hand": (-0.27, -0.32, 0.17)},
]
MOODS = {"ready": (READY, (0.0, 0.0), 0.5, (960, 1280)), "won": (WON, (-0.13, 0.0), 0.0, (960, 1280)), "lost": (LOST, (0.26, 0.0), 2.4, (960, 1280))}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("what", nargs="+")
    a.add_argument("--scale", type=float, default=1.0)
    a.add_argument("--samples", type=int, default=112)
    a.add_argument("--strands", type=float, default=1.1)
    a.add_argument("--fine", type=float, default=R.FINE)
    a.add_argument("--out", default="/tmp")
    a = a.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    R.FINE = a.fine
    crew = R.looks()
    moods = [m for m in a.what if m in MOODS] or list(MOODS)
    for who in sorted(crew):
        n = R.place(crew, who)
        if who not in a.what and "all" not in a.what:
            continue
        for mood in moods:
            t = time.time()
            poses, (nod, _), sleepy, size = MOODS[mood]
            k = n % len(poses)
            pose = mirrored(poses[k]) if (n // 3) % 2 else poses[k]
            way = np.random.default_rng(n * 11 + len(mood))
            R.stage([round(v * a.scale) for v in size], a.samples)
            P.sky()
            P.stand(crew, who, (0, 0, 0), way.uniform(-0.2, 0.2), a.strands, pose=pose, sleepy=0.0 if who in ("lofi", "miner") and mood != "lost" else sleepy, tilt=(nod, way.uniform(-0.1, 0.1), way.uniform(-0.07, 0.07)))
            bpy.ops.mesh.primitive_plane_add(size=30)
            floor = bpy.context.object
            floor.is_shadow_catcher = True
            P.sun(P.DAY, 3.6, "#ffe8c8")
            # The rim light falls on them, not on the snow: only the sun's shadow lies there.
            lit = bpy.data.collections.new("lit")
            for o in bpy.context.scene.collection.all_objects:
                if o.type in ("MESH", "CURVES", "CURVE") and o != floor:
                    lit.objects.link(o)
            R.lamp("rim", (1.9, 3.0, -2.6), (0, 1.2, 0), 1.4, 210, "#d8ecff").light_linking.receiver_collection = lit
            eye = np.array(P.EYE)
            R.camera(eye, (0, 1.12, 0), 116)
            bpy.context.scene.render.filepath = f"{a.out}/{who}-{mood}.png"
            bpy.ops.render.render(write_still=True)
            print(f"{who} {mood}: {time.time() - t:.1f} s", flush=True)


main()
