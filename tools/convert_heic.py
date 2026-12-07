#!/usr/bin/env python3
"""
convert_heic.py -- turn iPhone .heic / .heif photos into .jpg files, keeping the GPS position and the date.

The annotator can show HEIC photos itself (converted in the browser), but that is slower the first time.
For large collections it is faster to convert them once before giving the photos to the annotators.

    pip install pillow pillow-heif            # once
    python3 convert_heic.py path/to/photos                 # converts every .heic/.heif in that folder (and sub-folders)
    python3 convert_heic.py path/to/photos --out path/to/jpgs   # writes the JPGs somewhere else
    python3 convert_heic.py path/to/photos --delete-heic        # removes each original after a successful conversion

Each IMG_1234.heic becomes IMG_1234.jpg next to it (existing .jpg files are never overwritten).
The picture is saved upright (the camera rotation is applied), so the position of a box drawn on it is the same everywhere.

macOS alternative without Python packages (Terminal, inside the photo folder):
    for f in *.heic *.HEIC; do [ -f "$f" ] && sips -s format jpeg -s formatOptions 92 "$f" --out "${f%.*}.jpg"; done
"""
import argparse

# ---------------- configuration (used when you press Run in VS Code without arguments) ----------------
FOLDER = ""            # e.g. "/Users/me/Documents/Georgia LL 2026"
OUT = None             # None = JPGs next to the originals
DELETE_HEIC = False
QUALITY = 92
# --------------------------------------------------------------------------------------------------------
import os
import sys

try:
    from PIL import Image, ImageOps
    import pillow_heif
except ImportError:
    sys.exit("Please install the helpers first:   pip install pillow pillow-heif")

pillow_heif.register_heif_opener()
EXTS = (".heic", ".heif")


def convert(src, dst, quality=92):
    """returns True if a file was written"""
    if os.path.exists(dst):
        return False
    with Image.open(src) as im:
        exif = im.getexif()
        im = ImageOps.exif_transpose(im)               # apply the rotation once ...
        if 0x0112 in exif:
            exif[0x0112] = 1                           # ... and do not let a viewer rotate it a second time
        os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        im.convert("RGB").save(dst, "JPEG", quality=quality, exif=exif.tobytes())
    return True


def main(argv=None):
    ap = argparse.ArgumentParser(description="Convert HEIC/HEIF photos to JPG (keeps GPS and date).")
    ap.add_argument("folder")
    ap.add_argument("--out", help="write the JPGs into this folder (same sub-folder layout) instead of next to the originals")
    ap.add_argument("--delete-heic", action="store_true", help="delete each original after it was converted")
    ap.add_argument("--quality", type=int, default=92)
    a = ap.parse_args(argv)
    done = skipped = failed = 0
    for root, _, files in os.walk(a.folder):
        for f in sorted(files):
            if not f.lower().endswith(EXTS) or f.startswith("."):
                continue
            src = os.path.join(root, f)
            rel = os.path.relpath(src, a.folder)
            dst = os.path.join(a.out or a.folder, os.path.splitext(rel)[0] + ".jpg")
            try:
                if convert(src, dst, a.quality):
                    done += 1; print("converted  " + rel)
                    if a.delete_heic: os.remove(src)
                else:
                    skipped += 1; print("exists     " + os.path.relpath(dst, a.out or a.folder) + " (left as it is)")
            except Exception as e:
                failed += 1; print("FAILED     %s: %s" % (rel, e))
    print("\n%d converted, %d already had a JPG, %d failed" % (done, skipped, failed))
    return 1 if failed else 0


if __name__ == "__main__" and len(sys.argv) == 1 and FOLDER:
    sys.argv += [FOLDER, "--quality", str(QUALITY)] + (["--out", OUT] if OUT else []) + (["--delete-heic"] if DELETE_HEIC else [])
if __name__ == "__main__":
    sys.exit(main())
