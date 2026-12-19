"""ROSEIMG1 + IMGLIB 20261125: pack a picture into a still, see it on the stage, and the picture door. Scratch only.

A temp store, a scratch connectors.yaml (server.CONNECTORS override) and a
scratch words file stand in for the real ones; the real connectors.yaml and
names.yaml are hashed before and after.
    python test_pack_picture.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402

PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415478da63f8cfc0f01f0005000201a1e0d2d80000000049454e44ae426082")
P = server.pictures


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else ""


REAL = [server.CONNECTORS, P.words_file()]
BEFORE = {str(p): sha(p) for p in REAL}


class PackTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="tfc-pack-"))
        self.saved = (server.STORE, server.CONNECTORS, server.CONNECTORS_JSON, list(P._WF))
        server.STORE = self.tmp / "store"
        server.STORE.mkdir()
        server.CONNECTORS = server.STORE / "connectors.yaml"
        server.CONNECTORS_JSON = server.STORE / "connectors.json"
        words = self.tmp / "names.yaml"
        words.write_text("kinds:\n  still: roseimg\n", encoding="utf-8")
        P._WF[:] = [words]
        P.set_cache_dir(self.tmp / "cache")
        self.home = self.tmp / "pics"
        (self.home / "sub").mkdir(parents=True)
        (self.home / "sub" / "leaf.png").write_bytes(PNG)
        (self.home / "notes.md").write_text("# hi\n", encoding="utf-8")
        server.save_connectors([{"id": "5c7a0002", "name": "Scratch", "path": str(self.home)}])
        P.forget()

    def tearDown(self) -> None:
        server.STORE, server.CONNECTORS, server.CONNECTORS_JSON, wf = self.saved
        P._WF[:] = wf
        P.set_cache_dir(None)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def entry(self, rel: str, name: str) -> dict:
        got = server.list_dir("5c7a0002", rel)
        self.assertTrue(got["ok"], got)
        return next(e for e in got["entries"] if e["name"] == name)

    def test_list_offers_pack_for_plain_pictures(self) -> None:
        got = server.list_dir("5c7a0002", "sub")
        self.assertEqual(got["words"], {"still": "roseimg"})
        self.assertTrue(self.entry("sub", "leaf.png").get("pack"))
        self.assertNotIn("pack", self.entry("", "notes.md"))
        f = server.read_file("5c7a0002", "sub/leaf.png")
        self.assertTrue(f["pack"])
        self.assertEqual(f["word"], "roseimg")

    def test_pack_then_stage_raw_and_crate(self) -> None:
        r = server.pack_picture("5c7a0002", "sub/leaf.png")
        self.assertTrue(r["ok"], r)
        self.assertEqual((r["rel"], r["name"]), ("sub/leaf.roseimg", "leaf.roseimg"))
        self.assertFalse((self.home / "sub" / "leaf.png").exists())
        e = self.entry("sub", "leaf.roseimg")
        self.assertEqual((e["kind"], e["ext"], e.get("still")), ("image", ".roseimg", True))
        self.assertNotIn("pack", e)
        f = server.read_file("5c7a0002", "sub/leaf.roseimg")
        self.assertTrue(f["ok"], f)
        self.assertEqual(f["kind"], "image")
        self.assertEqual(f["still"]["crate"], r["crate"])
        self.assertEqual(f["still"]["title"], "leaf")
        self.assertIn("p=sub/leaf.roseimg/leaf.png", f["raw"])
        code, ctype, data = server.raw_file("5c7a0002", "sub/leaf.roseimg/leaf.png")
        self.assertEqual((code, ctype, data), (200, "image/png", PNG))
        self.assertEqual(server.raw_file("5c7a0002", "sub/leaf.roseimg")[2], PNG)  # the package serves its picture
        self.assertEqual(server.find_crate(r["crate"]), ("5c7a0002", "sub/leaf.roseimg"))
        code, view = server.crate_report({"crate": r["crate"]})
        self.assertEqual(code, 200)
        self.assertTrue(view["still"])
        self.assertEqual(view["picture"], "sub/leaf.roseimg/leaf.png")

    def test_pack_refuses(self) -> None:
        self.assertFalse(server.pack_picture("5c7a0002", "notes.md")["ok"])
        self.assertFalse(server.pack_picture("5c7a0002", "../x.png")["ok"])
        self.assertFalse(server.pack_picture("nope", "sub/leaf.png")["ok"])
        r = server.pack_picture("5c7a0002", "sub/leaf.png")
        self.assertFalse(server.pack_picture("5c7a0002", "sub/leaf.roseimg/leaf.png")["ok"])  # inside a package
        self.assertTrue((self.home / "sub" / "leaf.roseimg" / "leaf.png").is_file(), r)

    def test_no_word_no_pack(self) -> None:
        P._WF[0].write_text("drawers:\n  libs: libs\n", encoding="utf-8")
        self.assertNotIn("pack", self.entry("sub", "leaf.png"))
        self.assertFalse(server.pack_picture("5c7a0002", "sub/leaf.png")["ok"])
        self.assertTrue((self.home / "sub" / "leaf.png").is_file())

    def test_rename_keeps_the_suffix(self) -> None:
        server.pack_picture("5c7a0002", "sub/leaf.png")
        r = server.rename_entry("5c7a0002", "sub/leaf.roseimg", "oak-leaf")
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["name"], "oak-leaf.roseimg")
        self.assertTrue(server.is_still(self.home / "sub" / "oak-leaf.roseimg"))

    def test_pack_over_http(self) -> None:
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            url = f"http://127.0.0.1:{httpd.server_address[1]}/api/pack?c=5c7a0002&p=sub/leaf.png"
            req = urllib.request.Request(url, data=b"{}", method="POST", headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                got = json.loads(resp.read().decode("utf-8"))
            self.assertTrue(got["ok"], got)
            raw = f"http://127.0.0.1:{httpd.server_address[1]}/api/raw?c=5c7a0002&p=sub/leaf.roseimg/leaf.png"
            with urllib.request.urlopen(raw, timeout=10) as resp:
                self.assertEqual(resp.read(), PNG)
        finally:
            httpd.shutdown()
            httpd.server_close()

    # ---------- IMGLIB 20261125: /api/pictures/* ----------

    def http(self, path: str, origin: str = "") -> tuple[int, dict, bytes]:
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{httpd.server_address[1]}{path}", headers={"Origin": origin} if origin else {})
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    return r.status, dict(r.headers), r.read()
            except urllib.error.HTTPError as e:
                return e.code, dict(e.headers), e.read()
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_find_sees_the_pack_at_once_with_hooks(self) -> None:
        code, _, body = self.http("/api/pictures/find")
        faces = json.loads(body)["faces"]
        self.assertEqual([(f["kind"], f["packed"], f["rel"]) for f in faces], [("plain", False, "sub/leaf.png")])
        self.assertEqual(faces[0]["raw"], "api/raw?c=5c7a0002&p=sub/leaf.png")
        self.assertEqual(faces[0]["thumb"], "api/pictures/thumb?c=5c7a0002&p=sub/leaf.png")
        r = server.pack_picture("5c7a0002", "sub/leaf.png")
        with mock.patch.object(P, "_scan", side_effect=AssertionError("walked")):
            got = server.pictures_find({"q": "leaf", "kind": "still"})
        self.assertEqual([f["crate"] for f in got["faces"]], [r["crate"]])
        self.assertEqual(got["faces"][0]["thumb"], "api/pictures/thumb?crate=" + r["crate"])
        self.assertEqual(server.pictures_find({"kind": "plain"})["total"], 0)
        self.assertEqual(server.pictures_find({"c": "nope"})["total"], 0)
        self.assertFalse(server.pictures_find({"limit": "x"})["ok"])

    def test_resolve_raw_and_thumb_by_crate(self) -> None:
        r = server.pack_picture("5c7a0002", "sub/leaf.png")
        code, _, body = self.http("/api/pictures/resolve?crate=" + r["crate"].lower())
        j = json.loads(body)
        self.assertEqual((code, j["picture"], j["kind"], j["raw"]), (200, "sub/leaf.roseimg/leaf.png", "still",
                                                                   "api/raw?c=5c7a0002&p=sub/leaf.roseimg/leaf.png"))
        self.assertEqual(self.http("/api/pictures/resolve?crate=crate.FFFFFFFFFFFFFFFF")[0], 404)
        code, h, data = self.http("/api/pictures/raw?crate=" + r["crate"])
        self.assertEqual((code, h.get("Content-Type"), data), (200, "image/png", PNG))
        self.assertEqual(self.http("/api/pictures/raw?crate=crate.FFFFFFFFFFFFFFFF")[0], 404)
        code, h, data = self.http("/api/pictures/thumb?crate=" + r["crate"] + "&w=128")
        self.assertEqual(code, 200)
        self.assertIn(h.get("Content-Type"), ("image/webp", "image/png"))  # webp, or the picture itself without Pillow
        self.assertTrue(data)
        self.assertEqual(self.http("/api/pictures/thumb?c=5c7a0002&p=../x.png")[0], 404)
        self.assertEqual(sorted(p.name for p in (self.home / "sub" / "leaf.roseimg").iterdir()),
                         ["cabinet.notes", "cu-tags.yaml", "leaf.png", "meta.yaml", "rosedoc.yaml"])  # no thumbs beside it

    def test_loopback_origins_may_read_the_picture_door(self) -> None:
        _, h, _ = self.http("/api/pictures/find", origin="http://127.0.0.1:43180")
        self.assertEqual(h.get("Access-Control-Allow-Origin"), "http://127.0.0.1:43180")
        _, h, _ = self.http("/api/pictures/find", origin="http://evil.example")
        self.assertNotIn("Access-Control-Allow-Origin", h)
        _, h, _ = self.http("/api/list?c=5c7a0002&p=", origin="http://127.0.0.1:43180")
        self.assertNotIn("Access-Control-Allow-Origin", h)  # only the picture door


    def test_zz_real_files_untouched(self) -> None:
        self.assertEqual({str(p): sha(p) for p in REAL}, BEFORE)


if __name__ == "__main__":
    unittest.main(verbosity=2)
