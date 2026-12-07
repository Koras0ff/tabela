"""
test_team.py -- tests the team setup (Config ID, sharing, locking, unlocking, combining) in a real Chromium.

    pip install playwright pillow
Run from VS Code (Run button). Uses the helpers of test_web.py; your own files are never touched.
"""
import json
import os
import tempfile
import threading
import functools
import http.server

from playwright.sync_api import sync_playwright
import test_web as T
import merge_projects as M

# ---------------- configuration ----------------
HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.normpath(os.path.join(HERE, ".."))
# ------------------------------------------------

check = T.check
PHOTOS = [("IMG_%02d.jpg" % i, T.jpeg(i, 41.7 + i * 0.001, 44.8)) for i in range(4)]
READ = """async (name) => { const r = await navigator.storage.getDirectory(), d = await r.getDirectoryHandle(name);
  return JSON.parse(await (await (await d.getFileHandle('ll_project.json')).getFile()).text()); }"""
BACKUPS = """async (name) => { const r = await navigator.storage.getDirectory(); let d = await r.getDirectoryHandle(name);
  try { d = await d.getDirectoryHandle('ll_backups'); } catch (e) { return []; } const o = []; for await (const [n] of d.entries()) o.push(n); return o; }"""


def open_new(app, name, starter="georgia", annotator="Tester"):
    app.ev("n => { window.__pick = n; if (window.LL) LL.ready = false; }", name)
    app.page.click("#l-open")
    app.page.wait_for_selector("#dlg-starter[open]"); app.page.check(f"#dlg-starter input[value={starter}]"); app.page.click("#starter-ok")
    app.page.wait_for_function("window.LL && LL.ready === true")
    try:
        app.page.wait_for_selector("#dlg-name[open]", timeout=3000); app.page.fill("#annotator-input", annotator); app.page.click("#annotator-save")
    except Exception:
        pass
    app.page.wait_for_function("LL.natW > 0")


def settings(app, tab):
    if not app.ev("document.querySelector('#dlg-settings').open"):
        app.page.click("#b-settings")
    app.page.click(f"#dlg-settings .tabs button:has-text('{tab}')"); app.page.wait_for_timeout(150)


def close_settings(app):
    if app.ev("document.querySelector('#dlg-settings').open"):
        app.ev("document.querySelector('#dlg-settings').close()")


