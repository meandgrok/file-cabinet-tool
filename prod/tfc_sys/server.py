#!/usr/bin/env python3
"""THE FILE CABINET (cc.tfc) — connectors, a folder listing, and file read/write.

A connector is a named folder on this machine. The cabinet only reads and
writes paths inside a connector's folder. Popped files are a desk concern;
this server does not track which windows are open.
"""

from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import stat
import secrets
import shutil
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
import urllib.request
from urllib.parse import parse_qs, quote, urlparse

def _add_cabs() -> None:
    env = os.environ.get("MYPI_ROOT", "").strip()
    root = None
    if env:
        root = Path(os.path.expandvars(os.path.expanduser(env))).resolve()
    else:
        here = Path(__file__).resolve().parent
        for p in (here, *here.parents):
            cfg = p / "mypi.yaml"
            if not cfg.is_file():
                continue
            raw = ""
            for line in cfg.read_text(encoding="utf-8").splitlines():
                s = line.split("#", 1)[0].strip()
                if s.startswith("root:"):
                    raw = s.split(":", 1)[1].strip().strip("'").strip('"')
                    break
            if not raw:
                break
            root = Path(os.path.expandvars(os.path.expanduser(raw)))
            if not root.is_absolute():
                root = (cfg.parent / root).resolve()
            break
    if root is None:
        return  # standalone: the bundled library below is used
    lib = root / "libs" / "cabs"
    if str(lib) not in sys.path:
        sys.path.insert(0, str(lib))
    vendor = lib / "vendor"
    if vendor.is_dir() and str(vendor) not in sys.path:
        sys.path.insert(0, str(vendor))


_add_cabs()
# Public copy: fall back to the cabinet library bundled beside this file
# (prod/tfc_sys/vendor/cabs) when no shared .mypi library is found, so a fresh
# clone runs standalone. A shared library found above still wins.
_BUNDLED_CABS = Path(__file__).resolve().parent / "vendor" / "cabs"
_TFC_VENDOR = Path(__file__).resolve().parent / "vendor"
for _p in (_BUNDLED_CABS, _BUNDLED_CABS / "vendor", _TFC_VENDOR):
    if _p.is_dir() and str(_p) not in sys.path:
        sys.path.append(str(_p))
import notechips
import yaml  # vendored PyYAML (tfc_sys\vendor), put on the path by chipstore via notechips
import rosedoc_cabs
import connections  # the shared connections list: the one reader/writer of connectors.yaml
import pictures  # ROSEIMG1 20261125: the shared image library (pack, find, resolve)
import cabinet_search
import dxe_view  # DXE_VIEW 20261022: read-only .dxe envelopes

ROOT = Path(__file__).resolve().parent  # tfc_sys
ROM = ROOT.parent.parent  # FILE-CABINET
STORE = ROM / "store"
STANDALONE = False  # True when no shared mypi.yaml / MYPI_ROOT is found above the repo
try:
    CONNECTORS = connections.path()  # mypi.yaml connectors:; File Cabinet manages this list for every rom
except (FileNotFoundError, OSError):
    # Standalone copy: keep the connectors list, notes settings, and note
    # masters inside this repo's own store/ folder.
    STANDALONE = True
    CONNECTORS = STORE / "connectors.yaml"
CONNECTORS_JSON = connections.json_path(CONNECTORS)  # old store, migrated once to YAML
HOST = os.environ.get("TFC_HOST", "127.0.0.1")
PORT = int(os.environ.get("TFC_PORT", "43179"))
LAN_FILE = os.environ.get("TFC_LAN_FILE", "")  # LAN lock: path to a *.local with SURFACE_LAN_PASS=, shared with the Surface
LAN_PASS = ""
if LAN_FILE:
    sys.path.insert(0, str(Path(LAN_FILE).parent))
    import lan_gate
    for _ln in Path(LAN_FILE).read_text(encoding="utf-8").splitlines():
        if _ln.strip().startswith("SURFACE_LAN_PASS="):
            LAN_PASS = _ln.split("=", 1)[1].strip()
SKU = "cc.tfc"
SCHEMA = "cc.tfc.connectors.v1"
MAX_TEXT = 1_500_000
MAX_RAW = 40_000_000
LOCK = threading.Lock()
PICK_LOCK = threading.Lock()

# Modern Windows folder picker (the Explorer navigator), forced in front of the desk.
_PICK_PS = r"""
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
class FileOpenDialogRCW {}

[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint fos);
    void SetDefaultFolder(IntPtr psi);
    void SetFolder(IntPtr psi);
    void GetFolder(out IntPtr ppsi);
    void GetCurrentSelection(out IntPtr ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IntPtr psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
}

[ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
}

public class FolderPick {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    public static string Show() {
        var owner = new Form();
        owner.TopMost = true;
        owner.ShowInTaskbar = false;
        owner.FormBorderStyle = FormBorderStyle.None;
        owner.Opacity = 0;
        owner.Width = 1;
        owner.Height = 1;
        owner.StartPosition = FormStartPosition.CenterScreen;
        owner.Show();
        owner.Activate();
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(owner.Handle);
        var dlg = (IFileDialog)new FileOpenDialogRCW();
        uint opts;
        dlg.GetOptions(out opts);
        dlg.SetOptions(opts | 0x20 | 0x40); // folders, real filesystem paths
        dlg.SetTitle("Select a folder");
        int hr = dlg.Show(owner.Handle);
        owner.Close();
        if (hr != 0) return "";
        IShellItem item;
        dlg.GetResult(out item);
        string path;
        item.GetDisplayName(0x80058000, out path);
        return path ?? "";
    }
}
"@
[FolderPick]::Show()
"""


def pick_folder_native() -> str:
    """Open the Windows folder navigator. Empty string means cancel or no picker."""
    if sys.platform != "win32":
        return ""
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        encoded = base64.b64encode(_PICK_PS.encode("utf-16le")).decode("ascii")
        out = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-EncodedCommand", encoded],
            capture_output=True,
            text=True,
            timeout=180,
            creationflags=flags,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    if out.returncode != 0:
        sys.stderr.write((out.stderr or "folder picker failed")[:500] + "\n")
        return ""
    return (out.stdout or "").strip()

# Read + edit. Code is still editable; the page just treats it as code.
EDIT_EXT = {".md", ".markdown", ".txt", ".text", ".log", ".csv"}
CODE_EXT = {
    ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".css", ".html", ".htm",
    ".json", ".xml", ".yaml", ".yml", ".sh", ".bat", ".ps1", ".cmd", ".c", ".h",
    ".cpp", ".hpp", ".cs", ".go", ".rs", ".java", ".rb", ".php", ".sql", ".toml",
    ".ini", ".vue", ".svelte", ".scss", ".less", ".lua", ".r",
}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".ico", ".avif"}
DOC_EXT = {".pdf", ".doc", ".docx", ".rtf", ".odt", ".ppt", ".pptx", ".xls", ".xlsx"}
RAW_TYPES = {
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".pdf": "application/pdf",
    ".md": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
}


def empty_doc() -> dict[str, Any]:
    return {"schema": SCHEMA, "sku": SKU, "connectors": []}


MIGRATE_LOCK = connections.MIGRATE_LOCK


def _yaml_text(doc: dict[str, Any]) -> str:
    return connections.dump_text(doc)


def migrate_connectors() -> None:
    """One time: connectors.json -> connectors.yaml, checked, then the json is renamed (kept)."""
    connections.migrate(CONNECTORS, CONNECTORS_JSON)


def load_connectors() -> list[dict[str, Any]]:
    return connections.load(CONNECTORS, CONNECTORS_JSON)


