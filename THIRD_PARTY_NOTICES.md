# Third-party components

Linguistic Landscape Annotator itself is © 2026 Enes Yılandiloğlu and licensed under the MIT licence (see `LICENSE`). The components below were made by others. They are not covered by that licence; each keeps its own licence. All of them are needed:

| Component | What it is used for | Version | Licence | Files | Licence text |
|---|---|---|---|---|---|
| [SheetJS Community Edition](https://sheetjs.com) | Excel export and import | 0.20.3 (from https://cdn.sheetjs.com) | Apache-2.0 | `vendor/xlsx.full.min.js` | `licenses/SheetJS-Apache-2.0.txt` |
| [exifr](https://github.com/MikeKovarik/exifr) | Reading the location and date of photos | 7.1.3 (lite) | MIT | `vendor/exifr.lite.umd.js` | `licenses/exifr-MIT.txt` |
| [heic2any](https://github.com/alexcorvi/heic2any) | Opening iPhone photos (HEIC) | 0.0.4 | MIT | `vendor/heic2any.min.js` | `licenses/heic2any-MIT.txt` |
| [libheif](https://github.com/strukturag/libheif) (included inside heic2any) | Decoding HEIC images | as bundled in heic2any 0.0.4 | LGPL-3.0 | inside `vendor/heic2any.min.js` | `licenses/libheif-LGPL-3.0.txt`, `licenses/GPL-3.0.txt` |
| [IBM Plex Sans / Mono](https://github.com/IBM/plex) | Fonts | via Fontsource 5.x | SIL OFL 1.1 | `fonts/ibm-plex-*` | `fonts/OFL.txt` |

The files in `vendor/` are unmodified copies of the published releases. libheif is kept in its own file (`vendor/heic2any.min.js`), loaded only when an iPhone photo is opened, and can be replaced with another build of heic2any/libheif.
