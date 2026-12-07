# -*- coding: utf-8 -*-
"""
Built-in taxonomy library for the LL annotator.

Edit this file to add / change presets, scripts, languages or per-city defaults,
then run:  python3 make_annotator.py helsinki

A value is written "label" or "label|description". Keys are generated from the
labels; they are what annotations store, so renaming a label later is safe.
"""
import json
import os
import re


def slug(s):
    s = re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")
    return s or "x"


def T(name, values, select="single", level="sign", hier=False, key=None):
    vals, seen = [], set()
    for v in values:
        label, _, desc = v.partition("|")
        k, n = slug(label), 2
        while k in seen:
            k = "%s-%d" % (slug(label), n)
            n += 1
        seen.add(k)
        vals.append({"key": k, "label": label.strip(), "description": desc.strip()})
    return {"key": key or slug(name), "name": name, "level": level, "select": select,
            "required": False, "hier": hier, "values": vals}


HERE = os.path.dirname(os.path.abspath(__file__))


def concept_taxonomy():
    """Concept -> sub-concept taxonomy built from src/concepts_vol5.json (see extract_concepts.py).
    Falls back to a flat list if that file is missing."""
    path = os.path.join(HERE, "concepts_vol5.json")
    t = {"key": "concept", "name": "Concept", "level": "sign", "select": "multi", "required": False, "hier": True, "values": []}
    if not os.path.isfile(path):
        for c in ["retail", "advertisement", "eatery", "automotive", "services", "finance", "healthcare", "entertainment", "beauty",
                  "education", "civic", "hotel", "monument", "construction", "wall inscription", "real estate", "postal", "unknown",
                  "religious", "store", "pharmacy", "political"]:
            t["values"].append({"key": slug(c), "label": c, "description": ""})
        return t
    data = json.load(open(path, encoding="utf-8"))
    used = set()
    for c in data["concepts"]:
        pk = slug(c["label"])
        used.add(pk)
        t["values"].append({"key": pk, "label": c["label"], "description": ""})
        for sc in c["subs"]:
            k, n = pk + "/" + slug(sc["label"]), 2
            while k in used:
                k = "%s/%s-%d" % (pk, slug(sc["label"]), n)
                n += 1
            used.add(k)
            t["values"].append({"key": k, "label": sc["label"], "parent": pk, "description": ""})
    return t