def app_data_connectors(existing_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """ARS-241: Surface per-ROM subfolders inside ROSEWOOD_APP_DATA_DIR (e.g. app-data/datBOX/)
    as Places automatically without mutating connectors.yaml or violating explicit connectors: []."""
    if not existing_rows:
        return []
    raw = os.environ.get("ROSEWOOD_APP_DATA_DIR", "").strip()
    if not raw:
        return []
    try:
        base_dir = Path(raw).expanduser().resolve()
    except OSError:
        return []
    if not base_dir.is_dir():
        return []
    seen_paths: set[str] = set()
    for row in existing_rows:
        rk = _real_key(str(row.get("path") or ""))
        if rk:
            seen_paths.add(rk)
    for rem in load_removed():
        rk = _real_key(rem)
        if rk:
            seen_paths.add(rk)
    out: list[dict[str, Any]] = []
    try:
        children = sorted(base_dir.iterdir(), key=lambda p: p.name.casefold())
    except OSError:
        return []
    for child in children:
        if not child.is_dir() or child.name.startswith("."):
            continue
        try:
            resolved = str(child.resolve())
        except OSError:
            continue
        if _real_key(resolved) in seen_paths:
            continue
        slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", child.name).strip("-").lower() or "rom"
        out.append({
            "id": f"appdata-{slug}",
            "name": child.name,
            "path": resolved,
            "icon": "",
            "color": "#7C6AE6",
            "appdata": True,
        })
    return out


def effective_connectors() -> list[dict[str, Any]]:
    rows = load_connectors()
    extra = app_data_connectors(rows)
    return rows + extra if extra else rows


def _real_key(raw: str | Path) -> str:
    s = os.path.expandvars(os.path.expanduser(str(raw or "").strip()))
    if not s:
        return ""
    try:
        return os.path.normcase(os.path.realpath(s))
    except OSError:
        return os.path.normcase(os.path.abspath(s))


def load_removed() -> list[str]:
    return connections.removed(CONNECTORS)


def save_connectors(rows: list[dict[str, Any]], removed_paths: list[str] | None = None) -> None:
    STORE.mkdir(parents=True, exist_ok=True)
    connections.save(rows, CONNECTORS, CONNECTORS_JSON, head={"schema": SCHEMA, "sku": SKU}, removed_paths=removed_paths)


def display_connector_name(row: dict[str, Any]) -> str:
    """ARS-241: an older install seeded the user folder as "Rosewood". Show it as "My Files"."""
    name = str(row.get("name") or "")
    if name.strip().lower() != "rosewood":
        return name
    path = str(row.get("path") or "")
    try:
        resolved = Path(path).expanduser().resolve()
    except OSError:
        return name
    homes = []
    raw_my = os.environ.get("ROSEWOOD_MY_FILES_DIR", "").strip()
    if raw_my:
        homes.append(raw_my)
    homes.append(str(Path.home() / "Rosewood"))
    for h in homes:
        try:
            if resolved == Path(h).expanduser().resolve():
                return "My Files"
        except OSError:
            pass
    if resolved.name.lower() in ("my-files", "rosewood"):
        return "My Files"
    return name


def public_connector(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row.get("id") or "",
        "name": display_connector_name(row),
        "path": row.get("path") or "",
        "icon": row.get("icon") or "",
        "color": row.get("color") or "",
        "starred": bool(row.get("starred")),
        "icon_file": row.get("icon_file") or "",
        "exists": connector_root(row) is not None,  # ARS-239: Cabinet Overview shows Folder / Missing
        "appdata": bool(row.get("appdata")),
    }


ICONS = STORE / "icons"
ICON_MAX = 256 * 1024
ICON_EXT = {".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml"}
ICON_NAME = re.compile(r"[0-9a-f]{8}\.(png|ico|svg)")
COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")


def _set_or_drop(row: dict[str, Any], key: str, value: Any) -> None:
    """Only keep a field when it is set, so untouched connectors stay as they were."""
    if value:
        row[key] = value
    else:
        row.pop(key, None)


def update_connector(body: dict[str, Any]) -> dict[str, Any]:
    cid = str(body.get("id") or "")
    with LOCK:
        rows = load_connectors()
        row = next((r for r in rows if r.get("id") == cid), None)
        if row is None:
            return {"ok": False, "error": "no such connector"}
        if "name" in body:
            name = " ".join(str(body.get("name") or "").split())[:48]
            if not name:
                return {"ok": False, "error": "give the connector a name"}
            row["name"] = name
        if "path" in body:
            try:
                root = Path(str(body.get("path") or "")).expanduser().resolve()
            except OSError:
                return {"ok": False, "error": "that folder is not on this machine"}
            if not str(body.get("path") or "").strip() or not root.is_dir():
                return {"ok": False, "error": "that folder is not on this machine"}
            row["path"] = str(root)
        if "icon" in body:
            row["icon"] = str(body.get("icon") or "").strip().replace("\n", "")[:8]
        if "color" in body:
            color = str(body.get("color") or "").strip()
            if color and not COLOR_RE.fullmatch(color):
                return {"ok": False, "error": "that color will not work"}
            _set_or_drop(row, "color", color.lower())
        if "starred" in body:
            _set_or_drop(row, "starred", bool(body.get("starred")))
        save_connectors(rows)
    return {"ok": True, "connector": public_connector(row)}


def _icon_ok(ext: str, data: bytes) -> str:
    if ext == ".png":
        return "" if data.startswith(b"\x89PNG\r\n\x1a\n") else "that is not a png"
    if ext == ".ico":
        return "" if data[:4] == b"\x00\x00\x01\x00" else "that is not an ico"
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return "that svg is not text"
    low = text.lower()
    if "<svg" not in low:
        return "that is not an svg"
    if re.search(r"<script|<foreignobject|<iframe|<embed|<object|javascript:|\son[a-z]+\s*=", low):
        return "that svg has scripts in it"
    return ""


def set_connector_icon(body: dict[str, Any]) -> dict[str, Any]:
    cid = str(body.get("id") or "")
    with LOCK:
        rows = load_connectors()
        row = next((r for r in rows if r.get("id") == cid), None)
        if row is None or not re.fullmatch(r"[0-9a-f]{8}", cid):
            return {"ok": False, "error": "no such connector"}
        if body.get("clear"):
            row.pop("icon_file", None)
            save_connectors(rows)
            return {"ok": True, "connector": public_connector(row)}
        ext = Path(str(body.get("filename") or "")).suffix.lower()
        if ext not in ICON_EXT:
            return {"ok": False, "error": "use a .png, .ico or .svg file"}
        try:
            data = base64.b64decode(str(body.get("data") or ""), validate=True)
        except ValueError:
            return {"ok": False, "error": "could not read that file"}
        if not data:
            return {"ok": False, "error": "that file is empty"}
        if len(data) > ICON_MAX:
            return {"ok": False, "error": "icons must be 256 KB or less"}
        bad = _icon_ok(ext, data)
        if bad:
            return {"ok": False, "error": bad}
        name = cid + ext
        try:
            ICONS.mkdir(parents=True, exist_ok=True)
            (ICONS / name).write_bytes(data)
        except OSError:
            return {"ok": False, "error": "could not save that icon"}
        row["icon_file"] = name
        save_connectors(rows)
    return {"ok": True, "connector": public_connector(row)}


def find_connector(cid: str) -> dict[str, Any] | None:
    cid = (cid or "").strip()
    for row in effective_connectors():
        if row.get("id") == cid:
            return row
    return None


def connector_root(row: dict[str, Any]) -> Path | None:
    try:
        root = Path(str(row.get("path") or "")).expanduser().resolve()
    except OSError:
        return None
    if not root.is_dir() or connector_is_clasped(row):
        return None
    return root


def clean_rel(rel: str) -> str | None:
    rel = (rel or "").replace("\\", "/").strip()
    while rel.startswith("/"):
        rel = rel[1:]
    if not rel:
        return ""
    parts: list[str] = []
    for part in rel.split("/"):
        if part in ("", "."):
            continue
        # A colon is an absolute drive or a stream name on Windows. Never join one.
        if part == ".." or ":" in part:
            return None
        parts.append(part)
    return "/".join(parts)


def under_root(root: Path, rel: str) -> Path | None:
    """Absolute path for rel, or None if it would leave the connector folder."""
    cleaned = clean_rel(rel)
    if cleaned is None:
        return None
    try:
        root = root.resolve()
        target = (root / cleaned).resolve() if cleaned else root
    except OSError:
        return None
    if target != root and root not in target.parents:
        return None
    return target


# CLASPED_GUARD: roseDIARY keeps private diary content in a clasped/ folder inside each
# night's .rosedoc. fileCAB never lists, reads, previews, serves, or changes anything
# inside such a folder. The night folder itself can still be moved, renamed, or trashed.
CLASPED_HIDDEN = "no such file"




def _clasped_parts(parts) -> bool:
    norm = [str(p).casefold().rstrip(". ") for p in parts]
    for i in range(1, len(norm)):
        if norm[i] == "clasped" and norm[i - 1].endswith(".rosedoc"):
            return True
    # Trashed diary nights and everything inside them: _trash/<stamp>/<night>.rosedoc.
    # Other trash remains readable.
    for i in range(len(norm) - 2):
        if (norm[i] == "_trash" and re.fullmatch(r"[0-9]{8}-[0-9]{6}", norm[i + 1])
                and norm[i + 2].endswith(".rosedoc")):
            return True
    return False


def connector_is_clasped(row: dict[str, Any]) -> bool:
    # Refuse a connector whose folder is, or is inside, clasped diary content.
    raw = str(row.get("path") or "")
    if not raw:
        return False
    try:
        for value in (os.path.expanduser(raw), os.path.expandvars(os.path.expanduser(raw))):
            path = Path(value).absolute()
            if _clasped_parts(path.parts) or _clasped_parts(Path(os.path.normpath(str(path))).parts):
                return True
            if _clasped_parts(path.resolve().parts):
                return True
    except (OSError, ValueError, RuntimeError):
        return True
    return False


def in_clasped(root: Path | None, path: Path | None) -> bool:
    """True if path is inside (or is) a clasped/ folder of a .rosedoc, by its name or by where it resolves."""
    if root is None or path is None:
        return False
    try:
        root_r = root.resolve()
    except OSError:
        root_r = root
    try:
        lex = Path(os.path.normpath(str(path)))
        if _clasped_parts(lex.parts):
            return True
    except (OSError, ValueError):
        pass
    try:
        res = path.resolve()
    except OSError:
        return True
    return _clasped_parts(res.parts)


def _rel_in_clasped(root: Path | None, rel: str) -> bool:
    if root is None:
        return False
    cleaned = clean_rel(rel)
    if cleaned is None:
        return False
    if _clasped_parts(tuple(cleaned.split("/"))):
        return True
    return in_clasped(root, root / cleaned if cleaned else root)


def ext_of(path: Path) -> str:
    return path.suffix.lower()


def is_rosedoc(path: Path) -> bool:
    return path.name.lower().endswith(".rosedoc")


# ROSEIMG1 20261125: a still (name.<word>, the word from her names.yaml) is a picture package.
def is_still(path: Path) -> bool:
    return pictures.is_still(path)


def still_word() -> str:
    try:
        return pictures.still_word()
    except LookupError:
        return ""


def can_pack(path: Path) -> bool:
    """A plain picture, not already inside any package, while her words name a still kind."""
    return (ext_of(path) in IMAGE_EXT and path.is_file() and bool(still_word())
            and pictures.package_around(path) is None)


def page_file(path: Path) -> Path:
    """A .rosedoc folder is edited through its file.md page."""
    if path.is_dir() and is_rosedoc(path):
        return path / "file.md"
    return path


def kind_of(path: Path) -> str:
    if is_still(path):
        return "image"
    if path.is_dir() and not is_rosedoc(path):
        return "dir"
    if is_rosedoc(path):
        return "edit"
    ext = ext_of(path)
    if ext in EDIT_EXT:
        return "edit"
    if ext in CODE_EXT:
        return "code"
    if ext in IMAGE_EXT:
        return "image"
    if ext in DOC_EXT:
        return "doc"
    return "other"



_REMOVED_ROM = "rom:"
_LEGACY_ROM_FOLDERS = {"decks": "datbox"}


def _rom_owner(row_or_path: Any, rom_hint: str = "") -> str:
    """ROM key when a folder is one of a ROM's own data folders (.mypi/<ROM>, .mypi/decks, app-data/<ROM>)."""
    if isinstance(row_or_path, dict):
        hint = str(row_or_path.get("rom") or "").strip()
        raw = str(row_or_path.get("path") or "")
    else:
        hint = rom_hint
        raw = str(row_or_path or "")
    if raw.strip().lower().startswith(_REMOVED_ROM):
        return ""
    try:
        p = Path(_real_key(raw))
    except (OSError, ValueError):
        return ""
    parent = p.parent.name.casefold()
    base = p.name.casefold()
    if parent == ".mypi":
        if base in ("users", "libs", "skins", "skin-packs", "connector-icons", "cache", "tmp"):
            return ""
        return _LEGACY_ROM_FOLDERS.get(base, base)
    if parent == "app-data":
        return base
    if hint and isinstance(row_or_path, dict):
        return hint.casefold()
    return ""


def _folder_has_files(path: str | Path) -> bool:
    try:
        p = Path(path)
        return p.is_dir() and any(p.iterdir())
    except OSError:
        return False

def add_connector(name: str, folder: str, icon: str) -> dict[str, Any]:
    name = " ".join((name or "").split())[:48]
    icon = (icon or "").strip().replace("\n", "")[:8]
    if not name:
        return {"ok": False, "error": "give the connector a name"}
    if connector_is_clasped({"path": folder or ""}):
        return {"ok": False, "error": "locked diary folders cannot be added"}
    try:
        root = Path(folder or "").expanduser().resolve()
    except OSError:
        return {"ok": False, "error": "that folder is not on this machine"}
    if not root.is_dir():
        return {"ok": False, "error": "that folder is not on this machine"}
    if connector_is_clasped({"path": str(root)}):
        return {"ok": False, "error": "locked diary folders cannot be added"}
    rk = _real_key(root)
    with LOCK:
        rows = load_connectors()
        for existing in rows:
            if _real_key(str(existing.get("path") or "")) == rk:
                return {"ok": True, "connector": public_connector(existing), "duplicate": True}
        rem_all = list(load_removed())
        owner = _rom_owner(str(root))
        # Adding back a ROM whose removed folder holds the files, by picking an empty sibling
        # folder (.mypi/datBOX while the cards are in .mypi/decks): connect the folder with the files.
        if owner and not _folder_has_files(root):
            removed_with_files = [
                x for x in rem_all
                if not str(x).lower().startswith(_REMOVED_ROM) and _rom_owner(x) == owner
                and _real_key(x) != rk and _folder_has_files(x)
            ]
            if len(removed_with_files) == 1:
                root = Path(removed_with_files[0])
                rk = _real_key(root)
                for existing in rows:
                    if _real_key(str(existing.get("path") or "")) == rk:
                        return {"ok": True, "connector": public_connector(existing), "duplicate": True}
        row = {"id": secrets.token_hex(4), "name": name, "path": str(root), "icon": icon}
        if owner:
            row["rom"] = "datBOX" if owner == "datbox" else root.name
        rows.append(row)
        rem = [x for x in rem_all if str(x).lower().startswith(_REMOVED_ROM) or _real_key(x) != rk]
        if owner:
            # The ROM is back: forget its ROM removal and its other removed folder paths.
            rem = [
                x for x in rem
                if not (str(x).lower().startswith(_REMOVED_ROM) and str(x)[4:].strip().casefold() == owner)
                and (str(x).lower().startswith(_REMOVED_ROM) or _rom_owner(x) != owner)
            ]
        save_connectors(rows, removed_paths=rem)
    return {"ok": True, "connector": public_connector(row)}


def remove_connector(cid: str) -> dict[str, Any]:
    with LOCK:
        rows = load_connectors()
        dropped = [r for r in rows if r.get("id") == cid]
        kept = [r for r in rows if r.get("id") != cid]
        if len(kept) == len(rows):
            return {"ok": False, "error": "no such connector"}
        rem = list(load_removed())
        rem_keys = {str(x).strip().casefold() if str(x).lower().startswith(_REMOVED_ROM) else _real_key(x) for x in rem}
        for r in dropped:
            rk = _real_key(str(r.get("path") or ""))
            if rk and rk not in rem_keys:
                rem.append(rk)
                rem_keys.add(rk)
            owner = _rom_owner(r)
            if owner and (_REMOVED_ROM + owner) not in rem_keys:
                # Record the removal for the ROM too, so no other folder of that ROM comes back.
                rem.append(_REMOVED_ROM + owner)
                rem_keys.add(_REMOVED_ROM + owner)
        save_connectors(kept, removed_paths=rem)
    return {"ok": True}


def list_dir(cid: str, rel: str) -> dict[str, Any]:
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    folder = under_root(root, rel)
    if folder is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if in_clasped(root, root / (clean_rel(rel) or "")) or in_clasped(root, folder):
        return {"ok": False, "error": "not a folder"}
    if not folder.is_dir() or is_rosedoc(folder):
        return {"ok": False, "error": "not a folder"}
    entries: list[dict[str, Any]] = []
    cleaned = clean_rel(rel) or ""
    word = still_word()
    inside = (folder / rosedoc_cabs.MARKER).is_file() or pictures.package_around(folder) is not None
    try:
        children = list(folder.iterdir())
    except OSError:
        return {"ok": False, "error": "could not read that folder"}
    for child in children:
        child_rel = f"{cleaned}/{child.name}" if cleaned else child.name
        target = under_root(root, child_rel)
        if target is None:
            continue
        if in_clasped(root, child) or in_clasped(root, target):
            continue
        try:
            kind = kind_of(target)
        except OSError:
            continue
        item: dict[str, Any] = {"name": child.name, "rel": child_rel, "kind": kind}
        if kind != "dir":
            still = is_still(target)
            item["ext"] = ".rosedoc" if is_rosedoc(target) else ("." + word if still else ext_of(target))
            if still:
                item["still"] = True
            elif kind == "image" and word and not inside:
                item["pack"] = True
        entries.append(item)
    entries.sort(key=lambda e: (0 if e["kind"] == "dir" else 1, e["name"].lower()))
    blocked = write_blocked(root, folder)
    return {"ok": True, "rel": clean_rel(rel) or "", "entries": entries,
            "writable": blocked is None, "readonly": blocked or "", "words": {"still": word}}


# DXE_VIEW 20261022: read-only .dxe view, confined to the connector root.
def dxe_report(cid: str, rel: str) -> dict[str, Any]:
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": "not a .dxe"}
    if not path.exists() or not dxe_view.is_dxe(path):
        return {"ok": False, "error": "not a .dxe"}
    try:
        out = dxe_view.view(root, path)
    except Exception as exc:
        return {"ok": False, "error": "could not read that .dxe (" + type(exc).__name__ + ")"}
    out["rel"] = clean_rel(rel) or path.name
    return out


BINARY_EXT = {
    ".bin", ".zip", ".rom", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar",
    ".exe", ".dll", ".so", ".dylib", ".pyc", ".sqlite", ".sqlite3", ".db",
    ".mp3", ".wav", ".ogg", ".flac", ".m4a", ".mp4", ".mov", ".webm", ".avi",
    ".woff", ".woff2", ".ttf", ".otf", ".dxe",
}


def decode_preview(data: bytes) -> str | None:
    """Decode readable text; return None for binary data."""
    try:
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            text = data.decode("utf-16")
        else:
            text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    if re.search(r"[\x00-\x08\x0b\x0e-\x1f\x7f]", text):
        return None
    return text


def read_file(cid: str, rel: str) -> dict[str, Any]:
    out = _read_file(cid, rel)
    if out.get("ok"):
        # _read_file has already applied the connector and clasped-diary checks.
        row = find_connector(cid)
        root = connector_root(row) if row else None
        path = under_root(root, rel) if root is not None else None
        if root is not None and path is not None and not (_rel_in_clasped(root, rel) or in_clasped(root, path)):
            try:
                st = path.stat()
                out["mtime"] = st.st_mtime
                if not path.is_dir():
                    out["size"] = st.st_size
            except OSError:
                pass
    return out


def _read_file(cid: str, rel: str) -> dict[str, Any]:
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    if not path.exists():
        return {"ok": False, "error": "no such file"}
    still = is_still(path)
    if path.is_dir() and not is_rosedoc(path) and not still:
        return {"ok": False, "error": "that is a folder"}
    kind = kind_of(path)
    cleaned = clean_rel(rel) or path.name
    name = path.name
    ext = ".rosedoc" if is_rosedoc(path) else ("." + still_word() if still else ext_of(path))
    base = {
        "ok": True,
        "name": name,
        "rel": cleaned,
        "kind": kind,
        "ext": ext,
        "text": "",
        "raw": "",
    }
    pack = rosedoc_cabs.package_of(path)
    if pack is not None:
        try:
            pack.resolve().relative_to(root)
            base["rosedoc"] = True
            base["folder"] = str(pack.resolve())
        except ValueError:
            pass
    if kind in ("edit", "code"):
        page = page_file(path)
        if not page.exists():
            return base
        try:
            size = page.stat().st_size
        except OSError:
            return {"ok": False, "error": "could not read that file"}
        if size > MAX_TEXT:
            base["kind"] = "other"
            base["note"] = "too large to open here"
            return base
        try:
            base["text"] = page.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            base["kind"] = "other"
            base["note"] = "not a text file"
            return base
        except OSError:
            return {"ok": False, "error": "could not read that file"}
        return base
    if still:
        pic = pictures.picture_in(path)
        if pic is None:
            base["kind"] = "other"
            base["note"] = "this " + ext + " has no picture inside"
            return base
        base["still"] = dict(pictures.face(path), word=still_word())
        base["raw"] = "/api/raw?c=" + quote(cid) + "&p=" + quote(cleaned + "/" + pic.name)
        base["path"] = str(pic.resolve())
        return base
    if kind in ("image", "doc"):
        base["raw"] = "/api/raw?c=" + quote(cid) + "&p=" + quote(cleaned)
        if kind == "image":
            base["path"] = str(path.resolve())
            if can_pack(path):
                base["pack"] = True
                base["word"] = still_word()
        return base
    # Other readable files, such as Mira.ide's .sky pages, get a read-only preview.
    # kind_of and write_file keep their existing editing rules.
    if ext not in BINARY_EXT:
        try:
            st = path.stat()
            if stat.S_ISREG(st.st_mode):
                if st.st_size > MAX_TEXT:
                    base["note"] = "This file is too large to preview here."
                    return base
                with path.open("rb") as fh:
                    data = fh.read(MAX_TEXT + 1)
                if len(data) > MAX_TEXT:
                    base["note"] = "This file is too large to preview here."
                    return base
                text = decode_preview(data)
                if text is not None:
                    base["kind"] = "preview"
                    base["text"] = text
                    return base
        except OSError:
            return {"ok": False, "error": "could not read that file"}
    base["note"] = "no preview"
    return base


def _split_page(text: str) -> tuple[str, str, str]:
    """title, tags, body from a leading --- block. Body is the rest of the page."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if not text.startswith("---\n"):
        return "", "", text
    end = text.find("\n---\n", 4)
    if end < 0:
        return "", "", text
    title = ""
    tags = ""
    for line in text[4:end].split("\n"):
        if not line or line[0] in " \t" or ":" not in line:
            continue
        key, val = line.split(":", 1)
        key = key.strip().lower()
        val = val.strip().strip("\"'")
        if key == "title" and val:
            title = val
        elif key == "tags" and val:
            tags = val
    body = text[end + 5:]
    if body.startswith("\n"):
        body = body[1:]
    return title, tags, body


def _title_from_name(name: str) -> str:
    stem = name
    low = stem.lower()
    if low.endswith(".rosedoc"):
        stem = stem[: -len(".rosedoc")]
    elif "." in stem:
        stem = stem.rsplit(".", 1)[0]
    return (stem.strip() or name)[:200]


def _side_file(folder: Path, name: str) -> str:
    path = folder / name
    try:
        if not path.is_file() or path.stat().st_size > MAX_TEXT:
            return ""
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""


def carry_file(cid: str, rel: str) -> dict[str, Any]:
    """A page the desk can carry into a terminal. Text and rosedocs only."""
    info = read_file(cid, rel)
    if not info.get("ok"):
        return info
    if info.get("kind") not in ("edit", "code"):
        return {"ok": False, "error": "the terminal keeps pages"}
    text = str(info.get("text") or "")
    title, tags, body = _split_page(text)
    name = str(info.get("name") or "page")
    if not title:
        title = _title_from_name(name)
    out: dict[str, Any] = {
        "ok": True,
        "name": name,
        "title": title[:200],
        "body": body,
        "tags": tags[:500],
        "rosedoc": bool(info.get("rosedoc")),
        "page": text if info.get("rosedoc") else "",
        "meta": "",
        "tags_yaml": "",
        "notes": "",
    }
    if info.get("rosedoc"):
        folder, _err = cabinet_package(cid, rel)
        if folder is not None:
            out["meta"] = _side_file(folder, "meta.yaml")
            out["tags_yaml"] = _side_file(folder, "cu-tags.yaml")
            out["notes"] = _side_file(folder, "cabinet.notes")
    return out


def _still_suffixes() -> tuple[str, ...]:
    """Her still word as a suffix (names.yaml kinds: still:), or none if she has not set one."""
    try:
        return (pictures.still_suffix(),)
    except LookupError:
        return ()


def cabinet_package(cid: str, rel: str, stills: bool = False) -> tuple[Path | None, dict[str, Any] | None]:
    """The rosedoc folder for this connector path, or an error dict. stills=True also takes her still word."""
    row = find_connector(cid)
    if not row:
        return None, {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return None, {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None:
        return None, {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return None, {"ok": False, "error": "that file is not a rosedoc"}
    folder = rosedoc_cabs.package_of(path, _still_suffixes() if stills else ())
    if folder is None:
        return None, {"ok": False, "error": "that file is not a rosedoc"}
    try:
        folder.resolve().relative_to(root)
    except ValueError:
        return None, {"ok": False, "error": "that path is outside the connector"}
    return folder, None



# CRATE_VIEW 20261021: find a rosedoc by crate id across the connector roots.
CRATE_RE = re.compile(r"^crate\.[0-9A-Fa-f]{16}$")
_CRATE_IDX: dict[str, tuple[str, str]] = {}
_CRATE_IDX_AT = 0.0
_CRATE_LOCK = threading.Lock()


def _marker_crate(folder: Path) -> str:
    try:
        text = (folder / rosedoc_cabs.MARKER).read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return ""
    m = re.search(r"^crate:\s*['\"]?(crate\.[0-9A-Fa-f]{16})", text, re.M)
    return m.group(1).upper().replace("CRATE.", "crate.") if m else ""


def _scan_crates() -> dict[str, tuple[str, str]]:
    idx: dict[str, tuple[str, str]] = {}
    spare: dict[str, tuple[str, str]] = {}
    word = still_word()
    suffixes = (rosedoc_cabs.SUFFIX, "." + word) if word else (rosedoc_cabs.SUFFIX,)
    for row in load_connectors():
        root = connector_root(row)
        if root is None:
            continue
        for dirpath, dirnames, _files in os.walk(root):
            keep = []
            for d in dirnames:
                if d.lower().endswith(suffixes):
                    folder = Path(dirpath) / d
                    c = _marker_crate(folder)
                    if c:
                        rel = folder.relative_to(root).as_posix()
                        backup = "_bak" in rel.split("/")
                        (spare if backup else idx).setdefault(c, (str(row.get("id")), rel))
                elif not d.startswith((".", "__pycache__", "node_modules")):
                    keep.append(d)
            dirnames[:] = keep
    for c, hit in spare.items():
        idx.setdefault(c, hit)
    return idx


def _crate_folder(cid: str, rel: str) -> Path | None:
    """The rosedoc or still at this connector path."""
    folder, _err = cabinet_package(cid, rel)
    if folder is not None:
        return folder
    row = find_connector(cid)
    root = connector_root(row) if row else None
    path = under_root(root, rel) if root is not None else None
    return path if path is not None and is_still(path) else None


def find_crate(crate: str) -> tuple[str, str] | None:
    global _CRATE_IDX, _CRATE_IDX_AT
    crate = (crate or "").strip()
    if not CRATE_RE.match(crate):
        return None
    crate = "crate." + crate[6:].upper()
    with _CRATE_LOCK:
        hit = _CRATE_IDX.get(crate)
        if hit:
            folder = _crate_folder(*hit)
            if folder is not None and _marker_crate(folder) == crate:
                return hit
        if time.time() - _CRATE_IDX_AT > 5 or not hit:
            _CRATE_IDX = _scan_crates()
            _CRATE_IDX_AT = time.time()
        return _CRATE_IDX.get(crate)


# NOTE_CHIPS 20261021: note chips live under the cabinet root of the rosedoc.
def cabinet_root(folder: Path) -> Path | None:
    """The deepest connector root that holds this rosedoc."""
    best: Path | None = None
    for row in load_connectors():
        root = connector_root(row)
        if root is None:
            continue
        try:
            folder.resolve().relative_to(root)
        except ValueError:
            continue
        if best is None or len(root.parts) > len(best.parts):
            best = root
    return best


def doc_for(q: dict[str, Any]) -> tuple[Path | None, Path | None, dict[str, Any] | None]:
    cid, rel = str(q.get("c") or ""), str(q.get("p") or q.get("path") or "")
    if q.get("crate"):
        hit = find_crate(str(q.get("crate")))
        if hit is None:
            return None, None, {"ok": False, "error": "no rosedoc with that crate id"}
        cid, rel = hit
    folder, err = cabinet_package(cid, rel)
    if err:
        return None, None, err
    root = cabinet_root(folder)
    if not notechips.is_migrated(root):
        return None, None, {"ok": False, "error": "this cabinet has not been moved to note chips yet (POST /api/notes/migrate)"}
    return folder, root, None


def crate_in_root(root: Path, crate: str) -> Path | None:
    """The rosedoc with this crate inside one cabinet root (a master's doc never leaves its root)."""
    for dirpath, dirnames, _files in os.walk(root):
        keep = []
        for d in dirnames:
            if d.lower().endswith(rosedoc_cabs.SUFFIX):
                folder = Path(dirpath) / d
                if _marker_crate(folder) == crate and cabinet_root(folder) == root:
                    return folder
            elif not d.startswith((".", "__pycache__", "node_modules", "_bak", notechips.NOTES_AREA)):
                keep.append(d)
        dirnames[:] = keep
    return None


def _chip_roots() -> list[tuple[dict[str, Any], Path]]:
    out = []
    for row in load_connectors():
        root = connector_root(row)
        if root is not None and notechips.is_migrated(root):
            out.append((row, root))
    return out


def notes_report(q: dict[str, str]) -> tuple[int, dict[str, Any]]:
    folder, root, err = doc_for(q)
    if err:
        return (404 if "crate" in err.get("error", "") else 400), err
    rows, warnings = notechips.read_doc(root, folder, rosedoc_cabs.parse_notes, rosedoc_cabs._read(folder / rosedoc_cabs.NOTES))
    pub = [notechips.public(n, folder) for n in rows]
    crate, rel = notechips._doc_key(folder, root)
    return 200, {"ok": True, "crate": crate, "doc": rel, "count": len(pub), "notes": notechips.tree(pub),
                 "rels": notechips.rels_used(root), "warnings": warnings}


def note_report(q: dict[str, str]) -> tuple[int, dict[str, Any]]:
    cid = notechips.cs.to_id(q.get("id"))
    if not cid:
        return 400, {"ok": False, "error": "need id= (8 hex)"}
    lost = None
    for _row, root in _chip_roots():
        mp = notechips.find_master(root, cid)
        if mp is None:
            continue
        m, _t, _e = notechips._read_chip(mp)
        folder = crate_in_root(root, m["crate"]) if m and m.get("crate") else None
        if folder is None:  # BLOTTERS: one shared home; the doc may sit under another connector
            lost = {"ok": True, "note": notechips.public(m) if m else None, "warning": "its rosedoc was not found"}
            continue
        rows, warnings = notechips.read_doc(root, folder)
        by = {n["id"]: n for n in rows}
        n = by.get(cid)
        if n is None:
            return 404, {"ok": False, "error": "no such note"}
        out = notechips.public(n, folder)
        out["parent"] = notechips.public(by[n["on"]], folder) if n.get("on") in by else None
        out["answered_by"] = [notechips.public(x, folder) for x in rows if x.get("on") == cid]
        out["versions"] = notechips.conflicts_of(folder, cid)
        out["shadowed_versions"] = notechips.shadows_of(root, n["house"], cid)
        out["files"] = {"master": str(notechips.bin_dir(root, n["house"]) / notechips.file_name(n)),
                        "carbon": str(notechips.carbon_dir(folder) / notechips.file_name(n))}
        return 200, {"ok": True, "note": out, "warnings": warnings}
    if lost is not None:
        return 200, lost
    return 404, {"ok": False, "error": "no note with that id"}


def note_doc_of(body: dict[str, Any]) -> tuple[Path | None, Path | None, dict[str, Any] | None]:
    if body.get("crate") or body.get("c"):
        return doc_for(body)
    cid = notechips.cs.to_id(body.get("id"))
    for _row, root in _chip_roots():
        mp = notechips.find_master(root, cid) if cid else None
        if mp is not None:
            m, _t, _e = notechips._read_chip(mp)
            folder = crate_in_root(root, m["crate"]) if m and m.get("crate") else None
            if folder is not None:
                return folder, root, None
    return None, None, {"ok": False, "error": "need crate= (or c= and p=), or the id of an existing note"}


def migrate_cabinet(cid: str, dry: bool) -> tuple[int, dict[str, Any]]:
    row = find_connector(cid)
    root = connector_root(row) if row else None
    if root is None:
        return 400, {"ok": False, "error": "no such connector"}
    docs = []
    for dirpath, dirnames, _files in os.walk(root):
        keep = []
        for d in dirnames:
            if d.lower().endswith(rosedoc_cabs.SUFFIX) and (Path(dirpath) / d / rosedoc_cabs.MARKER).is_file():
                folder = Path(dirpath) / d
                if cabinet_root(folder) == root:
                    docs.append(folder)
            elif not d.startswith((".", "__pycache__", "node_modules", "_bak", notechips.NOTES_AREA)):
                keep.append(d)
        dirnames[:] = keep
    report = notechips.migrate(root, docs, rosedoc_cabs.parse_notes, dry)
    report.update(ok=True, connector=row.get("name") or cid, rosedocs=len(docs))
    return 200, report


def _still_report(cid: str, folder: Path) -> dict[str, Any]:
    """ROSEIMG1: the crate view of a still: its face, plus where it lives."""
    f = pictures.face(folder)
    row = find_connector(cid) or {}
    root = connector_root(row)
    rel = folder.relative_to(root).as_posix() if root else folder.name
    return {"ok": True, "still": True, "crate": f["crate"], "title": f["title"], "caption": f["caption"],
            "kind": f["kind"], "word": still_word(), "picture": (rel + "/" + f["picture"]) if f["picture"] else "",
            "connector": {"id": cid, "name": row.get("name") or ""}, "rel": rel,
            "path": f"{row.get('name') or cid}/{rel}"}


def crate_report(q: dict[str, str]) -> tuple[int, dict[str, Any]]:
    cid, rel = q.get("c", ""), q.get("p", "")
    if q.get("crate"):
        hit = find_crate(q.get("crate", ""))
        if hit is None:
            return 404, {"ok": False, "error": "no rosedoc with that crate id"}
        cid, rel = hit
    folder, err = cabinet_package(cid, rel)
    if err:
        still = _crate_folder(cid, rel)
        if still is None:
            return 400, err
        return 200, _still_report(cid, still)
    view = rosedoc_cabs.crate_view(folder, cabinet_root(folder))
    row = find_connector(cid) or {}
    root = connector_root(row)
    view["connector"] = {"id": cid, "name": row.get("name") or ""}
    view["rel"] = folder.relative_to(root).as_posix() if root else rel
    view["path"] = f"{row.get('name') or cid}/{view['rel']}"
    return 200, view


def face_edit(cid: str, rel: str, body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    """Change a still's title and/or caption (pictures.set_face), then tell the shared picture catalog."""
    folder, err = cabinet_package(cid, rel, stills=True)
    if err:
        return 400, err
    row = find_connector(cid)
    root = connector_root(row) if row else None
    blocked = write_blocked(root, folder)
    if blocked:
        return 400, {"ok": False, "error": blocked}
    out = pictures.set_face(folder, title=body.get("title"), caption=body.get("caption"), expect=body.get("sig"))
    if out.get("ok") and out.get("changed") and root is not None:
        try:
            where = folder.resolve().relative_to(root).as_posix()
        except ValueError:
            where = ""
        if not where or not pictures.note_packed(cid, where, picture_rows()):
            pictures.forget()  # IMGLIB: every rom sees the new title at once, or walks again
    return (200 if out.get("ok") else 409 if out.get("stale") else 400), out


def write_file(cid: str, rel: str, text: str) -> dict[str, Any]:
    if not isinstance(text, str):
        return {"ok": False, "error": "nothing to write"}
    if len(text.encode("utf-8")) > MAX_TEXT:
        return {"ok": False, "error": "that file is too large"}
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    blocked = write_blocked(root, path)
    if blocked:
        return {"ok": False, "error": blocked}
    if path.is_dir() and not is_rosedoc(path):
        return {"ok": False, "error": "that is a folder"}
    if path.exists() and kind_of(path) not in ("edit", "code"):
        return {"ok": False, "error": "that file is preview only"}
    if not path.exists() and kind_of(path) not in ("edit", "code"):
        return {"ok": False, "error": "that file is preview only"}
    page = page_file(path)
    try:
        page.resolve().relative_to(root)
    except ValueError:
        return {"ok": False, "error": "that path is outside the connector"}
    try:
        page.parent.mkdir(parents=True, exist_ok=True)
        page.write_text(text, encoding="utf-8", newline="\n")
    except OSError:
        return {"ok": False, "error": "could not write that file"}
    return {"ok": True}


def _split_front(text: str) -> tuple[str, str]:
    raw = text.replace("\r\n", "\n").replace("\r", "\n")
    if not raw.startswith("---\n"):
        return "", raw
    end = raw.find("\n---\n", 4)
    if end < 0:
        return "", raw
    body = raw[end + 5:]
    if body.startswith("\n"):
        body = body[1:]
    return raw[4:end], body


def _front_title(block: str) -> str:
    for line in block.split("\n"):
        if line.startswith("title:") or line.startswith("title :"):
            value = line.split(":", 1)[1].strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                try:
                    loaded = json.loads(value) if value[0] == '"' else value[1:-1]
                    if isinstance(loaded, str):
                        return loaded.strip()
                except json.JSONDecodeError:
                    return value[1:-1].strip()
            return value
    return ""


def _lift_heading(body: str) -> tuple[str, str]:
    """A leading heading becomes the title, and leaves the rest of the page."""
    lines = body.split("\n")
    for i, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            continue
        marks = 0
        while marks < len(stripped) and stripped[marks] == "#":
            marks += 1
        if 1 <= marks <= 6 and len(stripped) > marks and stripped[marks] == " ":
            title = stripped[marks + 1:].strip()
            rest = lines[i + 1:]
            while rest and not rest[0].strip():
                rest = rest[1:]
            return title, "\n".join(rest)
        break
    return "", body


def _page_text(block: str, title: str, body: str) -> str:
    title_line = "title: " + json.dumps(title, ensure_ascii=False)
    if block.strip():
        rows: list[str] = []
        found = False
        for row in block.split("\n"):
            if row.startswith("title:") or row.startswith("title :"):
                if not found:
                    rows.append(title_line)
                    found = True
                continue
            rows.append(row)
        if not found:
            rows.insert(0, title_line)
        head = "\n".join(rows).strip("\n")
    else:
        head = title_line
    text = body
    if text and not text.endswith("\n"):
        text += "\n"
    page = "---\n" + head + "\n---\n"
    if text:
        page += "\n" + text
    else:
        page += "\n"
    return page


def _drop_package(folder: Path) -> None:
    try:
        children = list(folder.iterdir())
    except OSError:
        return
    for child in children:
        if child.is_file():
            try:
                child.unlink()
            except OSError:
                return
    try:
        folder.rmdir()
    except OSError:
        pass


def file_stem(name: str) -> str:
    """Lowercase file name. Other marks become one dash. - and _ stay."""
    raw = str(name or "").strip().lower()
    if raw.endswith(".rosedoc"):
        raw = raw[: -len(".rosedoc")].strip()
    raw = re.sub(r"[^a-z0-9_-]+", "-", raw).strip("-")
    return raw[:80].strip("-")


def mint_package(folder: Path, title: str) -> None:
    stamp = int(time.time())
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    page = "pg-" + "".join(secrets.choice(alphabet) for _ in range(9))
    marker = "\n".join([
        "rosedoc: 1",
        "crate: crate." + secrets.token_hex(8).upper(),
        "title: " + json.dumps(title, ensure_ascii=False),
        "created: " + str(stamp),
        'page_id: "' + page + '"',
        "order: 0",
        'mark: ""',
        "updated: " + str(stamp),
        "sku: " + SKU,
        "",
    ])
    meta = (
        "io:\n  fields: []\nab:\n  fields: []\ndx:\n  fields: []\n"
        "tps:\n  stamps:\n"
        f"    - {{ id: created-{stamp}, title: created, at: {stamp}, grain: day }}\n"
    )
    (folder / "file.md").write_text(_page_text("", title, ""), encoding="utf-8", newline="\n")
    (folder / "rosedoc.yaml").write_text(marker, encoding="utf-8", newline="\n")
    (folder / "meta.yaml").write_text(meta, encoding="utf-8", newline="\n")
    (folder / "cu-tags.yaml").write_text("next: 1\nthoughts: []\n", encoding="utf-8", newline="\n")
    (folder / "cabinet.notes").write_text("", encoding="utf-8", newline="\n")


def new_rosedoc(cid: str, rel: str) -> dict[str, Any]:
    """A blank rosedoc in the folder that is open."""
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    folder = under_root(root, rel)
    if _rel_in_clasped(root, rel) or in_clasped(root, folder):
        return {"ok": False, "error": "not a folder"}
    if folder is None or not folder.is_dir() or is_rosedoc(folder):
        return {"ok": False, "error": "not a folder"}
    blocked = write_blocked(root, folder)
    if blocked:
        return {"ok": False, "error": blocked}
    stem = "untitled"
    n = 2
    while (folder / (stem + ".rosedoc")).exists():
        stem = "untitled-" + str(n)
        n += 1
        if n > 400:
            return {"ok": False, "error": "could not make that rosedoc"}
    dest = folder / (stem + ".rosedoc")
    try:
        dest.mkdir()
        mint_package(dest, "Untitled")
    except OSError:
        _drop_package(dest)
        return {"ok": False, "error": "could not make that rosedoc"}
    new_rel = dest.resolve().relative_to(root.resolve()).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name}


def new_folder(cid: str, rel: str, name: str) -> dict[str, Any]:
    """A plain folder in the folder that is open. Spaces become hyphens."""
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    folder = under_root(root, rel)
    if _rel_in_clasped(root, rel) or in_clasped(root, folder):
        return {"ok": False, "error": "not a folder"}
    if folder is None or not folder.is_dir() or is_rosedoc(folder):
        return {"ok": False, "error": "not a folder"}
    blocked = write_blocked(root, folder)
    if blocked:
        return {"ok": False, "error": blocked}
    raw = re.sub(r"\s+", "-", str(name or "").strip())
    if not raw:
        return {"ok": False, "error": "give the folder a name"}
    if raw in (".", "..") or ".." in raw or re.search(r'[\\/<>:"|?*\x00-\x1f]', raw):
        return {"ok": False, "error": "no slashes, '..' or <>:\"|?* in folder names"}
    if len(raw) > 120 or raw.endswith(".") or raw.lower().endswith(".rosedoc"):
        return {"ok": False, "error": "that folder name will not work"}
    dest = folder / raw
    try:
        if dest.resolve().parent != folder.resolve():
            return {"ok": False, "error": "that path is outside the connector"}
    except OSError:
        return {"ok": False, "error": "that folder name will not work"}
    low = raw.lower()
    if dest.exists() or any(c.name.lower() == low for c in folder.iterdir()):
        return {"ok": False, "error": "that name is already here"}
    try:
        dest.mkdir()
    except OSError:
        return {"ok": False, "error": "could not make that folder"}
    new_rel = dest.resolve().relative_to(root.resolve()).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name}


def rename_entry(cid: str, rel: str, name: str) -> dict[str, Any]:
    """Rename a file, or a rosedoc folder, inside its current folder."""
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None or not path.exists():
        return {"ok": False, "error": "that file is not here"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    still = is_still(path)
    if path.is_dir() and not is_rosedoc(path) and not still:
        return {"ok": False, "error": "choose a file"}
    blocked = write_blocked(root, path)
    if blocked:
        return {"ok": False, "error": blocked}
    parent = path.parent
    if still:
        suffix = "." + still_word()
        raw = str(name or "").strip()
        if raw.lower().endswith(suffix):
            raw = raw[: -len(suffix)]
        stem = file_stem(raw)
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", stem or ""):
            return {"ok": False, "error": "that file name needs a letter or a number"}
        dest_name = stem + suffix
    elif is_rosedoc(path):
        stem = file_stem(name)
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", stem or ""):
            return {"ok": False, "error": "that file name needs a letter or a number"}
        dest_name = stem + ".rosedoc"
    else:
        ext = path.suffix
        raw = str(name or "").strip()
        if ext and raw.lower().endswith(ext.lower()):
            raw = raw[: -len(ext)]
        stem = file_stem(raw)
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", stem or ""):
            return {"ok": False, "error": "that file name needs a letter or a number"}
        dest_name = stem + ext.lower()
    dest = parent / dest_name
    try:
        dest_resolved = dest.resolve()
        root_resolved = root.resolve()
        parent_resolved = parent.resolve()
    except OSError:
        return {"ok": False, "error": "could not rename that file"}
    if dest_resolved != root_resolved and root_resolved not in dest_resolved.parents:
        return {"ok": False, "error": "that path is outside the connector"}
    if dest_resolved.parent != parent_resolved:
        return {"ok": False, "error": "that path is outside the connector"}
    same = dest_resolved == path.resolve()
    try:
        if same and path.name == dest.name:
            pass
        elif same:
            dest = _hop_case(path, dest)
        else:
            if dest.exists():
                return {"ok": False, "error": "that file name is taken"}
            path.rename(dest)
    except OSError:
        return {"ok": False, "error": "could not rename that file"}
    new_rel = dest.resolve().relative_to(root_resolved).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name}


# FOLDER_RENAME 20261022: rename a plain folder (or a rosebin's slug) in place.
# Connector rows, chip doc refs and the crate index follow; file contents are never rewritten.
_PACKAGE_SUFFIXES = (".rosedoc", ".dxe", ".rosebin")


def _folder_target(raw_name: str, path: Path) -> tuple[str | None, str]:
    """(new folder name, error) for a plain folder or a <slug>-<id>.rosebin."""
    raw = re.sub(r"\s+", "-", str(raw_name or "").strip())
    if path.name.lower().endswith(".rosebin"):
        tid = cs_tail_id(path)
        if not tid:
            return None, "this rosebin has no -<id> tail, so TFC will not rename it"
        low = raw.lower()
        if low.endswith(".rosebin"):
            raw = raw[: -len(".rosebin")]
        if raw.lower().endswith("-" + tid.lower()):
            raw = raw[: -(len(tid) + 1)]
        slug = re.sub(r"[^a-z0-9]+", "-", raw.lower()).strip("-")[:40].strip("-")
        if not slug:
            return None, "that rosebin name needs a letter or a number"
        return f"{slug}-{tid}.rosebin", ""
    if not raw:
        return None, "give the folder a name"
    if raw in (".", "..") or ".." in raw or re.search(r'[\\/<>:"|?*\x00-\x1f]', raw):
        return None, "no slashes, '..' or <>:\"|?* in folder names"
    if len(raw) > 120 or raw.endswith(".") or raw.lower().endswith(_PACKAGE_SUFFIXES):
        return None, "that folder name will not work"
    if raw.split(".")[0].upper() in ("CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"):
        return None, "that folder name will not work"
    return raw, ""


def cs_tail_id(path: Path) -> str:
    return notechips.cs.tail_id(path)


def _repoint_chips(old_abs: Path, new_abs: Path) -> int:
    """Chips whose doc path sat under the renamed folder get the new path (doc is not hashed)."""
    moved = 0
    for _row, root in _chip_roots():
        try:
            old_rel = old_abs.relative_to(root).as_posix()
            new_rel = new_abs.relative_to(root).as_posix()
        except ValueError:
            continue
        with notechips._LOCK:
            for _cid, mp in notechips.all_masters(root).items():
                n, _t, meol = notechips._read_chip(mp)
                if n is None or not n.get("doc"):
                    continue
                doc = n["doc"]
                if doc != old_rel and not doc.startswith(old_rel + "/"):
                    continue
                doc_new = new_rel + doc[len(old_rel):]
                folder = root / doc_new
                cp = notechips.carbon_dir(folder) / mp.name
                if not cp.exists():
                    continue  # BLOTTERS: shared home; only chips whose carbon moved with this folder
                n2 = notechips.stamp({**n, "doc": doc_new}, n["rev"] + 1)
                notechips._write_pair(root, folder, n2, mp, cp if cp.exists() else None, meol)
                moved += 1
    return moved


def rename_folder(cid: str, rel: str, name: str) -> dict[str, Any]:
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    cleaned = clean_rel(rel)
    if cleaned is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if cleaned == "":
        return {"ok": False, "error": "the top of a connector cannot be renamed"}
    path = under_root(root, cleaned)
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, cleaned) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    root_r = root.resolve()
    if path == root_r:
        return {"ok": False, "error": "the top of a connector cannot be renamed"}
    if not path.is_dir() or path.is_symlink():
        return {"ok": False, "error": "that folder is not here"}
    parts = [p.lower() for p in path.relative_to(root_r).parts]
    if parts[0] == notechips.NOTES_AREA.lower():
        return {"ok": False, "error": "the _notes chip area is named by the cabinet; it cannot be renamed"}
    if any(p.endswith((".rosedoc", ".dxe")) for p in parts):
        return {"ok": False, "error": "rename a rosedoc with its own Rename; folders inside a rosedoc or .dxe stay as they are"}
    if any(p.endswith(".rosebin") for p in parts[:-1]):
        return {"ok": False, "error": "folders inside a rosebin stay as they are"}
    blocked = write_blocked(root, path)
    if blocked:
        return {"ok": False, "error": blocked}
    dest_name, err = _folder_target(name, path)
    if dest_name is None:
        return {"ok": False, "error": err}
    parent = path.parent
    dest = parent / dest_name
    try:
        if dest.resolve().parent != parent.resolve():
            return {"ok": False, "error": "that path is outside the connector"}
    except OSError:
        return {"ok": False, "error": "that folder name will not work"}
    if dest_name == path.name:
        return {"ok": True, "rel": cleaned, "name": path.name, "old_rel": cleaned, "chips": 0, "connectors": 0}
    same = dest_name.lower() == path.name.lower()
    if not same and (dest.exists() or any(c.name.lower() == dest_name.lower() for c in parent.iterdir())):
        return {"ok": False, "error": "that name is already here"}
    old_abs = path
    with LOCK:
        try:
            if same:
                dest = _hop_case(path, dest)
            else:
                path.rename(dest)
        except OSError as e:
            return {"ok": False, "error": f"could not rename that folder ({type(e).__name__}: something in it may be open)"}
        new_abs = dest.resolve()
        # connector rows that pointed at or inside the old folder
        rows = load_connectors()
        followed = 0
        for r in rows:
            try:
                rp = Path(str(r.get("path") or "")).expanduser()
                rel_in = rp.relative_to(old_abs)
            except (ValueError, OSError):
                continue
            r["path"] = str(new_abs / rel_in) if str(rel_in) != "." else str(new_abs)
            followed += 1
        if followed:
            save_connectors(rows)
    chips = 0
    try:
        chips = _repoint_chips(old_abs, new_abs)
    except Exception as e:  # never undo the rename over a chip; the read-time sync heals crate-matched chips
        sys.stderr.write(f"tfc: chip repoint after folder rename: {type(e).__name__}: {e}\n")
    global _CRATE_IDX_AT
    with _CRATE_LOCK:
        _CRATE_IDX_AT = 0.0
    new_rel = new_abs.relative_to(root_r).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name, "old_rel": cleaned, "chips": chips, "connectors": followed}



