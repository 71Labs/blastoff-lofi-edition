"""
Turns raw recordings of the game into the front page's clips: a seamless loop in AV1 and H.264 and a
still of its first frame, named by a hash of what's in them, and the list the page reads
(apps/web/src/game/ui/home/clips-manifest.ts).

    python3 scripts/clips/publish.py <folder of recordings> [--only name ...]

<folder>/cuts.json says which part of each to use: {"drive": {"from": 2.0, "for": 5.0, "width": 1600}}.
"""
import argparse
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

WEB = Path(__file__).resolve().parents[2] / "apps/web"
TO = WEB / "public/ui/clips"
MANIFEST = WEB / "src/game/ui/home/clips-manifest.ts"
FPS, MELT = 30, 0.5  # the end melts into the start over this long (s)

a = argparse.ArgumentParser()
a.add_argument("raw", type=Path)
a.add_argument("--only", nargs="*")
a = a.parse_args()
cuts = json.loads((a.raw / "cuts.json").read_text())
TO.mkdir(parents=True, exist_ok=True)
held = re.search(r"CLIPS = (\{.*\}) as const", MANIFEST.read_text(), re.S) if MANIFEST.exists() else None
listed = json.loads(held.group(1)) if held else {}


def run(*args):
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *map(str, args)], check=True)


def keep(file, name):
    """Files it under its hash, in place of the last one."""
    to = TO / f"{name}-{hashlib.sha256(file.read_bytes()).hexdigest()[:10]}{file.suffix}"
    for old in TO.glob(f"{name}-??????????{file.suffix}"):
        old.unlink()
    to.write_bytes(file.read_bytes())
    print(f"  {to.name}  {to.stat().st_size / 1024:.0f} KB")
    return f"/ui/clips/{to.name}"


for name, cut in cuts.items():
    if a.only and name not in a.only:
        continue
    raw = next(a.raw.glob(f"{name}.mkv"))
    long, width = cut["for"], cut.get("width", 1600)
    with tempfile.TemporaryDirectory() as box:
        box = Path(box)
        # It starts MELT into the cut and ends by fading into those first moments: no jump at the seam.
        look = f"fps={FPS},scale={width}:-2:flags=lanczos,format=yuv444p"
        run("-ss", cut["from"], "-t", long + MELT, "-i", raw, "-filter_complex",
            f"[0:v]{look},split[a][b];[a]trim={MELT}:{long + MELT},setpts=PTS-STARTPTS[body];[b]trim=0:{MELT},setpts=PTS-STARTPTS[head];[body][head]xfade=transition=fade:duration={MELT}:offset={long - MELT}",
            "-an", "-c:v", "ffv1", box / "loop.mkv")
        run("-i", box / "loop.mkv", "-frames:v", 1, box / "still.png")
        Image.open(box / "still.png").convert("RGB").save(box / "still.webp", quality=90, method=6)
        run("-i", box / "loop.mkv", "-pix_fmt", "yuv420p", "-c:v", "libsvtav1", "-preset", 4, "-crf", cut.get("av1", 30), "-svtav1-params", "tune=0:enable-overlays=1:scd=0", "-movflags", "+faststart", box / "film.webm")
        run("-i", box / "loop.mkv", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryslow", "-crf", cut.get("h264", 22), "-profile:v", "high", "-movflags", "+faststart", box / "film.mp4")
        print(name)
        listed[name] = {"still": keep(box / "still.webp", name), "webm": keep(box / "film.webm", name), "mp4": keep(box / "film.mp4", name)}
MANIFEST.write_text(f"/** The front page's clips of the game: written by scripts/clips/publish.py. */\nexport const CLIPS = {json.dumps(dict(sorted(listed.items())), indent=2)} as const;\n\nexport type ClipName = keyof typeof CLIPS;\n")
print(f"{sum(f.stat().st_size for f in TO.iterdir()) / 1048576:.1f} MB in all")
