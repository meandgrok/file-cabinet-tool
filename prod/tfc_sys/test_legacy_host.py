"""Updated File Cabinet on a released host that has no shared folder registry."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml

HERE = Path(__file__).resolve().parent


def run(rom: Path, extra: dict) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in ("MYPI_ROOT", "ROSEWOOD_FOLDERS_FILE")}
    env.update(extra)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    code = (
        "import sys,json; sys.path.insert(0,sys.argv[1]); import server; "
        "server.seed_rosewood_home(); server.prepare_standalone(); "
        "print(json.dumps({'list':str(server.CONNECTORS),'rows':server.load_connectors()}))"
    )
    p = subprocess.run(
        [sys.executable, "-c", code, str(rom / "prod" / "tfc_sys")],
        cwd=str(rom), env=env, capture_output=True, text=True, timeout=30,
    )
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout.strip().splitlines()[-1])


@pytest.fixture
def deck(tmp_path):
    import shutil
    desk = tmp_path / "desk"
    (desk / ".mypi").mkdir(parents=True)
    (desk / ".mypi" / "mypi.yaml").write_text("root: .\n")
    rom = desk / "roms" / "fileCAB"
    shutil.copytree(HERE, rom / "prod" / "tfc_sys", ignore=shutil.ignore_patterns("tests", "__pycache__", "test_*"))
    folder = desk / "existing"
    folder.mkdir()
    doc = {"schema": "cc.tfc.connectors.v1", "sku": "cc.tfc", "connectors": [
        {"id": "aa000001", "name": "Existing", "path": str(folder), "icon": "", "color": "#112233", "starred": True}
    ]}
    return desk, rom, doc


def test_released_host_keeps_file_cabinets_existing_list(deck):
    desk, rom, doc = deck
    store = rom / "store"
    store.mkdir()
    original = store / "connectors.yaml"
    original.write_text(yaml.safe_dump(doc, sort_keys=False))
    out = run(rom, {"MYPI_ROOT": str(desk / ".mypi")})
    assert Path(out["list"]) == original
    assert out["rows"] == doc["connectors"]
    assert not (desk / ".mypi" / "connectors.yaml").exists()

    # After the host itself is updated, the shared registry is used.
    shared = desk / ".mypi" / "connectors.yaml"
    shared.write_text(yaml.safe_dump(doc, sort_keys=False))
    out = run(rom, {"MYPI_ROOT": str(desk / ".mypi"), "ROSEWOOD_FOLDERS_FILE": str(shared)})
    assert Path(out["list"]) == shared
    assert out["rows"] == doc["connectors"]


def test_released_host_keeps_existing_pointer(deck):
    desk, rom, doc = deck
    pointed = desk / "previous-list.yaml"
    pointed.write_text(yaml.safe_dump(doc, sort_keys=False))
    (desk / "mypi.yaml").write_text("root: .mypi\nconnectors: previous-list.yaml\n")
    out = run(rom, {"MYPI_ROOT": str(desk / ".mypi")})
    assert Path(out["list"]) == pointed
    assert out["rows"] == doc["connectors"]
    assert not (desk / ".mypi" / "connectors.yaml").exists()
