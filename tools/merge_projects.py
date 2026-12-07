#!/usr/bin/env python3
"""
merge_projects.py -- merge the ll_project.json files of several annotators into one project.

    python3 merge_projects.py ana/ll_project.json ben/ll_project.json cem/ll_project.json -o merged/ll_project.json
    python3 merge_projects.py ana ben cem -o merged/ll_project.json        # folders work too (they must contain ll_project.json)

What it does
  * every project numbers its signs / actors / boxes from 1, so the IDs are renumbered (s1, s2 ... a1 ... p1 ...)
    so that nothing collides; links between boxes, signs and actors are kept
  * every sign and blur box keeps the name of the person who annotated it (column "annotator" in the exports);
    if somebody never typed a name it stays empty (null), nothing is invented
  * photos are combined by their path. A photo annotated by TWO people is a conflict: the first file wins, the other
    person's boxes on that photo are skipped and listed in the report (nothing is merged silently)
  * a photo excluded by one person stays excluded unless somebody else annotated it (then it is a conflict, reported)
  * different taxonomies: labels that only some projects have are ADDED to the result (reported); the merge stops
    only for real contradictions (a label renamed or moved, single/multiple choice changed ...), unless you add --force
  * photos need the same path in every project. If people used different folder names, add --flatten images
    (every photo path becomes images/<file name>)

Then put the merged ll_project.json into the folder that has ALL photos (in the folder named like the paths),
open annotator.html there, and use the XLSX / JSON export.
"""
import argparse

# ---------------- configuration (used when you press Run in VS Code without arguments) ----------------
PROJECTS = [
    # "/path/to/ana/ll_project.json",
    # "/path/to/ben",                      # a folder that contains ll_project.json also works
]
OUT = "merged/ll_project.json"
FORCE = False          # True = merge even if the config IDs differ (the first config is used)
FLATTEN = None         # e.g. "images" = every photo path becomes images/<file name>
# --------------------------------------------------------------------------------------------------------
import copy
import datetime
import json
import os
import re
import sys


class MergeError(Exception):
    pass


def num(i):
    return int(re.sub(r"\D", "", str(i)) or 0)


def shift(i, off):
    return i[0] + str(num(i) + off[i[0]]) if i else i


def normalise(o, label):
    o = copy.deepcopy(o)
    for k in ("appearances", "blurs"):
        o.setdefault(k, [])
    for k in ("signs", "actors", "photos", "counters"):
        o.setdefault(k, {})
    name = (o.get("annotator") or "").strip() or None          # nobody gave a name: stays null, it is never invented
    for sg in o["signs"].values():
        sg["annotator"] = (sg.get("annotator") or "").strip() or name
    for b in o["blurs"]:
        b["annotator"] = (b.get("annotator") or "").strip() or name
    for v in o["photos"].values():                      # altitude and heading are no longer kept
        if isinstance(v.get("exif"), dict):
            v["exif"].pop("alt", None); v["exif"].pop("heading", None)
    o["_name"] = name or label                                  # only used in the report
    return o


def counters(o):
    """highest number really used per kind (s = signs, a = actors, p = boxes of signs, k = blur boxes)"""
    c = {"s": 0, "a": 0, "p": 0, "k": 0}
    for k, v in (o.get("counters") or {}).items():
        if k in c:
            c[k] = max(c[k], int(v))
    for sid, sg in o["signs"].items():
        c["s"] = max(c["s"], num(sid))
    for aid in o["actors"]:
        c["a"] = max(c["a"], num(aid))
    for x in o["appearances"]:
        c["p"] = max(c["p"], num(x["id"])); c["s"] = max(c["s"], num(x["signId"]))
    for b in o["blurs"]:
        c["k"] = max(c["k"], num(b["id"]))
    return c


def remap(o, off):
    r = copy.deepcopy(o)
    r["appearances"] = [{**x, "id": shift(x["id"], off), "signId": shift(x["signId"], off)} for x in o["appearances"]]
    r["blurs"] = [{**b, "id": shift(b["id"], off)} for b in o["blurs"]]
    r["signs"] = {shift(k, off): {**sg, "actorId": shift(sg.get("actorId"), off) if sg.get("actorId") else None,
                                  "primaryAppearanceId": shift(sg.get("primaryAppearanceId"), off) if sg.get("primaryAppearanceId") else None}
                  for k, sg in o["signs"].items()}
    r["actors"] = {shift(k, off): v for k, v in o["actors"].items()}
    return r


