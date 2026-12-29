<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/banner/filecab-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/banner/filecab-banner-light.png">
  <img alt="fileCAB: Your files, letters and books in one quiet cabinet." src="docs/banner/filecab-banner-light.png" width="100%">
</picture>

# THE FILE CABINET · cc.tfc

[![Surface System · ROM DECK](https://img.shields.io/badge/Surface%20System-ROM%20DECK-6d28d9?style=flat-square&labelColor=b45309)](https://github.com/meandgrok/rom-deck-surface)

**Early-stage production — runs.**

Version 0.1.8 · [Changes](CHANGELOG.md)

A local folder and connector hub by Dani and Grok · ALICE_BOX ([alicebox.io](https://alicebox.io), [dani@alicebox.io](mailto:dani@alicebox.io)), shared as part of [me & grok](https://github.com/meandgrok).

THE FILE CABINET is a cabinet of folder connectors. A connector is a named
folder on this machine; the cabinet only reads and writes paths inside a
connector's folder. On first start it connects a folder for your own files and a Help folder.
Other apps can register their folders to it. Inside a connector you get a file list and a preview, and Pop lifts a
file into its own window for editing text and code or previewing images and
documents.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/filecab-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/filecab-light.png">
  <img alt="fileCAB showing a preview of the letter Sunday by the sea, beside a folder tree of letters, pictures, and recipes." src="docs/screenshots/filecab-light.png" width="100%">
</picture>

- **Folders and connectors:** add, rename, reorder, star, colour, and give
  icons to connectors, then browse, search, create, rename, move, and trash
  files and folders inside them. Trashed items stay recoverable.
- **Rose containers:** browse `.rosedoc` documents and `.roseimg` picture
  packages as single items, read their cabinet metadata and note chips, and
  see a read-only crate report.
- **DXE seals:** inspect `.dxe` envelopes and check their DXE Seal v1
  signatures with the vendored verifier, read-only.
- **This computer only:** the server binds `127.0.0.1` and is never exposed
  to the LAN.

Port: **43179** (loopback only, `127.0.0.1`).

## Quick start

Python 3.9 or newer. The server uses only the Python standard library (PyYAML
and the DXE verifier are vendored), and the page is plain HTML, CSS, and
JavaScript, so nothing needs to be installed. Node.js is only needed to run
the JavaScript tests.

From the repository root:

```
python run-standalone.py
```

This starts the server and opens [http://127.0.0.1:43179/](http://127.0.0.1:43179/)
in your browser. Use `python run-standalone.py --no-open` to start it without
opening a browser, and press Ctrl+C to stop it. On Windows, `run.bat` does the
same thing.

You can also start the server directly:

```
python prod/tfc_sys/server.py
```

then open [http://127.0.0.1:43179/](http://127.0.0.1:43179/) yourself.

Set `TFC_PORT` to use a port other than 43179.

## Where data lives

On its own, with no shared `mypi.yaml` above the repository and no
`MYPI_ROOT`, THE FILE CABINET keeps its data in its own `store/` folder:

| Path | What it is |
|---|---|
| `store/connectors.yaml` | the connector list; created empty on first start |
| `store/notes.yaml` | optional notes settings (for example a different blotters folder) |
| `store/blotters/` | note-chip masters |
| `store/icons/` | connector icons |
| `store/pictures-cache/` | the picture catalog cache |
| `store/protected.txt` | optional: folder or file names that stay read-only from the cabinet, one per line, case-insensitive |

The connector list, notes settings, blotters, icons, and `protected.txt` are
local data and are not tracked by git.

Inside an updated Rosewood OS, the cabinet uses the shared folder list,
.mypi/connectors.yaml. Rosewood adds each app's files folder to this list
automatically, and fileFIND searches the same folders. Removing a connector
keeps it removed until you add it back.

If a shared `mypi.yaml` (or `MYPI_ROOT`) is found above the repository, as
inside the Pocket ROM collection it came from, the cabinet uses the shared
connectors list and shared library named there instead, and the bundled
library in `prod/tfc_sys/vendor/cabs/` is only a fallback. On an earlier version
of Rosewood without a shared list, the cabinet keeps using the list it used
before, usually its own store folder.

Locked diary content and diary nights in the trash cannot be added as
connectors, and their contents are not shown or searched.

## Tests

From `prod/tfc_sys/`:

```
cd prod/tfc_sys
python -m pytest -q test_cabinet_lib.py test_cabinet_search.py test_ctxmenu.py test_pack_picture.py test_plate.py

node tests/test_md.js
node test_plate.js
node test_navhist.js
node test_ctxmenu.js
node test_savekeys.js
node test_mindset_place.js
```

The UI smoke test in `test_cabinet_search.py` uses headless Chrome when it is
installed and skips otherwise.

## Running inside a ROM desk

Inside the Pocket ROM desk this app came from, THE FILE CABINET opens as a
desk-sized window (980×680) through the desk's window host.
`prod/run-in-deck-host.py` is kept for that setup; it needs the desk's window
host, which is not part of this repository. On its own, use
`run-standalone.py` as above.

## Layout

| Path | What it is |
|---|---|
| `run-standalone.py` | starts the server and opens it in the browser |
| `run.bat` | Windows launcher that calls `run-standalone.py` |
| `prod/tfc_sys/server.py` | loopback-only HTTP server |
| `prod/tfc_sys/index.html`, `app.js`, `app.css` | the cabinet page |
| `prod/tfc_sys/cabinet_search.py` | search across connectors |
| `prod/tfc_sys/dxe_view.py`, `dxe.js`, `vendor/dxe/` | read-only DXE seal inspection and verifier |
| `prod/tfc_sys/vendor/cabs/` | bundled Rose container library (rosedoc, roseimg, note chips, connectors) |
| `prod/tfc_sys/vendor/yaml/`, `vendor/cabs/vendor/yaml/` | vendored PyYAML |
| `prod/run-in-deck-host.py` | launcher for the ROM desk window host (not included here) |
| `rom.manifest` | desk manifest (title, port, window size) |
| `store/` | local data (see above) |