LIBRARY = [
    # two-level taxonomy used in the Bishkek / Helsinki datasets; add sub-concepts in Settings
    concept_taxonomy(),
    T("Composition", ["image", "image-symbol", "image-symbol-text", "image-text", "symbol", "symbol-text", "text"]),
    T("Directedness", ["bottom-up|private authors, including commercial communication",
                       "top-down|institutional and/or administrative authors"]),
    T("Discourse", [
        "artistic|e.g., graffiti and street art", "commemorative|e.g., memorial plaques or inscriptions",
        "commercial|e.g., advertising and shop signage", "expressive|e.g., statements in relation to societal, cultural, or private facts",
        "folklore|e.g., tales, myths, legends, poems, or jokes", "honorific|e.g., displayed awards, certificates, honor rolls",
        "informatory|e.g., information about public events, such as holidays or elections",
        "infrastructural|e.g., street signs or instructions on trashcans", "political|e.g., statements by political parties or private protest",
        "private|e.g., private messages in an apartment complex", "regulatory|e.g., prohibition signs",
        "religious|e.g., signs referencing a specific religion", "scientific|e.g., science communication, conference announcements",
        "subcultural|e.g., Hip Hop or skating", "technical|e.g., machinery or other technical infrastructure",
        "transgressive|e.g., conflictive expressions or unauthorized altering of official signs",
        "touristic|e.g., information on local sights or greeting tourists", "other"]),
    T("Distribution", [
        "alternating|a message is presented in different alternating languages (code-switching on word level)",
        "complementary|parts of the content are in different languages without overlapping information",
        "duplicating|complete translation of a message in another language",
        "fragmentary|full information in one language, selected parts translated into another",
        "mixing|a message in different blended languages, e.g. \"mish-mash\" words",
        "overlapping|part of a message is repeated in at least one more language, other parts in one language only"]),
    T("Dominance", ["background", "color", "material", "positioning", "quantity", "size", "typeface", "other"], select="multi"),
    T("Dynamics", ["dynamic|animated or otherwise dynamic content, e.g. LED screens", "fixed|cannot be removed without force",
                   "interactive|content changes upon interaction, e.g. ticket machines", "mobile|not fixed, easily moved",
                   "static|no dynamic or interactive content"]),
    T("Form", ["display panel", "graffiti", "information sign", "mural", "neon sign", "note", "object (non-sign)", "plaque",
               "poster", "stand", "sticker", "street sign", "window", "writing", "other"]),
    T("Gender representation", [
        "gender-ambiguous|gender unclear or not explicitly marked", "gender-balanced|equal representation of male and female figures, names, or pronouns",
        "non-binary or gender-inclusive|gender-neutral pronouns, inclusive language, non-binary identities",
        "predominantly female|female pronouns, names, or imagery dominate", "predominantly male|male pronouns, names, or imagery dominate", "other"]),
    T("Integrity", ["complete", "extended", "leftovers", "partially covered", "partially removed", "superimposed"]),
    T("Layering", ["conflictive|altering reactions to the original content, e.g. crossing or destruction",
                   "cultural|evidence of cultural interference in translation", "dialogic|\"visible dialogs\": comments, stickers, strikethrough",
                   "historic|old signs still visible underneath newer ones", "linguistic|mixing of languages, borrowings or code-switching",
                   "material|e.g. different stickers on top of a street sign", "other"], select="multi"),
    T("Material", ["cardboard", "chalk", "fabric", "flowers", "glass", "ink", "metal", "paint", "paper", "plastic", "wood", "other"], select="multi"),
    T("Mode", ["carved", "chiseled", "embossed", "enameled", "engraved", "handwritten", "photocopied", "printed", "scratched", "sprayed", "other"]),
    T("Modification", ["clarification|e.g., changed date of an event", "comment|direct reaction to a message", "correction|e.g., misspellings",
                       "covering|paint over a message", "destruction|e.g., tearing off a poster", "extension|continuation of a message",
                       "overwriting|writing over a message with change of meaning", "removal|removed signs still visible as leftovers",
                       "strikethrough", "other"], select="multi"),
    T("Name", ["artist", "authority", "business", "club", "event", "festival", "hospitality", "institution", "person", "place",
               "political agent", "religious agent", "other"], select="multi"),
    T("Placement", ["advertising pillar", "(flower) bed", "bench", "bike stand", "board", "ceiling", "chimney", "display", "door",
                    "drainage pipe", "fence", "fountain", "furniture", "gangway", "garbage bin", "gate", "gutter", "hut", "lamp post",
                    "memorial", "pavement", "person", "plaque", "post", "poster", "public transport stop", "railing", "road", "roof",
                    "screen", "sign", "sky", "stairs", "telephone booth", "toilet", "traffic light", "tree", "vehicle",
                    "vending machine", "ventilation shaft", "wall", "window", "other"]),
    T("Scientific terminology", [
        "academic-scientific", "historical-scientific", "humanistic", "institutional-scientific", "interdisciplinary",
        "natural-scientific", "pedagogical-scientific", "popular-scientific", "public-scientific", "social-scientific",
        "technical-scientific", "other"], select="multi"),
    T("Size", ["≤ A6", "A6 – A5", "A5 – A4", "A4 – A3", "A3 – 1m²", "1m² – 4m²", "4m² – 10m²", "> 10m²"]),
    T("State", ["ghost|remnants of signs that have been removed", "operative|an active sign with an actual use",
                "retired|still present but has lost its purpose", "vanished|was present once, now removed or replaced", "other"]),
    T("Status", ["authorized|issued by institutions or local authorities; also owners of private space",
                 "recognized|initially transgressive, later \"officialized\"", "transgressive|unauthorized signage"]),
    T("Supplement", ["archival", "historical photo", "post card"]),
    T("Student life", [
        "curricular", "examinational", "informal-student-life", "institutional-bureaucratic", "motivational", "pedagogical",
        "research-related", "student-organizational", "student-protest", "study-environmental", "other"], select="multi"),
    T("Temporality", ["ephemeral|very short time, e.g. ads on a passing van", "event-related|valid for a limited time",
                      "noise|ends up in the landscape by accident", "permanent|e.g. road signs, shop signs, landmarks", "other"]),
    T("Variety", ["historic", "local", "national", "non-standard", "regional", "standard", "unclear", "other"]),
]

# Enabled in a brand-new project (library keys)
DEFAULT_TAXONOMIES = ["directedness"]          # language / script is always there (it is not a taxonomy); add more in Settings → Taxonomies

