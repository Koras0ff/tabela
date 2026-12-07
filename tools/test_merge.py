#!/usr/bin/env python3
"""
test_merge.py -- tests for merge_projects.py (plain Python, no browser):  python3 test_merge.py
"""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

import merge_projects as M

CFG = {"actorsEnabled": True, "taxonomies": [{"key": "form", "name": "Form", "level": "sign", "select": "single", "required": False, "hier": False,
                                              "values": [{"key": "poster", "label": "poster"}, {"key": "sticker", "label": "sticker"}]}], "pairs": [], "languages": [], "scripts": []}


def box(cx=100):
    return {"cx": cx, "cy": 50, "w": 40, "h": 20, "angle": 0}


def project(name, photos, signs, config_id="1111111111", config=None):
    """signs: list of (photo paths of its boxes, label) -> a project exactly like the tool saves it (ids from 1)"""
    o = {"schemaVersion": 1, "savedAt": "2026-01-01T00:00:00.000Z", "configId": config_id, "annotator": name, "config": config or copy.deepcopy(CFG),
         "photos": {p: {"done": True, "width": 400, "height": 300, "exif": {"lat": 1, "lon": 2}} for p in photos},
         "appearances": [], "blurs": [], "signs": {}, "actors": {}, "counters": {"s": 0, "a": 0, "p": 0, "k": 0}}
    c = o["counters"]
    for paths, label in signs:
        c["s"] += 1; c["a"] += 1; sid, aid = "s%d" % c["s"], "a%d" % c["a"]
        o["actors"][aid] = {"labels": {}, "name": "shop of " + name} if label == "named" else {"labels": {}}
        ids = []
        for p in paths:
            c["p"] += 1; ids.append("p%d" % c["p"]); o["appearances"].append({"id": ids[-1], "photo": p, "signId": sid, "box": box(c["p"])})
        o["signs"][sid] = {"actorId": aid, "primaryAppearanceId": ids[0], "pairs": [{"language": "Georgian", "script": "Georgian", "proper_name": False}],
                           "labels": {"form": ["poster"]}, "annotator": name}
    return o


