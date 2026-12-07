"""
test_saving.py -- tests the saving / continuing safety features of the LL Annotator in a real Chromium

    pip install playwright pillow
    Run from VS Code (Run button). Uses the helpers of test_web.py; your own files are never touched.

Covers: save status and red bar, close-tab warning, no stray ll_project.json, version choice,
automatic backups and restore, wrong folder (sub-folder / parent folder), moved photos (relink),
two tabs on one project, combining projects, import backup, exclusions in exports.
"""
import json
import os
import tempfile
import threading
import functools
import http.server

from playwright.sync_api import sync_playwright
import test_web as T

# ---------------- configuration ----------------
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.normpath(os.path.join(HERE, ".."))
# ------------------------------------------------

check = T.check
LIST_BK = """async (name) => { const r = await navigator.storage.getDirectory(); let d = r; for (const p of name.split('/')) d = await d.getDirectoryHandle(p);
  try { d = await d.getDirectoryHandle('ll_backups'); } catch (e) { return []; } const out = []; for await (const [n] of d.entries()) out.push(n); return out.sort(); }"""
HAS_FILE = """async (name) => { const r = await navigator.storage.getDirectory(); let d = r; for (const p of name.split('/')) d = await d.getDirectoryHandle(p);
  try { await d.getFileHandle('ll_project.json'); return true; } catch (e) { return false; } }"""
WRITE_FILE = """async ([name, txt]) => { const r = await navigator.storage.getDirectory(); let d = r; for (const p of name.split('/')) d = await d.getDirectoryHandle(p);
  const w = await (await d.getFileHandle('ll_project.json', {create:true})).createWritable(); await w.write(txt); await w.close(); }"""
READ = """async (name) => { const r = await navigator.storage.getDirectory(); let d = r; for (const p of name.split('/')) d = await d.getDirectoryHandle(p);
  return JSON.parse(await (await (await d.getFileHandle('ll_project.json')).getFile()).text()); }"""


