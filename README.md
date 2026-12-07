# Linguistic Landscape Annotator

This is a tool for annotating **linguistic landscape** photos in your web browser. You can draw boxes around the signs in your photos, note their languages, scripts and categories (concept, discourse, directedness, form …), and mark faces, number plates and other sensitive information for blurring. You can also group signs by owner (actor) and save all data as an Excel or JSON file.

**Your photos stay on your computer.** Nothing is uploaded to an external server, so neither the owner of this repository nor anyone else can see them.

I embedded the taxonomies and categories used in [Lingscape](https://lingscape.app/taxonomies.html) in this project. If you wish, you can add your own category for the annotation. You can also add or remove classes in the existing categories. The tool is quite flexible in this sense.

### How this tool differs from Lingscape

[Lingscape](https://lingscape.app/index.html) (University of Luxembourg) is a well-known tool in linguistic landscape research. It is a citizen science project built around a mobile app for Android and iOS. Participants photograph signs with their phones and upload them to a shared online map, where everyone can explore them. Lingscape is therefore designed for collecting data together with the public.

This tool serves a different step of the work. It is not an app and it does not collect photos. It runs in the web browser and is meant for researchers who already have a collection of photos, for example from fieldwork. The photos stay on your own computer and nothing is uploaded or published. You can mark each sign with a box, blur faces in the photo, record languages and scripts in the sign, and label it with your own categories, alone or in a team. The results can be exported as Excel or JSON files for your own analysis. I think Lingscape has better support for teams. You can still use Lingscape for collecting and sharing photos with the public, and use this tool for detailed annotation of your dataset.

## How to use it

1. Open the tool: go to the [GitHub Pages address](https://Koras0ff.github.io/linguistic-landscape-annotator/), or download this repository and open `index.html` on your computer.
2. Click **Open photo folder** and choose the folder with your photos. The photos can be in one folder or in sub-folders. The accepted image formats are JPG, PNG, WebP or HEIC (iPhone photos).
3. For a new folder, choose a starting setup. Then start annotating.

Your work is saved in the photo folder, in a file called `ll_project.json`. To continue later, open the same folder again.

| Browser | What happens |
|---|---|
| Chrome, Edge, Opera (on a computer) | The tool saves your work in the photo folder by itself. |
| Firefox, Safari | The tool cannot save into the folder. Your work is kept in the browser. Click **Save project file** from time to time and put the downloaded `ll_project.json` into the photo folder. |

I use Opera to test this tool, and I recommend Chrome, Edge or Opera. However, Firefox and Safari can also be used.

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

One person can share the labels as a **team setup** (Settings → Config ID & sharing → *Copy team setup code* or *Download team setup file*). The others can then load it, and everyone will have the same **Config ID**. The same Config ID means the same labels: the same label lists and sub-labels, and the same choice between one or several labels. Language buttons, language lists, descriptions and "required" do not count, so everyone can set these up as they like.

The Config ID is my solution for working together on a static website like this one. Alternatively, you can simply tell each other which labels you use.

- A team setup is **locked** to ensure that nobody changes the labels by mistake. However, you can unlock it.
- If someone adds labels, Settings shows what is different. They can share their version as the new team setup (it gets a new Config ID), or go back to the team's labels.
- **Settings → Combine projects** adds your colleagues' work to your project. Labels that someone added are then added for everyone. If two people changed the same label in different ways, the tool stops and shows it.

A link can choose the starting setup for new projects, for example `https://Koras0ff.github.io/linguistic-landscape-annotator/?config=georgia`. The setups (Empty, Georgia, Helsinki, Bishkek) are in `tools/presets_src/presets.py`.

Currently, there are presets for Georgia, Helsinki and Bishkek. They mainly give each place its own language buttons and language list. For instance, the Georgia setup adds Georgian to the language list, while the Helsinki setup adds Finnish. If your data is not from one of these places, choosing Empty works just as well.

### Keys (press `?` in the tool for all of them)

`S` sign box · `B` blur box · `1–9` language buttons · `L` type a language · `Enter` photo finished · `X` leave photo out · `N` next unfinished photo · `E` next sign that needs something · `←` `→` photos · `Ctrl+Z` undo

## The structure of the repository

If you only want to use the tool, you do not need to know the structure. I document it here for people who would like to reimplement or change the tool.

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

If you use the Linguistic Landscape Annotator in your research, please cite it, e.g.: *Yılandiloğlu, E. (2026). Linguistic Landscape Annotator. https://github.com/Koras0ff/linguistic-landscape-annotator*

The parts made by others (Excel reading and writing, photo location, iPhone photos, fonts) keep their own licences. They are listed in `THIRD_PARTY_NOTICES.md`, with the full texts in `licenses/`.

Contact: enes.yilandiloglu@helsinki.fi