class MergeTests(unittest.TestCase):
    def setUp(self):
        self.ana = project("Ana", ["img/a1.jpg", "img/a2.jpg"], [(["img/a1.jpg"], ""), (["img/a1.jpg", "img/a2.jpg"], "named")])
        self.ben = project("Ben", ["img/b1.jpg", "img/b2.jpg"], [(["img/b1.jpg"], ""), (["img/b2.jpg"], ""), (["img/b1.jpg", "img/b2.jpg"], "")])
        self.ben["blurs"].append({"id": "k1", "photo": "img/b1.jpg", "box": box(), "annotator": "Ben"}); self.ben["counters"]["k"] = 1

    def run_merge(self, *ps, **kw):
        return M.merge([(p["annotator"], p) for p in ps], **kw)

    def test_counts_add_up_and_ids_are_unique(self):
        out, rep = self.run_merge(self.ana, self.ben)
        self.assertEqual(len(out["signs"]), 5); self.assertEqual(len(out["appearances"]), 3 + 4); self.assertEqual(len(out["blurs"]), 1)
        self.assertEqual(len(out["actors"]), 5); self.assertEqual(len(out["photos"]), 4)
        self.assertEqual(M.validate(out), []); self.assertEqual(rep["conflicts"], [])

    def test_ids_of_the_second_file_are_shifted(self):
        out, _ = self.run_merge(self.ana, self.ben)
        self.assertEqual(sorted(out["signs"], key=M.num), ["s1", "s2", "s3", "s4", "s5"])
        self.assertEqual(out["blurs"][0]["id"], "k1")           # Ana had no blur boxes
        self.assertEqual(out["counters"], {"s": 5, "a": 5, "p": 7, "k": 1})

    def test_links_survive_the_renumbering(self):
        out, _ = self.run_merge(self.ana, self.ben)
        multi = [sid for sid in out["signs"] if sum(1 for x in out["appearances"] if x["signId"] == sid) == 2]
        self.assertEqual(len(multi), 2)                         # Ana's s2 and Ben's third sign
        for sid in multi:
            photos = sorted(x["photo"] for x in out["appearances"] if x["signId"] == sid)
            self.assertTrue(photos in (["img/a1.jpg", "img/a2.jpg"], ["img/b1.jpg", "img/b2.jpg"]), photos)
            prim = out["signs"][sid]["primaryAppearanceId"]
            self.assertIn(prim, [x["id"] for x in out["appearances"] if x["signId"] == sid])

    def test_every_sign_keeps_its_annotator(self):
        out, _ = self.run_merge(self.ana, self.ben)
        names = sorted(sg["annotator"] for sg in out["signs"].values())
        self.assertEqual(names, ["Ana", "Ana", "Ben", "Ben", "Ben"])
        self.assertEqual(out["blurs"][0]["annotator"], "Ben")

    def test_actors_keep_their_names_and_stay_attached(self):
        out, _ = self.run_merge(self.ana, self.ben)
        named = [a for a in out["actors"].values() if a.get("name")]
        self.assertEqual(len(named), 1)
        sid = next(s for s, sg in out["signs"].items() if out["actors"][sg["actorId"]].get("name"))
        self.assertEqual(out["signs"][sid]["annotator"], "Ana")

    def test_three_files_in_a_row(self):
        cem = project("Cem", ["img/c1.jpg"], [(["img/c1.jpg"], "")])
        out, _ = self.run_merge(self.ana, self.ben, cem)
        self.assertEqual(len(out["signs"]), 6); self.assertEqual(M.validate(out), [])
        self.assertEqual(len({x["id"] for x in out["appearances"]}), 8)

    def test_files_without_a_name_stay_null(self):
        old = project("", ["img/o1.jpg"], [(["img/o1.jpg"], "")]); old["annotator"] = None
        for sg in old["signs"].values(): sg["annotator"] = None
        old["blurs"].append({"id": "k1", "photo": "img/o1.jpg", "box": box(), "annotator": None}); old["counters"]["k"] = 1
        out, rep = M.merge([("Ana", self.ana), ("Old Laptop", old)])
        self.assertEqual(sorted(str(sg["annotator"]) for sg in out["signs"].values()), ["Ana", "Ana", "None"])
        self.assertIsNone(out["blurs"][0]["annotator"]); self.assertIsNone(out["annotator"])
        self.assertIn("Old Laptop", [r[0] for r in rep["inputs"]])                      # the report still says which file it was

    def test_a_project_level_name_is_given_to_signs_that_lack_one(self):
        o = project("Zoe", ["img/z.jpg"], [(["img/z.jpg"], "")])
        for sg in o["signs"].values(): sg.pop("annotator")
        out, _ = M.merge([("Zoe", o)])
        self.assertEqual([sg["annotator"] for sg in out["signs"].values()], ["Zoe"])

    def test_a_photo_annotated_by_two_people_is_a_reported_conflict(self):
        ben = project("Ben", ["img/a1.jpg", "img/b1.jpg"], [(["img/a1.jpg"], ""), (["img/b1.jpg"], "")])
        out, rep = self.run_merge(self.ana, ben)
        self.assertEqual([p for p, _ in rep["conflicts"]], ["img/a1.jpg"])
        self.assertEqual(M.validate(out), [])
        self.assertEqual(sum(1 for x in out["appearances"] if x["photo"] == "img/a1.jpg"), 2)      # only Ana's boxes (her two signs)
        self.assertEqual(len(out["signs"]), 2 + 1)                                               # Ben's sign on b1 only

    def test_a_sign_that_spans_a_conflict_photo_keeps_its_other_box(self):
        ben = project("Ben", ["img/a1.jpg", "img/b1.jpg"], [(["img/a1.jpg", "img/b1.jpg"], "")])
        out, rep = self.run_merge(self.ana, ben)
        self.assertEqual(M.validate(out), [])
        bens = [sid for sid, sg in out["signs"].items() if sg["annotator"] == "Ben"]
        self.assertEqual(len(bens), 1)
        self.assertEqual([x["photo"] for x in out["appearances"] if x["signId"] == bens[0]], ["img/b1.jpg"])

    def test_exclusions(self):
        ben = project("Ben", ["img/x.jpg", "img/a1.jpg"], [])
        ben["photos"]["img/x.jpg"] = {"excluded": True}; ben["photos"]["img/a1.jpg"] = {"excluded": True}
        out, rep = self.run_merge(self.ana, ben)
        self.assertEqual(out["photos"]["img/x.jpg"], {"excluded": True})                         # an exclusion is kept
        self.assertFalse(out["photos"]["img/a1.jpg"].get("excluded"))                            # Ana annotated it: annotations win...
        self.assertEqual([p for p, _ in rep["conflicts"]], ["img/a1.jpg"])                      # ...and it is reported
        self.assertEqual(M.validate(out), [])

    def test_excluded_first_annotated_later_stays_excluded(self):
        ana = project("Ana", ["img/x.jpg"], []); ana["photos"]["img/x.jpg"] = {"excluded": True}
        ben = project("Ben", ["img/x.jpg"], [(["img/x.jpg"], "")])
        out, rep = self.run_merge(ana, ben)
        self.assertEqual(out["photos"]["img/x.jpg"], {"excluded": True}); self.assertEqual(out["appearances"], []); self.assertEqual(len(rep["conflicts"]), 1)

    def test_contradicting_taxonomies_stop_the_merge(self):
        cfg = copy.deepcopy(CFG); cfg["taxonomies"][0]["values"][0]["label"] = "Plakat"          # same label key, other name
        ben = project("Ben", ["img/b1.jpg"], [(["img/b1.jpg"], "")], config=cfg)
        with self.assertRaises(M.MergeError) as cm:
            self.run_merge(self.ana, ben)
        self.assertIn("Plakat", str(cm.exception)); self.assertIn(M.fmt_id(M.config_id(CFG)), str(cm.exception))

    def test_added_labels_are_merged_automatically(self):
        cfg = copy.deepcopy(CFG); cfg["taxonomies"][0]["values"].append({"key": "banner", "label": "banner"})
        cfg["taxonomies"].append({"key": "colour", "name": "Colour", "level": "sign", "select": "single", "values": [{"key": "red", "label": "red"}]})
        ben = project("Ben", ["img/b1.jpg"], [(["img/b1.jpg"], "")], config=cfg)
        ben["signs"]["s1"]["labels"] = {"form": ["banner"], "colour": ["red"]}
        out, rep = self.run_merge(self.ana, ben)
        self.assertFalse(rep["forced_config"]); self.assertEqual(rep["dropped_labels"], 0)
        self.assertEqual(sorted(a for _, a in rep["added_labels"]), ["Form > banner", "taxonomy Colour"])
        self.assertEqual(out["configId"], M.config_id(out["config"]))
        sid = next(s for s, sg in out["signs"].items() if sg["annotator"] == "Ben")
        self.assertEqual(out["signs"][sid]["labels"], {"form": ["banner"], "colour": ["red"]})

    def test_quick_buttons_and_descriptions_do_not_change_the_id(self):
        cfg = copy.deepcopy(CFG); cfg["pairs"] = [{"key": "x", "language": "Swedish", "script": "Latin"}]; cfg["languages"] = ["Swedish"]
        cfg["taxonomies"][0]["values"][0]["description"] = "new text"; cfg["taxonomies"][0]["required"] = True
        cfg["taxonomies"][0]["values"].reverse()
        self.assertEqual(M.config_id(cfg), M.config_id(CFG))
        ben = project("Ben", ["img/b1.jpg"], [(["img/b1.jpg"], "")], config=cfg)
        out, rep = self.run_merge(self.ana, ben)
        self.assertFalse(rep["forced_config"]); self.assertEqual(rep["added_labels"], [])

    def test_force_uses_the_first_config_and_drops_unknown_labels(self):
        cfg = copy.deepcopy(CFG); cfg["taxonomies"][0]["values"][1]["label"] = "Aufkleber"         # a contradiction
        ben = project("Ben", ["img/b1.jpg"], [(["img/b1.jpg"], "")], config=cfg)
        ben["signs"]["s1"]["labels"] = {"form": ["poster", "banner"], "colour": ["red"]}
        out, rep = self.run_merge(self.ana, ben, force=True)
        self.assertTrue(rep["forced_config"]); self.assertEqual(rep["dropped_labels"], 2)
        sid = next(s for s, sg in out["signs"].items() if sg["annotator"] == "Ben")
        self.assertEqual(out["signs"][sid]["labels"], {"form": ["poster"]})

    def test_flatten_makes_folder_names_equal(self):
        ben = project("Ben", ["photos_ben/b1.jpg"], [(["photos_ben/b1.jpg"], "")])
        ana = project("Ana", ["pics/a1.jpg"], [(["pics/a1.jpg"], "")])
        out, _ = M.merge([("Ana", ana), ("Ben", ben)], flatten="images")
        self.assertEqual(sorted(out["photos"]), ["images/a1.jpg", "images/b1.jpg"])
        self.assertTrue(all(x["photo"].startswith("images/") for x in out["appearances"]))

    def test_inputs_are_not_modified(self):
        before = json.dumps(self.ana, sort_keys=True), json.dumps(self.ben, sort_keys=True)
        self.run_merge(self.ana, self.ben)
        self.assertEqual((json.dumps(self.ana, sort_keys=True), json.dumps(self.ben, sort_keys=True)), before)

    def test_photo_metadata_is_filled_from_the_other_file(self):
        a = project("Ana", ["img/s.jpg"], []); b = project("Ben", ["img/s.jpg"], [])
        a["photos"]["img/s.jpg"] = {"done": False}; b["photos"]["img/s.jpg"] = {"done": False, "width": 10, "height": 20, "exif": {"lat": 5, "lon": 6}}
        out, _ = M.merge([("Ana", a), ("Ben", b)])
        self.assertEqual(out["photos"]["img/s.jpg"]["exif"], {"lat": 5, "lon": 6})

    def test_altitude_and_heading_are_dropped(self):
        a = project("Ana", ["img/s.jpg"], []); a["photos"]["img/s.jpg"]["exif"] = {"lat": 1, "lon": 2, "alt": 34.2, "heading": 120, "takenAt": "2026-01-01T10:00:00.000Z"}
        out, _ = M.merge([("Ana", a)])
        self.assertEqual(out["photos"]["img/s.jpg"]["exif"], {"lat": 1, "lon": 2, "takenAt": "2026-01-01T10:00:00.000Z"})

    def test_command_line(self):
        with tempfile.TemporaryDirectory() as d:
            for name, p in (("ana", self.ana), ("ben", self.ben)):
                os.makedirs(os.path.join(d, name))
                with open(os.path.join(d, name, "ll_project.json"), "w") as fh: json.dump(p, fh)
            r = subprocess.run([sys.executable, "merge_projects.py", os.path.join(d, "ana"), os.path.join(d, "ben", "ll_project.json"), "-o", os.path.join(d, "out", "ll_project.json")],
                               capture_output=True, text=True, cwd=os.path.dirname(os.path.abspath(__file__)))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("No conflicts", r.stdout)
            with open(os.path.join(d, "out", "ll_project.json")) as fh: self.assertEqual(M.validate(json.load(fh)), [])
            bad = subprocess.run([sys.executable, "merge_projects.py", os.path.join(d, "ana"), os.path.join(d, "ana"), "-o", os.path.join(d, "o2.json")],
                                 capture_output=True, text=True, cwd=os.path.dirname(os.path.abspath(__file__)))
            self.assertEqual(bad.returncode, 0); self.assertIn("conflict", bad.stdout)     # the same file twice: every photo is a conflict, reported


if __name__ == "__main__":
    unittest.main(verbosity=1)