def main():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(T.Quiet, directory=APP_DIR))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    with sync_playwright() as pw:
        br = pw.chromium.launch(headless=T.HEADLESS, executable_path=T.CHROME) if T.CHROME else pw.chromium.launch(headless=T.HEADLESS)

        # ── the ID: only the taxonomy counts, and Python computes the same number ──
        app = T.App(br, base)
        cfg = app.ev("LL_PRESETS.library.slice(0, 6)")
        base_cfg = {"actorsEnabled": False, "taxonomies": cfg, "pairs": [], "languages": [], "scripts": []}
        ids = app.ev("""(c) => { const v = JSON.parse(JSON.stringify(c)), out = [LL.configId(c)];
          v.pairs = [{key: 'x', language: 'Swedish', script: 'Latin'}]; v.languages = ['Swedish']; v.scripts = ['Runic']; out.push(LL.configId(v));
          v.taxonomies[0].values[0].description = 'changed'; v.taxonomies[0].required = true; out.push(LL.configId(v));
          v.taxonomies.reverse(); v.taxonomies[1].values.reverse(); out.push(LL.configId(v));
          v.taxonomies[0].values.push({key: 'new', label: 'new'}); out.push(LL.configId(v));
          return out; }""", base_cfg)
        check("quick buttons and suggestion lists do not change the Config ID", ids[0] == ids[1])
        check("descriptions and 'required' do not change it", ids[0] == ids[2])
        check("the order of taxonomies and labels does not change it", ids[0] == ids[3])
        check("adding a label changes it", ids[4] != ids[0])
        check("Python computes the same Config ID as the browser", M.config_id(base_cfg) == ids[0], (M.config_id(base_cfg), ids[0]))

        # ── the coordinator shares a team setup ──
        app.fill("team_a", PHOTOS)
        open_new(app, "team_a")
        app.ev("() => { LL.S.config.taxonomies.push(JSON.parse(JSON.stringify(LL_PRESETS.library.find(t => t.key === 'concept')))); configChanged(); }")
        codes = []
        app.page.on("dialog", lambda d: codes.append(d.default_value) if d.type == "prompt" else None)
        settings(app, "Config ID")
        app.page.click("#team-share"); app.page.wait_for_timeout(300)
        code = codes[-1] if codes else ""
        team_id = app.ev("LL.configId(LL.S.config)")
        check("sharing gives a code and marks the coordinator's own taxonomy as the team setup", code.startswith("LLC1.") and app.ev("LL.S.team && LL.S.team.id") == team_id)
        app.shot("t01_share")
        close_settings(app)

        # ── an annotator loads it ──
        bob = T.App(br, base)
        bob.fill("team_b", PHOTOS)
        open_new(bob, "team_b", starter="blank", annotator="Bob")
        settings(bob, "Config ID")
        bob.page.fill("#cfg-code", code); bob.page.click("#cfg-load"); bob.page.wait_for_selector("#dlg-ask[open]"); bob.page.click("#cfg-load-ok"); bob.page.wait_for_timeout(400)
        check("after loading: the same Config ID as the coordinator", bob.ev("LL.configId(LL.S.config)") == team_id)
        check("…the same taxonomies", bob.ev("LL.S.config.taxonomies.map(t => t.key)") == app.ev("LL.S.config.taxonomies.map(t => t.key)"))
        check("…and the taxonomy is locked", bob.ev("LL.S.team.locked") is True)
        settings(bob, "Taxonomies")
        check("locked: the taxonomy editor is read-only", bob.ev("!!document.querySelector('#lock-note')") and bob.ev("[...document.querySelectorAll('#dlg-settings .dbody input')].every(i => i.disabled)"))
        bob.shot("t02_locked")
        settings(bob, "Languages")
        check("locked: quick buttons and language lists stay free", bob.ev("[...document.querySelectorAll('#dlg-settings .dbody input')].some(i => !i.disabled)"))
        close_settings(bob)
        bob.draw_sign((40, 40), (200, 150))
        bob.page.click("#right details.tax:has(.tax-filter[data-tax=concept]) > summary")
        bob.page.click("#right .taxlist .chip[data-val=retail]"); bob.page.wait_for_timeout(200)
        check("locked: no '+ sub-…' field to invent labels", bob.ev("!document.querySelector('#right input[placeholder^=\"+ sub-\"]')"))

        # ── unlock without permission, add a label, see the difference ──
        settings(bob, "Taxonomies")
        bob.page.click("#tax-unlock"); bob.page.wait_for_selector("#dlg-ask[open]"); bob.page.click("#unlock-ok"); bob.page.wait_for_timeout(200)
        check("anyone can unlock (one confirmation)", bob.ev("LL.S.team.locked") is False)
        close_settings(bob)
        bob.page.fill("#right input[placeholder='+ sub-retail']", "bakery"); bob.page.keyboard.press("Enter"); bob.page.wait_for_timeout(300)
        check("unlocked: a new sub-label can be added", "bakery" in json.dumps(bob.ev("LL.S.config.taxonomies.find(t => t.key === 'concept').values.map(v => v.label)")))
        check("…and the Config ID changes", bob.ev("LL.configId(LL.S.config)") != team_id)
        settings(bob, "Config ID")
        txt = bob.ev("document.querySelector('#team-diff') ? document.querySelector('#team-diff').innerText : ''")
        check("Settings shows what differs from the team setup", "added" in txt and "bakery" in txt, txt)
        check("the header says it differs", "differs" in bob.ev("document.querySelector('#dlg-settings .teambadge').textContent"))
        bob.shot("t03_differs")

        # ── bring back the team taxonomy ──
        bob.page.click("#team-restore"); bob.page.wait_for_selector("#dlg-ask[open]")
        check("restore says how many annotation labels would be removed", "1 label" in bob.ev("document.querySelector('#dlg-ask').innerText"))
        bob.page.click("#team-restore-ok"); bob.page.wait_for_timeout(1500)
        check("restored: the team's Config ID again, locked", bob.ev("LL.configId(LL.S.config)") == team_id and bob.ev("LL.S.team.locked") is True)
        check("…the extra label is removed from the annotation", "bakery" not in json.dumps(bob.ev("LL.S.signs")) and "retail" in json.dumps(bob.ev("LL.S.signs")))
        check("…after a backup", any("before-team-taxonomy" in n for n in bob.ev(BACKUPS, "team_b")))
        close_settings(bob)

        # ── propose a change: share my version as the new team setup ──
        settings(bob, "Taxonomies"); bob.page.click("#tax-unlock"); bob.page.click("#unlock-ok"); close_settings(bob)
        bob.page.fill("#right input[placeholder='+ sub-retail']", "kiosk"); bob.page.keyboard.press("Enter"); bob.page.wait_for_timeout(300)
        new_codes = []
        bob.page.on("dialog", lambda d: new_codes.append(d.default_value) if d.type == "prompt" else None)
        settings(bob, "Config ID"); bob.page.click("#team-share-new"); bob.page.wait_for_timeout(300)
        new_id = bob.ev("LL.configId(LL.S.config)")
        check("sharing my version makes it the new team setup", bob.ev("LL.S.team.id") == new_id != team_id and new_codes and new_codes[-1].startswith("LLC1."))
        close_settings(bob)
        settings(app, "Config ID")
        app.page.fill("#cfg-code", new_codes[-1]); app.page.click("#cfg-load"); app.page.wait_for_selector("#dlg-ask[open]"); app.page.click("#cfg-load-ok"); app.page.wait_for_timeout(400)
        check("the coordinator loads the update and has the new Config ID", app.ev("LL.configId(LL.S.config)") == new_id and app.ev("LL.S.team.id") == new_id)
        close_settings(app)

        # ── old share codes (before team setups) still load ──
        old_code = bob.ev("""async () => { const cs = new Blob([JSON.stringify(LL.S.config)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
          return 'LLC1.' + b64(new Uint8Array(await new Response(cs).arrayBuffer())); }""")
        carl = T.App(br, base); carl.fill("team_c", PHOTOS); open_new(carl, "team_c", starter="blank", annotator="Carl")
        settings(carl, "Config ID"); carl.page.fill("#cfg-code", old_code); carl.page.click("#cfg-load"); carl.page.wait_for_selector("#dlg-ask[open]"); carl.page.click("#cfg-load-ok"); carl.page.wait_for_timeout(300)
        check("an old share code still loads (same taxonomy, not locked)", carl.ev("LL.configId(LL.S.config)") == new_id and carl.ev("LL.S.team") is None)
        close_settings(carl)

        # ── combine: additions are merged automatically ──
        bob.wait_saved()
        ben = bob.ev(READ, "team_b")                         # Bob's project has 'kiosk' that Carl's old copy of the taxonomy lacks? -> make Carl differ:
        carl.ev("() => { const t = LL.S.config.taxonomies.find(t => t.key === 'concept'); t.values = t.values.filter(v => v.label !== 'kiosk'); configChanged(); }")
        carl.draw_sign((40, 40), (180, 140)); carl.wait_saved()
        f = os.path.join(tempfile.mkdtemp(), "ll_project_bob.json"); json.dump(ben, open(f, "w"))
        settings(carl, "Combine"); carl.page.set_input_files("#f-combine", f); carl.page.wait_for_selector("#cmb-use")
        txt = carl.ev("document.querySelector('#cmb-out').innerText")
        check("combine: different taxonomy with only additions is merged automatically", "kiosk" in txt and "label(s) added" in txt, txt[:300])
        carl.shot("t04_combine")
        carl.page.click("#cmb-use"); carl.page.wait_for_timeout(1500)
        check("…the combined taxonomy has the added label", "kiosk" in json.dumps(carl.ev("LL.S.config.taxonomies.find(t => t.key === 'concept').values.map(v => v.label)")))
        # a contradiction stops it
        ben2 = json.loads(json.dumps(ben)); t = next(t for t in ben2["config"]["taxonomies"] if t["key"] == "directedness"); t["values"][0]["label"] = "von unten"
        f2 = os.path.join(tempfile.mkdtemp(), "ll_project_bob2.json"); json.dump(ben2, open(f2, "w"))
        settings(carl, "Combine"); carl.page.set_input_files("#f-combine", f2); carl.page.wait_for_selector("#cmb-force")
        check("combine: a renamed label stops it and is named", "von unten" in carl.ev("document.querySelector('#cmb-out').innerText"))
        for a in (app, bob, carl):
            check("no script errors", not a.errors, a.errors[:3])
        br.close()
    srv.shutdown()
    bad = [n for n, ok in T.RESULTS if not ok]
    print("\n%d/%d checks passed" % (len(T.RESULTS) - len(bad), len(T.RESULTS)))
    if bad:
        print("FAILED:\n  " + "\n  ".join(bad))


if __name__ == "__main__":
    main()