# TFC_CTXMENU 20261122: move, trash, new file, write guards, case-only rename rollback.
TRASH_DIR = "_trash"
# Generic read-only guards. The public copy ships with no personal protected
# names; an installation can list its own folder or file names (case-insensitive)
# in store/protected.txt, one per line, and those stay read-only from the cabinet.
PROTECTED_FILE = STORE / "protected.txt"
_BLOCKED_PARTS: set[str] = set()


def _cf_parts(path: Path) -> tuple[str, ...]:
    return tuple(str(p).casefold() for p in Path(path).parts)


def _protected_names() -> set[str]:
    names: set[str] = set()
    try:
        for line in PROTECTED_FILE.read_text(encoding="utf-8").splitlines():
            s = line.split("#", 1)[0].strip().casefold()
            if s:
                names.add(s)
    except OSError:
        pass
    return names


def _under_protected_root(parts: tuple[str, ...]) -> str | None:
    """Roots that must stay read-only from the cabinet, wherever they sit."""
    for part in parts:
        if part in _BLOCKED_PARTS:
            return "that folder stays read-only"
    return None


def write_blocked(root: Path | None, *paths: Path) -> str | None:
    """Why a write must be refused, or None if it may proceed. Checks the resolved path, not just the relative one."""
    checked: list[Path] = []
    if root is not None:
        try:
            checked.append(Path(root).resolve())
        except OSError:
            return "that path is outside the connector"
    for raw in paths:
        if raw is None:
            continue
        try:
            path = Path(raw).resolve()
        except OSError:
            return "that path is outside the connector"
        checked.append(path)
        if root is not None:
            try:
                root_r = Path(root).resolve()
            except OSError:
                return "that path is outside the connector"
            if path != root_r and root_r not in path.parents:
                return "that path is outside the connector"
    protected = _protected_names()
    for path in checked:
        parts = _cf_parts(path)
        why = _under_protected_root(parts)
        if why:
            return why
        for part in parts:
            if part in protected:
                return "that item is protected and stays as it is"
    return None


