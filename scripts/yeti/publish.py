"""
Puts finished renders where the site uses them: portraits, everyone head to foot (figures.py), the
big pictures, the app's icons and the logo. Each picture's file name carries a hash of what's in it,
so a browser that kept the old one asks for the new one; apps/web/src/game/ui/art-manifest.ts lists
them. (preview.mjs makes the picture a shared link shows, from the site itself.)

    python3 scripts/yeti/publish.py <folder of portraits> <folder of pictures> <folder of figures>

To add somebody and leave every other picture as it is, leave out the pictures:

    python3 scripts/yeti/publish.py <folder of portraits> - <folder of figures>
"""
import hashlib
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

WEB = Path(__file__).resolve().parents[2] / "apps/web"
MANIFEST = WEB / "src/game/ui/art-manifest.ts"
# What a phone sees of a wide picture, at full size: (which one, from, to) across it.
CUTS = {"world-tall": ("world", 0.303, 0.798)}
faces, art, figures = map(Path, sys.argv[1:4])
ADDING = sys.argv[2] == "-"
total = 0


def note(to, size):
    global total
    total += to.stat().st_size
    print(f"{to.relative_to(WEB.parent.parent)}  {size[0]}x{size[1]}  {to.stat().st_size / 1024:.0f} KB")


def save(image, to, **options):
    to.parent.mkdir(parents=True, exist_ok=True)
    image.save(to, **options)
    note(to, image.size)


def publish(image, folder, name, quality):
    """Writes public/ui/<folder>/<name>-<hash>.webp in place of the last one; returns its address."""
    held = io.BytesIO()
    image.save(held, "WEBP", quality=quality, method=6)
    to = WEB / f"public/ui/{folder}/{name}-{hashlib.sha256(held.getvalue()).hexdigest()[:10]}.webp"
    to.parent.mkdir(parents=True, exist_ok=True)
    for old in [*to.parent.glob(f"{name}-??????????.webp"), to.parent / f"{name}.webp"]:
        old.unlink(missing_ok=True)
    to.write_bytes(held.getvalue())
    note(to, image.size)
    return f"/ui/{folder}/{to.name}"


def fit(image, most):
    """No larger than `most` across; never enlarged."""
    return image if image.width <= most else image.resize((most, round(image.height * most / image.width)), Image.LANCZOS)


def shaded(figure):
    """Blender's caught shadow is black; on snow it's blue, like the stage's own."""
    p = np.asarray(figure).astype(np.float32)
    dark = np.clip(1 - p[..., :3].max(-1, keepdims=True) / 24, 0, 1) * (p[..., 3:] < 235)
    p[..., :3] += dark * (np.array([24, 52, 138], np.float32) - p[..., :3])
    return Image.fromarray(p.round().astype(np.uint8))


listed = {"portraits": {}, "badges": {}, "figures": {}, "home": {}}
if ADDING:
    listed = json.loads(MANIFEST.read_text().split("export const ART = ")[1].removesuffix(" as const;\n"))
for file in sorted(faces.glob("*.png")):
    if file.stem != "sheet":
        face = Image.open(file).convert("RGBA")
        listed["portraits"][file.stem] = publish(fit(face, 1536), "portraits", file.stem, 88)
        # The small one is for the 3D scene: the faces over everyone's heads.
        listed["badges"][file.stem] = publish(fit(face, 256), "badges", file.stem, 90)
for file in sorted(figures.glob("*-*.png")):
    who, mood = file.stem.split("-")
    listed["figures"].setdefault(who, {})[mood] = publish(shaded(Image.open(file).convert("RGBA")), "figures", file.stem, 88)
for file in sorted(art.glob("*.png")):
    picture = fit(Image.open(file).convert("RGB"), 3840)
    listed["home"][file.stem] = {"src": publish(picture, "home", file.stem, 88), "width": picture.width, "height": picture.height}
    for name, (of, start, end) in CUTS.items():
        if of == file.stem:
            cut = picture.crop((round(picture.width * start), 0, round(picture.width * end), picture.height))
            listed["home"][name] = {"src": publish(cut, "home", name, 88), "width": cut.width, "height": cut.height}
listed = {k: dict(sorted(v.items())) if k != "home" else v for k, v in listed.items()}
MANIFEST.write_text(f"/** Every rendered picture's address: written by scripts/yeti/publish.py. */\nexport const ART = {json.dumps(listed, indent=2)} as const;\n")


def badge(px, round_=0.0):
    """Lofi on his sky, head and shoulders filling the square."""
    big = 1024
    lofi = Image.open(faces / "lofi.png").convert("RGBA")
    w = lofi.width
    lofi = lofi.crop((round(w * 0.06), round(w * 0.09), round(w * 0.9), round(w * 0.93))).resize((big, big), Image.LANCZOS)
    out = Image.new("RGBA", (big, big), "#7cc4ff")
    out.alpha_composite(lofi)
    if round_:
        mask = Image.new("L", (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), big * round_, fill=255)
        out.putalpha(mask)
    return out.resize((px, px), Image.LANCZOS)


if ADDING:
    sys.exit()
save(badge(192, 0.22), WEB / "src/app/icon.png", optimize=True)
save(badge(180).convert("RGB"), WEB / "src/app/apple-icon.png", optimize=True)
save(badge(1024).convert("RGB"), WEB.parent.parent / "docs/logo.jpg", quality=92, optimize=True)
print(f"{total / 1024:.0f} KB in all")
