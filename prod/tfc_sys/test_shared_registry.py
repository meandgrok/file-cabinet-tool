"""Shared folder registry tests in fileCAB: removed persistence, dedupe by real path, clasp refusal."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server


def test_remove_records_removed_and_add_clears_it(monkeypatch):
    with tempfile.TemporaryDirectory(prefix="cab-reg-") as td:
        root = Path(td)
        reg = root / "connectors.yaml"
        folder = root / "my-vault"
        folder.mkdir()
        (folder / "keep.md").write_text("do not delete", encoding="utf-8")
        alias = root / "my-vault-link"
        alias.symlink_to(folder)
        monkeypatch.setattr(server, "CONNECTORS", reg)
        monkeypatch.setattr(server, "CONNECTORS_JSON", reg.with_suffix(".json"))

        res = server.add_connector("Vault", str(folder), "")
        assert res["ok"]
        cid = res["connector"]["id"]

        # Duplicate by symlink real path returns existing without duplicating
        dup = server.add_connector("Vault Alias", str(alias), "")
        assert dup["ok"] and dup.get("duplicate") is True
        assert len(server.load_connectors()) == 1

        # Remove records real path in removed: and leaves files untouched
        rm = server.remove_connector(cid)
        assert rm["ok"]
        assert server.load_connectors() == []
        assert server._real_key(folder) in server.load_removed()
        assert (folder / "keep.md").read_text(encoding="utf-8") == "do not delete"

        # Explicitly adding it back clears it from removed:
        readd = server.add_connector("Vault", str(folder), "")
        assert readd["ok"]
        assert server._real_key(folder) not in server.load_removed()


def test_add_connector_refuses_clasped_folder_and_symlink(monkeypatch):
    with tempfile.TemporaryDirectory(prefix="cab-clasp-add-") as td:
        root = Path(td)
        reg = root / "connectors.yaml"
        clasped = root / "diary" / "2026-12-28.rosedoc" / "clasped"
        clasped.mkdir(parents=True)
        link = root / "sneaky-link"
        link.symlink_to(clasped)
        monkeypatch.setattr(server, "CONNECTORS", reg)
        monkeypatch.setattr(server, "CONNECTORS_JSON", reg.with_suffix(".json"))

        assert not server.add_connector("Bad", str(clasped), "")["ok"]
        assert not server.add_connector("BadLink", str(link), "")["ok"]
        assert server.load_connectors() == []
