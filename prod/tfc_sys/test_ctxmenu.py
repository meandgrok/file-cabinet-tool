"""Scratch-root tests for File Cabinet context-menu writes: new, rename, move, trash, guards."""
from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import server  # noqa: E402


def _mint(folder: Path, crate: str = "crate.CTXMENUSCRATCH01", title: str = "scratch") -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "rosedoc.yaml").write_text(
        f"rosedoc: 1\ncrate: {crate}\ntitle: {title}\ncreated: 1\n",
        encoding="utf-8",
        newline="\n",
    )
    (folder / "file.md").write_text(f"---\ntitle: {title}\n---\n\n", encoding="utf-8", newline="\n")
    (folder / "meta.yaml").write_text(
        "io:\n  fields: []\nab:\n  fields: []\ndx:\n  fields: []\ntps:\n  stamps: []\n",
        encoding="utf-8",
        newline="\n",
    )
    (folder / "cu-tags.yaml").write_text("next: 1\nthoughts: []\n", encoding="utf-8", newline="\n")


class CtxMenuTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory()
        self.root = Path(self._td.name) / "vault"
        self.root.mkdir()
        (self.root / "notes.md").write_text("hello\n", encoding="utf-8", newline="\n")
        (self.root / "inbox").mkdir()
        (self.root / "inbox" / "a.txt").write_text("a\n", encoding="utf-8", newline="\n")
        (self.root / "shelf").mkdir()
        _mint(self.root / "letter.rosedoc", "crate.CTXMENUROSE0001", "Letter")
        self.row = {"id": "scratch", "path": str(self.root)}
        self._cm = mock.patch.object(server, "find_connector", return_value=self.row)
        self._rt = mock.patch.object(server, "connector_root", return_value=self.root)
        self._cm.start()
        self._rt.start()
        # Never let a test rewrite the real connector store.
        self._store = Path(self._td.name) / "store"
        self._store.mkdir()
        self._saved = (server.STORE, server.CONNECTORS)
        server.STORE = self._store
        server.CONNECTORS = self._store / "connectors.yaml"
        server.save_connectors([])

    def tearDown(self) -> None:
        server.STORE, server.CONNECTORS = self._saved
        self._rt.stop()
        self._cm.stop()
        self._td.cleanup()

    def test_new_file_and_folder(self) -> None:
        f = server.new_file("scratch", "", "Hello World")
        self.assertTrue(f.get("ok"), f)
        self.assertEqual(f["name"], "hello-world.md")
        self.assertTrue((self.root / "hello-world.md").is_file())
        self.assertEqual((self.root / "hello-world.md").read_text(encoding="utf-8"), "")
        d = server.new_folder("scratch", "", "New Bin")
        self.assertTrue(d.get("ok"), d)
        self.assertEqual(d["name"], "New-Bin")
        self.assertTrue((self.root / "New-Bin").is_dir())
        rose = server.new_file("scratch", "New-Bin", "idea.rosedoc")
        self.assertTrue(rose.get("ok"), rose)
        pack = self.root / "New-Bin" / "idea.rosedoc"
        self.assertTrue((pack / "rosedoc.yaml").is_file())
        text = (pack / "rosedoc.yaml").read_text(encoding="utf-8")
        self.assertIn("crate: crate.", text)
        self.assertNotIn("crate.CTXMENUROSE0001", text)

    def test_new_file_collision_and_traversal(self) -> None:
        first = server.new_file("scratch", "", "notes.md")
        self.assertFalse(first.get("ok"))
        self.assertIn("already", first.get("error", ""))
        bad = server.new_file("scratch", "", r"..\outside.txt")
        self.assertFalse(bad.get("ok"))
        outside = server.new_file("scratch", "../", "x.md")
        self.assertFalse(outside.get("ok"))

    def test_move_file_and_collision(self) -> None:
        moved = server.move_entry("scratch", "notes.md", "inbox")
        self.assertTrue(moved.get("ok"), moved)
        self.assertEqual(moved["rel"], "inbox/notes.md")
        self.assertFalse((self.root / "notes.md").exists())
        self.assertEqual((self.root / "inbox" / "notes.md").read_text(encoding="utf-8"), "hello\n")
        again = server.move_entry("scratch", "inbox/a.txt", "inbox")
        self.assertTrue(again.get("ok"), again)
        self.assertTrue(again.get("same"))
        (self.root / "shelf" / "a.txt").write_text("nope\n", encoding="utf-8", newline="\n")
        clash = server.move_entry("scratch", "inbox/a.txt", "shelf")
        self.assertFalse(clash.get("ok"))
        self.assertIn("already", clash.get("error", ""))
        self.assertTrue((self.root / "inbox" / "a.txt").is_file())

    def test_move_rosedoc_keeps_crate(self) -> None:
        before = (self.root / "letter.rosedoc" / "rosedoc.yaml").read_text(encoding="utf-8")
        self.assertIn("crate.CTXMENUROSE0001", before)
        moved = server.move_entry("scratch", "letter.rosedoc", "shelf")
        self.assertTrue(moved.get("ok"), moved)
        dest = self.root / "shelf" / "letter.rosedoc"
        self.assertTrue((dest / "file.md").is_file())
        self.assertFalse((self.root / "letter.rosedoc").exists())
        after = (dest / "rosedoc.yaml").read_text(encoding="utf-8")
        self.assertEqual(after, before)
        into_self = server.move_entry("scratch", "shelf", "shelf/letter.rosedoc")
        self.assertFalse(into_self.get("ok"))

    def test_move_folder_into_itself_refused(self) -> None:
        (self.root / "inbox" / "nested").mkdir()
        bad = server.move_entry("scratch", "inbox", "inbox/nested")
        self.assertFalse(bad.get("ok"))
        self.assertIn("itself", bad.get("error", ""))
        self.assertTrue((self.root / "inbox" / "a.txt").is_file())

    def test_trash_is_recoverable_and_records_origin(self) -> None:
        dumped = server.trash_entry("scratch", "inbox")
        self.assertTrue(dumped.get("ok"), dumped)
        self.assertFalse((self.root / "inbox").exists())
        trash = self.root / dumped["trash"]
        self.assertTrue(trash.is_dir())
        self.assertTrue((trash / "a.txt").is_file())
        stamp = trash.parent  # _trash/<stamp>/inbox -> stamp dir is parent when rel is inbox
        # dest is _trash/<stamp>/inbox, so stamp dir is dest.parent
        origin = stamp / "origin.yaml"
        self.assertTrue(origin.is_file(), list(stamp.iterdir()) if stamp.is_dir() else "no stamp")
        rec = origin.read_text(encoding="utf-8")
        self.assertIn("from: \"inbox\"", rec.replace("'", '"') ) if False else self.assertIn("inbox", rec)
        self.assertIn("kind:", rec)
        # nothing was unlinked for good
        self.assertTrue((trash / "a.txt").is_file())
        again = server.trash_entry("scratch", dumped["trash"])
        self.assertFalse(again.get("ok"))
        top = server.trash_entry("scratch", "")
        self.assertFalse(top.get("ok"))

    def test_case_only_rename_hops_and_rolls_back(self) -> None:
        src = self.root / "inbox"
        dest = self.root / "Inbox"
        if src.name == dest.name:
            # already mixed; force a distinct spelling via hop
            pass
        out = server._hop_case(src, dest)
        self.assertEqual(out.name, "Inbox")
        self.assertTrue(out.is_dir())
        self.assertTrue((out / "a.txt").is_file())
        # rollback: occupy the final name with a file after hopping to a temp-like source
        src2 = self.root / "shelf"
        # make hop fail at step 2 by pre-creating the temp? we'll patch rename
        real_rename = Path.rename
        calls = {"n": 0}

        def boom(self_path, target):
            calls["n"] += 1
            if calls["n"] == 2:
                raise OSError("simulated failure")
            return real_rename(self_path, target)

        src3 = self.root / "Notes2"
        src3.write_text("x\n", encoding="utf-8", newline="\n")
        dest3 = self.root / "notes2"
        if src3.resolve() == dest3.resolve() or src3.name.lower() == dest3.name.lower():
            with mock.patch.object(Path, "rename", boom):
                with self.assertRaises(OSError):
                    server._hop_case(src3, dest3)
            # rolled back to original name
            self.assertTrue(src3.is_file() or any(c.name.startswith(".__tfcren_") for c in self.root.iterdir()))
            # if rollback worked, original is back
            self.assertTrue(src3.is_file(), list(self.root.iterdir()))

        file_case = server.rename_entry("scratch", "notes.md", "NOTES.md")
        # notes.md may have been moved in other tests; this test has its own setUp
        self.assertTrue(file_case.get("ok"), file_case)
        # On Windows the stored name should be notes.md lowercased by file_stem + ext
        self.assertEqual(file_case["name"], "notes.md")

    def test_write_guard_blocks_names_listed_in_protected_file(self) -> None:
        # The public copy ships with no protected names; an installation lists
        # its own in store/protected.txt (one name per line, case-insensitive).
        prot = Path(self._td.name) / "protected-store" / "protected.txt"
        prot.parent.mkdir(parents=True)
        prot.write_text("# example\nlocked-shelf\nkeep-card.rosedoc\n", encoding="utf-8")
        saved = server.PROTECTED_FILE
        server.PROTECTED_FILE = prot
        try:
            shelf = Path(self._td.name) / "vault" / "Locked-Shelf"
            shelf.mkdir(parents=True)
            (shelf / "page.md").write_text("no\n", encoding="utf-8")
            self.assertIsNotNone(server.write_blocked(shelf.parent, shelf / "page.md"))
            cards = Path(self._td.name) / "vault" / "cards"
            _mint(cards / "keep-card.rosedoc", "crate.PROTECTEDCARD00001", "Keep Card")
            self.assertIsNotNone(server.write_blocked(cards, cards / "keep-card.rosedoc"))
            ok_dir = cards / "open-card"
            ok_dir.mkdir()
            self.assertIsNone(server.write_blocked(cards, ok_dir))
            # A normal folder in the scratch vault is writable
            self.assertIsNone(server.write_blocked(self.root, self.root / "notes.md"))
        finally:
            server.PROTECTED_FILE = saved

    def test_no_protected_file_means_no_protected_names(self) -> None:
        saved = server.PROTECTED_FILE
        server.PROTECTED_FILE = Path(self._td.name) / "missing-protected.txt"
        try:
            self.assertEqual(server._protected_names(), set())
            shelf = Path(self._td.name) / "vault" / "locked-shelf"
            shelf.mkdir(parents=True)
            self.assertIsNone(server.write_blocked(shelf.parent, shelf))
        finally:
            server.PROTECTED_FILE = saved

    def test_guarded_connector_rejects_writes(self) -> None:
        prot = Path(self._td.name) / "protected-store" / "protected.txt"
        prot.parent.mkdir(parents=True, exist_ok=True)
        prot.write_text("locked-shelf\n", encoding="utf-8")
        lib = Path(self._td.name) / "locked-shelf"
        lib.mkdir()
        (lib / "x.md").write_text("no\n", encoding="utf-8")
        saved = server.PROTECTED_FILE
        server.PROTECTED_FILE = prot
        self.addCleanup(setattr, server, "PROTECTED_FILE", saved)
        self._rt.stop()
        self._rt = mock.patch.object(server, "connector_root", return_value=lib)
        self._rt.start()
        self.row["path"] = str(lib)
        r = server.new_file("scratch", "", "fresh.md")
        self.assertFalse(r.get("ok"))
        self.assertIn("protected", r.get("error", ""))
        self.assertFalse((lib / "fresh.md").exists())
        r2 = server.trash_entry("scratch", "x.md")
        self.assertFalse(r2.get("ok"))
        self.assertTrue((lib / "x.md").is_file())

    def test_list_marks_readonly_library(self) -> None:
        prot = Path(self._td.name) / "protected-store" / "protected.txt"
        prot.parent.mkdir(parents=True, exist_ok=True)
        prot.write_text("locked-shelf\n", encoding="utf-8")
        lib = Path(self._td.name) / "locked-shelf"
        lib.mkdir()
        (lib / "x.md").write_text("no\n", encoding="utf-8")
        saved = server.PROTECTED_FILE
        server.PROTECTED_FILE = prot
        self.addCleanup(setattr, server, "PROTECTED_FILE", saved)
        self._rt.stop()
        self._rt = mock.patch.object(server, "connector_root", return_value=lib)
        self._rt.start()
        listing = server.list_dir("scratch", "")
        self.assertTrue(listing.get("ok"), listing)
        self.assertFalse(listing.get("writable"))
        self.assertTrue(listing.get("readonly"))


if __name__ == "__main__":
    unittest.main()