def rewrite_paths(o, flatten):
    if not flatten:
        return o
    f = lambda p: flatten.rstrip("/") + "/" + p.replace("\\", "/").split("/")[-1]
    o["appearances"] = [{**x, "photo": f(x["photo"])} for x in o["appearances"]]
    o["blurs"] = [{**b, "photo": f(b["photo"])} for b in o["blurs"]]
    o["photos"] = {f(p): v for p, v in o["photos"].items()}
    return o


def _imul(a, b):
    """JavaScript Math.imul: 32-bit signed multiplication."""
    r = (a * b) & 0xFFFFFFFF
    return r - 0x100000000 if r & 0x80000000 else r


def _cyrb53(text, seed=0):
    """The annotator's cyrb53 hash, over UTF-16 code units like JavaScript's charCodeAt."""
    h1, h2 = 0xdeadbeef ^ seed, 0x41c6ce57 ^ seed
    h1, h2 = h1 - 0x100000000 if h1 & 0x80000000 else h1, h2
    units = text.encode("utf-16-le")
    for i in range(0, len(units), 2):
        ch = units[i] | (units[i + 1] << 8)
        h1 = _imul(h1 ^ ch, 2654435761)
        h2 = _imul(h2 ^ ch, 1597334677)
    h1 = _imul(h1 ^ ((h1 & 0xFFFFFFFF) >> 16), 2246822507) ^ _imul(h2 ^ ((h2 & 0xFFFFFFFF) >> 13), 3266489909)
    h1 = h1 & 0xFFFFFFFF; h1 = h1 - 0x100000000 if h1 & 0x80000000 else h1
    h2 = _imul(h2 ^ ((h2 & 0xFFFFFFFF) >> 16), 2246822507) ^ _imul(h1 ^ ((h1 & 0xFFFFFFFF) >> 13), 3266489909)
    h2 = h2 & 0xFFFFFFFF; h2 = h2 - 0x100000000 if h2 & 0x80000000 else h2
    return 4294967296 * (2097151 & h2) + (h1 & 0xFFFFFFFF)


# (the same functions as ll_project.py in the analysis code and configId() in the annotator -- keep them in step)
def config_id(config):
    """The Config ID of a taxonomy -- exactly the number the annotator shows (same taxonomy = same ID).
    Counts: taxonomies, their labels and sub-labels, single/multiple choice, level, actors on/off.
    Ignores: descriptions, "required", quick-language buttons, suggestion lists, display order."""
    js_order = lambda x: x["key"].encode("utf-16-be")             # JavaScript compares strings by UTF-16 code units
    canon = {"a": bool(config.get("actorsEnabled")),
             "t": [[t["key"], t.get("name"), t.get("level") or "sign", t.get("select") or "single", bool(t.get("hier")),
                    [[v["key"], v.get("label"), v.get("parent") or ""] for v in sorted(t.get("values") or [], key=js_order)]]
                   for t in sorted(config.get("taxonomies") or [], key=js_order)]}
    text = json.dumps(canon, ensure_ascii=False, separators=(",", ":"))
    return str(_cyrb53(text) % 10 ** 10).zfill(10)


def fmt_id(cid):
    cid = str(cid)
    return f"{cid[:4]}-{cid[4:8]}-{cid[8:]}" if len(cid) == 10 else cid


def language_parts(name):
    """'Russian-Kyrgyz' -> ['Russian', 'Kyrgyz'];  'Georgian' -> ['Georgian']."""
    return [p.strip() for p in str(name or "").split("-") if p.strip()]


def linguality_of(language_names):
    """Same rule as the annotator: blended tags are split, Und does not count."""
    seen = set()
    for name in language_names:
        for part in language_parts(name):
            if part.lower() not in NOT_COUNTED:
                seen.add(part.lower())
    n = len(seen)
    return LING_BY_COUNT.get(n, "multilingual") if n else ""


def flat_name(photo_path):
    """'Cluster 6/20261019_092006014_iOS.heic' -> '20261019_092006014_iOS.jpg' (the web photo's name)."""
    stem = os.path.splitext(os.path.basename(photo_path))[0]
    return re.sub(r"[^A-Za-z0-9_\-]+", "_", stem) + ".jpg"


