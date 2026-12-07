"""
test_web.py -- end-to-end test of the LL Annotator web page in a real Chromium

    pip install playwright pillow openpyxl
    playwright install chromium        (or set CHROME below to an installed Chrome)

Run it from VS Code (Run button). It serves the folder above this one on localhost, creates
throw-away photo folders inside the browser's private storage (your files are never touched),
makes "Open photo folder" return them, and then drives the real interface with mouse and keyboard.
Prints PASS / FAIL per check.
"""
import io
import json
import os
import random
import threading
import functools
import http.server
import time

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

# ---------------- configuration ----------------
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.normpath(os.path.join(HERE, ".."))
CHROME = "/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None   # None = Playwright's own Chromium
HEADLESS = True
PERF_PHOTOS = 2000          # size of the speed test (photos)
PERF_SIGNS = 10000          # and signs
SCREENSHOT_DIR = os.path.join(HERE, "test_screens")
# ------------------------------------------------

RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond)))
    print(("PASS  " if cond else "FAIL  ") + name + ((" -- " + str(detail)) if (detail != "" and not cond) else ""), flush=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def jpeg(i, lat=None, lon=None, w=640, h=480):
    """a small test photo with a few coloured 'signs' and optional GPS"""
    rnd = random.Random(i)
    im = Image.new("RGB", (w, h), (rnd.randint(60, 200), rnd.randint(60, 200), rnd.randint(60, 200)))
    d = ImageDraw.Draw(im)
    for _ in range(3):
        x, y = rnd.randint(0, w - 120), rnd.randint(0, h - 60)
        d.rectangle([x, y, x + 110, y + 50], fill=(240, 240, 230)); d.text((x + 8, y + 18), "SIGN %d" % i, fill=(20, 20, 20))
    ex = Image.Exif()
    if lat is not None:
        def dms(v):
            v = abs(v); dd = int(v); mm = int((v - dd) * 60); ss = round(((v - dd) * 60 - mm) * 60 * 100)
            return ((dd, 1), (mm, 1), (ss, 100))
        from PIL import TiffImagePlugin as T
        r = lambda t: tuple(T.IFDRational(a, b) for a, b in t)
        ex[0x8825] = {1: "N" if lat >= 0 else "S", 2: r(dms(lat)), 3: "E" if lon >= 0 else "W", 4: r(dms(lon))}
        ex[0x9003] = "2026:05:%02d 10:%02d:00" % (1 + i % 27, i % 60)
    b = io.BytesIO(); im.save(b, "JPEG", quality=70, exif=ex); return b.getvalue()


INIT_JS = """
window.__pick = 'proj'; window.__perm = 'granted';
window.showDirectoryPicker = async () => { let d = await navigator.storage.getDirectory(); for (const p of window.__pick.split('/')) d = await d.getDirectoryHandle(p, {create:true}); return d; };
FileSystemDirectoryHandle.prototype.requestPermission = async () => (window.__perm = 'granted');
FileSystemDirectoryHandle.prototype.queryPermission = async () => window.__perm;
"""
FILL_JS = """async ([name, files]) => {
  const root = await navigator.storage.getDirectory();
  try { await root.removeEntry(name, {recursive:true}); } catch(e) {}
  const proj = await root.getDirectoryHandle(name, {create:true});
  for (const [path, b64] of files) {
    const parts = path.split('/'); let d = proj;
    for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, {create:true});
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const w = await (await d.getFileHandle(parts[parts.length-1], {create:true})).createWritable(); await w.write(bin); await w.close();
  }
  return true;
}"""
READ_JS = """async (name) => { const r = await navigator.storage.getDirectory(), p = await r.getDirectoryHandle(name);
  try { return JSON.parse(await (await (await p.getFileHandle('ll_project.json')).getFile()).text()); } catch (e) { return null; } }"""


def b64(data):
    import base64
    return base64.b64encode(data).decode()


class App:
    def __init__(self, browser, base, ctx=None):
        self.ctx = ctx or browser.new_context(viewport={"width": 1400, "height": 860}, accept_downloads=True)
        if not ctx:
            self.ctx.add_init_script(INIT_JS)
        self.page = self.ctx.new_page(); self.errors = []; self.dialogs = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("console", lambda m: self.errors.append(m.text) if m.type == "error" else None)
        self.page.on("dialog", lambda d: (self.dialogs.append(d.message), d.accept()))
        self.page.goto(base + "/index.html")
        self.ev = self.page.evaluate

    def fill(self, name, files):
        for i in range(0, len(files), 200):     # in chunks (large folders)
            chunk = files[i:i + 200]
            if i == 0:
                self.ev(FILL_JS, [name, [[p, b64(d)] for p, d in chunk]])
            else:
                self.ev("""async ([name, files]) => { const root = await navigator.storage.getDirectory(), proj = await root.getDirectoryHandle(name);
                  for (const [path, b64] of files) { const parts = path.split('/'); let d = proj;
                    for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, {create:true});
                    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
                    const w = await (await d.getFileHandle(parts[parts.length-1], {create:true})).createWritable(); await w.write(bin); await w.close(); } }""",
                        [name, [[p, b64(d)] for p, d in chunk]])

    def open(self, name="proj", starter=None, annotator="Tester", button="#l-open"):
        self.ev("n => { window.__pick = n; if (window.LL) LL.ready = false; }", name)
        self.page.click(button)
        if starter is not False:
            try:
                self.page.wait_for_selector("#dlg-starter[open]", timeout=4000)
                if starter:
                    self.page.check(f"#dlg-starter input[value={starter}]")
                self.page.click("#starter-ok")
            except Exception:
                pass
        if self.ev("document.querySelector('#dlg-dirs').open"):
            self.page.click("#dirs-ok")
        self.page.wait_for_function("window.LL && LL.ready === true", timeout=60000)
        self.page.wait_for_timeout(200)
        if annotator:
            try:
                self.page.wait_for_selector("#dlg-name[open]", timeout=2500); self.page.fill("#annotator-input", annotator); self.page.click("#annotator-save")
            except Exception:
                pass
        self.page.wait_for_function("LL.FILES.length > 0 && LL.natW > 0", timeout=60000)
        self.page.wait_for_timeout(150)

    def vp(self):
        return self.ev("(()=>{const r=document.querySelector('#viewport').getBoundingClientRect();const v=LL.view;return {l:r.left,t:r.top,k:v.k,tx:v.tx,ty:v.ty}})()")

    def scr(self, x, y):
        v = self.vp(); return v["l"] + v["tx"] + x * v["k"], v["t"] + v["ty"] + y * v["k"]

    def drag(self, p0, p1, steps=6):
        x0, y0 = self.scr(*p0); x1, y1 = self.scr(*p1)
        self.page.mouse.move(x0, y0); self.page.mouse.down(); self.page.mouse.move(x1, y1, steps=steps); self.page.mouse.up(); self.page.wait_for_timeout(120)

    def draw_sign(self, a, b):
        self.page.keyboard.press("s"); self.drag(a, b)

    def key(self, k, wait=120):
        self.page.keyboard.press(k); self.page.wait_for_timeout(wait)

    def wait_saved(self):
        self.ev("LL.saveNow()"); self.page.wait_for_timeout(400)

    def shot(self, name):
        os.makedirs(SCREENSHOT_DIR, exist_ok=True); self.page.screenshot(path=os.path.join(SCREENSHOT_DIR, name + ".png"))


def main():
    handler = functools.partial(Quiet, directory=APP_DIR)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    flat = [("IMG_%04d.jpg" % i, jpeg(i, 41.69 + i * 0.0007 * (-1) ** i, 44.80 + i * 0.0004)) for i in range(8)]
    nested = [("Tbilisi/Route 1/T_%03d.jpg" % i, jpeg(100 + i, 41.7 + i * 0.001, 44.8)) for i in range(4)] + \
             [("Tbilisi/Route 2/T_%03d.jpg" % i, jpeg(200 + i, 41.71, 44.81 + i * 0.001)) for i in range(3)] + \
             [("Kutaisi/K_%03d.jpg" % i, jpeg(300 + i, 42.27, 42.70 + i * 0.001)) for i in range(3)] + \
             [("top_level.jpg", jpeg(400))]

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=HEADLESS, executable_path=CHROME) if CHROME else pw.chromium.launch(headless=HEADLESS)

        # ── 1. flat folder, new project, keyboard flow ──
        app = App(browser, base); app.fill("proj", flat)
        app.shot("01_landing")
        check("landing explains that photos stay on the computer", "stay on your computer" in app.ev("document.querySelector('#landing').innerText"))
        app.open("proj", starter="georgia")
        app.shot("02_opened")
        check("flat folder: all 8 photos listed", app.ev("LL.FILES.length") == 8, app.ev("LL.FILES.length"))
        check("new project gets a project id and the chosen starter", bool(app.ev("LL.S.projectId")) and app.ev("LL.S.starter") == "georgia")
        check("georgia starter gives 7 quick pairs", len(app.ev("LL.S.config.pairs")) == 7)
        check("actor annotation is off in a new project", app.ev("LL.S.config.actorsEnabled") is False)
        check("new project starts with Directedness only (plus languages / scripts)", app.ev("LL.S.config.taxonomies.map(t => t.key)") == ["directedness"], app.ev("LL.S.config.taxonomies.map(t => t.key)"))
        app.page.wait_for_function("document.querySelector('#bgtask').textContent === ''", timeout=30000)
        check("GPS read in the background, list ordered by location", all(app.ev("LL.FILES.map(f => (LL.META[f.path]||{}).exif && LL.META[f.path].exif.lat != null)")))
        check("XLSX library not loaded at start", app.ev("typeof XLSX") == "undefined")
        check("HEIC library not loaded at start", app.ev("typeof heic2any") == "undefined")

        first = app.ev("LL.curPath")
        app.draw_sign((50, 50), (250, 150))
        check("S + drag draws a sign box", len(app.ev("LL.S.appearances")) == 1)
        app.key("1")
        check("key 1 adds the first quick pair", app.ev("Object.values(LL.S.signs)[0].pairs.map(p => p.language)") == ["Georgian"])
        app.key("l")
        check("L opens a new language field with the cursor in it", app.ev("document.activeElement && document.activeElement.classList.contains('pair-lang')"))
        app.page.keyboard.type("Russian"); app.key("Enter")
        check("Enter in the language field moves to the script field", app.ev("document.activeElement && document.activeElement.classList.contains('pair-script')"))
        app.page.keyboard.type("Cyrillic"); app.key("Enter")
        check("…and Enter there gives the keyboard back to the photo", app.ev("document.activeElement === document.body"))
        # spelling of languages
        app.key("l"); app.page.keyboard.type("georgian"); app.key("Escape"); app.page.wait_for_timeout(200)
        check("a known language typed in small letters gets the list's spelling", app.ev("Object.values(LL.S.signs)[0].pairs[2].language") == "Georgian", app.ev("Object.values(LL.S.signs)[0].pairs.map(p=>p.language)"))
        app.ev("() => { const s = Object.values(LL.S.signs)[0]; s.pairs.splice(2, 1); commit(); }")
        app.key("l"); app.page.keyboard.type("Gerogian"); app.key("Escape"); app.page.wait_for_timeout(250)
        check("an unknown language shows a warning with the likely spelling", app.ev("!!document.querySelector('#right .langwarn') && document.querySelector('#right .langwarn').textContent.includes('Use “Georgian”')"))
        app.page.click("#right .langwarn button:has-text('Use')"); app.page.wait_for_timeout(200)
        check("…and the button corrects it", app.ev("Object.values(LL.S.signs)[0].pairs[2].language") == "Georgian" and app.ev("!document.querySelector('#right .langwarn')"))
        app.ev("() => { const s = Object.values(LL.S.signs)[0]; s.pairs.splice(2, 1); commit(); }")
        app.key("l"); app.page.keyboard.type("Laz"); app.key("Escape"); app.page.wait_for_timeout(250)
        app.page.click("#right .langwarn button:has-text('Keep')"); app.page.wait_for_timeout(200)
        check("Keep adds a new language to the list and the warning goes", "Laz" in app.ev("LL.S.config.languages") and app.ev("!document.querySelector('#right .langwarn')"))
        app.ev("() => { const s = Object.values(LL.S.signs)[0]; s.pairs.splice(2, 1); commit(); }")
        check("typed language and script stored", app.ev("Object.values(LL.S.signs)[0].pairs.map(p => p.language + '/' + p.script)") == ["Georgian/Georgian", "Russian/Cyrillic"])
        check("linguality is automatic (bilingual)", app.ev("LL.lingOf(Object.keys(LL.S.signs)[0])") == "bilingual")
        # label via search
        app.page.click("#right .chip:has-text('bottom-up')"); app.page.wait_for_timeout(150)
        sid1 = app.ev("Object.keys(LL.S.signs)[0]")
        check("clicking a label chip stores it", "bottom-up" in json.dumps(app.ev("LL.S.signs[%s].labels" % json.dumps(sid1))))
        # second sign: "copy from the sign before" is gone
        app.draw_sign((300, 200), (500, 300))
        app.key("c")
        s2 = app.ev("LL.S.signs[Object.keys(LL.S.signs)[1]]")
        check("C no longer copies anything", s2["pairs"] == [] and not s2["labels"], s2)
        check("no 'Copy from' button", app.ev("![...document.querySelectorAll('#right button')].some(b => b.textContent.includes('Copy from'))"))
        app.key("1")
        app.draw_sign((60, 300), (200, 380))
        check("no 'find a label' bar in the panel", app.ev("!document.querySelector('#label-search')"))
        # long lists (more than 10 options) get their own filter bar and a scrolling box
        app.ev("() => { LL.S.config.taxonomies.push(JSON.parse(JSON.stringify(LL_PRESETS.library.find(t => t.key === 'concept')))); configChanged(); }")
        app.page.wait_for_timeout(200)
        check("short list (Directedness) has no filter bar", not app.ev("!!document.querySelector('#right .tax-filter[data-tax=directedness]')"))
        check("long list (Concept) has a filter bar", app.ev("!!document.querySelector('#right .tax-filter[data-tax=concept]')"))
        app.page.click("#right details.tax:has(.tax-filter[data-tax=concept]) > summary")
        check("…and its options sit in a scrolling box", app.ev("(() => { const b = document.querySelector('#right .taxlist'); return b && getComputedStyle(b).overflowY === 'auto' && getComputedStyle(b).maxHeight !== 'none'; })()"))
        app.shot("03b_concept_list")
        app.page.click("#right .tax-filter[data-tax=concept]"); app.page.keyboard.type("pharm"); app.page.wait_for_timeout(150)
        check("typing filters the options and keeps the cursor in the bar", app.ev("document.activeElement && document.activeElement.dataset.tax === 'concept'") and app.ev("[...document.querySelectorAll('#right .taxlist .chip')].every(c => c.textContent.toLowerCase().includes('pharm'))"))
        app.key("Enter", 200)
        s3 = app.ev("LL.S.signs[Object.keys(LL.S.signs)[2]]")
        check("Enter picks the first match", "pharmacy" in json.dumps(s3["labels"]), s3["labels"])
        check("folded list shows what is chosen", "pharmacy" in app.ev("document.querySelector('#right details.tax:has(.tax-filter[data-tax=concept]) > summary').textContent"))
        app.shot("03_sign_panel")
        # done flow: sign 3 has no language -> first Enter warns, second marks done
        app.key("Escape")
        app.key("Enter")
        check("Enter with a sign lacking a language only warns (no popup)", app.ev("LL.status(%s)" % json.dumps(first)) == "progress" and not app.dialogs, app.dialogs)
        app.key("Enter", 400)
        check("second Enter marks done and opens the next photo", app.ev("LL.status(%s)" % json.dumps(first)) == "done" and app.ev("LL.curPath") != first)
        # Enter on a finished photo does not reopen it; the Reopen button does
        nxt = app.ev("LL.curPath")
        app.ev("i => document.querySelectorAll('#plist .prow')[i].click()", app.ev("LL.FILES.findIndex(f => f.path === %s)" % json.dumps(first))); app.page.wait_for_timeout(400)
        app.key("Enter", 300)
        check("Enter on a finished photo keeps it finished", app.ev("LL.status(%s)" % json.dumps(first)) == "done")
        app.page.click("#b-reopen"); app.page.wait_for_timeout(200)
        check("the Reopen button makes it unfinished", app.ev("LL.status(%s)" % json.dumps(first)) == "progress")
        check("…and gives the keyboard back to the photo", app.ev("document.activeElement === document.body"))
        app.key("Enter", 200); app.key("Enter", 400)
        check("Enter finishes it again", app.ev("LL.status(%s)" % json.dumps(first)) == "done")
        app.ev("i => document.querySelectorAll('#plist .prow')[i].click()", app.ev("LL.FILES.findIndex(f => f.path === %s)" % json.dumps(nxt))); app.page.wait_for_timeout(400)
        # exclude + undo
        p2 = app.ev("LL.curPath")
        app.key("x", 300)
        check("X excludes the photo without a popup", app.ev("LL.status(%s)" % json.dumps(p2)) == "excluded" and not app.dialogs)
        app.page.keyboard.press("Control+z"); app.page.wait_for_timeout(300)
        check("Ctrl+Z brings the excluded photo back", app.ev("LL.status(%s)" % json.dumps(p2)) == "todo")
        # arrows follow the filtered list: with "Not finished" on, the done photo is skipped
        fi = app.ev("LL.FILES.findIndex(f => f.path === %s)" % json.dumps(first))
        start, key, want = (fi - 1, "ArrowRight", fi + 1) if fi > 0 else (fi + 2, "ArrowLeft", fi + 1)
        app.ev("i => document.querySelectorAll('#plist .prow')[i].click()", start); app.page.wait_for_timeout(400)
        app.page.click("#filters [data-f=open]")
        check("after clicking a filter, the keyboard goes back to the photo", app.ev("document.activeElement === document.body"))
        app.key(key, 500)
        check("with the Not finished filter, arrow keys skip photos that are done", app.ev("LL.cur") == want, (start, key, want, app.ev("LL.cur")))
        check("Not finished counts to do and in progress together", app.ev("document.querySelector('#filters [data-f=open]').textContent") == "Not finished %d" % app.ev("LL.FILES.filter(f => ['todo','progress'].includes(LL.status(f.path))).length"))
        app.page.click("#filters [data-f=all]")
        # the search box: a hint, and Esc gives the keyboard back
        app.page.click("#psearch")
        check("the search box explains that shortcuts are off while typing", app.ev("getComputedStyle(document.querySelector('#psearch-hint')).display") != "none")
        app.key("Escape", 100)
        check("Esc leaves the search box", app.ev("document.activeElement === document.body") and app.ev("getComputedStyle(document.querySelector('#psearch-hint')).display") == "none")
        # how linguality is counted (Settings)
        lsid = app.ev("Object.keys(LL.S.signs)[0]")
        app.ev("sid => { LL.S.signs[sid].pairs = [{language:'Kyrgyz-Russian',script:'Cyrillic'},{language:'International',script:'Latin',proper_name:true},{language:'Und',script:''}]; commit(); }", lsid)
        ling = lambda: app.ev("sid => LL.lingOf(sid)", lsid)
        check("default: blended tag = two languages, International counts, Und does not", ling() == "trilingual", ling())
        app.page.click("#b-settings"); app.page.click("#dlg-settings .tabs button:has-text('Languages')")
        app.page.click("#ling-intl"); app.page.wait_for_timeout(100)
        check("International can be left out", ling() == "bilingual", ling())
        app.page.click("#ling-und"); app.page.wait_for_timeout(100)
        check("Und can be counted", ling() == "trilingual", ling())
        app.page.click("#ling-one"); app.page.wait_for_timeout(100)
        check("a blended tag can count as one language", ling() == "bilingual" and app.ev("LL.S.config.linguality") == {"und": True, "intl": False, "blend": "one"}, app.ev("LL.S.config.linguality"))
        check("the setting does not change the Config ID", app.ev("fmtId(configId(LL.S.config))") == app.ev("(() => { const c = JSON.parse(JSON.stringify(LL.S.config)); delete c.linguality; return fmtId(configId(c)); })()"))
        app.page.click("#ling-split"); app.page.click("#ling-intl"); app.page.click("#ling-und"); app.page.wait_for_timeout(100)
        check("…and back to the standard way", ling() == "trilingual" and app.ev("LL.S.config.linguality") == {"und": False, "intl": True, "blend": "split"})
        app.ev("document.querySelector('#dlg-settings').close()")
        check("Excel puts the script in brackets", app.ev("pairTxt({language:'Russian-Kyrgyz', script:'Cyrillic'})") == "Russian-Kyrgyz (Cyrillic)")
        # E: next sign to fix
        app.key("e", 400)
        check("E jumps to the sign that still needs a language", app.ev("LL.curPath") == first and app.ev("LL.SEL.length") == 1)
        # multi-select labelling
        app.key("Escape")
        ids = app.ev("LL.S.appearances.filter(a => a.photo === %s).map(a => a.id)" % json.dumps(first))
        app.ev("ids => { SEL = ids.map(id => ({id})); refresh(); }", ids[:2])
        app.page.click("#right .chip:has-text('top-down')")
        app.page.wait_for_timeout(150)
        both = app.ev("ids => ids.map(id => JSON.stringify(LL.S.signs[LL.S.appearances.find(a => a.id === id).signId].labels))", ids[:2])
        check("a label clicked with two signs selected goes to both", all("top-down" in b for b in both), both)
        app.shot("04_multi")
        # saving into the folder
        app.wait_saved()
        saved = app.ev(READ_JS, "proj")
        check("ll_project.json written into the folder", saved and len(saved["appearances"]) == 3)
        check("…with project id, starter and config id", saved and saved.get("projectId") == app.ev("LL.S.projectId") and saved.get("starter") == "georgia" and saved.get("configId"))
        # export xlsx loads the library on demand
        with app.page.expect_download() as dl:
            app.page.click("#b-xlsx")
        import openpyxl, tempfile
        path = os.path.join(tempfile.mkdtemp(), "export.xlsx"); dl.value.save_as(path)
        wb = openpyxl.load_workbook(path)
        check("Export XLSX works (library loaded on demand)", "Signs" in wb.sheetnames and wb["Signs"].max_row == 4, wb.sheetnames)
        check("no script errors so far", not app.errors, app.errors[:5])
        pid = app.ev("LL.S.projectId")

        # ── 2. reload: same folder continues, no starter dialog ──
        app.page.reload(); app.dialogs.clear()
        check("start screen offers to reopen the last folder", app.ev("getComputedStyle(document.querySelector('#l-reopen')).display") != "none")
        app.open("proj", starter=False, button="#l-open")
        check("reopening continues the same project", app.ev("LL.S.projectId") == pid and len(app.ev("LL.S.appearances")) == 3)
        check("no browser/file conflict question when nothing changed", not app.dialogs, app.dialogs)

        # ── 3. a different folder with the same name must not pick up this project ──
        other = [("X_%02d.jpg" % i, jpeg(900 + i)) for i in range(5)]
        app.fill("proj", other)          # same folder name "proj", different photos, no ll_project.json
        app.page.reload()
        app.open("proj", starter="blank")
        check("same folder name, other photos: starts a NEW project", app.ev("LL.S.projectId") != pid and len(app.ev("LL.S.appearances")) == 0)
        check("blank starter has no quick pairs", app.ev("LL.S.config.pairs.length") == 0)
        app.ctx.close()

        # ── 4. nested folders + folder chooser ──
        app = App(browser, base); app.fill("nest", nested)
        app.ev("window.__pick = 'nest'"); app.page.click("#l-open")
        app.page.wait_for_selector("#dlg-starter[open]"); app.page.click("#starter-ok")
        app.page.wait_for_selector("#dlg-dirs[open]")
        txt = app.ev("document.querySelector('#dlg-dirs').innerText")
        check("folder chooser lists every sub-folder", all(x in txt for x in ["Tbilisi", "Route 1", "Route 2", "Kutaisi"]), txt)
        check("photos in the top folder get a readable name", "(photos in the top folder)" in txt, txt)
        app.shot("05_folders")
        app.page.click("#dirs-ok")
        app.page.wait_for_function("window.LL && LL.ready === true", timeout=60000)
        try:
            app.page.wait_for_selector("#dlg-name[open]", timeout=3000); app.page.fill("#annotator-input", "T2"); app.page.click("#annotator-save")
        except Exception:
            pass
        check("nested: all 11 photos found", app.ev("LL.FILES.length") == 11, app.ev("LL.FILES.map(f=>f.path)"))
        app.ctx.close()

        # ── 5. read-only mode (Firefox / Safari path) ──
        app = App(browser, base)
        app.ev("""async (files) => {
          const list = files.map(([path, b64]) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const f = new File([bin], path.split('/').pop(), {type: 'image/jpeg'}); Object.defineProperty(f, 'webkitRelativePath', {value: path}); return f; });
          window.__files = list; }""", [["Field photos/" + p, b64(d)] for p, d in nested])
        app.ev("void LL.adoptFileList(window.__files)")
        app.page.wait_for_selector("#dlg-starter[open]"); app.page.click("#starter-ok")
        app.page.wait_for_selector("#dlg-dirs[open]"); app.page.click("#dirs-ok")
        app.page.wait_for_function("window.LL && LL.ready === true", timeout=60000)
        try:
            app.page.wait_for_selector("#dlg-name[open]", timeout=3000); app.page.fill("#annotator-input", "FF"); app.page.click("#annotator-save")
        except Exception:
            pass
        app.page.wait_for_function("LL.natW > 0")
        check("read-only mode: photos found", app.ev("LL.FILES.length") == 11)
        check("read-only mode: 'Save project file' button visible", app.ev("!document.querySelector('#b-savefile').hidden"))
        app.draw_sign((40, 40), (200, 120)); app.wait_saved()
        check("read-only mode: work kept in the browser", "browser" in app.ev("document.querySelector('#saved').textContent"))
        with app.page.expect_download() as dl:
            app.page.click("#b-savefile")
        pj = json.load(open(dl.value.path()))
        check("read-only mode: downloads a complete ll_project.json", pj["projectId"] == app.ev("LL.S.projectId") and len(pj["appearances"]) == 1)
        app.shot("06_readonly")
        # reopen with the downloaded file in the folder
        app.page.reload()
        app.ev("""async ([files, pj]) => {
          const list = files.map(([path, b64]) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const f = new File([bin], path.split('/').pop(), {type: 'image/jpeg'}); Object.defineProperty(f, 'webkitRelativePath', {value: path}); return f; });
          const p = new File([pj], 'll_project.json'); Object.defineProperty(p, 'webkitRelativePath', {value: 'Field photos/ll_project.json'}); list.push(p);
          window.__files = list; }""", [[["Field photos/" + p, b64(d)] for p, d in nested], json.dumps(pj)])
        app.ev("void LL.adoptFileList(window.__files)")
        app.page.wait_for_function("window.LL && LL.ready === true", timeout=60000)
        check("read-only mode: reopening with the file continues the project", app.ev("LL.S.appearances.length") == 1 and app.ev("LL.S.projectId") == pj["projectId"])
        check("no script errors in read-only mode", not app.errors, app.errors[:5])
        app.ctx.close()

        # ── 6. speed with a large project ──
        app = App(browser, base)
        tiny = jpeg(7, 41.7, 44.8, 320, 240)
        files = [("Big/F%02d/P_%05d.jpg" % (i // 200, i), tiny) for i in range(PERF_PHOTOS)]
        t0 = time.time(); app.fill("big", files); print("   (filled %d photos in %.1fs)" % (PERF_PHOTOS, time.time() - t0))
        # a project file with many signs
        app.ev("""([n, m]) => { window.__big = { n, m }; }""", [PERF_PHOTOS, PERF_SIGNS])
        app.ev("""async ([n, m]) => {
          const photos = {}, appearances = [], signs = {}, actors = {};
          for (let i = 0; i < n; i++) photos['Big/F' + String(Math.floor(i / 200)).padStart(2, '0') + '/P_' + String(i).padStart(5, '0') + '.jpg'] = { done: i % 3 === 0, width: 320, height: 240, exif: { lat: 41.7 + (i % 50) * 0.001, lon: 44.8 + Math.floor(i / 50) * 0.001, takenAt: null } };
          const paths = Object.keys(photos);
          for (let k = 1; k <= m; k++) { const sid = 's' + k, aid = 'a' + k; signs[sid] = { actorId: aid, primaryAppearanceId: 'p' + k, pairs: [{ language: 'Georgian', script: 'Georgian', proper_name: false }], labels: { directedness: ['bottom-up'] }, annotator: 'X' };
            actors[aid] = { labels: {} }; appearances.push({ id: 'p' + k, photo: paths[k % n], signId: sid, box: { cx: 100, cy: 80, w: 60, h: 30, angle: 0 } }); }
          const o = { schemaVersion: 1, projectId: 'perf-test', starter: 'georgia', imageDirs: ['*'], annotator: 'X', config: null, photos, appearances, blurs: [], signs, actors, counters: { s: m, a: m, p: m, k: 0 }, savedAt: '2026-01-01T00:00:00Z' };
          const root = await navigator.storage.getDirectory(), d = await root.getDirectoryHandle('big');
          const w = await (await d.getFileHandle('ll_project.json', { create: true })).createWritable(); await w.write(JSON.stringify(o)); await w.close(); }""", [PERF_PHOTOS, PERF_SIGNS])
        t0 = time.time(); app.open("big", starter=False); t_open = time.time() - t0
        check("2,000 photos / 10,000 signs: opens in under 15 s (%.1f s)" % t_open, t_open < 15)
        ms = app.ev("""() => { const t0 = performance.now(); const a = LL.S.appearances.find(x => x.photo === LL.curPath) || LL.S.appearances[0];
          for (let i = 0; i < 10; i++) { LL.S.signs[a.signId].pairs.push({language: 'English', script: 'Latin', proper_name: false}); LL.commit(); }
          return (performance.now() - t0) / 10; }""")
        check("one edit (commit + redraw) takes under 150 ms (%.0f ms)" % ms, ms < 150)
        t0 = time.time(); app.key("ArrowRight", 0); app.page.wait_for_function("LL.natW > 0 && !loading"); t_nav = time.time() - t0
        check("next photo opens in under 1 s (%.2f s)" % t_nav, t_nav < 1)
        app.ev("LL.saveNow()"); t0 = time.time(); app.page.wait_for_function("document.querySelector('#saved').className === 'st-ok'", timeout=30000)
        check("saving the big project works (%.1f s)" % (time.time() - t0), True)
        with app.page.expect_download(timeout=60000) as dl:
            t0 = time.time(); app.page.click("#b-xlsx")
        t_x = time.time() - t0
        check("XLSX export of the big project in under 20 s (%.1f s)" % t_x, t_x < 20)
        app.shot("07_big")
        check("no script errors in the big project", not app.errors, app.errors[:5])
        app.ctx.close()
        browser.close()
    srv.shutdown()
    bad = [n for n, ok in RESULTS if not ok]
    print("\n%d/%d checks passed" % (len(RESULTS) - len(bad), len(RESULTS)))
    if bad:
        print("FAILED:\n  " + "\n  ".join(bad))


if __name__ == "__main__":
    main()