def open_new(app, name, starter="georgia", annotator="Tester"):
    app.ev("n => { window.__pick = n; if (window.LL) LL.ready = false; }", name)
    app.page.click("#l-open" if app.ev("getComputedStyle(document.querySelector('#landing')).display") != "none" else "#b-open")
    app.page.wait_for_selector("#dlg-starter[open]"); app.page.check(f"#dlg-starter input[value={starter}]"); app.page.click("#starter-ok")
    app.page.wait_for_timeout(300)
    if app.ev("document.querySelector('#dlg-dirs').open"):
        app.page.click("#dirs-ok")
    app.page.wait_for_function("window.LL && LL.ready === true")
    if app.ev("document.querySelector('#dlg-name').open"):
        app.page.fill("#annotator-input", annotator); app.page.click("#annotator-save")
    app.page.wait_for_function("LL.natW > 0")


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(T.Quiet, directory=APP_DIR))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    photos = [("Tbilisi/IMG_%02d.jpg" % i, T.jpeg(i, 41.7 + i * 0.001, 44.8)) for i in range(5)] + \
             [("Kutaisi/K_%02d.jpg" % i, T.jpeg(60 + i, 42.27, 42.7 + i * 0.001)) for i in range(3)]
    with sync_playwright() as pw:
        br = pw.chromium.launch(headless=T.HEADLESS, executable_path=T.CHROME) if T.CHROME else pw.chromium.launch(headless=T.HEADLESS)
        app = T.App(br, base); app.fill("Georgia LL 2026", photos)

        # ── no stray file, save status ──
        open_new(app, "Georgia LL 2026")
        app.page.wait_for_timeout(1800)
        check("no ll_project.json before any work", not app.ev(HAS_FILE, "Georgia LL 2026"))
        check("status says there is nothing to save yet", "Nothing to save" in app.ev("document.querySelector('#saved').textContent"))
        app.draw_sign((40, 40), (200, 150)); app.key("1"); app.page.wait_for_timeout(1800)
        check("ll_project.json appears with the first box", app.ev(HAS_FILE, "Georgia LL 2026"))
        check("green status: all changes saved in the folder", app.ev("document.querySelector('#saved').className") == "st-ok" and "All changes saved" in app.ev("document.querySelector('#saved').textContent"))
        check("first save of the day makes a backup", any("_daily_" in n for n in app.ev(LIST_BK, "Georgia LL 2026")), app.ev(LIST_BK, "Georgia LL 2026"))
        app.shot("s01_saved")

        # ── saving fails: red bar, Download a copy, Allow saving ──
        app.ev("window.__perm = 'prompt'")
        app.draw_sign((250, 60), (400, 160)); app.page.wait_for_timeout(1800)
        check("saving fails visibly: red status", app.ev("document.querySelector('#saved').className") == "st-bad")
        check("…and a red bar with two buttons", app.ev("!document.querySelector('#savebar').hidden && document.querySelector('#savebar').className === 'bar-bad'") and app.ev("!!document.querySelector('#bar-allow') && !!document.querySelector('#bar-copy')"))
        app.shot("s02_red_bar")
        with app.page.expect_download() as dl:
            app.page.click("#bar-copy")
        cp = json.load(open(dl.value.path()))
        check("Download a copy gives the current work", len(cp["appearances"]) == 2)
        app.page.click("#bar-allow"); app.page.wait_for_timeout(800)
        check("Allow saving: saved again, bar gone", app.ev("document.querySelector('#savebar').hidden") and app.ev(READ, "Georgia LL 2026")["appearances"].__len__() == 2)

        # ── close-tab warning ──
        app.draw_sign((60, 300), (180, 380))                               # a change that is not saved yet (saving waits ~1 s)
        check("closing the tab with unsaved changes warns", app.ev("() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"))
        app.wait_saved(); app.page.wait_for_timeout(300)
        check("…but not once everything is saved", not app.ev("() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"))
        app.page.close()

        # ── reopen; file older than browser copy -> version choice ──
        app = T.App(br, base, ctx=app.ctx)
        app.ev("n => { window.__pick = n; }", "Georgia LL 2026"); app.page.click("#l-open")
        app.page.wait_for_timeout(1500)
        if app.ev("document.querySelector('#dlg-ask').open"):
            app.page.click("#ver-a")
        app.page.wait_for_function("window.LL && LL.ready === true"); app.page.wait_for_timeout(1800)
        n_now = app.ev("Object.keys(LL.S.signs).length")
        saved = app.ev(READ, "Georgia LL 2026")
        old = dict(saved); old["appearances"] = saved["appearances"][:1]; sid = saved["appearances"][0]["signId"]
        old["signs"] = {sid: saved["signs"][sid]}; old["savedAt"] = "2020-01-01T00:00:00.000Z"
        app.page.reload()
        app.ev(WRITE_FILE, ["Georgia LL 2026", json.dumps(old)])
        app.ev("n => { window.__pick = n; }", "Georgia LL 2026"); app.page.click("#l-open")
        app.page.wait_for_selector("#dlg-ask[open]")
        txt = app.ev("document.querySelector('#dlg-ask').innerText")
        check("version question shows the facts of both versions", "Version in this browser" in txt and "File in the folder" in txt and ("%d signs" % n_now) in txt and "1 sign" in txt, txt)
        check("…and recommends the one with more work", app.ev("document.querySelector('#ver-a').classList.contains('primary')"))
        app.shot("s03_versions")
        app.page.click("#ver-a"); app.page.wait_for_function("window.LL && LL.ready === true"); app.page.wait_for_timeout(1800)
        check("chosen version continues", app.ev("Object.keys(LL.S.signs).length") == n_now)
        check("the other version is kept as a backup", any("_other-version_1s_" in n for n in app.ev(LIST_BK, "Georgia LL 2026")))
        check("the file in the folder now has the chosen version", len(app.ev(READ, "Georgia LL 2026")["signs"]) == n_now)

        # ── automatic backup every 50 signs + restore ──
        app.ev("""() => { for (let i = 0; i < 50; i++) { const box = { cx: 100 + i, cy: 100, w: 20, h: 10, angle: 0 }; addSign(LL.curPath, box); } LL.commit(); }""")
        app.page.wait_for_timeout(2200)
        bks = app.ev(LIST_BK, "Georgia LL 2026")
        check("50 new signs make an automatic backup", any("_auto_" in n for n in bks), bks)
        app.page.click("#b-settings"); app.page.click("#dlg-settings .tabs button:has-text('Backups')"); app.page.wait_for_timeout(400)
        app.shot("s04_backups")
        rows = app.ev("document.querySelectorAll('#bk-list tr').length - 1")
        check("Settings → Backups lists them with dates and counts", rows >= 3 and "signs" in app.ev("document.querySelector('#bk-list').innerText").lower(), rows)
        target = [n for n in bks if "_daily_" in n][0]
        app.page.click(f"button[data-restore='{target}']"); app.page.click("#restore-ok"); app.page.wait_for_timeout(1800)
        check("restoring a backup brings back that state", app.ev("Object.keys(LL.S.signs).length") == int(target.split("_")[-2][:-1]))
        check("…after saving the current work as a backup", any("_before-restore_" in n for n in app.ev(LIST_BK, "Georgia LL 2026")))

        # ── exclusions survive export / import; import makes a backup ──
        app.ev("() => { const p = LL.FILES[LL.FILES.length - 1].path; excludePhoto(p); LL.commit(); }")
        with app.page.expect_download() as dl:
            app.page.click("#b-json")
        exp = json.load(open(dl.value.path()))
        check("JSON export keeps excluded photos", any(v.get("excluded") for v in exp["photos"].values()))
        f = os.path.join(tempfile.mkdtemp(), "ll_annotations.json"); json.dump(exp, open(f, "w"))
        app.page.set_input_files("#f-import", f); app.page.wait_for_selector("#dlg-ask[open]"); app.page.click("#import-ok"); app.page.wait_for_timeout(1800)
        check("import keeps the exclusions", any(v.get("excluded") for v in app.ev("LL.S.photos").values()))
        check("import made a backup first", any("_before-import_" in n for n in app.ev(LIST_BK, "Georgia LL 2026")))
        pid = app.ev("LL.S.projectId")

        # ── two tabs ──
        tab2 = T.App(br, base, ctx=app.ctx)
        tab2.ev("n => { window.__pick = n; }", "Georgia LL 2026"); tab2.page.click("#l-open")
        tab2.page.wait_for_function("window.LL && LL.ready === true"); tab2.page.wait_for_timeout(400)
        check("second tab on the same project is view-only", tab2.ev("LL.readOnly") and "another tab" in tab2.ev("document.querySelector('#savebar').innerText"))
        n0 = tab2.ev("LL.S.appearances.length")
        tab2.draw_sign((300, 300), (400, 380))
        check("…changes there are undone, not saved", tab2.ev("LL.S.appearances.length") == n0)
        tab2.shot("s05_second_tab")
        app.page.close(); tab2.page.wait_for_selector("#bar-edit", timeout=5000)
        tab2.page.click("#bar-edit"); tab2.page.wait_for_timeout(800)
        check("after the first tab closes, the second can take over", not tab2.ev("LL.readOnly"))
        app = tab2

        # ── wrong folder: a sub-folder of the project ──
        app.page.reload()
        app.ev("n => { window.__pick = n; }", "Georgia LL 2026/Tbilisi"); app.page.click("#l-open")
        app.page.wait_for_selector("#dlg-ask[open]")
        txt = app.ev("document.querySelector('#dlg-ask').innerText")
        check("sub-folder: says it is 'Tbilisi' inside 'Georgia LL 2026'", "“Tbilisi” inside “Georgia LL 2026”" in txt, txt)
        app.shot("s06_subfolder")
        app.page.click("#parent-open"); app.page.wait_for_function("window.LL && LL.ready === true"); app.page.wait_for_timeout(300)
        check("…and opens the right folder with one click", app.ev("LL.FSX.name") == "Georgia LL 2026" and app.ev("LL.S.projectId") == pid)
        check("no stray project file in the sub-folder", not app.ev(HAS_FILE, "Georgia LL 2026/Tbilisi"))

        # ── wrong folder: the folder above ──
        proj = app.ev(READ, "Georgia LL 2026")
        app.fill("Fieldwork", [("Georgia LL 2026/" + p, d) for p, d in photos])
        app.ev(WRITE_FILE, ["Fieldwork/Georgia LL 2026", json.dumps(proj)])
        app.page.reload()
        app.ev("n => { window.__pick = n; }", "Fieldwork"); app.page.click("#l-open")
        app.page.wait_for_selector("#dlg-ask[open]")
        check("parent folder: points to the project inside", "Georgia LL 2026" in app.ev("document.querySelector('#dlg-ask').innerText"))
        app.shot("s07_parent")
        app.page.click("#sub-open-0"); app.page.wait_for_function("window.LL && LL.ready === true"); app.page.wait_for_timeout(300)
        check("…and opens it", app.ev("LL.FSX.name") == "Georgia LL 2026" and len(app.ev("LL.S.appearances")) == len(proj["appearances"]))
        check("no project file created in the folder above", not app.ev(HAS_FILE, "Fieldwork"))

        # ── moved photos: report + relink ──
        moved = [(("Tbilisi_new/" if p.startswith("Tbilisi") else "Kutaisi_new/") + p.split("/")[-1], d) for p, d in photos]
        app.fill("Moved", moved); app.ev(WRITE_FILE, ["Moved", json.dumps(proj)])
        app.page.reload()
        app.ev("n => { window.__pick = n; }", "Moved"); app.page.click("#l-open")
        app.page.wait_for_selector("#dlg-ask[open]")
        txt = app.ev("document.querySelector('#dlg-ask').innerText")
        n_ann = len({a["photo"] for a in proj["appearances"]})
        check("reports annotated photos that were not found", ("%d annotated photo" % n_ann) in txt, txt)
        app.shot("s08_missing")
        app.page.click("#relink-ok"); app.page.wait_for_timeout(1500)
        check("relink by file name: boxes are on the photos again", app.ev("LL.missingPhotos().annotated.length") == 0 and all(a["photo"].startswith(("Tbilisi_new/", "Kutaisi_new/")) for a in app.ev("LL.S.appearances")))
        check("relink made a backup first", any("_before-relink_" in n for n in app.ev(LIST_BK, "Moved")))

        # ── combine projects ──
        app.page.reload()
        app.fill("Team", photos)
        open_new(app, "Team", annotator="Ana")
        files = app.ev("LL.FILES.map(f => f.path)")
        app.ev("p => showPhoto(LL.FILES.findIndex(f => f.path === p))", files[0]); app.page.wait_for_timeout(300)
        app.draw_sign((40, 40), (200, 150)); app.key("1")
        app.ev("p => showPhoto(LL.FILES.findIndex(f => f.path === p))", files[1]); app.page.wait_for_timeout(300)
        app.draw_sign((40, 40), (200, 150)); app.key("1"); app.wait_saved()
        ana = app.ev(READ, "Team")
        ben = json.loads(json.dumps(ana)); ben["annotator"] = "Ben"
        for sg in ben["signs"].values():
            sg["annotator"] = "Ben"
        ben["appearances"][0]["photo"] = files[0]          # same photo as Ana -> conflict
        ben["appearances"][1]["photo"] = files[2]          # new photo
        ben["photos"] = {files[0]: ana["photos"][files[0]], files[2]: ana["photos"][files[1]]}
        bf = os.path.join(tempfile.mkdtemp(), "ll_project_ben.json"); json.dump(ben, open(bf, "w"))
        app.page.click("#b-settings"); app.page.click("#dlg-settings .tabs button:has-text('Combine')")
        app.page.set_input_files("#f-combine", bf); app.page.wait_for_selector("#cmb-use")
        txt = app.ev("document.querySelector('#cmb-out').innerText")
        check("combine shows a report with the conflict", "1 photo(s) were annotated by more than one person" in txt, txt)
        app.shot("s09_combine")
        app.page.click("#cmb-use"); app.page.wait_for_timeout(1500)
        check("combined project: Ana's 2 signs + Ben's non-conflicting 1", len(app.ev("LL.S.signs")) == 3)
        check("combining made a backup first", any("_before-combine_" in n for n in app.ev(LIST_BK, "Team")))
        # different config -> blocked unless forced
        ben2 = json.loads(json.dumps(ben)); ben2["config"]["pairs"] = ben2["config"]["pairs"][:2]
        bf2 = os.path.join(tempfile.mkdtemp(), "ll_project_ben2.json"); json.dump(ben2, open(bf2, "w"))
        app.page.click("#b-settings"); app.page.click("#dlg-settings .tabs button:has-text('Combine')")
        app.page.set_input_files("#f-combine", bf2); app.page.wait_for_selector("#cmb-use")
        check("different quick-language buttons alone do not block combining (same Config ID)", not app.ev("!!document.querySelector('#cmb-force')"))
        check("no script errors", not app.errors, app.errors[:5])

        # ── read-only (Firefox / Safari) mode: close warning ──
        ctx = br.new_context(); ctx.add_init_script(T.INIT_JS)
        ff = T.App(br, base, ctx=ctx)
        ff.ev("""async (files) => { window.__files = files.map(([path, b64]) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
            const f = new File([bin], path.split('/').pop(), {type: 'image/jpeg'}); Object.defineProperty(f, 'webkitRelativePath', {value: path}); return f; }); }""",
              [["Fotos/" + p, T.b64(d)] for p, d in photos])
        ff.ev("void LL.adoptFileList(window.__files)")
        ff.page.wait_for_selector("#dlg-starter[open]"); ff.page.click("#starter-ok")
        ff.page.wait_for_selector("#dlg-dirs[open]"); ff.page.click("#dirs-ok")
        ff.page.wait_for_function("window.LL && LL.ready === true")
        if ff.ev("document.querySelector('#dlg-name').open"):
            ff.page.fill("#annotator-input", "F"); ff.page.click("#annotator-save")
        ff.page.wait_for_function("LL.natW > 0")
        ff.draw_sign((40, 40), (200, 150)); ff.wait_saved()
        check("browser-only mode: orange status tells to save the file", ff.ev("document.querySelector('#saved').className") == "st-warn")
        check("browser-only mode: backups kept in the browser", ff.ev("LL.listBackups().then(l => l.length)") >= 1)
        check("browser-only mode: closing without saving the file warns", ff.ev("() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"))
        with ff.page.expect_download():
            ff.page.click("#b-savefile")
        check("…and not after Save project file", not ff.ev("() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"))
        br.close()
    srv.shutdown()
    bad = [n for n, ok in T.RESULTS if not ok]
    print("\n%d/%d checks passed" % (len(T.RESULTS) - len(bad), len(T.RESULTS)))
    if bad:
        print("FAILED:\n  " + "\n  ".join(bad))


if __name__ == "__main__":
    main()