def box_corners(box):
    """Rotated box (cx, cy, w, h, angle in degrees) -> its four corners TL, TR, BR, BL."""
    cx, cy, w, h = box["cx"], box["cy"], box["w"], box["h"]
    a = math.radians(box.get("angle") or 0)
    ca, sa = math.cos(a), math.sin(a)
    return [[cx + dx * ca - dy * sa, cy + dx * sa + dy * ca] for dx, dy in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2))]


def config_key(o):
    """Recomputed from the taxonomy, never taken from the stored number (files of older versions stored another kind of ID)."""
    return config_id(o.get("config") or {}) if o.get("config") else (o.get("configId") or "")


def union_into(base, cfg, who, conflicts):
    """Add the labels of cfg that base lacks (same rule as Combine projects in the annotator).
    Returns the additions; real contradictions go into conflicts."""
    added = []
    if bool(base.get("actorsEnabled")) != bool(cfg.get("actorsEnabled")):
        conflicts.append("%s: actors are switched %s" % (who, "on" if cfg.get("actorsEnabled") else "off"))
    for t in cfg.get("taxonomies") or []:
        bt = next((x for x in base["taxonomies"] if x["key"] == t["key"]), None)
        if bt is None:
            base["taxonomies"].append(copy.deepcopy(t)); added.append("taxonomy %s" % t.get("name")); continue
        if bt.get("name") != t.get("name"):
            conflicts.append("%s: taxonomy '%s' is called '%s'" % (who, bt.get("name"), t.get("name")))
        if (bt.get("select") or "single") != (t.get("select") or "single"):
            conflicts.append("%s: %s allows %s" % (who, t.get("name"), "several labels" if t.get("select") == "multi" else "one label only"))
        if (bt.get("level") or "sign") != (t.get("level") or "sign"):
            conflicts.append("%s: %s is on %s level" % (who, t.get("name"), t.get("level") or "sign"))
        if bool(bt.get("hier")) != bool(t.get("hier")):
            conflicts.append("%s: %s %s sub-labels" % (who, t.get("name"), "has" if t.get("hier") else "has no"))
        for v in sorted(t.get("values") or [], key=lambda v: 1 if v.get("parent") else 0):
            bv = next((x for x in bt["values"] if x["key"] == v["key"]), None)
            if bv is None:
                bt["values"].append(copy.deepcopy(v))
                par = next((x for x in bt["values"] if v.get("parent") and x["key"] == v["parent"]), None)
                added.append("%s > %s%s" % (t.get("name"), (par["label"] + " > ") if par else "", v.get("label")))
            elif bv.get("label") != v.get("label"):
                conflicts.append("%s: label '%s' is called '%s' (%s)" % (who, bv.get("label"), v.get("label"), t.get("name")))
            elif (bv.get("parent") or "") != (v.get("parent") or ""):
                conflicts.append("%s: '%s' sits under another label (%s)" % (who, v.get("label"), t.get("name")))
    for k in ("languages", "scripts"):
        base[k] = list(dict.fromkeys((base.get(k) or []) + (cfg.get(k) or [])))
    return added


def drop_unknown_labels(o, config):
    """with --force: remove labels that the first project's config does not have; returns how many were removed"""
    known = {t["key"]: {v["key"] for v in t["values"]} for t in config["taxonomies"]}
    n = 0

    def clean(h):
        nonlocal n
        for k in list(h):
            if k not in known:
                n += len(h[k]); del h[k]
            else:
                keep = [x for x in h[k] if x in known[k]]
                n += len(h[k]) - len(keep)
                if keep: h[k] = keep
                else: del h[k]
    for sg in o["signs"].values(): clean(sg.get("labels", {}))
    for a in o["actors"].values(): clean(a.get("labels", {}))
    return n


def annotated(o):
    return {x["photo"] for x in o["appearances"]} | {b["photo"] for b in o["blurs"]}


def excluded(o):
    return {p for p, v in o["photos"].items() if v.get("excluded")}


