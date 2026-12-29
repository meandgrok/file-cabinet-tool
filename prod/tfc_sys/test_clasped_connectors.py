import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server
from test_pack_picture import PNG


class ClaspedConnectorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.store = self.base / "diary"
        self.clasped = self.store / "volumes" / "v1" / "2026-12-21.rosedoc" / "clasped"
        self.put(self.clasped / "photos" / "ph-11111111.png")
        (self.clasped / "payload.dry").write_text("invented private entry")
        self.old = "_trash/20261228-230900/2026-12-21.rosedoc/ph-c3e32a97.png"
        self.put(self.store / self.old)
        self.ordinary = [
            "_trash/20261228-230900/ph-c3e32a97.png",
            "_trash/20261228-230900/ordinary.png",
            "_trash/20261228-230900/v1/2026-12-20.rosedoc/cover.png",
        ]
        for rel in self.ordinary:
            self.put(self.store / rel)
        plain = self.base / "clasped"
        self.put(plain / "ordinary-folder.png")
        link = self.base / "alias"
        os.symlink(self.clasped / "photos", link)
        os.symlink(self.store / self.old, self.store / "old-alias.png")
        self.rows = [
            {"id": "all", "name": "All", "path": str(self.store)},
            {"id": "trash", "name": "Trash", "path": str(self.store / "_trash")},
            {"id": "plain", "name": "Plain", "path": str(plain)},
        ]
        for cid, path in [
            ("blocked", self.clasped),
            ("nested", self.clasped / "photos"),
            ("link", link),
        ]:
            self.rows.append({"id": cid, "name": cid, "path": str(path)})
        self.patches = [
            mock.patch.object(server, "load_connectors", side_effect=lambda: list(self.rows)),
            mock.patch.object(server, "effective_connectors", side_effect=lambda: list(self.rows)),
        ]
        for p in self.patches:
            p.start()
        server.pictures.set_cache_dir(self.base / "cache")
        server.pictures.forget()
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        for p in self.patches:
            p.stop()
        server.pictures.forget()
        server.pictures.set_cache_dir(None)
        self.tmp.cleanup()

    def put(self, p):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(PNG)

    def get(self, route, **q):
        url = f"http://127.0.0.1:{self.httpd.server_address[1]}{route}?{urlencode(q)}"
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def test_connector_in_clasped_folder_is_refused_on_every_read(self):
        for cid in ("blocked", "nested", "link"):
            folder = Path(next(r["path"] for r in self.rows if r["id"] == cid))
            photo = "photos/ph-11111111.png" if cid == "blocked" else "ph-11111111.png"
            self.assertIsNone(server.connector_root({"path": str(folder)}))
            for route in ("/api/list", "/api/raw", "/api/file", "/api/carry", "/api/cabinets",
                          "/api/dxe", "/api/crate", "/api/crate.json", "/api/crate.md",
                          "/api/search", "/api/notes", "/api/notes/bin", "/api/pictures/raw",
                          "/api/pictures/thumb", "/api/pictures/plate", "/api/pictures/find"):
                for p in ("", photo):
                    code, body = self.get(route, c=cid, p=p, q="", spares="1")
                    self.assertGreaterEqual(code, 400, (cid, route, p, body))
                    self.assertNotIn(b"ph-11111111", body)
                    self.assertNotIn(b"invented private entry", body)
                    self.assertNotEqual(body, PNG)
        code, body = self.get("/api/pictures/find", q="", fresh="1")
        result = json.loads(body)
        self.assertEqual(code, 200)
        self.assertEqual(sorted(f["name"] for f in result["faces"]), sorted(["ordinary-folder.png", "cover.png", "ordinary.png", "ph-c3e32a97.png"]))
        self.assertEqual(result["total"], 4)
        self.assertEqual(self.get("/api/raw", c="plain", p="ordinary-folder.png")[0], 200)

    def test_old_trashed_diary_photos_are_refused_and_ordinary_trash_remains(self):
        for cid, root in (("all", self.store), ("trash", self.store / "_trash")):
            rel = str((self.store / self.old).relative_to(root))
            paths = [rel] + (["old-alias.png"] if cid == "all" else [])
            for p in paths:
                for route in ("/api/raw", "/api/file", "/api/carry", "/api/pictures/raw", "/api/pictures/thumb"):
                    code, body = self.get(route, c=cid, p=p)
                    self.assertGreaterEqual(code, 400, (cid, route, p, body))
            for normal in self.ordinary:
                p = str((self.store / normal).relative_to(root))
                self.assertEqual(self.get("/api/raw", c=cid, p=p), (200, PNG))
                self.assertEqual(self.get("/api/pictures/thumb", c=cid, p=p)[0], 200)

        self.rows = [self.rows[0], self.rows[2]]
        code, body = self.get("/api/pictures/find", q="", spares="1", fresh="1")
        result = json.loads(body)
        self.assertEqual(result["total"], 4, result)
        self.assertNotIn({"connection": "all", "rel": self.old}, [
            {"connection": f["connection"], "rel": f["rel"]} for f in result["faces"]])
        self.assertNotIn(b"old-alias.png", body)
        code, body = self.get("/api/pictures/find", q="", spares="1", limit="2", offset="0")
        self.assertEqual(len(json.loads(body)["faces"]), 2)
        self.assertNotIn(self.old, str(server.search_cabinet("ph-c3e32a97", "all")))


if __name__ == "__main__":
    unittest.main()