def _root_of(cid: str) -> tuple[Path | None, dict[str, Any] | None]:
    row = find_connector(cid)
    if not row:
        return None, {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return None, {"ok": False, "error": "that folder is not on this machine"}
    return root, None


def _hop_case(src: Path, dest: Path) -> Path:
    """Two-step rename so Windows can change only the case. Rolls back if step 2 fails."""
    parent = src.resolve().parent
    final = parent / dest.name
    tmp = parent / (".__tfcren_" + secrets.token_hex(4))
    n = 2
    while tmp.exists():
        tmp = parent / (".__tfcren_" + secrets.token_hex(4) + "-" + str(n))
        n += 1
        if n > 80:
            raise OSError("could not pick a temporary name")
    src.rename(tmp)
    try:
        tmp.rename(final)
    except OSError:
        try:
            tmp.rename(src)
        except OSError as e:
            raise OSError("could not finish the rename and could not put it back: " + str(e))
        raise
    return final


def _inside_package(root: Path, path: Path) -> str | None:
    try:
        parts = path.resolve().relative_to(root.resolve()).parts
    except (ValueError, OSError):
        return "that path is outside the connector"
    if any(p.lower().endswith((".rosedoc", ".dxe")) for p in parts[:-1]):
        return "items inside a rosedoc or .dxe stay as they are"
    if any(p.lower().endswith(".rosebin") for p in parts[:-1]) and not path.name.lower().endswith(".rosebin"):
        return "folders inside a rosebin stay as they are"
    return None


def _reserved_fs_name(name: str) -> bool:
    low = (name or "").casefold()
    if low in (TRASH_DIR, "_notes"):
        return True
    try:
        if low == str(notechips.NOTES_AREA).casefold():
            return True
    except Exception:
        pass
    return False


def _after_relocate(old_abs: Path, new_abs: Path) -> dict[str, int]:
    """Connector rows and chips that sat under the old path follow the new one."""
    followed = 0
    rows = load_connectors()
    for r in rows:
        try:
            rp = Path(str(r.get("path") or "")).expanduser()
            rel_in = rp.relative_to(old_abs)
        except (ValueError, OSError):
            continue
        r["path"] = str(new_abs / rel_in) if str(rel_in) != "." else str(new_abs)
        followed += 1
    if followed:
        save_connectors(rows)
    chips = 0
    try:
        chips = _repoint_chips(old_abs, new_abs)
    except Exception as e:
        sys.stderr.write(f"tfc: chip repoint after move: {type(e).__name__}: {e}\n")
    global _CRATE_IDX_AT
    with _CRATE_LOCK:
        _CRATE_IDX_AT = 0.0
    return {"chips": chips, "connectors": followed}


def _file_dest_name(raw_name: str, *, as_rosedoc: bool = False) -> tuple[str | None, str]:
    raw = str(raw_name or "").strip()
    if not raw:
        return None, "give the file a name"
    if raw in (".", "..") or ".." in raw or re.search(r'[\\/<>:"|?*\x00-\x1f]', raw):
        return None, "no slashes, '..' or <>:\"|?* in file names"
    low = raw.lower()
    if low.endswith(".rosedoc") or as_rosedoc:
        stem = file_stem(raw)
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", stem or ""):
            return None, "that file name needs a letter or a number"
        return stem + ".rosedoc", ""
    ext = ""
    if "." in raw and not raw.startswith("."):
        ext = Path(raw).suffix
        raw = raw[: -len(ext)] if ext else raw
    stem = file_stem(raw)
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", stem or ""):
        return None, "that file name needs a letter or a number"
    if not ext:
        ext = ".md"
    ext = ext.lower()
    if ext == ".rosedoc":
        return stem + ".rosedoc", ""
    return stem + ext, ""


def new_file(cid: str, rel: str, name: str) -> dict[str, Any]:
    """A new empty file, or a named rosedoc, in the folder that is open."""
    root, err = _root_of(cid)
    if err:
        return err
    folder = under_root(root, rel)
    if _rel_in_clasped(root, rel) or in_clasped(root, folder):
        return {"ok": False, "error": "not a folder"}
    if folder is None or not folder.is_dir() or is_rosedoc(folder):
        return {"ok": False, "error": "not a folder"}
    blocked = write_blocked(root, folder)
    if blocked:
        return {"ok": False, "error": blocked}
    inside = _inside_package(root, folder)
    if inside:
        return {"ok": False, "error": inside}
    want_rose = str(name or "").strip().lower().endswith(".rosedoc")
    dest_name, name_err = _file_dest_name(name, as_rosedoc=want_rose)
    if dest_name is None:
        return {"ok": False, "error": name_err}
    if _reserved_fs_name(dest_name) or dest_name.casefold() in _protected_names():
        return {"ok": False, "error": "that file name will not work"}
    dest = folder / dest_name
    try:
        if dest.resolve().parent != folder.resolve():
            return {"ok": False, "error": "that path is outside the connector"}
    except OSError:
        return {"ok": False, "error": "that file name will not work"}
    blocked = write_blocked(root, dest)
    if blocked:
        return {"ok": False, "error": blocked}
    low = dest_name.lower()
    if dest.exists() or any(c.name.lower() == low for c in folder.iterdir()):
        return {"ok": False, "error": "that name is already here"}
    try:
        if dest_name.lower().endswith(".rosedoc"):
            dest.mkdir()
            mint_package(dest, _title_from_name(dest_name[: -len(".rosedoc")]))
        else:
            dest.write_text("", encoding="utf-8", newline="\n")
    except OSError:
        if dest_name.lower().endswith(".rosedoc"):
            _drop_package(dest)
        return {"ok": False, "error": "could not make that file"}
    new_rel = dest.resolve().relative_to(root.resolve()).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name}


