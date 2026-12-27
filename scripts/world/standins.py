"""
The island buildings' stand-in sheet: apps/web/public/textures/world/standins.webp.

A building far off is its far copy; its colours come off this sheet until its full model is in
(open-world/OpenStructures.tsx). Every model's colour picture at 128 px, six a row, in the order of
structure-models.ts. Averaged in linear light, as the graphics card makes its own smaller copies,
so nothing changes when the full picture takes over. Run it again when a model's colours change.

    python3 scripts/world/standins.py
"""
import io
import json
import re
import struct
from pathlib import Path

import numpy as np
from PIL import Image

WEB = Path(__file__).resolve().parents[2] / "apps/web"
SIZE, COLUMNS = 128, 6

specs = (WEB / "src/game/scene/structure-models.ts").read_text().split("const SPECS")[1].split("export const STRUCTURE_MODEL_IDS")[0]
ids = re.findall(r'^  "?([a-z-]+)"?: \{', specs, re.M)
models = {m["id"]: m for m in json.loads((WEB / "src/game/scene/world-models.json").read_text())}
sheet = np.full((SIZE * -(-len(ids) // COLUMNS), SIZE * COLUMNS, 3), 128, np.uint8)
for at, name in enumerate(ids):
    raw = (WEB / f"public{models[name]['url']}").read_bytes()
    size = struct.unpack("<I", raw[12:16])[0]
    glb = json.loads(raw[20 : 20 + size])
    texture = glb["textures"][glb["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
    view = glb["bufferViews"][glb["images"][texture["extensions"]["EXT_texture_webp"]["source"]]["bufferView"]]
    start = 28 + size + view.get("byteOffset", 0)
    picture = np.asarray(Image.open(io.BytesIO(raw[start : start + view["byteLength"]])).convert("RGB")) / 255
    light = np.where(picture <= 0.04045, picture / 12.92, ((picture + 0.055) / 1.055) ** 2.4)
    step = len(light) // SIZE
    light = light.reshape(SIZE, step, SIZE, step, 3).mean((1, 3))
    small = np.where(light <= 0.0031308, light * 12.92, 1.055 * light ** (1 / 2.4) - 0.055)
    y, x = divmod(at, COLUMNS)
    sheet[y * SIZE : (y + 1) * SIZE, x * SIZE : (x + 1) * SIZE] = np.round(small * 255)
out = WEB / "public/textures/world/standins.webp"
Image.fromarray(sheet).save(out, quality=80, method=6)
print(f"{len(ids)} models, {out.stat().st_size / 1024:.0f} KB")
