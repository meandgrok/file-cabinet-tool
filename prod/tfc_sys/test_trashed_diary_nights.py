"""Trashed diary nights cannot be added or browsed; ordinary trash still can."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server
from test_pack_picture import PNG


def test_trashed_diary_nights_refused_and_ordinary_trash_works(tmp_path, monkeypatch):
    root = tmp_path / "files"
    stamp = root / "_trash" / "20261221-101010"
    night = stamp / "2026-12-19.rosedoc"
    (night / "pages").mkdir(parents=True)
    (night / "file.md").write_text("trasheddiarysecret")
    (night / "pages" / "page.md").write_text("trasheddiarysecret")
    (night / "ph-0a1b2c3d.png").write_bytes(PNG)
    empty = root / "_trash" / "20261222-101010" / "2026-12-20.rosedoc"
    empty.mkdir(parents=True)
    ordinary = stamp / "ordinary-folder"
    ordinary.mkdir()
    (ordinary / "receipt.md").write_text("ordinarytrashreceipt")
    (stamp / "ordinary.png").write_bytes(PNG)
    live = root / "2026-12-28.rosedoc"
    live.mkdir()
    (live / "file.md").write_text("live cover")
    alias = tmp_path / "alias"
    alias.symlink_to(night, target_is_directory=True)

    reg = tmp_path / "store" / "connectors.yaml"
    reg.parent.mkdir()
    monkeypatch.setattr(server, "CONNECTORS", reg)
    monkeypatch.setattr(server, "CONNECTORS_JSON", reg.with_suffix(".json"))
    monkeypatch.setattr(server, "STORE", reg.parent)

    for bad in (night, night / "pages", empty, alias):
        res = server.add_connector("Private", str(bad), "")
        assert not res["ok"], (bad, res)
    assert server.load_connectors() == []

    parent = server.add_connector("Files", str(root), "")
    assert parent["ok"]
    trash = server.add_connector("Trash", str(root / "_trash"), "")
    assert trash["ok"]
    normal = server.add_connector("Ordinary", str(ordinary), "")
    assert normal["ok"]
    assert server.add_connector("Stamp", str(stamp), "")["ok"]

    cid = parent["connector"]["id"]
    rel = "_trash/20261221-101010"
    listing = server.list_dir(cid, rel)
    assert listing["ok"], listing
    names = {e["name"] for e in listing["entries"]}
    assert {"ordinary-folder", "ordinary.png"} <= names
    assert "2026-12-19.rosedoc" not in names

    for bad in (rel + "/2026-12-19.rosedoc", rel + "/2026-12-19.rosedoc/pages"):
        assert not server.list_dir(cid, bad).get("ok")
    assert not server.read_file(cid, rel + "/2026-12-19.rosedoc/file.md").get("ok")
    assert not server.read_file(trash["connector"]["id"], "20261221-101010/2026-12-19.rosedoc/pages/page.md").get("ok")
    assert server.search_cabinet("trasheddiarysecret", cid).get("hits") == []

    got = server.list_dir(normal["connector"]["id"], "")
    assert got["ok"] and [e["name"] for e in got["entries"]] == ["receipt.md"]
    assert server.read_file(cid, rel + "/ordinary-folder/receipt.md").get("ok")
    assert server.search_cabinet("ordinarytrashreceipt", cid).get("hits")
    assert "2026-12-28.rosedoc" in {e["name"] for e in server.list_dir(cid, "")["entries"]}

    # A connection saved before this fix is no longer shown or readable.
    rows = server.load_connectors()
    old = {"id": "oldnight", "name": "Old night", "path": str(night), "icon": ""}
    rows.append(old)
    server.save_connectors(rows)
    assert server.connector_root(old) is None
    assert not server.list_dir("oldnight", "pages").get("ok")