def move_entry(cid: str, rel: str, to: str) -> dict[str, Any]:
    """Move a file, rosedoc, or folder to another folder in the same connector. Never mints a crate id."""
    root, err = _root_of(cid)
    if err:
        return err
    cleaned = clean_rel(rel)
    if cleaned is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if cleaned == "":
        return {"ok": False, "error": "the top of a connector cannot be moved"}
    src = under_root(root, cleaned)
    if src is None or not src.exists():
        return {"ok": False, "error": "that file is not here"}
    if _rel_in_clasped(root, cleaned) or in_clasped(root, src):
        return {"ok": False, "error": CLASPED_HIDDEN}
    dest_rel = clean_rel(to)
    if dest_rel is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, dest_rel) or in_clasped(root, under_root(root, dest_rel)):
        return {"ok": False, "error": "that folder is not here"}
    dest_folder = under_root(root, dest_rel)
    if dest_folder is None or not dest_folder.is_dir() or is_rosedoc(dest_folder):
        return {"ok": False, "error": "not a folder"}
    root_r = root.resolve()
    try:
        src_r = src.resolve()
        dest_folder_r = dest_folder.resolve()
    except OSError:
        return {"ok": False, "error": "could not move that"}
    if src_r == root_r:
        return {"ok": False, "error": "the top of a connector cannot be moved"}
    if _reserved_fs_name(src.name) or (src_r.parts and src_r.relative_to(root_r).parts and src_r.relative_to(root_r).parts[0].lower() == TRASH_DIR):
        return {"ok": False, "error": "the trash cannot be moved that way"}
    if dest_folder_r == root_r / TRASH_DIR or (TRASH_DIR in (p.lower() for p in dest_folder_r.relative_to(root_r).parts) if dest_folder_r != root_r else False):
        return {"ok": False, "error": "use Trash to put something in the trash"}
    why = _inside_package(root_r, src_r)
    if why:
        return {"ok": False, "error": why}
    why = _inside_package(root_r, dest_folder_r)
    if why:
        return {"ok": False, "error": why}
    if src_r.is_dir() and not is_rosedoc(src_r) and (dest_folder_r == src_r or src_r in dest_folder_r.parents):
        return {"ok": False, "error": "cannot move a folder into itself"}
    blocked = write_blocked(root_r, src_r, dest_folder_r, dest_folder_r / src.name)
    if blocked:
        return {"ok": False, "error": blocked}
    dest = dest_folder_r / src.name
    if dest_folder_r == src_r.parent:
        return {"ok": True, "rel": cleaned, "name": src.name, "same": True}
    taken = dest.exists() or any(c.name.lower() == src.name.lower() for c in dest_folder_r.iterdir())
    if taken:
        return {"ok": False, "error": "that name is already here"}
    # A rosedoc moves as one folder; its crate id is left alone.
    old_abs = src_r
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src_r), str(dest))
    except OSError as e:
        return {"ok": False, "error": f"could not move that ({type(e).__name__}: something in it may be open)"}
    try:
        new_abs = dest.resolve()
        if new_abs != root_r and root_r not in new_abs.parents:
            return {"ok": False, "error": "that path is outside the connector"}
    except OSError:
        return {"ok": False, "error": "could not move that"}
    followed = _after_relocate(old_abs, new_abs)
    new_rel = new_abs.relative_to(root_r).as_posix()
    return {"ok": True, "rel": new_rel, "name": new_abs.name, "from": cleaned, **followed}