def merge(projects, force=False, flatten=None):
    """projects: list of (label, project dict). Returns (merged project, report dict)."""
    if not projects:
        raise MergeError("nothing to merge")
    items = [normalise(o, label) for label, o in projects]
    keys = [config_key(o) for o in items]
    config = copy.deepcopy(items[0].get("config"))
    additions, contradictions = [], []
    if len(set(keys)) > 1:          # different taxonomies: fine if the others only ADD labels (they are added to the result)
        for it in items[1:]:
            for a in union_into(config, it.get("config") or {"taxonomies": []}, it["_name"], contradictions):
                additions.append((it["_name"], a))
        if contradictions and not force:
            lines = "\n".join("   %s: Config ID %s" % (o["_name"], fmt_id(k)) for o, k in zip(items, keys))
            raise MergeError("The taxonomies contradict each other:\n   %s\n%s\n"
                             "Agree on one team setup (Settings > Config ID & sharing) or add --force to use the first "
                             "project's taxonomy and drop labels it does not know." % ("\n   ".join(contradictions[:30]), lines))
        if contradictions:
            config, additions = copy.deepcopy(items[0].get("config")), []
    forced = bool(contradictions)
    report = {"inputs": [], "conflicts": [], "dropped_labels": 0, "forced_config": forced, "added_labels": additions}
    merged = rewrite_paths(items[0], flatten)
    report["inputs"].append((items[0]["_name"], len(merged["photos"]), len(merged["signs"]), len(merged["appearances"]), len(merged["blurs"])))
    for it in items[1:]:
        if forced:
            report["dropped_labels"] += drop_unknown_labels(it, config)
        stat = (it["_name"], len(it["photos"]), len(it["signs"]), len(it["appearances"]), len(it["blurs"]))
        inc = remap(rewrite_paths(it, flatten), counters(merged))
        m_ann, i_ann, m_ex, i_ex = annotated(merged), annotated(inc), excluded(merged), excluded(inc)
        skip = set()
        for path in sorted(i_ann):
            if path in m_ann:
                report["conflicts"].append((path, "annotated by %s and by %s (kept %s's, skipped %s's)" % (_who(merged, path), it["_name"], _who(merged, path), it["_name"]))); skip.add(path)
            elif path in m_ex:
                report["conflicts"].append((path, "excluded in an earlier file but annotated by %s (kept it excluded)" % it["_name"])); skip.add(path)
        for path in sorted(i_ex & m_ann):
            report["conflicts"].append((path, "annotated in an earlier file but excluded by %s (kept the annotations)" % it["_name"]))
        # incoming boxes, without the skipped photos
        apps = [x for x in inc["appearances"] if x["photo"] not in skip]
        blurs = [b for b in inc["blurs"] if b["photo"] not in skip]
        live_signs = {x["signId"] for x in apps}
        signs = {k: sg for k, sg in inc["signs"].items() if k in live_signs}
        kept_ids = {x["id"] for x in apps}
        for k, sg in signs.items():
            if sg.get("primaryAppearanceId") not in kept_ids:
                sg["primaryAppearanceId"] = next(x["id"] for x in apps if x["signId"] == k)
        actors = {k: v for k, v in inc["actors"].items() if any(sg.get("actorId") == k for sg in signs.values())}
        merged["appearances"] += apps; merged["blurs"] += blurs; merged["signs"].update(signs); merged["actors"].update(actors)
        for path, v in inc["photos"].items():
            if path in skip:
                continue
            cur = merged["photos"].get(path)
            if v.get("excluded"):
                if path in m_ann:
                    continue                                  # the annotations win (reported above)
                merged["photos"][path] = {"excluded": True}
            elif cur is None:
                merged["photos"][path] = v
            elif not cur.get("excluded"):
                for k2 in ("width", "height", "exif"):
                    if not cur.get(k2) and v.get(k2): cur[k2] = v[k2]
                cur["done"] = bool(cur.get("done") or v.get("done"))
        report["inputs"].append(stat)
    # orphan actors would only confuse the tool
    used = {sg.get("actorId") for sg in merged["signs"].values()}
    merged["actors"] = {k: v for k, v in merged["actors"].items() if k in used}
    out = {"schemaVersion": 1, "savedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"), "configId": config_id(config),
           "annotator": None, "config": config, "photos": merged["photos"], "appearances": merged["appearances"], "blurs": merged["blurs"],
           "signs": merged["signs"], "actors": merged["actors"], "counters": counters(merged)}
    problems = validate(out)
    if problems:
        raise MergeError("The merged project is inconsistent (this is a bug):\n  " + "\n  ".join(problems))
    return out, report


def _who(m, path):
    names = {(m["signs"].get(x["signId"]) or {}).get("annotator") for x in m["appearances"] if x["photo"] == path}
    names |= {b.get("annotator") for b in m["blurs"] if b["photo"] == path}
    return ", ".join(sorted(n for n in names if n)) or "an earlier file"


