# Linguistic Landscape Annotator

This is a tool for annotating **linguistic landscape** photos in your web browser. You can draw boxes around the signs in your photos and note their languages, scripts and categories (concept, discourse, directedness, form …) and blue faces, plates, and sensitive information on your photos. You can also group signs by owner (actor) and save all data as an Excel or JSON file.

**Your photos stay on your computer.** Nothing is uploaded to an external server where the owner of this repository or someone else can see it.

I embedded the taxonomies and categories used in [Lingscape](https://lingscape.app/taxonomies.html) in this project. If you wish, you can add your own category for the annotation. You can also add or remove classes in the existing categories. The tool is quite flexible in this sense.

## How to use it

1. Open the tool (open [GitHub Pages address](https://Koras0ff.github.io/linguistic-landscape-annotator/), or download `index.html` in this folder and run it on your computer).
2. Click **Open photo folder** and choose the folder with your photos. The photos can be in one folder or in sub-folders. The accepted image formats are JPG, PNG, WebP or HEIC (iPhone photos).
3. For a new folder, choose a starting setup. Then start annotating.

Your work is saved in the photo folder, in a file called `ll_project.json`. To continue later, open the same folder again.

| Browser | What happens |
|---|---|
| Chrome, Edge, Opera (on a computer) | The tool saves your work in the photo folder by itself. |
| Firefox, Safari | The tool cannot save into the folder. Your work is kept in the browser. Click **Save project file** from time to time and put the downloaded `ll_project.json` into the photo folder. |

I personally use Opera while testing this tool, and I would recommend using Chrome, Edge, or Opera. But, Firefox and Safari are also usable.

Phones and tablets do not work. The **Guide** button in the tool explains everything step by step.

### Saving and backups

- The box at the top right shows if your work is saved: **green** = saved in the folder, **orange** = only in this browser (Firefox/Safari), **red** = not saved. If it turns red, a bar appears with **Allow saving** and **Download a copy**.
- `ll_project.json` is made with your first box, so opening a wrong folder leaves nothing behind.
- If you open a sub-folder (for example "Tbilisi" inside "Georgia LL 2026") or the folder above by mistake, the tool tells you and offers to open the right one.
- The tool makes backups by itself: after every 50 new signs, every 30 minutes of work, once a day, and before bigger steps such as an import. They are in the folder `ll_backups` (or in the browser, in Firefox/Safari). **Settings → Backups** brings back any of them.
- If the browser and the project file have different versions, you see both and choose one. The other one is kept as a backup.
- Photos that were moved or renamed are found again by their file name.
- If the same project is open in two tabs, only the first tab saves.
- If you close the tab before your work is saved, you get a warning.

### Working in a team

One person can share the labels as a **team setup** (Settings → Config ID & sharing → *Copy team setup code* or *Download team setup file*). The others then can load it, and everyone will have the same **Config ID**. The same Config ID means the same labels: the same label lists and sub-labels, and the same choice between one or several labels. Language buttons, language lists, descriptions and "required" do not count, so everyone can set these up as they like. 

The ConfigID setting is my solution to cowork in this static website. Alternatively, you can just let each other know which labels you use.

- A team setup is **locked** to ensure that nobody changes the labels by mistake. However, you can unlock it.
- If someone adds labels, Settings shows what is different. They can share their version as the new team setup (it gets a new Config ID), or go back to the team's labels.
- **Settings → Combine projects** adds your colleagues' work to your project. By doing so, labels that someone added are added for everyone. If two people changed the same label in different ways, the tool stops and shows it.

A link can choose the starting setup for new projects, for example `https://Koras0ff.github.io/linguistic-landscape-annotator/?config=georgia`. The setups (Empty, Georgia, Helsinki, Bishkek) are in `tools/presets_src/presets.py`.
Currently, the presets cover Georgia, Helsinki, and Bishkek. They are mainly used for providing a different label scheme for each country. For instance, the Georgia setup automatically adds the Georgia language to the language list while Helsinki adds Finnish. So, selecting Empty does not hurt that much if your data is not from one of these places.

### Keys (press `?` in the tool for all of them)

`S` sign box · `B` blur box · `1–9` language buttons · `L` type a language · `C` copy from the sign before · `Enter` photo finished · `X` leave photo out · `N` next unfinished photo · `E` next sign that needs something · `←` `→` photos · `Ctrl+Z` undo

## The structure of the repository
If you will just use the tool, you do not need to know the structure. I just want to document it here for people who would like to reimplement or change the tool.
```
index.html, app.js, app.css   the tool
presets.js                    label lists and starting setups (made by tools/build_presets.py)
vendor/                       helper libraries: exifr (photo locations), SheetJS (Excel export), heic2any (iPhone photos)
fonts/                        IBM Plex Sans / Mono
tools/
  presets_src/presets.py      change label lists, languages and setups here …
  build_presets.py            … then run this to update presets.js
  make_offline.py             puts everything into one HTML file (for e-mail or USB, works without internet)
  merge_projects.py           combines several ll_project.json files (same rules as Combine projects)
  convert_heic.py             turns iPhone photos into JPG (optional; faster for large collections)
  test_web.py                 browser test of the tool
  test_saving.py              tests of saving, backups, wrong folders, moved photos, combining, two tabs
  test_team.py                tests of team setups and the Config ID
  test_merge.py               tests of merge_projects.py
```

The Python scripts have a settings block at the top. Set the paths there and press Run in VS Code.

`ll_project.json` contains the setup (label lists, language buttons, languages, scripts), the photos (status, size, location), the boxes, the signs (languages, scripts, labels, annotator), the actors and the team setup. The Excel export has one sheet each for photos, signs, boxes, actors, blur boxes and the setup.

## Licence and contact

Linguistic Landscape Annotator © 2026 Enes Yılandiloğlu.

The tool is released under the [MIT licence](LICENSE). Anyone may use, copy, change and share it, also in other projects, as long as the copyright line and the licence text stay with it.

If you use LL Annotator in research, please mention it, e.g.: *Yılandiloğlu, E. (2026). LL Annotator. https://github.com/Koras0ff/linguistic-landscape-annotator*

The parts made by others (Excel reading and writing, photo location, iPhone photos, fonts) keep their own licences. They are listed in `THIRD_PARTY_NOTICES.md`, with the full texts in `licenses/`.

Contact: enes.yilandiloglu@helsinki.fi