# Script names offered in the language/script pair editor (extend freely, e.g. Georgian already included)
SCRIPTS = ["Arabic", "Armenian", "Batak", "Bengali (Bangla)", "Berber (Tifinagh)", "Burmese", "Cherokee", "Chinese", "Cyrillic",
           "Devanagari", "Ethiopic (Ge'ez)", "Hebrew", "Georgian", "Glagolitic", "Greek", "Gujarati", "Gurmukhi", "Japanese",
           "Javanese (Carakan)", "Kannada", "Khmer", "Korean (Hangul)", "Lao", "Latin", "Lontara", "Malayalam", "Mongolian",
           "Oriya (Odia)", "Sinhala", "Syllabics (Canadian Aboriginal)", "Tamil", "Telugu", "Thaana", "Thai", "Tibetan",
           "Uyghur", "Yi", "Other"]

# Languages likely to appear in Georgia: ticked by default (see DEFAULT_LANGUAGES). International and Und are always offered.
GEORGIA_LANGUAGES = ["Georgian", "Russian", "English", "Armenian", "Azerbaijani", "Turkish", "Ukrainian", "Ossetian", "Abkhaz",
                     "Mingrelian", "Svan", "Kurdish", "Persian", "Arabic", "Greek", "German", "French", "Chinese", "Hebrew",
                     "International", "Und"]
# Also available in Settings, but unticked at the start
OTHER_LANGUAGES = ["Finnish", "Swedish", "Estonian", "Kyrgyz", "Kazakh", "Uzbek", "Turkmen", "Italian", "Spanish", "Polish", "Romanian",
                   "Bulgarian", "Hungarian", "Czech", "Dutch", "Portuguese", "Belarusian", "Hindi", "Japanese", "Korean"]
LANGUAGES = GEORGIA_LANGUAGES + OTHER_LANGUAGES

# Per-city defaults for a NEW project (language, script) pairs; one click per pair on every sign
CITIES = {
    # default: language/script suggestions and quick pairs for Georgia
    "georgia": {"title": "Georgia LL annotator",
                "pairs": [["Georgian", "Georgian"], ["Russian", "Cyrillic"], ["English", "Latin"], ["Armenian", "Armenian"],
                          ["Azerbaijani", "Latin"], ["International", ""], ["Und", ""]]},
    "helsinki": {"title": "Helsinki LL annotator",
                 "pairs": [["Finnish", "Latin"], ["Swedish", "Latin"], ["English", "Latin"], ["Russian", "Cyrillic"],
                           ["International", ""], ["Und", ""]]},
    "bishkek": {"title": "Bishkek LL annotator",
                "pairs": [["Kyrgyz", "Cyrillic"], ["Russian", "Cyrillic"], ["English", "Latin"], ["International", ""], ["Und", ""]]},
    "blank": {"title": "LL annotator", "pairs": []},
}

# Languages / scripts offered (ticked) in a NEW project; tick more or fewer in Settings
DEFAULT_LANGUAGES = list(GEORGIA_LANGUAGES)
DEFAULT_SCRIPTS = ["Georgian", "Latin", "Cyrillic", "Armenian", "Arabic", "Greek", "Hebrew", "Chinese", "Other"]


# ---------------------------------------------------------------------------
# Starter configs for the web version. A user picks one when a folder has no
# project yet (or opens the page with ?config=<key>). Languages / scripts listed
# here are ticked; the rest of LANGUAGES / SCRIPTS stays available in Settings.
# ---------------------------------------------------------------------------
STARTERS = {
    "blank": {"title": "Empty project",
              "note": "No language buttons yet. You add your own languages and scripts in Settings.",
              "pairs": [],
              "languages": ["English", "International", "Und"],
              "scripts": ["Latin", "Cyrillic", "Arabic", "Greek", "Other"]},
    "georgia": {"title": "Georgia",
                "note": "Georgian, Russian, English, Armenian, Azerbaijani …",
                "pairs": CITIES["georgia"]["pairs"],
                "languages": list(GEORGIA_LANGUAGES),
                "scripts": list(DEFAULT_SCRIPTS)},
    "helsinki": {"title": "Helsinki",
                 "note": "Finnish, Swedish, English, Russian …",
                 "pairs": CITIES["helsinki"]["pairs"],
                 "languages": ["Finnish", "Swedish", "English", "Russian", "Estonian", "German", "French", "Italian", "Spanish",
                               "Chinese", "Japanese", "Arabic", "International", "Und"],
                 "scripts": ["Latin", "Cyrillic", "Arabic", "Chinese", "Japanese", "Greek", "Other"]},
    "bishkek": {"title": "Bishkek",
                "note": "Kyrgyz, Russian, English …",
                "pairs": CITIES["bishkek"]["pairs"],
                "languages": ["Kyrgyz", "Russian", "English", "Kazakh", "Uzbek", "Turkish", "Chinese", "Arabic", "International", "Und"],
                "scripts": ["Cyrillic", "Latin", "Arabic", "Chinese", "Other"]},
}
DEFAULT_STARTER = "blank"