def _trash_dest(root: Path, path: Path) -> Path | None:
    try:
        rel = path.resolve().relative_to(root.resolve())
    except (OSError, ValueError):
        return None
    ts = time.strftime("%Y%m%d-%H%M%S")
    dest = root / TRASH_DIR / ts / rel
    n = 2
    while dest.exists():
        dest = root / TRASH_DIR / f"{ts}-{n}" / rel
        n += 1
        if n > 80:
            return None
    return dest


def _write_origin(stamp_dir: Path, rec: dict[str, str]) -> None:
    lines = ["# recoverable trash record", "kind: tfc-trash-v1"]
    for key in ("from", "name", "at", "connector", "kind"):
        if rec.get(key):
            lines.append(key + ": " + json.dumps(rec[key], ensure_ascii=False))
    stamp_dir.mkdir(parents=True, exist_ok=True)
    (stamp_dir / "origin.yaml").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def trash_entry(cid: str, rel: str) -> dict[str, Any]:
    """Move a file, rosedoc, or folder to _trash/<stamp>/<original path>. Nothing is deleted."""
    root, err = _root_of(cid)
    if err:
        return err
    cleaned = clean_rel(rel)
    if cleaned is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if cleaned == "":
        return {"ok": False, "error": "the top of a connector cannot be moved to the trash"}
    src = under_root(root, cleaned)
    if src is None or not src.exists():
        return {"ok": False, "error": "that file is not here"}
    if _rel_in_clasped(root, cleaned) or in_clasped(root, src):
        return {"ok": False, "error": CLASPED_HIDDEN}
    root_r = root.resolve()
    try:
        src_r = src.resolve()
    except OSError:
        return {"ok": False, "error": "could not move that to the trash"}
    if src_r == root_r:
        return {"ok": False, "error": "the top of a connector cannot be moved to the trash"}
    parts = src_r.relative_to(root_r).parts
    if parts and parts[0].lower() == TRASH_DIR:
        return {"ok": False, "error": "that is already in the trash"}
    if _reserved_fs_name(src.name) and len(parts) == 1:
        return {"ok": False, "error": "the trash cannot be moved that way"}
    why = _inside_package(root_r, src_r)
    if why:
        return {"ok": False, "error": why}
    dest = _trash_dest(root_r, src_r)
    if dest is None:
        return {"ok": False, "error": "could not move that to the trash"}
    blocked = write_blocked(root_r, src_r, dest, dest.parent)
    if blocked:
        return {"ok": False, "error": blocked}
    kind = "rosedoc" if is_rosedoc(src_r) else ("dir" if src_r.is_dir() else "file")
    old_abs = src_r
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src_r), str(dest))
    except OSError as e:
        return {"ok": False, "error": f"could not move that to the trash ({type(e).__name__}: something in it may be open)"}
    try:
        new_abs = dest.resolve()
        if new_abs != root_r and root_r not in new_abs.parents:
            return {"ok": False, "error": "that path is outside the connector"}
        stamp_dir = new_abs
        while stamp_dir.parent != root_r / TRASH_DIR and stamp_dir.parent != stamp_dir:
            stamp_dir = stamp_dir.parent
        rec = {
            "from": cleaned,
            "name": src.name,
            "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "connector": cid,
            "kind": kind,
        }
        _write_origin(stamp_dir, rec)
    except OSError:
        return {"ok": False, "error": "moved to the trash, but could not write the origin record"}
    followed = _after_relocate(old_abs, new_abs)
    trash_rel = new_abs.relative_to(root_r).as_posix()
    return {"ok": True, "trash": trash_rel, "name": new_abs.name, "from": cleaned, **followed}

def convert_markdown(cid: str, rel: str) -> dict[str, Any]:
    """Turn a loose markdown file into a rosedoc folder beside it."""
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    blocked = write_blocked(root, path)
    if blocked:
        return {"ok": False, "error": blocked}
    if not path.is_file():
        return {"ok": False, "error": "that file is not markdown"}
    if ext_of(path) not in (".md", ".markdown"):
        return {"ok": False, "error": "that file is not markdown"}
    if rosedoc_cabs.package_of(path) is not None:
        return {"ok": False, "error": "that page is already a rosedoc"}
    try:
        size = path.stat().st_size
    except OSError:
        return {"ok": False, "error": "could not read that file"}
    if size > MAX_TEXT:
        return {"ok": False, "error": "that file is too large"}
    dest = path.parent / (path.stem + ".rosedoc")
    try:
        dest.resolve().relative_to(root)
    except ValueError:
        return {"ok": False, "error": "that path is outside the connector"}
    if dest.exists():
        return {"ok": False, "error": "a rosedoc with that name is already here"}
    try:
        raw = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return {"ok": False, "error": "could not read that file"}
    block, body = _split_front(raw)
    lifted, rest = _lift_heading(body)
    if not _front_title(block) and lifted:
        body = rest
    title = _front_title(block) or lifted or path.stem.replace("_", " ").strip() or "Untitled"
    stamp = int(time.time())
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    page = "pg-" + "".join(secrets.choice(alphabet) for _ in range(9))
    marker = "\n".join([
        "rosedoc: 1",
        "crate: crate." + secrets.token_hex(8).upper(),
        "title: " + json.dumps(title, ensure_ascii=False),
        "created: " + str(stamp),
        'page_id: "' + page + '"',
        "order: 0",
        'mark: ""',
        "updated: " + str(stamp),
        "sku: " + SKU,
        "",
    ])
    meta = (
        "io:\n  fields: []\nab:\n  fields: []\ndx:\n  fields: []\n"
        "tps:\n  stamps:\n"
        f"    - {{ id: created-{stamp}, title: created, at: {stamp}, grain: day }}\n"
    )
    try:
        dest.mkdir()
    except OSError:
        return {"ok": False, "error": "could not make the rosedoc"}
    try:
        (dest / "file.md").write_text(_page_text(block, title, body), encoding="utf-8", newline="\n")
        (dest / "rosedoc.yaml").write_text(marker, encoding="utf-8", newline="\n")
        (dest / "meta.yaml").write_text(meta, encoding="utf-8", newline="\n")
        (dest / "cu-tags.yaml").write_text("next: 1\nthoughts: []\n", encoding="utf-8", newline="\n")
        (dest / "cabinet.notes").write_text("", encoding="utf-8", newline="\n")
        path.unlink()
    except OSError:
        _drop_package(dest)
        return {"ok": False, "error": "could not make the rosedoc"}
    new_rel = dest.resolve().relative_to(root.resolve()).as_posix()
    return {"ok": True, "rel": new_rel, "name": dest.name}


def pack_picture(cid: str, rel: str) -> dict[str, Any]:
    """ROSEIMG1 20261125: pack a picture in a connector into a still beside it (mirrors convert_markdown)."""
    global _CRATE_IDX_AT
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": "not a folder"}
    if path is None:
        return {"ok": False, "error": "that path is outside the connector"}
    blocked = write_blocked(root, path)
    if blocked:
        return {"ok": False, "error": blocked}
    if not path.is_file() or ext_of(path) not in IMAGE_EXT:
        return {"ok": False, "error": "that file is not a picture"}
    try:
        if path.stat().st_size > MAX_RAW:
            return {"ok": False, "error": "that picture is too large"}
    except OSError:
        return {"ok": False, "error": "could not read that file"}
    word = still_word()
    if not word:
        return {"ok": False, "error": "no still word in names.yaml (kinds: still:)"}
    try:
        (path.parent / (path.stem + "." + word)).resolve().relative_to(root)
    except ValueError:
        return {"ok": False, "error": "that path is outside the connector"}
    done = pictures.pack(path, SKU)
    if not done.get("ok"):
        return done
    rel_new = done["folder"].resolve().relative_to(root.resolve()).as_posix()
    if not pictures.note_packed(cid, rel_new, picture_rows()):  # IMGLIB: every rom sees it at once
        pictures.forget()
    with _CRATE_LOCK:
        _CRATE_IDX_AT = 0.0
    dest = done["folder"]
    return {"ok": True, "rel": dest.resolve().relative_to(root.resolve()).as_posix(), "name": dest.name,
            "crate": done["crate"], "word": word}


def raw_file(cid: str, rel: str) -> tuple[int, str, bytes] | dict[str, Any]:
    row = find_connector(cid)
    if not row:
        return {"ok": False, "error": "no such connector"}
    root = connector_root(row)
    if root is None:
        return {"ok": False, "error": "that folder is not on this machine"}
    path = under_root(root, rel)
    if _rel_in_clasped(root, rel) or in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    if path is not None and is_still(path):
        path = pictures.picture_in(path)
    if path is None or not path.is_file():
        return {"ok": False, "error": "no such file"}
    if in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    try:
        size = path.stat().st_size
    except OSError:
        return {"ok": False, "error": "could not read that file"}
    if size > MAX_RAW:
        return {"ok": False, "error": "that file is too large"}
    ext = ext_of(path)
    ctype = RAW_TYPES.get(ext) or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    try:
        data = path.read_bytes()
    except OSError:
        return {"ok": False, "error": "could not read that file"}
    return 200, ctype, data


# ---------- IMGLIB 20261125: the image library's browser door ----------
# find / resolve / raw-by-crate / thumbnail, for any rom in the network. The library
# (.mypi/libs/cabs/pictures.py) does the work; File Cabinet only serves. See PICTURES-API.md.
LOOPBACK_ORIGIN = re.compile(r"https?://(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?")


def picture_rows() -> list[dict[str, Any]]:
    return [{"id": str(r.get("id") or ""), "name": str(r.get("name") or ""), "path": str(r.get("path") or "")}
            for r in load_connectors() if not connector_is_clasped(r)]


def _picture_hidden(face: dict[str, Any]) -> bool:
    cid = str(face.get("connection") or "")
    rows = [r for r in load_connectors() if str(r.get("id") or "") == cid]
    if not rows:
        return False
    row = rows[0]
    if connector_is_clasped(row):
        return True
    root = Path(os.path.expandvars(os.path.expanduser(str(row.get("path") or ""))))
    for key in ("rel", "picture"):
        rel = str(face.get(key) or "")
        if rel and in_clasped(root, root / rel):
            return True
    return False


def _picture_hooks(face: dict[str, Any]) -> dict[str, Any]:
    c, p = face.get("connection") or "", face.get("picture") or ""
    out = dict(face)
    out["raw"] = ("api/raw?c=" + quote(c) + "&p=" + quote(p)) if p else ""
    if face.get("crate"):
        out["thumb"] = "api/pictures/thumb?crate=" + quote(face["crate"]) if p else ""
    else:
        out["thumb"] = ("api/pictures/thumb?c=" + quote(c) + "&p=" + quote(p)) if p else ""
    return out


def _split(v: str) -> list[str] | None:
    got = [x.strip() for x in str(v or "").split(",") if x.strip()]
    return got or None