def validate(m):
    """every reference must point at something that exists; returns a list of problems (empty = fine)"""
    errs = []
    ids = [x["id"] for x in m["appearances"]]
    if len(ids) != len(set(ids)): errs.append("duplicate box ids")
    bids = [b["id"] for b in m["blurs"]]
    if len(bids) != len(set(bids)): errs.append("duplicate blur ids")
    ex = {p for p, v in m["photos"].items() if v.get("excluded")}
    by_sign = {}
    for x in m["appearances"]:
        by_sign.setdefault(x["signId"], []).append(x["id"])
        if x["signId"] not in m["signs"]: errs.append("box %s points at missing sign %s" % (x["id"], x["signId"]))
        if x["photo"] in ex: errs.append("box %s is on excluded photo %s" % (x["id"], x["photo"]))
    for b in m["blurs"]:
        if b["photo"] in ex: errs.append("blur %s is on excluded photo %s" % (b["id"], b["photo"]))
    for sid, sg in m["signs"].items():
        if sid not in by_sign: errs.append("sign %s has no box" % sid)
        if sg.get("primaryAppearanceId") not in by_sign.get(sid, []): errs.append("sign %s has a primary box that is not one of its boxes" % sid)
        if sg.get("actorId") and sg["actorId"] not in m["actors"]: errs.append("sign %s points at missing actor %s" % (sid, sg["actorId"]))
    c = counters({**m, "counters": {}})
    for k, v in (m.get("counters") or {}).items():
        if k in c and int(v) < c[k]: errs.append("counter %s is lower than the highest id in use" % k)
    return errs


def load(path):
    if os.path.isdir(path):
        path = os.path.join(path, "ll_project.json")
    with open(path, encoding="utf-8") as f:
        o = json.load(f)
    label = os.path.basename(os.path.dirname(os.path.abspath(path))) or os.path.splitext(os.path.basename(path))[0]
    return label, o


def print_report(rep, out):
    print("Merged %d project file(s):" % len(rep["inputs"]))
    for name, photos, signs, apps, blurs in rep["inputs"]:
        print("  %-20s %4d photos  %4d signs  %4d boxes  %3d blur boxes" % (name, photos, signs, apps, blurs))
    print("Result: %d photos, %d signs, %d boxes, %d blur boxes, %d actors" % (len(out["photos"]), len(out["signs"]), len(out["appearances"]), len(out["blurs"]), len(out["actors"])))
    if rep.get("added_labels"):
        print("Labels added to the combined taxonomy (new Config ID %s -- share it as the new team setup):" % fmt_id(out["configId"]))
        for who, a in rep["added_labels"]:
            print("  %s (from %s)" % (a, who))
    if rep["forced_config"]:
        print("WARNING: the taxonomies contradicted each other (--force): used the first project's taxonomy, dropped %d label(s) it does not know." % rep["dropped_labels"])
    if rep["conflicts"]:
        print("\n%d photo conflict(s) -- please check these by hand:" % len(rep["conflicts"]))
        for path, why in rep["conflicts"]:
            print("  %s: %s" % (path, why))
    else:
        print("No conflicts: nobody annotated the same photo.")


def main(argv=None):
    ap = argparse.ArgumentParser(description="Merge several ll_project.json files.")
    ap.add_argument("projects", nargs="+", help="ll_project.json files (or folders that contain one)")
    ap.add_argument("-o", "--out", default=os.path.join("merged", "ll_project.json"))
    ap.add_argument("--force", action="store_true", help="merge even if the configs differ (uses the first config)")
    ap.add_argument("--flatten", metavar="FOLDER", help="rewrite every photo path to FOLDER/<file name>")
    a = ap.parse_args(argv)
    try:
        out, rep = merge([load(p) for p in a.projects], force=a.force, flatten=a.flatten)
    except MergeError as e:
        print("MERGE STOPPED:\n" + str(e)); return 1
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print_report(rep, out); print("\nWrote " + a.out)
    return 0


if __name__ == "__main__" and len(sys.argv) == 1 and PROJECTS:
    sys.argv += PROJECTS + ["-o", OUT] + (["--force"] if FORCE else []) + (["--flatten", FLATTEN] if FLATTEN else [])
if __name__ == "__main__":
    sys.exit(main())
