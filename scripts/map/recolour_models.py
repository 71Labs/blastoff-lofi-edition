"""
Shifts the pinks and magentas left in the world models' colour maps to the game's coral, in place
(each texture is written back no bigger than it was, so nothing else in the file moves).

    python3 scripts/map/recolour_models.py [--write]
"""
import glob, io, json, struct, sys
import numpy as np
from PIL import Image

LOW, HIGH, CORAL = 292, 346, 6  # degrees: the hues to move, and where to


def colour_maps(gltf):
    for m in gltf.get("materials", []):
        t = m.get("pbrMetallicRoughness", {}).get("baseColorTexture")
        if t:
            tex = gltf["textures"][t["index"]]
            yield tex.get("extensions", {}).get("EXT_texture_webp", tex).get("source")


for path in sorted(glob.glob("apps/web/public/models/world/*.glb")):
    raw = bytearray(open(path, "rb").read())
    n = struct.unpack("<I", raw[12:16])[0]
    gltf = json.loads(raw[20 : 20 + n])
    for index in set(colour_maps(gltf)):
        view = gltf["bufferViews"][gltf["images"][index]["bufferView"]]
        start, size = 28 + n + view.get("byteOffset", 0), view["byteLength"]
        image = Image.open(io.BytesIO(raw[start : start + size]))
        h, s, v = (np.asarray(c, dtype=np.float32) for c in image.convert("RGB").convert("HSV").split())
        degrees = h * 360 / 255
        pink = (degrees >= LOW) & (degrees <= HIGH) & (s > 30) & (v > 60)
        share = pink.mean()
        if share < 0.01:
            continue
        print(f"{path.split('/')[-1]:22} {share:6.1%} pink, {image.size[0]} px")
        if "--write" not in sys.argv:
            continue
        h = np.where(pink, CORAL * 255 / 360, h)
        out = Image.merge("HSV", [Image.fromarray(np.clip(c, 0, 255).astype(np.uint8)) for c in (h, s, v)]).convert("RGB")
        for quality in range(86, 20, -4):
            buffer = io.BytesIO()
            out.save(buffer, "WEBP", quality=quality, method=6)
            if buffer.tell() <= size:
                break
        data = buffer.getvalue()
        assert len(data) <= size
        # A WebP says its own length, so the bytes left over after it are ignored.
        raw[start : start + size] = data + bytes(size - len(data))
        open(path, "wb").write(raw)