def pictures_find(q: dict[str, str]) -> dict[str, Any]:
    try:
        limit, offset = int(q.get("limit") or 200), int(q.get("offset") or 0)
    except ValueError:
        return {"ok": False, "error": "limit and offset are numbers"}
    connections_on = _split(q.get("c", ""))
    rows = picture_rows()
    if connections_on and len(connections_on) == 1 and not any(r["id"] == connections_on[0] for r in rows):
        if any(str(r.get("id") or "") == connections_on[0] and connector_is_clasped(r) for r in load_connectors()):
            return {"ok": False, "error": CLASPED_HIDDEN}

    def query(n: int, start: int, fresh: bool) -> dict[str, Any]:
        return pictures.find(q.get("q", ""), rows=rows, connections_on=connections_on,
                             kinds_on=_split(q.get("kind", "")), limit=n, offset=start,
                             spares=q.get("spares") == "1", fresh=fresh)

    got = query(limit, offset, q.get("fresh") == "1")
    # Filter protected pictures before paging so names and counts stay hidden.
    # Read the catalog through its public paging interface.
    all_faces = list(got.get("faces", []))
    total = int(got.get("total", 0))
    if len(all_faces) != total:
        all_faces = []
        pos = 0
        while pos < total:
            page = query(2000, pos, False)
            faces = page.get("faces", [])
            if not faces:
                break
            all_faces.extend(faces)
            pos += len(faces)
            total = int(page.get("total", 0))
    if any(_picture_hidden(f) for f in all_faces):
        visible = [f for f in all_faces if not _picture_hidden(f)]
        normalized_limit = max(1, min(int(limit or 200), 2000))
        normalized_offset = max(0, offset)
        got["total"] = len(visible)
        got["faces"] = visible[normalized_offset:normalized_offset + normalized_limit]
    got["faces"] = [_picture_hooks(f) for f in got["faces"]]
    return got


def pictures_resolve(crate: str) -> tuple[int, dict[str, Any]]:
    hit = pictures.resolve(crate, picture_rows())
    if hit and _picture_hidden(hit):
        hit = None
    if not hit:
        return 404, {"ok": False, "crate": pictures.norm_crate(crate), "error": "no picture with that crate in your connections"}
    return 200, _picture_hooks(hit)


# ROSEIMG1 20261125 (4b): the plate, the reading view of a packed picture. One read answers everything it shows:
# the face, the cabinet houses that hold something, relations with their targets' titles, the facts read from the
# picture file itself (never stored), and "used on" from DATBOX over loopback. DATBOX is asked, never changed;
# if it is down or slow the answer simply has no used_on and the plate hides that line.
DBX_URL = (os.environ.get("TFC_DBX_URL") or "http://127.0.0.1:43186").rstrip("/")
_DBX: dict[str, Any] = {"down_until": 0.0, "index_at": 0.0, "index": {}}
DBX_TIMEOUT = 1.5
DBX_COOL = 10.0
_CRATE_ID = re.compile(r"(?:crate\.)?[0-9A-Fa-f]{16}")


