"""
make_offline.py -- builds ONE self-contained HTML file (no internet, no other files needed)

The normal version (index.html + app.js + app.css + presets.js + vendor/ + fonts/) is what you put on
GitHub Pages. This script packs all of it into a single file you can e-mail to an annotator or put on a
USB stick. Run it from VS Code (Run button) after changing anything.
"""
import base64
import os
import re

# ---------------- configuration ----------------
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.normpath(os.path.join(HERE, ".."))
OUTPUT = os.path.join(HERE, "LL_Annotator_offline.html")
STARTER = None       # e.g. "georgia" = new projects start with that setup preselected; None = ask like the web version
# ------------------------------------------------


def read(*parts):
    with open(os.path.join(APP_DIR, *parts), encoding="utf-8") as f:
        return f.read()


def inline_script(src):
    # a literal "</script" inside inlined code would end the tag early
    return "<script>" + src.replace("</script", "<\\/script") + "</script>"


html = read("index.html")
css = read("app.css")
css = re.sub(r"url\(fonts/([^)]+)\)", lambda m: "url(data:font/woff2;base64,%s)" % base64.b64encode(
    open(os.path.join(APP_DIR, "fonts", m.group(1)), "rb").read()).decode(), css)
html = html.replace('<link rel="stylesheet" href="app.css">', "<style>\n" + css + "\n</style>")

scripts = [read("presets.js"), read("vendor", "exifr.lite.umd.js"), read("vendor", "xlsx.full.min.js"), read("vendor", "heic2any.min.js")]
if STARTER:
    scripts.append("window.LL_STARTER = %r;" % STARTER)
scripts.append(read("app.js"))
html = re.sub(r'<script src="presets.js"></script>\s*<script src="vendor/exifr.lite.umd.js"></script>\s*<script src="app.js"></script>',
              lambda m: "\n".join(inline_script(s) for s in scripts), html)
assert 'src="app.js"' not in html, "index.html changed: update the script tags in make_offline.py"
with open(OUTPUT, "w", encoding="utf-8") as f:
    f.write(html)
print("wrote %s (%.1f MB)" % (OUTPUT, os.path.getsize(OUTPUT) / 1e6))
