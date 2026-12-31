"""Every file is listed; readable files preview without changing privacy or editing rules."""
from pathlib import Path
import os
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server


class AllFilePreviews(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.root = base / "files"
        self.root.mkdir()
        self.outside = base / "outside.sky"
        self.outside.write_text("outside secret")
        self.text = {
            "night.sky": "---\ntitle: Night\n---\nHello".replace("\\n", "\n"),
            "letter.md": "# Letter",
            "notes.txt": "plain",
            "data.json": '{"a": 1}',
            "config.yaml": "a: 1",
            "app.js": "let a = 1;",
            "script.py": "print(1)",
            "style.css": "body {}",
            "page.html": "<script>window.ran = true;</script>",
            "sheet.rosecell": "name,value\na,1",
            "card.chip": "title: card",
            "README": "no extension",
            ".hidden": "hidden text",
        }
        for name, text in self.text.items():
            (self.root / name).write_text(text, encoding="utf-8")
        for ext in ("png", "jpg", "gif", "webp"):
            (self.root / ("image." + ext)).write_bytes(b"\x89image")
        (self.root / "image.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'/>")
        (self.root / "sample.pdf").write_bytes(b"%PDF-1.4\n")
        (self.root / "mystery.bin").write_bytes(bytes(range(256)))
        (self.root / "unknown.xyz").write_bytes(b"\x00\xff\x01")
        self.files = sorted(p.name for p in self.root.iterdir())
        (self.root / ".delete").mkdir()
        (self.root / ".delete" / "old.sky").write_text("old")
        night = self.root / "2026-12-28.rosedoc"
        (night / "clasped").mkdir(parents=True)
        (night / "rosedoc.yaml").write_text("title: night\n")
        (night / "file.md").write_text("cover only")
        (night / "clasped" / "private.sky").write_text("PRIVATE-DIARY")
        os.symlink(night / "clasped" / "private.sky", self.root / "diary-link.sky")
        os.symlink(self.outside, self.root / "outside-link.sky")
        self.orig = server.effective_connectors
        server.effective_connectors = lambda: [{"id": "t", "name": "T", "path": str(self.root)}]

    def tearDown(self):
        server.effective_connectors = self.orig
        self.tmp.cleanup()

    def test_lists_every_type(self):
        res = server.list_dir("t", "")
        self.assertTrue(res["ok"])
        names = {e["name"] for e in res["entries"]}
        self.assertEqual(names, set(self.files) | {".delete", "2026-12-28.rosedoc"})
        self.assertEqual([e["name"] for e in server.list_dir("t", ".delete")["entries"]], ["old.sky"])

    def test_text_previews(self):
        for name, text in self.text.items():
            with self.subTest(name=name):
                res = server.read_file("t", name)
                self.assertTrue(res["ok"])
                self.assertIn(res["kind"], ("edit", "code", "preview"))
                self.assertEqual(res["text"], (self.root/name).read_text())
        self.assertEqual(server.read_file("t", "night.sky")["kind"], "preview")
        self.assertEqual(server.read_file("t", "2026-12-28.rosedoc")["text"], "cover only")

    def test_new_text_previews_do_not_enable_writes(self):
        before = (self.root / "night.sky").read_bytes()
        self.assertFalse(server.write_file("t", "night.sky", "changed")["ok"])
        self.assertEqual((self.root / "night.sky").read_bytes(), before)

    def test_images_and_pdf(self):
        for name in ("image.png", "image.jpg", "image.gif", "image.webp", "image.svg", "sample.pdf"):
            with self.subTest(name=name):
                res = server.read_file("t", name)
                self.assertEqual(res["kind"], "doc" if name.endswith(".pdf") else "image")
                self.assertTrue(res["raw"].startswith("/api/raw?"))

    def test_binary_and_large_files_have_metadata(self):
        for name in ("mystery.bin", "unknown.xyz"):
            res = server.read_file("t", name)
            self.assertEqual(res["kind"], "other")
            self.assertEqual(res["text"], "")
            self.assertEqual(res["size"], (self.root/name).stat().st_size)
            self.assertGreater(res["mtime"], 0)
        large = self.root / "large.sky"
        large.write_bytes(b"a" * (server.MAX_TEXT + 1))
        res = server.read_file("t", "large.sky")
        self.assertEqual(res["kind"], "other")
        self.assertEqual(res["text"], "")

    def test_private_and_outside_paths_stay_refused(self):
        for name in (
            "../outside.sky",
            "outside-link.sky",
            "diary-link.sky",
            "2026-12-28.rosedoc/clasped/private.sky",
            "2026-12-28.rosedoc/./CLASPED/private.sky",
        ):
            with self.subTest(name=name):
                res = server.read_file("t", name)
                self.assertFalse(res["ok"])
                self.assertNotIn("PRIVATE-DIARY", str(res))
                self.assertNotIn("outside secret", str(res))
                self.assertNotIn("size", res)
                self.assertNotIn("mtime", res)
                self.assertIsInstance(server.raw_file("t", name), dict)

    def test_search_reads_sky(self):
        res = server.search_cabinet("Hello", "t")
        self.assertIn("night.sky", [h["rel"] for h in res["hits"]])
        self.assertEqual(server.search_cabinet("PRIVATE-DIARY", "t")["hits"], [])


if __name__ == "__main__":
    unittest.main()