def _dbx_json(path: str, timeout: float = DBX_TIMEOUT) -> dict[str, Any] | None:
    """GET a DATBOX door on 127.0.0.1 only. Any failure answers None and rests for a few seconds."""
    host = (urlparse(DBX_URL).hostname or "").lower()
    if host not in ("127.0.0.1", "localhost", "::1") or time.time() < _DBX["down_until"]:
        return None
    try:
        with urllib.request.urlopen(DBX_URL + path, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception:
        _DBX["down_until"] = time.time() + DBX_COOL
        return None
    return data if isinstance(data, dict) and data.get("ok") else None


def _dbx_cards() -> dict[str, dict[str, Any]]:
    """crate -> card row from DATBOX's crate index, held for a few seconds."""
    if time.time() - _DBX["index_at"] < 5.0:
        return _DBX["index"]
    got = _dbx_json("/api/crate-index", timeout=3.0)
    if got is None:
        return {}
    rows = {str(r.get("crate") or ""): r for r in got.get("crates") or [] if r.get("kind") != "still"}
    _DBX["index"], _DBX["index_at"] = rows, time.time()
    return rows


def _used_on(crate: str) -> dict[str, Any] | None:
    got = _dbx_json("/api/backlinks?crate=" + quote(crate)) if crate else None
    if got is None:
        return None
    seen: set[str] = set()
    cards: list[dict[str, str]] = []
    for link in got.get("links") or []:
        c = str(link.get("crate") or "")
        if link.get("kind") != "embed" or not c or c in seen:
            continue
        seen.add(c)
        cards.append({"crate": c, "title": str(link.get("title") or c), "deck": str(link.get("deck") or ""),
                      "path": str(link.get("path") or "")})
    return {"n": len(cards), "cards": cards[:12]}


def _relations(threads: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Each thread as rel + target. A crate target shows its title: a picture from the shared catalog, a card from DATBOX."""
    out = []
    cards = None
    for t in threads:
        to = str(t.get("to") or "").strip()
        rel = str(t.get("rel") or "").strip()
        if not to and not rel:
            continue
        row: dict[str, Any] = {"rel": rel, "to": to, "title": to, "kind": "", "open": None}
        if to and _CRATE_ID.fullmatch(to):
            crate = pictures.norm_crate(to)
            hit = pictures.resolve(crate, picture_rows())
            if hit and not _picture_hidden(hit):
                row.update(title=hit.get("title") or to, kind="picture",
                           open={"c": hit.get("connection") or "", "p": hit.get("rel") or ""})
            else:
                if cards is None:
                    cards = _dbx_cards()
                card = cards.get(crate)
                if card:
                    row.update(title=card.get("title") or to, kind="card", where=str(card.get("deck_name") or ""))
        out.append(row)
    return out


def _png_size(b: bytes) -> tuple[int, int] | None:
    return (int.from_bytes(b[16:20], "big"), int.from_bytes(b[20:24], "big")) if b[:8] == b"\x89PNG\r\n\x1a\n" and len(b) >= 24 else None


def _jpeg_size(fh: Any) -> tuple[int, int] | None:
    fh.seek(2)
    while True:
        b = fh.read(1)
        while b and b != b"\xff":
            b = fh.read(1)
        while b == b"\xff":
            b = fh.read(1)
        if not b:
            return None
        m = b[0]
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            continue
        seg = fh.read(2)
        if len(seg) < 2:
            return None
        n = int.from_bytes(seg, "big") - 2
        if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            d = fh.read(5)
            return (int.from_bytes(d[3:5], "big"), int.from_bytes(d[1:3], "big")) if len(d) == 5 else None
        if n < 0:
            return None
        fh.seek(n, 1)


def _webp_size(b: bytes) -> tuple[int, int] | None:
    if len(b) < 30 or b[:4] != b"RIFF" or b[8:12] != b"WEBP":
        return None
    kind = b[12:16]
    if kind == b"VP8 ":
        return int.from_bytes(b[26:28], "little") & 0x3FFF, int.from_bytes(b[28:30], "little") & 0x3FFF
    if kind == b"VP8L":
        bits = int.from_bytes(b[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if kind == b"VP8X":
        return int.from_bytes(b[24:27], "little") + 1, int.from_bytes(b[27:30], "little") + 1
    return None


def _svg_size(text: str) -> tuple[int, int] | None:
    m = re.search(r"<svg\b[^>]*>", text, re.I | re.S)
    if not m:
        return None
    tag = m.group(0)

    def num(name: str) -> float | None:
        a = re.search(r"\b" + name + r"\s*=\s*[\"']\s*([0-9.]+)\s*(?:px)?\s*[\"']", tag, re.I)
        return float(a.group(1)) if a else None
    w, h = num("width"), num("height")
    if not (w and h):
        vb = re.search(r"viewBox\s*=\s*[\"']\s*[-0-9.]+[ ,]+[-0-9.]+[ ,]+([0-9.]+)[ ,]+([0-9.]+)", tag, re.I)
        if vb:
            w, h = float(vb.group(1)), float(vb.group(2))
    return (int(round(w)), int(round(h))) if w and h else None


def image_facts(path: Path | None) -> dict[str, Any]:
    """Format, pixel size and file size, read from the picture each time. Nothing here is stored."""
    out: dict[str, Any] = {"format": "", "width": 0, "height": 0, "bytes": 0}
    if path is None or not path.is_file():
        return out
    try:
        out["bytes"] = path.stat().st_size
        ext = path.suffix.lower()
        out["format"] = {".jpg": "JPEG", ".jpeg": "JPEG"}.get(ext, ext.lstrip(".").upper())
        size = None
        with open(path, "rb") as fh:
            head = fh.read(64)
            if ext == ".png":
                size = _png_size(head)
            elif ext in (".jpg", ".jpeg"):
                size = _jpeg_size(fh) if head[:2] == b"\xff\xd8" else None
            elif ext == ".gif":
                size = (int.from_bytes(head[6:8], "little"), int.from_bytes(head[8:10], "little")) if head[:3] == b"GIF" else None
            elif ext == ".webp":
                fh.seek(0)
                size = _webp_size(fh.read(64))
            elif ext == ".svg":
                fh.seek(0)
                size = _svg_size(fh.read(200_000).decode("utf-8", "replace"))
        if size and size[0] > 0 and size[1] > 0:
            out["width"], out["height"] = size
    except OSError:
        pass
    return out


def _house_rows(section: Any) -> list[dict[str, Any]]:
    out = []
    for f in (section or {}).get("fields") or []:
        label, value = str(f.get("label") or "").strip(), f.get("value")
        if isinstance(value, str):
            value = value.strip()
        if not label and value in ("", None):
            continue
        out.append({"label": label, "value": value, "type": str(f.get("type") or "input")})
    return out


def plate_report(cid: str, rel: str) -> tuple[int, dict[str, Any]]:
    """Everything the plate shows for one picture package, in one read. Reads only."""
    folder, err = cabinet_package(cid, rel, stills=True)
    if err:
        return 400, err
    if not is_still(folder):
        return 400, {"ok": False, "error": "that is not a picture package"}
    face = pictures.face(folder)
    cab = rosedoc_cabs.read_cabinets(folder, cabinet_root(folder))
    cu = cab.get("cu") or {}
    stamps = (cab.get("tps") or {}).get("stamps") or []
    made = next((int(s.get("at") or 0) for s in stamps if str(s.get("title") or "").lower() == "created"), 0)
    if not made:  # a freshly packed picture has no TPS stamp yet; its rosedoc.yaml still says when it was made
        try:
            made = int(pictures._marker(folder).get("created") or 0)
        except (TypeError, ValueError):
            made = 0
    houses = {"io": _house_rows(cab.get("io")), "ab": _house_rows(cab.get("ab")), "dx": _house_rows(cab.get("dx")),
              "cu": _house_rows(cu)}
    others = [{"title": s.get("title") or "", "at": int(s.get("at") or 0), "grain": s.get("grain") or "clock"}
              for s in stamps if str(s.get("title") or "").lower() != "created"]
    tags = [str(t.get("leaf") or "") for t in cu.get("thoughts") or [] if t.get("leaf")]
    return 200, {
        "ok": True, "rel": rel, "crate": face["crate"], "title": face["title"], "caption": face["caption"],
        "sig": pictures.face_sig(folder), "word": still_word(),
        "tags": tags, "houses": houses, "stamps": others, "created": made,
        "relations": _relations(cu.get("threads") or []), "notes": len(cab.get("notes") or []),
        "facts": image_facts(pictures.picture_in(folder)),
        "used_on": _used_on(face["crate"]),
        "dbx_url": DBX_URL,  # 4d.1: where a card chip can open a window when the desk door is not there
    }


def picture_path(q: dict[str, str]) -> tuple[str, str] | None:
    """(connection, picture rel) from ?crate= or ?c=&p= (a loose picture, or a package)."""
    if q.get("crate"):
        hit = pictures.resolve(q["crate"], picture_rows())
        if hit and _picture_hidden(hit):
            hit = None
        return (hit["connection"], hit["picture"]) if hit and hit.get("picture") else None
    if q.get("c") and q.get("p"):
        return q["c"], q["p"]
    return None


def picture_thumb(q: dict[str, str]) -> tuple[int, str, bytes] | dict[str, Any]:
    where = picture_path(q)
    if where is None:
        return {"ok": False, "error": "no picture with that crate in your connections"}
    row = find_connector(where[0])
    root = connector_root(row) if row else None
    path = under_root(root, where[1]) if root else None
    if root is not None and (_rel_in_clasped(root, where[1]) or in_clasped(root, path)):
        return {"ok": False, "error": CLASPED_HIDDEN}
    if path is not None and is_still(path):
        path = pictures.picture_in(path)
    if root is not None and in_clasped(root, path):
        return {"ok": False, "error": CLASPED_HIDDEN}
    if path is None or not path.is_file() or ext_of(path) not in IMAGE_EXT:
        return {"ok": False, "error": "that is not a picture here"}
    made = pictures.thumb(path, q.get("w") or 256, {where[0]: root})
    if made is None:
        return raw_file(where[0], where[1])  # no thumbnail for this one (svg, no Pillow): the picture itself
    try:
        return 200, made[1], made[0].read_bytes()
    except OSError:
        return raw_file(where[0], where[1])


def search_cabinet(query: str, cid: str) -> dict[str, Any]:
    """Names, titles, and readable text under the connected folders."""
    return cabinet_search.search(query, cid, sys.modules[__name__])


def qs(path: str) -> dict[str, str]:
    parsed = urlparse(path)
    got = parse_qs(parsed.query)
    return {k: v[0] for k, v in got.items() if v}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt: str, *args: Any) -> None:
        pass

    def end_headers(self) -> None:
        origin = getattr(self, "_cors_origin", "")
        if origin:  # IMGLIB: other loopback roms may read the picture door
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _json(self, code: int, obj: Any) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _body(self) -> dict[str, Any]:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = 0
        if n <= 0 or n > MAX_TEXT + 100_000:
            return {}
        try:
            data = json.loads(self.rfile.read(n).decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _locked(self) -> bool:
        if not LAN_FILE or self.client_address[0] in ("127.0.0.1", "::1"):
            return False
        if not LAN_PASS:
            self.send_error(403)
            return True
        return not lan_gate.gate(self, LAN_PASS, "tfc_lan", "THE FILE CABINET")

    def do_GET(self) -> None:
        if self._locked():
            return
        path = urlparse(self.path).path
        q = qs(self.path)
        try:
            if path.startswith("/api/") and path != "/api/pictures/find" and q.get("c"):
                row = find_connector(q["c"])
                if row and connector_is_clasped(row):
                    return self._json(400, {"ok": False, "error": CLASPED_HIDDEN})
            if path == "/api/health":
                return self._json(200, {"ok": True, "sku": SKU, "service": "file-cabinet"})
            if path == "/api/connectors":
                return self._json(200, {"ok": True, "browse": sys.platform == "win32", "connectors": [public_connector(r) for r in effective_connectors()]})
            if path.startswith("/api/connector-icon/"):
                name = path[len("/api/connector-icon/"):]
                f = ICONS / name
                if not ICON_NAME.fullmatch(name) or not f.is_file():
                    return self._json(404, {"ok": False, "error": "no such icon"})
                raw = f.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", ICON_EXT[f.suffix.lower()])
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(raw)
                return
            if path == "/api/dxe":
                result = dxe_report(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/search":
                result = search_cabinet(q.get("q", ""), q.get("c", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/list":
                result = list_dir(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/file":
                result = read_file(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/carry":
                result = carry_file(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/cabinets":
                folder, err = cabinet_package(q.get("c", ""), q.get("p", ""), stills=True)
                if err:
                    return self._json(400, err)
                return self._json(200, rosedoc_cabs.read_cabinets(folder, cabinet_root(folder)))
            if path in ("/api/crate", "/api/crate.json", "/api/crate.md"):
                if self.client_address[0] not in ("127.0.0.1", "::1"):
                    return self._json(403, {"ok": False, "error": "loopback only"})
                code, view = crate_report(q)
                if path == "/api/crate.md" and code == 200:
                    raw = rosedoc_cabs.crate_markdown(view).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/markdown; charset=utf-8")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
                return self._json(code, view)
            if path in ("/api/notes", "/api/notes.json", "/api/notes.md", "/api/note", "/api/notes/bin"):
                if self.client_address[0] not in ("127.0.0.1", "::1"):
                    return self._json(403, {"ok": False, "error": "loopback only"})
                if path == "/api/note":
                    return self._json(*note_report(q))
                if path == "/api/notes/bin":
                    if q.get("c"):
                        row = find_connector(q["c"])
                        root = connector_root(row) if row else None
                    else:
                        folder, root, err = doc_for(q)
                        if err:
                            return self._json(400, err)
                    if not notechips.is_migrated(root):
                        return self._json(400, {"ok": False, "error": "that cabinet has no note chips yet"})
                    return self._json(200, {"ok": True, "root": str(root), "bins": notechips.bin_listing(root)})
                code, rep = notes_report(q)
                if path == "/api/notes.md" or q.get("format") == "md":
                    if code == 200:
                        view = {"title": rep["doc"], "crate": rep["crate"], "chips": True, "notes": [], "cu": {}}
                        flat: list = []
                        def walk(ns: list) -> None:
                            for x in ns:
                                flat.append({k: v for k, v in x.items() if k != "children"})
                                walk(x.get("children") or [])
                        walk(rep["notes"])
                        view["notes"] = flat
                        raw = rosedoc_cabs.crate_markdown(view).encode("utf-8")
                        self.send_response(200)
                        self.send_header("Content-Type", "text/markdown; charset=utf-8")
                        self.send_header("Content-Length", str(len(raw)))
                        self.end_headers()
                        self.wfile.write(raw)
                        return
                return self._json(code, rep)
            if path.startswith("/api/pictures/"):
                origin = self.headers.get("Origin") or ""
                self._cors_origin = origin if LOOPBACK_ORIGIN.fullmatch(origin) else ""
                if path == "/api/pictures/find":
                    result = pictures_find(q)
                    return self._json(200 if result.get("ok") else 400, result)
                if path == "/api/pictures/resolve":
                    return self._json(*pictures_resolve(q.get("crate", "")))
                if path == "/api/pictures/plate":  # ROSEIMG1 4b: the plate's one read
                    return self._json(*plate_report(q.get("c", ""), q.get("p", "")))
                if path in ("/api/pictures/raw", "/api/pictures/thumb"):
                    if path == "/api/pictures/raw":
                        where = picture_path(q)
                        result = raw_file(*where) if where else {"ok": False, "error": "no picture with that crate in your connections"}
                    else:
                        result = picture_thumb(q)
                    if isinstance(result, dict):
                        return self._json(404, result)
                    code, ctype, data = result
                    self.send_response(code)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                return self._json(404, {"ok": False, "error": "not here"})
            if path == "/api/raw":
                result = raw_file(q.get("c", ""), q.get("p", ""))
                if isinstance(result, dict):
                    return self._json(400, result)
                code, ctype, data = result
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
        except Exception as e:
            sys.stderr.write(f"tfc: {type(e).__name__}: {e}\n")
            return self._json(500, {"ok": False, "error": "server error"})
        super().do_GET()

    def do_POST(self) -> None:
        if self._locked():
            return
        path = urlparse(self.path).path
        q = qs(self.path)
        body = self._body()
        try:
            if path == "/api/pick-folder":
                with PICK_LOCK:
                    folder = pick_folder_native()
                return self._json(200, {"ok": True, "path": folder})
            if path == "/api/connectors":
                result = add_connector(str(body.get("name") or ""), str(body.get("path") or ""), str(body.get("icon") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/connectors/update":
                result = update_connector(body)
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/connector-icon":
                result = set_connector_icon(body)
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/convert":
                result = convert_markdown(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/pack":
                result = pack_picture(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/new":
                result = new_rosedoc(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path in ("/api/note", "/api/note/resolve", "/api/notes/migrate"):
                if self.client_address[0] not in ("127.0.0.1", "::1"):
                    return self._json(403, {"ok": False, "error": "loopback only"})
                if path == "/api/notes/migrate":
                    return self._json(*migrate_cabinet(q.get("c", "") or str(body.get("c") or ""),
                                                       (q.get("dry") or str(body.get("dry") or "")) in ("1", "true", "True")))
                merged = {**q, **body}
                folder, root, err = note_doc_of(merged)
                if err:
                    return self._json(400, err)
                cid = str(merged.get("id") or "")
                try:
                    if path == "/api/note/resolve":
                        got = notechips.resolve(root, folder, notechips.cs.to_id(cid), str(merged.get("keep") or ""))
                        return self._json(200, {"ok": True, **got})
                    if merged.get("delete"):
                        notechips.drop(root, folder, notechips.cs.to_id(cid))
                        return self._json(200, {"ok": True, "dropped": cid})
                    base = merged.get("base_rev")
                    if cid and base in (None, ""):
                        return self._json(400, {"ok": False, "error": "send base_rev when updating a note"})
                    n = notechips.save(root, folder, merged, int(base) if str(base or "").isdigit() else None)
                    return self._json(200, {"ok": True, "note": notechips.public(n, folder)})
                except notechips.Stale as e:
                    return self._json(409, {"ok": False, "error": f"stale: {e}; reload and try again"})
                except (KeyError, ValueError) as e:
                    return self._json(400, {"ok": False, "error": str(e).strip("'")})
            if path == "/api/new-folder":
                result = new_folder(q.get("c", ""), q.get("p", ""), str(body.get("name") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/rename-folder":
                result = rename_folder(q.get("c", ""), q.get("p", ""), str(body.get("name") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/rename":
                result = rename_entry(q.get("c", ""), q.get("p", ""), str(body.get("name") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/new-file":
                result = new_file(q.get("c", ""), q.get("p", ""), str(body.get("name") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/move":
                result = move_entry(q.get("c", ""), q.get("p", ""), str(body.get("to") or ""))
                return self._json(200 if result.get("ok") else 400, result)
            if path == "/api/trash":
                result = trash_entry(q.get("c", ""), q.get("p", ""))
                return self._json(200 if result.get("ok") else 400, result)
        except Exception as e:
            sys.stderr.write(f"tfc: {type(e).__name__}: {e}\n")
            return self._json(500, {"ok": False, "error": "server error"})
        self._json(404, {"ok": False, "error": "no such route"})

    def do_DELETE(self) -> None:
        if self._locked():
            return
        path = urlparse(self.path).path
        if path.startswith("/api/connectors/"):
            cid = path[len("/api/connectors/"):]
            result = remove_connector(cid)
            return self._json(200 if result.get("ok") else 404, result)
        self._json(404, {"ok": False, "error": "no such route"})

    def do_PUT(self) -> None:
        if self._locked():
            return
        path = urlparse(self.path).path
        q = qs(self.path)
        body = self._body()
        try:
            if path == "/api/cabinets":
                folder, err = cabinet_package(q.get("c", ""), q.get("p", ""), stills=True)
                if err:
                    return self._json(400, err)
                result = rosedoc_cabs.write_cabinets(folder, body, cabinet_root(folder))
                return self._json(200 if result.get("ok") else (409 if result.get("stale") else 400), result)
            if path == "/api/pictures/face":
                code, out = face_edit(q.get("c", ""), q.get("p", ""), body)
                return self._json(code, out)
            if path != "/api/file":
                return self._json(404, {"ok": False, "error": "no such route"})
            result = write_file(q.get("c", ""), q.get("p", ""), body.get("text"))
        except Exception as e:
            sys.stderr.write(f"tfc: {type(e).__name__}: {e}\n")
            return self._json(500, {"ok": False, "error": "server error"})
        self._json(200 if result.get("ok") else 400, result)


def sweep_notes() -> None:
    """Startup repair pass over cabinets that already use note chips (never migrates)."""
    for _row, root in _chip_roots():
        crates = set()
        for mp in notechips.all_masters(root).values():
            m, _t, _e = notechips._read_chip(mp)
            if m and m.get("crate"):
                crates.add(m["crate"])
        for c in crates:
            folder = crate_in_root(root, c)
            if folder is not None:
                try:
                    notechips.read_doc(root, folder)
                except Exception as e:  # a sweep must never stop the server
                    sys.stderr.write(f"tfc: note sweep {c}: {type(e).__name__}: {e}\n") if sys.stderr else None


def bundled_help_dir() -> Path | None:
    """The help/ guides shipped inside this ROM, found from the ROM root
    (prod/tfc_sys/server.py -> two folders up), so it works in a checkout and
    in an installed .rom alike. None when the folder is not there.

    When Rosewood OS starts fileCAB it sets ROSEWOOD_HELP_DIR to the shared Help
    binder (one booklet folder per ROM). If that folder exists, Help points there.
    Running on its own, fileCAB falls back to its own bundled help/ folder.
    """
    shared = os.environ.get("ROSEWOOD_HELP_DIR", "").strip()
    if shared:
        try:
            binder = Path(shared).expanduser()
            if binder.is_dir():
                return binder.resolve()
        except OSError:
            pass
    try:
        cand = ROM / "help"
        if cand.is_dir():
            return cand.resolve()
    except OSError:
        pass
    return None


def seed_rosewood_home() -> None:
    """First run only: when no connectors file exists yet, make ~/Rosewood and
    register it as the default "Rosewood" connector, plus a "Help" connector
    for the bundled help/ guides, so a new desk never opens on "No connectors.".

    A connectors file that already exists is never touched, even when its list
    is empty (the user removed every connector). An old connectors.json, or a
    migrated one, counts as an existing list too.
    """
    if CONNECTORS.exists() or CONNECTORS_JSON.exists():
        return
    if CONNECTORS_JSON.with_name(CONNECTORS_JSON.name + ".migrated").exists():
        return
    try:
        raw_my = os.environ.get("ROSEWOOD_MY_FILES_DIR", "").strip()
        home = Path(raw_my).expanduser() if raw_my else (Path.home() / "Rosewood")
        home.mkdir(parents=True, exist_ok=True)
        rows = [{"id": secrets.token_hex(4), "name": "My Files", "path": str(home.resolve()), "icon": "", "color": "#2B8F96"}]
        help_dir = bundled_help_dir()
        if help_dir is not None:
            rows.append({"id": secrets.token_hex(4), "name": "Help", "path": str(help_dir), "icon": "", "color": "#DFB460"})
        with LOCK:
            if CONNECTORS.exists():
                return
            save_connectors(rows)
    except OSError as e:
        sys.stderr.write(f"tfc: Rosewood home connector not made: {type(e).__name__}: {e}\n")


def prepare_standalone() -> None:
    """Standalone copy: make sure store/ exists with an empty connectors list."""
    if not STANDALONE:
        return
    STORE.mkdir(parents=True, exist_ok=True)
    if not CONNECTORS.exists():
        CONNECTORS.write_text(
            f"schema: {SCHEMA}\nsku: {SKU}\nconnectors: []\n", encoding="utf-8", newline="\n"
        )
    pictures.set_cache_dir(STORE / "pictures-cache")


def main() -> None:
    seed_rosewood_home()  # before prepare_standalone writes an empty list on a fresh standalone copy
    prepare_standalone()
    try:
        pictures.refresh_soon(picture_rows())  # IMGLIB: warm the shared picture catalog in the background
    except Exception:  # noqa: BLE001
        pass
    threading.Thread(target=sweep_notes, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"THE FILE CABINET · {SKU} · http://{HOST}:{PORT}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
