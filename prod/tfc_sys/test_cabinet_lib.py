"""Scratch-crate tests for cabinet signatures, merge writes, 409, lock, and stash."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Prefer the shared library (after File Cabinet's bootstrap path).
for cand in (
    Path(os.environ.get("MYPI_ROOT", "") or "") / "libs" / "cabs",
    HERE / "vendor" / "cabs",
    HERE,
):
    if cand.is_dir() and (cand / "rosedoc_cabs.py").is_file():
        if str(cand) not in sys.path:
            sys.path.insert(0, str(cand))
        break

import rosedoc_cabs as rc  # noqa: E402
import notechips  # noqa: E402


def _mint(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "rosedoc.yaml").write_bytes(
        b"rosedoc: 1\ncrate: crate.CABL1BTEST000001\ntitle: scratch\ncreated: 1\n"
    )
    (folder / "file.md").write_bytes(b"---\ntitle: scratch\n---\n\n")
    (folder / "meta.yaml").write_bytes(
        b"io:\n  fields: []\nab:\n  fields: []\ndx:\n  fields: []\ntps:\n  stamps: []\n"
    )
    (folder / "cu-tags.yaml").write_bytes(b"next: 1\nthoughts: []\n")


class CabinetLibTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory()
        self.folder = Path(self._td.name) / "scratch.rosedoc"
        _mint(self.folder)

    def tearDown(self) -> None:
        self._td.cleanup()

    def test_read_has_sigs(self) -> None:
        data = rc.read_cabinets(self.folder)
        self.assertTrue(data["ok"])
        self.assertTrue(data["meta_sig"])
        self.assertTrue(data["cu_sig"])
        self.assertEqual(data["meta_sig"], rc.file_sig(self.folder / "meta.yaml"))
        self.assertEqual(data["cu_sig"], rc.file_sig(self.folder / "cu-tags.yaml"))

    def test_sending_shorter_field_list_deletes_omitted(self) -> None:
        first = rc.read_cabinets(self.folder)
        saved = rc.write_cabinets(self.folder, {
            "io": {"fields": [
                {"type": "input", "label": "keep", "value": "yes"},
                {"type": "input", "label": "drop-me", "value": "gone"},
            ]},
            "meta_sig": first["meta_sig"],
        })
        self.assertTrue(saved.get("ok"), saved)
        later = rc.read_cabinets(self.folder)
        self.assertEqual([f["label"] for f in later["io"]["fields"]], ["keep", "drop-me"])
        saved2 = rc.write_cabinets(self.folder, {
            "io": {"fields": [{"type": "input", "label": "keep", "value": "yes"}]},
            "meta_sig": later["meta_sig"],
        })
        self.assertTrue(saved2.get("ok"), saved2)
        now = rc.read_cabinets(self.folder)
        self.assertEqual([f["label"] for f in now["io"]["fields"]], ["keep"])
        self.assertEqual(now["io"]["fields"][0]["value"], "yes")

    def test_omit_house_does_not_wipe(self) -> None:
        first = rc.read_cabinets(self.folder)
        body = {
            "io": {"fields": [{"type": "input", "label": "alpha", "value": "one"}]},
            "meta_sig": first["meta_sig"],
            "cu_sig": first["cu_sig"],
        }
        saved = rc.write_cabinets(self.folder, body)
        self.assertTrue(saved["ok"], saved)
        later = rc.read_cabinets(self.folder)
        only_ab = {
            "ab": {"fields": [{"type": "input", "label": "beta", "value": "two"}]},
            "meta_sig": later["meta_sig"],
            "cu_sig": later["cu_sig"],
        }
        saved2 = rc.write_cabinets(self.folder, only_ab)
        self.assertTrue(saved2["ok"], saved2)
        now = rc.read_cabinets(self.folder)
        io_labels = [f["label"] for f in now["io"]["fields"]]
        ab_labels = [f["label"] for f in now["ab"]["fields"]]
        self.assertIn("alpha", io_labels)
        self.assertIn("beta", ab_labels)

    def test_stale_meta_sig_409_keeps_disk_and_stashes(self) -> None:
        opened = rc.read_cabinets(self.folder)
        winner = {
            "io": {"fields": [{"type": "input", "label": "alpha", "value": "disk"}]},
            "meta_sig": opened["meta_sig"],
            "cu_sig": opened["cu_sig"],
        }
        saved = rc.write_cabinets(self.folder, winner)
        self.assertTrue(saved["ok"], saved)
        stale = {
            "io": {"fields": [{"type": "input", "label": "alpha", "value": "lost?"}]},
            "meta_sig": opened["meta_sig"],
            "cu_sig": opened["cu_sig"],
        }
        result = rc.write_cabinets(self.folder, stale)
        self.assertFalse(result["ok"])
        self.assertTrue(result.get("stale"))
        self.assertIn("changed since you opened", result.get("error") or "")
        now = rc.read_cabinets(self.folder)
        self.assertEqual(now["io"]["fields"][0]["value"], "disk")
        stashes = [p.name for p in (self.folder / "notes").glob("_stale-*.json")]
        self.assertTrue(stashes, "rejected save should leave a recoverable copy")
        rec = json.loads((self.folder / "notes" / stashes[0]).read_text(encoding="utf-8"))
        self.assertEqual(rec["schema"], "cc.tfc.cabinet.stale.v1")
        self.assertEqual(rec["payload"]["io"]["fields"][0]["value"], "lost?")
        # a successful save clears the stash
        retry = {
            "io": {"fields": [{"type": "input", "label": "alpha", "value": "kept"}]},
            "meta_sig": now["meta_sig"],
            "cu_sig": now["cu_sig"],
        }
        saved2 = rc.write_cabinets(self.folder, retry)
        self.assertTrue(saved2["ok"], saved2)
        self.assertFalse(list((self.folder / "notes").glob("_stale-*.json")))

    def test_old_client_without_sigs_still_writes(self) -> None:
        result = rc.write_cabinets(
            self.folder,
            {"io": {"fields": [{"type": "input", "label": "legacy", "value": "ok"}]}},
        )
        self.assertTrue(result["ok"], result)
        now = rc.read_cabinets(self.folder)
        self.assertEqual(now["io"]["fields"][0]["label"], "legacy")

    def test_two_process_second_save_409s(self) -> None:
        opened = rc.read_cabinets(self.folder)
        body_a = {
            "io": {"fields": [{"type": "input", "label": "alpha", "value": "from-a"}]},
            "meta_sig": opened["meta_sig"],
            "cu_sig": opened["cu_sig"],
        }
        body_b = {
            "ab": {"fields": [{"type": "input", "label": "beta", "value": "from-b"}]},
            "meta_sig": opened["meta_sig"],
            "cu_sig": opened["cu_sig"],
        }
        worker = Path(self._td.name) / "worker.py"
        out = Path(self._td.name) / "out.json"
        payload = Path(self._td.name) / "body_a.json"
        payload.write_text(json.dumps(body_a), encoding="utf-8")
        worker.write_text(
            "import json, sys\n"
            "from pathlib import Path\n"
            "sys.path.insert(0, sys.argv[1])\n"
            "import rosedoc_cabs as rc\n"
            "folder = Path(sys.argv[2])\n"
            "body = json.loads(Path(sys.argv[3]).read_text(encoding='utf-8'))\n"
            "result = rc.write_cabinets(folder, body)\n"
            "Path(sys.argv[4]).write_text(json.dumps(result), encoding='utf-8')\n",
            encoding="utf-8",
        )
        import subprocess
        proc = subprocess.run(
            [sys.executable, str(worker), str(Path(rc.__file__).resolve().parent),
             str(self.folder), str(payload), str(out)],
            check=True, capture_output=True, text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        child = json.loads(out.read_text(encoding="utf-8"))
        self.assertTrue(child.get("ok"), child)
        result = rc.write_cabinets(self.folder, body_b)
        self.assertFalse(result.get("ok"))
        self.assertTrue(result.get("stale"))
        now = rc.read_cabinets(self.folder)
        self.assertEqual(now["io"]["fields"][0]["value"], "from-a")
        self.assertFalse(now["ab"]["fields"])  # B did not land

    def test_lock_blocks_other_process(self) -> None:
        worker = Path(self._td.name) / "holder.py"
        ready = Path(self._td.name) / "ready"
        done = Path(self._td.name) / "done"
        worker.write_text(
            "import sys, time\n"
            "from pathlib import Path\n"
            "sys.path.insert(0, sys.argv[1])\n"
            "import rosedoc_cabs as rc\n"
            "folder = Path(sys.argv[2])\n"
            "ready, done = Path(sys.argv[3]), Path(sys.argv[4])\n"
            "with rc.cabinet_lock(folder):\n"
            "    ready.write_text('1', encoding='utf-8')\n"
            "    time.sleep(1.2)\n"
            "done.write_text('1', encoding='utf-8')\n",
            encoding="utf-8",
        )
        import subprocess
        proc = subprocess.Popen(
            [sys.executable, str(worker), str(Path(rc.__file__).resolve().parent),
             str(self.folder), str(ready), str(done)],
        )
        try:
            t0 = time.time()
            while not ready.exists() and time.time() - t0 < 5:
                time.sleep(0.05)
            self.assertTrue(ready.exists(), "helper never took the lock")
            opened = rc.read_cabinets(self.folder)
            body = {
                "io": {"fields": [{"type": "input", "label": "waited", "value": "yes"}]},
                "meta_sig": opened["meta_sig"],
                "cu_sig": opened["cu_sig"],
            }
            start = time.time()
            saved = rc.write_cabinets(self.folder, body)
            elapsed = time.time() - start
            self.assertTrue(saved.get("ok"), saved)
            self.assertGreaterEqual(elapsed, 0.8)
            now = rc.read_cabinets(self.folder)
            self.assertEqual(now["io"]["fields"][0]["label"], "waited")
        finally:
            proc.wait(timeout=10)


class HashTagTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory()
        self.folder = Path(self._td.name) / "scratch.rosedoc"
        _mint(self.folder)

    def tearDown(self) -> None:
        self._td.cleanup()

    def test_extract_basic_order_and_slug(self) -> None:
        self.assertEqual(
            rc.extract_hash_tags("The #King of #Horror. #Creator of the #Dark-Tower."),
            ["king", "horror", "creator", "dark-tower"],
        )

    def test_extract_dedupes_in_order(self) -> None:
        self.assertEqual(rc.extract_hash_tags("#A #b #A #B"), ["a", "b"])

    def test_extract_skips_headings_code_fences_hex(self) -> None:
        src = (
            "# Title\n"
            "## Heading\n"
            "A title with #keep\n"
            "Use `#code` and #ok\n"
            "```\n"
            "#fence\n"
            "```\n"
            "~~~\n"
            "#hidden\n"
            "~~~\n"
            "color #ffffff #fff #ffffffff and #food\n"
            "foo#bar mid\n"
        )
        self.assertEqual(rc.extract_hash_tags(src), ["keep", "ok", "food"])

    def test_extract_heading_text_may_still_tag(self) -> None:
        self.assertEqual(rc.extract_hash_tags("# Title #tag\n"), ["tag"])

    def test_extract_empty(self) -> None:
        self.assertEqual(rc.extract_hash_tags(""), [])
        self.assertEqual(rc.extract_hash_tags("no hashes here"), [])

    def test_add_missing_pins_is_add_only(self) -> None:
        first = rc.add_missing_pins(self.folder, ["king", "horror"])
        self.assertTrue(first.get("ok"), first)
        leaves = [t["leaf"] for t in first["cu"]["thoughts"]]
        self.assertEqual(leaves, ["king", "horror"])
        again = rc.add_missing_pins(self.folder, ["horror", "creator"])
        self.assertTrue(again.get("ok"), again)
        leaves = [t["leaf"] for t in again["cu"]["thoughts"]]
        self.assertEqual(leaves, ["king", "horror", "creator"])
        self.assertEqual(again.get("added"), ["creator"])
        removed = rc.add_missing_pins(self.folder, ["creator"])
        self.assertTrue(removed.get("ok"), removed)
        leaves = [t["leaf"] for t in removed["cu"]["thoughts"]]
        self.assertEqual(leaves, ["king", "horror", "creator"])
        self.assertEqual(removed.get("added"), [])

    def test_add_missing_pins_reentrant_lock(self) -> None:
        with rc.cabinet_lock(self.folder):
            result = rc.add_missing_pins(self.folder, ["inside"])
        self.assertTrue(result.get("ok"), result)
        leaves = [t["leaf"] for t in result["cu"]["thoughts"]]
        self.assertIn("inside", leaves)



class MovePackageTests(unittest.TestCase):
    def setUp(self) -> None:
        self._td = tempfile.TemporaryDirectory()
        self.root = Path(self._td.name) / "crate"
        self.root.mkdir()
        self.blot = Path(self._td.name) / "blotters"
        self.folder = self.root / "alpha" / "scratch.rosedoc"
        _mint(self.folder)
        self._orig_blotters = notechips.blotters
        notechips.blotters = lambda: self.blot

    def tearDown(self) -> None:
        notechips.blotters = self._orig_blotters
        self._td.cleanup()

    def test_move_keeps_cabinets_and_notes(self) -> None:
        added = rc.add_missing_pins(self.folder, ["pin-a"])
        self.assertTrue(added.get("ok"), added)
        note = notechips.save(self.root, self.folder, {"house": "cu", "title": "scratch note", "body": "hi"}, None)
        dest = self.root / "beta" / "scratch.rosedoc"
        dest.parent.mkdir()
        result = rc.move_package(self.folder, dest, self.root)
        self.assertTrue(result.get("ok"), result)
        self.assertFalse(self.folder.exists())
        self.assertTrue((dest / "meta.yaml").is_file())
        self.assertTrue((dest / "cu-tags.yaml").is_file())
        self.assertTrue((dest / "file.md").is_file())
        view = rc.read_cabinets(dest, self.root)
        leaves = [t["leaf"] for t in view["cu"]["thoughts"]]
        self.assertIn("pin-a", leaves)
        self.assertTrue(list((dest / "notes").glob("*.chip")))
        self.assertEqual(result.get("chips"), 1)
        masters = notechips.all_masters(self.root)
        n2, _t, _e = notechips._read_chip(masters[note["id"]])
        self.assertEqual(n2["doc"], "beta/scratch.rosedoc")

    def test_move_refuses_name_conflict(self) -> None:
        dest_dir = self.root / "beta"
        dest_dir.mkdir()
        _mint(dest_dir / "scratch.rosedoc")
        result = rc.move_package(self.folder, dest_dir / "scratch.rosedoc", self.root)
        self.assertFalse(result.get("ok"))
        self.assertEqual(result.get("error"), "that name is already here")
        self.assertTrue(self.folder.is_dir())

    def test_move_refuses_case_conflict(self) -> None:
        dest_dir = self.root / "beta"
        dest_dir.mkdir()
        _mint(dest_dir / "Scratch.rosedoc")
        result = rc.move_package(self.folder, dest_dir / "scratch.rosedoc", self.root)
        self.assertFalse(result.get("ok"))
        self.assertEqual(result.get("error"), "that name is already here")
        self.assertTrue(self.folder.is_dir())

    def test_move_rejects_non_rosedoc(self) -> None:
        other = self.root / "plain"
        other.mkdir()
        result = rc.move_package(other, self.root / "elsewhere.rosedoc", self.root)
        self.assertFalse(result.get("ok"))
        self.assertEqual(result.get("error"), "not a rosedoc")


if __name__ == "__main__":
    unittest.main()
