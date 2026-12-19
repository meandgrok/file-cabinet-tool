"""ROSEIMG1 4b: the plate's one read (GET api/pictures/plate), the picture facts, and "used on" from DATBOX over loopback.
Scratch only: a temp connection holding a packed still, a scratch connectors.yaml and words file, and a tiny fake DATBOX on
127.0.0.1. The real connectors.yaml and names.yaml are hashed before and after.
    python test_plate.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import struct
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402

P = server.pictures
PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415478da63f8cfc0f01f0005000201a1e0d2d80000000049454e44ae426082")
CARD = "crate.C0C0C0C0C0C0C0C0"
LEAF2 = "crate.5222222222222222"
GHOST = "crate.ABCDEF0123456789"


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else ""


def tree(p: Path) -> dict[str, str]:
    return {str(f.relative_to(p)): sha(f) for f in sorted(p.rglob("*")) if f.is_file()}


REAL = [server.CONNECTORS, P.words_file()]
BEFORE = {str(p): sha(p) for p in REAL}


class FakeDbx(BaseHTTPRequestHandler):
    hits: list[str] = []
    links: list[dict] = []

    def log_message(self, *a) -> None:
        pass

    def do_GET(self) -> None:
        FakeDbx.hits.append(self.path)
        if self.path.startswith("/api/backlinks"):
            body = {"ok": True, "links": FakeDbx.links}
        elif self.path.startswith("/api/crate-index"):
            body = {"ok": True, "crates": [{"crate": CARD, "title": "Field notes", "deck_name": "Notes", "path": "a/field.rosedoc"}]}
        else:
            body = {"ok": False}
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class PlateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="tfc-plate-"))
        self.saved = (server.STORE, server.CONNECTORS, server.CONNECTORS_JSON, list(P._WF), server.DBX_URL)
        server.STORE = self.tmp / "store"
        server.STORE.mkdir()
        server.CONNECTORS = server.STORE / "connectors.yaml"
        server.CONNECTORS_JSON = server.STORE / "connectors.json"
        self.words = self.tmp / "names.yaml"
        self.words.write_text("kinds:\n  still: roseimg\n", encoding="utf-8")
        P._WF[:] = [self.words]
        P.set_cache_dir(self.tmp / "cache")
        self.home = self.tmp / "pics"
        self.home.mkdir()
        (self.home / "leaf.png").write_bytes(PNG)
        (self.home / "other.png").write_bytes(PNG)
        server.save_connectors([{"id": "5c7a0003", "name": "Scratch", "path": str(self.home)}])
        for n in ("leaf", "other"):
            self.assertTrue(P.pack(self.home / f"{n}.png", "cc.tfc", self.words)["ok"])
        self.leaf = self.home / "leaf.roseimg"
        self.other = self.home / "other.roseimg"
        self.other_crate = P.face(self.other)["crate"]
        P.forget()
        FakeDbx.hits = []
        FakeDbx.links = [
            {"crate": "crate.A111111111111111", "title": "Garden walk", "kind": "embed", "rel": "embeds", "deck": "d1", "path": "g/walk.rosedoc"},
            {"crate": "crate.A111111111111111", "title": "Garden walk", "kind": "embed", "rel": "embeds", "deck": "d1", "path": "g/walk.rosedoc"},
            {"crate": "crate.B222222222222222", "title": "Mention only", "kind": "text", "rel": "mentions"},
            {"crate": "crate.C333333333333333", "title": "Threaded", "kind": "thread", "rel": "shows"},
            {"crate": "crate.D444444444444444", "title": "Second", "kind": "embed", "rel": "embeds", "deck": "d1", "path": "g/second.rosedoc"},
        ]
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeDbx)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.point_at_dbx()

    def point_at_dbx(self) -> None:
        server.DBX_URL = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        server._DBX.update(down_until=0.0, index_at=0.0, index={})

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        server.STORE, server.CONNECTORS, server.CONNECTORS_JSON, wf, server.DBX_URL = self.saved
        server._DBX.update(down_until=0.0, index_at=0.0, index={})
        P._WF[:] = wf
        P.set_cache_dir(None)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def fill(self) -> None:
        body = {
            "io": {"fields": [{"type": "input", "label": "medium", "value": "ink on paper"}, {"type": "bool", "label": "scanned", "value": True},
                              {"type": "input", "label": "", "value": ""}]},
            "ab": {"fields": [{"type": "input", "label": "looks like", "value": "the firmament folding"}]},
            "dx": {"fields": [{"type": "input", "label": "use", "value": "diagram only"}]},
            "tps": {"stamps": [{"title": "drawn", "at": 1795600000, "grain": "month"}]},
            "cu": {"thoughts": [{"leaf": "magnetism"}, {"leaf": "diagram"}],
                   "threads": [{"from": "x", "rel": "depicts", "to": CARD}, {"from": "x", "rel": "pairs with", "to": self.other_crate},
                               {"from": "x", "rel": "notes", "to": GHOST}, {"from": "x", "rel": "says", "to": "plain words"}]},
        }
        got = server.rosedoc_cabs.write_cabinets(self.leaf, body, server.cabinet_root(self.leaf))
        self.assertTrue(got["ok"], got)

    def plate(self, rel: str = "leaf.roseimg") -> dict:
        code, out = server.plate_report("5c7a0003", rel)
        self.assertEqual(code, 200, out)
        return out

    # ---- what the plate reads

    def test_fresh_picture_has_only_the_face(self) -> None:
        out = self.plate()
        self.assertEqual((out["title"], out["caption"], out["tags"], out["relations"], out["notes"]), ("leaf", "", [], [], 0))
        self.assertEqual({k: v for k, v in out["houses"].items() if v}, {})
        self.assertEqual(out["stamps"], [])
        self.assertTrue(out["crate"].startswith("crate.") and out["sig"] and out["word"] == "roseimg")

    def test_only_houses_with_content_and_blank_rows_dropped(self) -> None:
        self.fill()
        out = self.plate()
        self.assertEqual(out["houses"]["io"], [{"label": "medium", "value": "ink on paper", "type": "input"},
                                               {"label": "scanned", "value": True, "type": "bool"}])
        self.assertEqual(out["houses"]["ab"][0]["value"], "the firmament folding")
        self.assertEqual(out["houses"]["dx"][0]["label"], "use")
        self.assertEqual(out["tags"], ["magnetism", "diagram"])
        self.assertEqual([(s["title"], s["grain"]) for s in out["stamps"]], [("drawn", "month")])
        self.assertTrue(out["created"] > 0)

    def test_relations_show_titles_not_crate_ids(self) -> None:
        self.fill()
        rels = {r["rel"]: r for r in self.plate()["relations"]}
        self.assertEqual((rels["depicts"]["title"], rels["depicts"]["kind"]), ("Field notes", "card"))
        self.assertTrue(rels["depicts"]["to"].startswith("crate."))                           # the crate a card chip opens in DATBOX
        self.assertEqual(rels["pairs with"]["title"], "other")
        self.assertEqual(rels["pairs with"]["kind"], "picture")
        self.assertEqual(rels["pairs with"]["open"], {"c": "5c7a0003", "p": "other.roseimg"})
        self.assertEqual((rels["notes"]["title"], rels["notes"]["kind"]), (GHOST, ""))      # unknown crate stays as written
        self.assertEqual((rels["says"]["title"], rels["says"]["kind"]), ("plain words", ""))

    def test_used_on_counts_each_card_once_and_only_embeds(self) -> None:
        got = self.plate()["used_on"]
        self.assertEqual(got["n"], 2)
        self.assertEqual([c["title"] for c in got["cards"]], ["Garden walk", "Second"])
        self.assertTrue(all(c["crate"].startswith("crate.") for c in got["cards"]))         # each title can open its card
        self.assertEqual(self.plate()["dbx_url"], server.DBX_URL)                              # where a window can open outside the desk
        self.assertTrue(any(h.startswith("/api/backlinks?crate=") for h in FakeDbx.hits))

    def test_picture_facts_come_from_the_file(self) -> None:
        f = self.plate()["facts"]
        self.assertEqual((f["format"], f["width"], f["height"], f["bytes"]), ("PNG", 1, 1, len(PNG)))

    # ---- soft failure and the loopback rule

    def test_dbx_down_hides_used_on_and_relations_still_resolve_pictures(self) -> None:
        self.fill()
        self.httpd.shutdown()
        self.httpd.server_close()
        server._DBX.update(down_until=0.0, index_at=0.0, index={})
        t = time.time()
        out = self.plate()
        self.assertIsNone(out["used_on"])
        self.assertLess(time.time() - t, 6.0)
        rels = {r["rel"]: r for r in out["relations"]}
        self.assertEqual(rels["pairs with"]["title"], "other")
        self.assertEqual(rels["depicts"]["title"], CARD)       # no DATBOX, so a card stays an id
        t = time.time()
        self.plate()                                          # a down DATBOX is left alone for a few seconds
        self.assertLess(time.time() - t, 0.5)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeDbx)  # so tearDown has something to stop
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def test_only_loopback_is_asked(self) -> None:
        FakeDbx.hits = []
        server.DBX_URL = "http://192.0.2.7:43186"
        server._DBX.update(down_until=0.0)
        self.assertIsNone(self.plate()["used_on"])
        server.DBX_URL = "http://example.com"
        self.assertIsNone(self.plate()["used_on"])
        self.assertEqual(FakeDbx.hits, [])
        self.assertIsNone(server._dbx_json("/api/backlinks"))

    # ---- guards and writes

    def test_not_a_picture_package_is_refused(self) -> None:
        (self.home / "card.rosedoc").mkdir()
        (self.home / "card.rosedoc" / "rosedoc.yaml").write_text("rosedoc: 1\ncrate: crate.1111111111111111\n", encoding="utf-8")
        for rel in ("card.rosedoc", "nope.roseimg", "..", ""):
            code, out = server.plate_report("5c7a0003", rel)
            self.assertEqual(code, 400, (rel, out))
            self.assertFalse(out["ok"])

    def test_reading_the_plate_writes_nothing(self) -> None:
        self.fill()
        before = tree(self.leaf)
        self.plate()
        self.plate()
        self.assertEqual(tree(self.leaf), before)

    def test_face_edit_round_trip_changes_the_plate(self) -> None:
        sig = self.plate()["sig"]
        code, out = server.face_edit("5c7a0003", "leaf.roseimg", {"title": "Leaf, wet", "caption": "After rain.", "sig": sig})
        self.assertEqual(code, 200, out)
        again = self.plate()
        self.assertEqual((again["title"], again["caption"]), ("Leaf, wet", "After rain."))
        self.assertNotEqual(again["sig"], sig)
        code, out = server.face_edit("5c7a0003", "leaf.roseimg", {"title": "stale", "sig": sig})
        self.assertEqual(code, 409, out)

    def test_zz_real_files_untouched(self) -> None:
        self.assertEqual({str(p): sha(p) for p in REAL}, BEFORE)


class FactsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="tfc-facts-"))

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def w(self, name: str, data: bytes) -> Path:
        p = self.tmp / name
        p.write_bytes(data)
        return p

    def test_gif_svg_and_unknown(self) -> None:
        g = server.image_facts(self.w("a.gif", b"GIF89a" + struct.pack("<HH", 30, 20) + b"\0" * 20))
        self.assertEqual((g["format"], g["width"], g["height"]), ("GIF", 30, 20))
        s = server.image_facts(self.w("a.svg", b'<?xml version="1.0"?><svg xmlns="x" width="120px" height="80"><path/></svg>'))
        self.assertEqual((s["width"], s["height"]), (120, 80))
        v = server.image_facts(self.w("b.svg", b'<svg viewBox="0 0 960 540"></svg>'))
        self.assertEqual((v["width"], v["height"]), (960, 540))
        bad = server.image_facts(self.w("c.png", b"not a png at all"))
        self.assertEqual((bad["format"], bad["width"], bad["height"]), ("PNG", 0, 0))
        self.assertEqual(server.image_facts(None), {"format": "", "width": 0, "height": 0, "bytes": 0})
        self.assertEqual(server.image_facts(self.tmp / "missing.png")["bytes"], 0)

    def test_jpeg_and_webp_when_pillow_is_here(self) -> None:
        try:
            from PIL import Image
        except Exception:
            self.skipTest("no Pillow")
        im = Image.new("RGB", (37, 23), (10, 20, 30))
        for ext, fmt, want in (("a.jpg", "JPEG", "JPEG"), ("a.webp", "WEBP", "WEBP")):
            p = self.tmp / ext
            im.save(p, fmt)
            f = server.image_facts(p)
            self.assertEqual((f["format"], f["width"], f["height"]), (want, 37, 23), ext)
        p = self.tmp / "ll.webp"
        im.save(p, "WEBP", lossless=True)
        self.assertEqual((server.image_facts(p)["width"], server.image_facts(p)["height"]), (37, 23))


if __name__ == "__main__":
    unittest.main(verbosity=2)
