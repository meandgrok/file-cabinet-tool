"""Search across connected cabinet folders. Synthetic fixtures only.

On Windows, keep the complete console log (the HTTP thread writes there):

    set PYTHONUNBUFFERED=1
    python -m unittest test_cabinet_search -v > tfc-search-win.txt 2>&1

PowerShell:

    $env:PYTHONUNBUFFERED = "1"
    python -m unittest test_cabinet_search -v 2>&1 | Tee-Object -FilePath tfc-search-win.txt

A skipped test names the OS limit. If a server thread fails, its traceback is in that file.
"""

from __future__ import annotations

import base64
import json
import os
import secrets
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import traceback
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cabinet_search
import server

HERE = Path(__file__).resolve().parent
CHROME = os.environ.get("TFC_CHROME", "/usr/local/bin/google-chrome")


class SearchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.saved = {
            "STORE": server.STORE,
            "CONNECTORS": server.CONNECTORS,
        }
        if hasattr(server, "CONNECTORS_JSON"):
            self.saved["CONNECTORS_JSON"] = server.CONNECTORS_JSON
            server.CONNECTORS_JSON = self.root / "no-old.json"
        server.STORE = self.root / "store"
        server.STORE.mkdir()
        if hasattr(server, "_yaml_text"):
            server.CONNECTORS = server.STORE / "connectors.yaml"
        else:
            server.CONNECTORS = server.STORE / "connectors.json"
        self.rows: list[dict] = []
        self.flush()

    def tearDown(self) -> None:
        server.STORE = self.saved["STORE"]
        server.CONNECTORS = self.saved["CONNECTORS"]
        if "CONNECTORS_JSON" in self.saved:
            server.CONNECTORS_JSON = self.saved["CONNECTORS_JSON"]
        self.tmp.cleanup()

    def flush(self) -> None:
        doc = {"schema": server.SCHEMA, "sku": server.SKU, "connectors": self.rows}
        if hasattr(server, "_yaml_text"):
            server.CONNECTORS.write_text(server._yaml_text(doc), encoding="utf-8")
        else:
            server.CONNECTORS.write_text(json.dumps(doc), encoding="utf-8")

    def connect(self, name: str, folder: Path, cid: str = "") -> str:
        cid = cid or secrets.token_hex(4)
        folder.mkdir(parents=True, exist_ok=True)
        self.rows.append({"id": cid, "name": name, "path": str(folder)})
        self.flush()
        return cid

    def hits(self, query: str, cid: str = "", **kw) -> dict:
        return cabinet_search.search(query, cid, server, **kw)

    def test_blank_query_does_not_walk(self) -> None:
        folder = self.root / "alpha"
        (folder / "a.txt").parent.mkdir()
        (folder / "a.txt").write_text("river reed", encoding="utf-8")
        self.connect("Alpha", folder)
        walked = {"n": 0}
        real = cabinet_search.os.walk

        def wrapped(*args, **kwargs):
            walked["n"] += 1
            return real(*args, **kwargs)

        cabinet_search.os.walk = wrapped
        try:
            out = self.hits("   \n")
        finally:
            cabinet_search.os.walk = real
        self.assertTrue(out["ok"])
        self.assertTrue(out["empty"])
        self.assertEqual(out["hits"], [])
        self.assertEqual(out["scanned"], 0)
        self.assertEqual(walked["n"], 0)

    def test_name_title_text_crate_and_note(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        (folder / "field-notes.txt").write_text("river reed grows here", encoding="utf-8")
        (folder / "Shelf").mkdir()
        (folder / "Shelf" / "kept.log").write_text("nothing special", encoding="utf-8")
        rose = folder / "copper-lantern.rosedoc"
        rose.mkdir()
        (rose / "rosedoc.yaml").write_text(
            "title: Copper Lantern\ncrate: crate.0123456789abcdef\n",
            encoding="utf-8",
        )
        (rose / "file.md").write_text(
            "---\ntitle: Copper Lantern\n---\nThe wick is made of river reed.\n",
            encoding="utf-8",
        )
        (rose / "meta.yaml").write_text("place: kiln door\n", encoding="utf-8")
        notes = rose / "notes"
        notes.mkdir()
        (notes / "ab-moss-abcd1234.chip").write_text(
            "title: side note\nbody: phosphorescent moss\n",
            encoding="utf-8",
        )
        (folder / "bare.md").write_text("# Kiln Door\n\nThe bricks are warm.\n", encoding="utf-8")
        (folder / "page.html").write_text(
            "<html><head><title>Zinc Window</title></head><body>glass</body></html>",
            encoding="utf-8",
        )
        (folder / "tool.py").write_text("token_zzcode = 1\n", encoding="utf-8")
        cid = self.connect("Alpha", folder)
        other = self.root / "beta"
        other.mkdir()
        (other / "only-beta.txt").write_text("beta-only-phrase", encoding="utf-8")
        bid = self.connect("Beta", other)

        names = self.hits("field-notes")
        self.assertEqual([h["rel"] for h in names["hits"]], ["field-notes.txt"])
        self.assertEqual(names["hits"][0]["where"], "name")

        title = self.hits("copper lantern")
        self.assertTrue(title["hits"])
        self.assertEqual(title["hits"][0]["where"], "title")
        self.assertEqual(title["hits"][0]["rel"], "copper-lantern.rosedoc")
        self.assertEqual(title["hits"][0]["title"], "Copper Lantern")
        self.assertTrue(title["hits"][0]["rel"].endswith(".rosedoc"))
        self.assertFalse(any(h["rel"].endswith("file.md") for h in title["hits"]))

        text = self.hits("river reed")
        rels = [h["rel"] for h in text["hits"]]
        self.assertIn("field-notes.txt", rels)
        self.assertIn("copper-lantern.rosedoc", rels)
        rose_hit = next(h for h in text["hits"] if h["rel"].endswith(".rosedoc"))
        self.assertIn("river reed", rose_hit["snippet"].lower())
        self.assertIn("Alpha", rose_hit["context"])

        moss = self.hits("phosphorescent")
        self.assertEqual(len(moss["hits"]), 1)
        self.assertEqual(moss["hits"][0]["rel"], "copper-lantern.rosedoc")
        self.assertEqual(moss["hits"][0]["where"], "text")
        self.assertIn("notes/", moss["hits"][0]["via"])

        crate = self.hits("crate.0123456789ABCDEF")
        self.assertEqual(crate["hits"][0]["where"], "crate")
        self.assertEqual(crate["hits"][0]["crate"], "crate.0123456789ABCDEF")

        heading = self.hits("kiln door")
        self.assertTrue(any(h["rel"] == "bare.md" and h["where"] == "title" for h in heading["hits"]))
        html = self.hits("zinc window")
        self.assertTrue(any(h["rel"] == "page.html" and h["where"] == "title" for h in html["hits"]))
        code = self.hits("token_zzcode")
        self.assertEqual(code["hits"][0]["rel"], "tool.py")
        self.assertEqual(code["hits"][0]["kind"], "code")

        scoped = self.hits("beta-only-phrase", cid)
        self.assertEqual(scoped["hits"], [])
        self.assertEqual(scoped["scope"], "connector")
        wide = self.hits("beta-only-phrase")
        self.assertEqual(wide["hits"][0]["c"], bid)
        self.assertEqual(self.hits("field-notes", bid)["hits"], [])

        folder_hit = self.hits("Shelf")
        self.assertEqual(folder_hit["hits"][0]["kind"], "dir")
        self.assertEqual(folder_hit["hits"][0]["rel"], "Shelf")

        mixed = self.hits("lantern reed")
        self.assertTrue(any(h["rel"] == "copper-lantern.rosedoc" for h in mixed["hits"]))

    def test_open_hit_round_trip(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        (folder / "Shelf").mkdir()
        (folder / "Shelf" / "kept.txt").write_text("open-me-please", encoding="utf-8")
        cid = self.connect("Alpha", folder, "abcd1234")
        found = self.hits("open-me-please")
        hit = found["hits"][0]
        self.assertEqual(hit["c"], cid)
        opened = server.read_file(hit["c"], hit["rel"])
        self.assertTrue(opened["ok"])
        self.assertIn("open-me-please", opened["text"])
        parent = hit["rel"].rsplit("/", 1)[0]
        listed = server.list_dir(hit["c"], parent)
        self.assertTrue(any(e["rel"] == hit["rel"] for e in listed["entries"]))
        as_dir = self.hits("Shelf")["hits"][0]
        listing = server.list_dir(as_dir["c"], as_dir["rel"])
        self.assertTrue(listing["ok"])
        self.assertTrue(any(e["name"] == "kept.txt" for e in listing["entries"]))

        port = self.serve()
        status, body = self.get_json(port, "/api/search", {"q": "open-me-please"})
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        status, opened = self.get_json(port, "/api/file", {"c": body["hits"][0]["c"], "p": body["hits"][0]["rel"]})
        self.assertEqual(status, 200)
        self.assertIn("open-me-please", opened["text"])
        status, err = self.get_json(port, "/api/search", {"q": "open-me-please", "c": "../secret"})
        self.assertEqual(status, 400)
        self.assertFalse(err["ok"])
        self.assertNotIn(str(self.root), json.dumps(body["hits"]))

    def test_scope_and_bad_connector(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        (folder / "inside.txt").write_text("inside-phrase", encoding="utf-8")
        cid = self.connect("Alpha", folder)
        outside = self.root / "outside.txt"
        outside.write_text("zzoutside-secret", encoding="utf-8")
        for hit in self.hits("inside-phrase")["hits"]:
            path = server.under_root(folder.resolve(), hit["rel"])
            self.assertIsNotNone(path)
            got = str(path.resolve())
            self.assertTrue(got.startswith(str(folder.resolve())))
            self.assertNotEqual(got, str(outside.resolve()))
        self.assertFalse(self.hits("nope", "not-a-connector")["ok"])
        self.assertEqual(self.hits("inside", cid)["hits"][0]["c"], cid)
        self.assertEqual(self.hits("inside", "a/../../etc")["ok"], False)
        self.assertEqual(self.hits("zzoutside-secret")["hits"], [])

    def test_symlink_escape_when_the_os_allows_it(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        (folder / "inside.txt").write_text("inside-phrase", encoding="utf-8")
        self.connect("Alpha", folder)
        outside = self.root / "outside.txt"
        outside.write_text("zzoutside-secret", encoding="utf-8")
        try:
            (folder / "alias.txt").symlink_to(outside)
            (folder / "outbox").symlink_to(self.root, target_is_directory=True)
        except OSError as exc:
            self.skipTest(
                "skipped: this OS refused a symlink "
                f"({exc.__class__.__name__} errno {getattr(exc, 'errno', '')}). "
                "Link escape is checked when symlink() succeeds."
            )
        out = self.hits("zzoutside-secret")
        self.assertEqual(out["hits"], [])
        self.assertNotIn("zzoutside-secret", json.dumps(out["hits"]))

    def test_binary_large_unreadable_and_escaped_name(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        png = folder / "photo-zzname.png"
        png.write_bytes(b"\x89PNG\r\n\x1a\n\x00zzuniquebinary-payload")
        big = folder / "big.txt"
        big.write_bytes(b"a" * 80 + b"zzonlyatend")
        bad = folder / "bad.txt"
        bad.write_bytes(b"hello \xff zzbadenc")
        # & and ' are legal Windows names and still break HTML if inserted raw.
        hostile = folder / "fish&chips'.txt"
        hostile.write_text("plain words", encoding="utf-8")
        self.connect("Alpha", folder)
        reads: list[Path] = []
        real = Path.read_bytes

        def wrapped(this, *args, **kwargs):
            reads.append(Path(this))
            return real(this, *args, **kwargs)

        Path.read_bytes = wrapped
        try:
            limits = cabinet_search.Limits(max_file_bytes=64)
            png_hit = self.hits("zzname", limits=limits)
            binary = self.hits("zzuniquebinary-payload", limits=limits)
            large = self.hits("zzonlyatend", limits=limits)
            garbled = self.hits("zzbadenc", limits=limits)
            shown = self.hits("fish&chips'", limits=limits)
        finally:
            Path.read_bytes = real
        self.assertEqual(png_hit["hits"][0]["where"], "name")
        self.assertNotIn("zzuniquebinary", json.dumps(png_hit))
        self.assertEqual(binary["hits"], [])
        self.assertEqual(large["hits"], [])
        self.assertTrue(large["truncated"])
        self.assertEqual(large["limit"], "bytes")
        self.assertEqual(garbled["hits"], [])
        self.assertTrue(png.resolve() not in [p.resolve() for p in reads])
        self.assertTrue(big.resolve() not in [p.resolve() for p in reads])
        self.assertEqual(shown["hits"][0]["name"], hostile.name)
        self.assertIn("fish&chips'", json.dumps(shown["hits"]))
        parsed = json.loads(json.dumps(shown["hits"]))
        self.assertEqual(parsed[0]["name"], "fish&chips'.txt")
        drawn = _render_search_hit(parsed[0], ["fish&chips'"])
        self.assertIn("fish&chips'", drawn["text"])
        self.assertIn("&amp;", drawn["html"])
        self.assertNotIn("fish&chips'", drawn["html"])
        self.assertEqual(drawn["imgs"], 0)
        # The < character cannot be a filename on Windows. The display check
        # still uses the same JSON a search response would carry.
        angle = "<img src=x onerror=alert(1)>.txt"
        synthetic = json.loads(json.dumps({
            "c": "abcd1234",
            "connector": "Alpha",
            "rel": angle,
            "name": angle,
            "title": "",
            "kind": "edit",
            "ext": ".txt",
            "where": "name",
            "via": "",
            "crate": "",
            "snippet": angle,
            "context": "Alpha · " + angle,
        }))
        self.assertIn(angle, json.dumps(synthetic))
        self.assertEqual(synthetic["name"], angle)
        drawn = _render_search_hit(synthetic, ["onerror"])
        self.assertEqual(drawn["imgs"], 0)
        self.assertIn(angle, drawn["text"])
        self.assertNotIn("<img", drawn["html"].replace("&lt;", ""))

    def test_angle_bracket_filename_when_the_os_allows_it(self) -> None:
        angle = "<img src=x onerror=alert(1)>.txt"
        folder = self.root / "alpha"
        folder.mkdir()
        path = folder / angle
        try:
            path.write_text("plain words", encoding="utf-8")
        except OSError as exc:
            self.skipTest(
                "skipped: this OS refused a filename containing < or > "
                f"({exc.__class__.__name__} errno {getattr(exc, 'errno', '')}). "
                "The <img display check uses a synthetic API hit in "
                "test_binary_large_unreadable_and_escaped_name."
            )
        self.connect("Alpha", folder)
        shown = self.hits("onerror")
        self.assertEqual(shown["hits"][0]["name"], angle)
        raw = json.dumps(shown["hits"])
        self.assertIn(angle, raw)
        self.assertEqual(json.loads(raw)[0]["name"], angle)

    def test_unreadable_input_when_chmod_denies_read(self) -> None:
        geteuid = getattr(os, "geteuid", None)
        if os.name == "nt" or geteuid is None:
            self.skipTest(
                "skipped: this OS cannot hide a file from this process with chmod. "
                "A read error is still skipped by the scanner (see cabinet_search._Engine._read)."
            )
        if geteuid() == 0:
            self.skipTest("skipped: chmod 0 does not hide a file from root")
        folder = self.root / "alpha"
        folder.mkdir()
        locked = folder / "locked-name.txt"
        locked.write_text("zz-hidden-body", encoding="utf-8")
        self.connect("Alpha", folder)
        locked.chmod(0)
        try:
            by_name = self.hits("locked-name")
            hidden = self.hits("zz-hidden-body")
        finally:
            locked.chmod(0o644)
        self.assertEqual(by_name["hits"][0]["where"], "name")
        self.assertEqual(hidden["hits"], [])
        deep = folder / "sealed"
        deep.mkdir()
        (deep / "hidden.txt").write_text("zz-sealed-body", encoding="utf-8")
        os.chmod(deep, 0)
        try:
            sealed = self.hits("zz-sealed-body")
        finally:
            os.chmod(deep, stat.S_IRWXU)
        self.assertTrue(sealed["ok"])
        self.assertEqual(sealed["hits"], [])

    def test_bounds_cancel_and_time(self) -> None:
        folder = self.root / "alpha"
        folder.mkdir()
        for i in range(30):
            (folder / f"n{i:02d}.txt").write_text(f"sharedword {i}", encoding="utf-8")
        self.connect("Alpha", folder)
        capped = self.hits("sharedword", limits=cabinet_search.Limits(max_results=2))
        self.assertEqual(len(capped["hits"]), 2)
        self.assertTrue(capped["truncated"])
        self.assertEqual(capped["limit"], "results")

        calls = {"n": 0}

        def cancel() -> bool:
            calls["n"] += 1
            return calls["n"] > 3

        stopped = self.hits("sharedword", cancel=cancel)
        self.assertEqual(stopped["limit"], "cancel")
        self.assertLess(stopped["scanned"], 30)

        class Clock:
            def __init__(self) -> None:
                self.n = 0

            def __call__(self) -> float:
                self.n += 1
                return float(self.n * 100)

        timed = self.hits("sharedword", clock=Clock(), limits=cabinet_search.Limits(max_seconds=3))
        self.assertEqual(timed["limit"], "time")
        self.assertLess(timed["scanned"], 30)
        self.assertLessEqual(cabinet_search.Limits().max_seconds, 5)

        few = self.hits("sharedword", limits=cabinet_search.Limits(max_entries=2))
        self.assertEqual(few["limit"], "files")
        self.assertLess(few["scanned"], 30)

    def test_js_syntax_and_escaped_dom_source(self) -> None:
        subprocess.check_call(["node", "--check", str(HERE / "app.js")], stdout=subprocess.DEVNULL)
        js = (HERE / "app.js").read_text(encoding="utf-8")
        block = js[js.index("function searchForm"): js.index("function renderHome")]
        self.assertNotIn("innerHTML", block)
        self.assertIn("textContent", block)
        self.assertIn("createTextNode", block)
        self.assertIn("/api/search", block)
        self.assertIn("AbortController", block)
        self.assertIn("All connectors", block)
        self.assertIn("This connector", block)

    def test_ui_smoke(self) -> None:
        if not Path(CHROME).is_file() and not os.path.exists(CHROME):
            chrome = shutil_which("google-chrome")
            if not chrome:
                self.skipTest(
                    "skipped: chrome is not installed. "
                    "The <img display check still runs in "
                    "test_binary_large_unreadable_and_escaped_name via the real searchHitButton."
                )
        folder = self.root / "alpha"
        folder.mkdir()
        rose = folder / "copper-lantern.rosedoc"
        rose.mkdir()
        (rose / "rosedoc.yaml").write_text("title: Copper Lantern\ncrate: crate.AABBCCDDEEFF0011\n", encoding="utf-8")
        (rose / "file.md").write_text(
            "---\ntitle: Copper Lantern\n---\nThe wick is made of river reed.\n",
            encoding="utf-8",
        )
        (folder / "fish&chips'.txt").write_text("plain words", encoding="utf-8")
        self.connect("Alpha", folder, "aaaabbbb")
        port = self.serve()
        shots = Path(os.environ.get("TFC_SMOKE_DIR", self.root / "shots"))
        shots.mkdir(parents=True, exist_ok=True)
        ui = _Chrome(CHROME if Path(CHROME).is_file() else "google-chrome")
        try:
            ui.open(f"http://127.0.0.1:{port}/")
            ui.wait("document.querySelector('.cab-search input') ? 'yes' : ''")
            started = ui.eval(
                """(function () {
                  window.__realFetch = window.fetch;
                  window.fetch = function (url, opts) {
                    if (String(url).indexOf('/api/search') >= 0) {
                      return new Promise(function (ok, no) {
                        setTimeout(function () { window.__realFetch(url, opts).then(ok, no); }, 600);
                      });
                    }
                    return window.__realFetch(url, opts);
                  };
                  var input = document.querySelector('.cab-search input');
                  input.value = 'river reed';
                  input.dispatchEvent(new Event('input', {bubbles:true}));
                  document.querySelector('.cab-search').requestSubmit();
                  return document.body.innerText.indexOf('Searching') >= 0 ? 'searching' : document.body.innerText.slice(0, 240);
                })()"""
            )
            self.assertEqual(started, "searching")
            ui.wait("document.querySelector('.search-hit') ? 'hit' : ''")
            ui.shot(shots / "search-results.png")
            opened = ui.eval(
                """(function () {
                  var hits = [].slice.call(document.querySelectorAll('.search-hit'));
                  var hit = hits.filter(function (h) { return h.textContent.indexOf('copper-lantern') >= 0; })[0];
                  if (!hit) return 'missing';
                  hit.click();
                  return 'clicked';
                })()"""
            )
            self.assertEqual(opened, "clicked")
            ui.wait("document.body.innerText.indexOf('river reed') >= 0 && document.querySelector('.stage') ? 'open' : ''")
            ui.shot(shots / "search-opened.png")
            amped = ui.eval(
                """(function () {
                  var input = document.querySelector('.cab-search input');
                  input.value = "fish&chips'";
                  input.dispatchEvent(new Event('input', {bubbles:true}));
                  document.querySelector('.cab-search').requestSubmit();
                  return 'sent';
                })()"""
            )
            self.assertEqual(amped, "sent")
            ui.wait("document.body.innerText.indexOf('fish&chips') >= 0 && document.querySelector('.search-hit') ? 'amp' : ''")
            amp_report = ui.eval(
                """(function () {
                  var hit = document.querySelector('.search-hit');
                  return {text: hit.textContent, html: hit.innerHTML};
                })()"""
            )
            self.assertIn("fish&chips'", amp_report["text"])
            self.assertIn("&amp;", amp_report["html"])
            self.assertNotIn("fish&chips'", amp_report["html"])
            escaped = ui.eval(
                """(function () {
                  var angle = '<img src=x onerror=alert(1)>.txt';
                  window.fetch = function (url, opts) {
                    if (String(url).indexOf('/api/search') >= 0) {
                      var body = JSON.stringify({
                        ok: true, empty: false, truncated: false, limit: '',
                        terms: ['onerror'],
                        hits: [{
                          c: 'aaaabbbb', connector: 'Alpha', rel: angle, name: angle,
                          title: '', kind: 'edit', ext: '.txt', where: 'name', via: '',
                          crate: '', snippet: angle, context: 'Alpha · ' + angle
                        }]
                      });
                      return Promise.resolve(new Response(body, {
                        headers: {'Content-Type': 'application/json'}
                      }));
                    }
                    return window.__realFetch(url, opts);
                  };
                  var input = document.querySelector('.cab-search input');
                  input.value = 'onerror';
                  input.dispatchEvent(new Event('input', {bubbles:true}));
                  document.querySelector('.cab-search').requestSubmit();
                  return 'sent';
                })()"""
            )
            self.assertEqual(escaped, "sent")
            ui.wait("document.body.innerText.indexOf('onerror') >= 0 && document.querySelector('.search-hit') ? 'esc' : ''")
            report = ui.eval(
                """(function () {
                  var hit = document.querySelector('.search-hit');
                  return {text: hit.textContent, imgs: hit.querySelectorAll('img').length, html: hit.innerHTML};
                })()"""
            )
            self.assertEqual(report["imgs"], 0)
            self.assertIn("<img src=x onerror=alert(1)>", report["text"])
            self.assertNotIn("<img", report["html"].replace("&lt;", ""))
            ui.shot(shots / "search-escaped.png")
        finally:
            ui.close()

    def test_lan_gate_blocks_remote_search(self) -> None:
        src = Path(server.__file__).read_text(encoding="utf-8")
        if "def _locked" not in src:
            self.skipTest("this tree has no LAN gate")
        lan = self.root / "lan"
        lan.mkdir()
        (lan / "lan_gate.py").write_text(
            "CALLS = []\n"
            "def gate(handler, password, name, title):\n"
            "    CALLS.append(password)\n"
            "    handler.send_error(403)\n"
            "    return False\n",
            encoding="utf-8",
        )
        (lan / "surface.local").write_text("SURFACE_LAN_PASS=test-pass\n", encoding="utf-8")
        folder = self.root / "cab"
        folder.mkdir()
        (folder / "secret.txt").write_text("zzsecret", encoding="utf-8")
        script = r"""
import json, sys, types
from pathlib import Path
sys.path.insert(0, sys.argv[2])
import server
folder = Path(sys.argv[3])
server.STORE = folder.parent / "mem"
server.STORE.mkdir(exist_ok=True)
server.CONNECTORS = server.STORE / "connectors.yaml"
if hasattr(server, "CONNECTORS_JSON"):
    server.CONNECTORS_JSON = server.STORE / "connectors.json"
doc = {"schema": server.SCHEMA, "sku": server.SKU, "connectors": [
    {"id": "abcd1234", "name": "Alpha", "path": str(folder)}
]}
server.CONNECTORS.write_text(server._yaml_text(doc), encoding="utf-8")
found = server.search_cabinet("zzsecret", "")
if not found.get("hits"):
    raise SystemExit("fixture was not searchable: " + json.dumps(found)[:400])
reads = {"n": 0}
real = Path.read_bytes
def wrapped(self, *a, **k):
    reads["n"] += 1
    return real(self, *a, **k)
Path.read_bytes = wrapped
class H:
    client_address = ("192.0.2.8", 9)
    path = "/api/search?q=zzsecret"
    sent = None
    def send_error(self, code, message=None, explain=None):
        self.sent = code
    def _json(self, code, obj):
        self.sent = ("json", code, obj)
h = H()
h._locked = types.MethodType(server.Handler._locked, h)
local = H()
local.client_address = ("127.0.0.1", 9)
if server.Handler._locked(local):
    raise SystemExit("loopback was locked")
server.Handler.do_GET(h)
print(json.dumps({"sent": h.sent, "reads": reads["n"]}))
"""
        env = os.environ.copy()
        env["TFC_LAN_FILE"] = str(lan / "surface.local")
        proc = subprocess.run(
            [sys.executable, "-c", script, str(lan / "surface.local"), str(HERE), str(folder)],
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr[-2000:] + proc.stdout[-500:])
        got = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertEqual(got["sent"], 403)
        self.assertEqual(got["reads"], 0)

    def serve(self) -> int:
        """Start the cabinet HTTP server and stop it before its socket closes.

        shutdown() lets serve_forever return, the thread is joined, then the
        listening socket is closed. Closing the socket first is what left
        'Exception in thread ... (serve_forever)' with no saved traceback.
        """
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        httpd.daemon_threads = False
        httpd.block_on_close = True
        errors: list[str] = []

        def handle_error(request, client_address):
            tb = traceback.format_exc()
            errors.append(tb)
            sys.stderr.write(tb + "\n")

        httpd.handle_error = handle_error

        def serve_forever():
            try:
                httpd.serve_forever()
            except BaseException:
                tb = traceback.format_exc()
                errors.append(tb)
                sys.stderr.write(tb + "\n")

        thread = threading.Thread(target=serve_forever, name="tfc-test-http")
        thread.start()

        def stop() -> None:
            httpd.shutdown()
            thread.join(timeout=5)
            if thread.is_alive():
                raise AssertionError("tfc test server thread did not stop before the socket was closed")
            workers = getattr(httpd, "_threads", None)
            if workers is not None:
                workers.join()
            httpd.server_close()
            if errors:
                raise AssertionError("HTTP server thread raised:\n" + "\n".join(errors))

        self.addCleanup(stop)
        return int(httpd.server_address[1])

    def get(self, port: int, path: str, query: dict[str, str]):
        url = f"http://127.0.0.1:{port}{path}?{urllib.parse.urlencode(query)}"
        try:
            return urllib.request.urlopen(url, timeout=10)
        except urllib.error.HTTPError as err:
            return err

    def get_json(self, port: int, path: str, query: dict[str, str]):
        res = self.get(port, path, query)
        try:
            return res.status, json.loads(res.read().decode())
        finally:
            res.close()


def _grab_js(src: str, name: str, nxt: str) -> str:
    start = src.index("  function " + name + "(")
    end = src.index("  function " + nxt + "(")
    if end <= start:
        raise AssertionError(f"could not slice {name} from app.js")
    return src[start:end]


def _render_search_hit(hit: dict, terms: list[str]) -> dict:
    """Run the cabinet's real searchHitButton on one API hit."""
    js = (HERE / "app.js").read_text(encoding="utf-8")
    body = (
        _grab_js(js, "el", "folderKey")
        + _grab_js(js, "appendMarked", "searchHitButton")
        + _grab_js(js, "searchHitButton", "searchPanel")
    )
    program = r"""
const hit = JSON.parse(process.argv[1]);
const terms = JSON.parse(process.argv[2]);
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
class El {
  constructor(tag) {
    this.tag = String(tag || '').toLowerCase();
    this.children = [];
    this.attrs = {};
    this.className = '';
    this._own = '';
  }
  set textContent(v) { this._own = v == null ? '' : String(v); this.children = []; }
  get textContent() {
    if (this.children.length) return this.children.map(function (c) { return c.textContent; }).join('');
    return this._own || '';
  }
  set type(v) { this.attrs.type = v; }
  appendChild(c) { this.children.push(c); return c; }
  addEventListener() {}
  setAttribute(k, v) { this.attrs[k] = v; }
  get innerHTML() {
    if (!this.children.length) return esc(this._own || '');
    return this.children.map(function (c) {
      return c.tag === '#text' ? esc(c.textContent) : c.outerHTML();
    }).join('');
  }
  outerHTML() {
    if (this.tag === '#text') return esc(this.textContent);
    return '<' + this.tag + '>' + this.innerHTML + '</' + this.tag + '>';
  }
}
class Text {
  constructor(s) { this.tag = '#text'; this._t = String(s); this.children = []; }
  get textContent() { return this._t; }
}
const document = {
  createElement: function (tag) { return new El(tag); },
  createTextNode: function (s) { return new Text(s); }
};
const state = { searchTerms: terms };
""" + body + r"""
const node = searchHitButton(hit);
function count(n) {
  var k = n.tag === 'img' ? 1 : 0;
  (n.children || []).forEach(function (c) { k += count(c); });
  return k;
}
process.stdout.write(JSON.stringify({text: node.textContent, html: node.innerHTML, imgs: count(node)}));
"""
    proc = subprocess.run(
        ["node", "-e", program, json.dumps(hit), json.dumps(terms)],
        capture_output=True,
        text=True,
        timeout=20,
    )
    if proc.returncode != 0:
        raise AssertionError(proc.stderr[-2000:] or proc.stdout[-500:])
    return json.loads(proc.stdout)


def shutil_which(name: str) -> str:
    from shutil import which
    return which(name) or ""


class _Chrome:
    def __init__(self, binary: str) -> None:
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.proc = subprocess.Popen(
            [
                binary, "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
                "--no-first-run", "--window-size=1280,800", "--remote-debugging-port=0",
                f"--user-data-dir={self.tmp.name}", "about:blank",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,
        )
        self.ws = None
        self._id = 0
        deadline = time.time() + 20
        port = ""
        err = ""
        while time.time() < deadline:
            line = self.proc.stderr.readline() if self.proc.stderr else ""
            err += line
            if "DevTools listening on" in line:
                heard = line.split("DevTools listening on", 1)[1].strip()
                port = str(urllib.parse.urlparse(heard).port or "")
                break
            if self.proc.poll() is not None:
                break
        if not port:
            self.close()
            raise RuntimeError("chrome did not open a debugging port\n" + err[-1000:])
        self.port = int(port)
        tabs = self._tabs()
        page = next(t for t in tabs if t.get("type") == "page")
        self.ws = _ws_open(page["webSocketDebuggerUrl"])
        self.call("Page.enable")
        self.call("Runtime.enable")

    def _tabs(self) -> list:
        deadline = time.time() + 10
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/list", timeout=2) as resp:
                    tabs = json.loads(resp.read().decode())
                # Newer Chrome builds can list extension targets before the page tab exists.
                if any(t.get("type") == "page" for t in tabs) or time.time() > deadline - 0.2:
                    return tabs
            except OSError:
                pass
            time.sleep(0.1)
        raise RuntimeError("no chrome tabs")

    def call(self, method: str, params: dict | None = None) -> dict:
        self._id += 1
        ident = self._id
        assert self.ws is not None
        self.ws.send(json.dumps({"id": ident, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == ident:
                if "error" in msg:
                    raise RuntimeError(json.dumps(msg["error"]))
                return msg

    def open(self, url: str) -> None:
        self.call("Page.navigate", {"url": url})

    def eval(self, expression: str):
        msg = self.call("Runtime.evaluate", {
            "expression": expression,
            "returnByValue": True,
            "awaitPromise": True,
        })
        result = msg["result"]["result"]
        if result.get("subtype") == "error" or result.get("type") == "exception":
            raise RuntimeError(json.dumps(result)[:800])
        if "exceptionDetails" in msg["result"]:
            raise RuntimeError(json.dumps(msg["result"]["exceptionDetails"])[:800])
        return result.get("value")

    def wait(self, expression: str, timeout: float = 12):
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            last = self.eval(expression)
            if last:
                return last
            time.sleep(0.1)
        raise AssertionError(f"timed out waiting for {expression!r}, last={last!r}")

    def shot(self, path: Path) -> None:
        msg = self.call("Page.captureScreenshot", {"format": "png"})
        path.write_bytes(base64.b64decode(msg["result"]["data"]))

    def close(self) -> None:
        if self.ws:
            try:
                self.ws.close()
            except OSError:
                pass
        for pipe in (self.proc.stdout, self.proc.stderr):
            if pipe:
                try:
                    pipe.close()
                except OSError:
                    pass
        if self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGTERM)
            except OSError:
                self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(self.proc.pid, signal.SIGKILL)
                except OSError:
                    self.proc.kill()
                self.proc.wait(timeout=5)
        self.tmp.cleanup()


class _Ws:
    def __init__(self, sock) -> None:
        self.sock = sock
        self.buf = b""

    def send(self, text: str) -> None:
        data = text.encode()
        mask = os.urandom(4)
        n = len(data)
        header = bytearray([0x81])
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack(">H", n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack(">Q", n))
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(bytes(header) + mask + masked)

    def recv(self) -> str:
        while True:
            opcode, payload = self._frame()
            if opcode == 0x1:
                return payload.decode()
            if opcode == 0x8:
                raise RuntimeError("websocket closed")
            if opcode == 0x9:
                self._pong(payload)

    def _pong(self, payload: bytes) -> None:
        mask = os.urandom(4)
        header = bytearray([0x8A, 0x80 | len(payload)])
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + mask + masked)

    def _read(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise RuntimeError("websocket eof")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _frame(self) -> tuple[int, bytes]:
        b0, b1 = self._read(2)
        opcode = b0 & 0x0F
        ln = b1 & 0x7F
        if ln == 126:
            ln = struct.unpack(">H", self._read(2))[0]
        elif ln == 127:
            ln = struct.unpack(">Q", self._read(8))[0]
        if b1 & 0x80:
            mask = self._read(4)
            data = bytes(c ^ mask[i % 4] for i, c in enumerate(self._read(ln)))
        else:
            data = self._read(ln)
        if b0 & 0x80 or opcode == 0x0:
            return opcode, data
        return opcode, data

    def close(self) -> None:
        try:
            self.sock.close()
        except OSError:
            pass


def _ws_open(url: str) -> _Ws:
    parsed = urllib.parse.urlparse(url)
    sock = __import__("socket").create_connection((parsed.hostname, parsed.port), timeout=10)
    key = base64.b64encode(os.urandom(16)).decode()
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {parsed.hostname}:{parsed.port}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    sock.sendall(req.encode())
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = sock.recv(4096)
        if not chunk:
            break
        data += chunk
    head, rest = data.split(b"\r\n\r\n", 1)
    if b" 101 " not in head.split(b"\r\n", 1)[0]:
        raise RuntimeError(head.decode()[:300])
    ws = _Ws(sock)
    ws.buf = rest
    return ws


if __name__ == "__main__":
    unittest.main()
