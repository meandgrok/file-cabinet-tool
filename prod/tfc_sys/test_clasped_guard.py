"""CLASPED_GUARD: nothing inside a roseDIARY clasped/ folder is listed, read, or served."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402

PHRASE = "VELVET-ORCHARD-ENTRY-771"


class ClaspedGuard(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        night = self.root / "diary" / "2026-12-28.rosedoc"
        (night / "clasped" / "photos").mkdir(parents=True)
        (night / "rosedoc.yaml").write_text("title: night\ncrate: crate.0123456789ABCDEF\n")
        (night / "file.md").write_text("cover note only\n")
        (night / "clasped" / "payload.dry").write_text(PHRASE)
        (night / "clasped" / "photos" / "p.png").write_bytes(b"\x89PNG\r\n\x1a\n" + PHRASE.encode())
        (self.root / "plain-clasped").mkdir()
        (self.root / "plain-clasped" / "note.txt").write_text("ordinary folder named clasped")
        os.symlink(night / "clasped" / "payload.dry", self.root / "leak-link.dry")
        self.night_rel = "diary/2026-12-28.rosedoc"
        self._orig = server.effective_connectors
        server.effective_connectors = lambda: [{"id": "t", "name": "T", "path": str(self.root)}]

    def tearDown(self):
        server.effective_connectors = self._orig
        self.tmp.cleanup()

    def test_list_hides_clasped(self):
        for rel in (self.night_rel + "/clasped", self.night_rel + "/CLASPED", self.night_rel + "/clasped/photos"):
            res = server.list_dir("t", rel)
            self.assertFalse(res.get("ok"), rel)
            self.assertNotIn("payload", str(res))
            self.assertNotIn(PHRASE, str(res))

    def test_raw_and_file_refuse(self):
        for rel in (
            self.night_rel + "/clasped/payload.dry",
            self.night_rel + "/CLASPED/payload.dry",
            self.night_rel + "/clasped/photos/p.png",
            "leak-link.dry",
        ):
            raw = server.raw_file("t", rel)
            self.assertIsInstance(raw, dict, rel)
            self.assertNotIn(PHRASE, str(raw))
            info = server.read_file("t", rel)
            self.assertFalse(info.get("ok"), rel)
            self.assertNotIn(PHRASE, str(info))

    def test_search_does_not_follow_symlink_into_clasped(self):
        res = server.search_cabinet(PHRASE, "t")
        self.assertNotIn(PHRASE, str(res.get("hits")))
        self.assertEqual(res.get("hits"), [])

    def test_plain_folder_named_clasped_still_works(self):
        res = server.list_dir("t", "plain-clasped")
        self.assertTrue(res.get("ok"))
        self.assertEqual([e["name"] for e in res["entries"]], ["note.txt"])

    def test_whole_night_can_move_rename_trash(self):
        (self.root / "elsewhere").mkdir()
        moved = server.move_entry("t", self.night_rel, "elsewhere")
        self.assertTrue(moved.get("ok"), moved)
        renamed = server.rename_entry("t", "elsewhere/2026-12-28.rosedoc", "night-renamed.rosedoc")
        self.assertTrue(renamed.get("ok"), renamed)
        trashed = server.trash_entry("t", "elsewhere/night-renamed.rosedoc")
        self.assertTrue(trashed.get("ok"), trashed)

    def test_cannot_trash_inside_clasped(self):
        res = server.trash_entry("t", self.night_rel + "/clasped/payload.dry")
        self.assertFalse(res.get("ok"))
        self.assertTrue((self.root / self.night_rel / "clasped" / "payload.dry").is_file())


if __name__ == "__main__":
    unittest.main()
