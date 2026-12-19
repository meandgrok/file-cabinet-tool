"""DXEFRIENDLY 20261022: a structurally rejected packed .dxe gets a friendly message plus the
zip directory listing (names + declared sizes only, no entry bytes read, entry-count cap applies).

DXEPACKED 20261022: a packed single-file .dxe (stored zip) opens read-only in place: it is
read in memory by dxe_verify.load_packed (no extraction) and shown like a folder envelope.

DXE_VIEW 20261022: read-only view of a .dxe envelope (spec: dxe-file-format-v2/v3.rosedoc).

DXEVERIFY3 20261022: the verdict comes from the canonical v3 verifier vendored in
tfc_sys/vendor/dxe (dxe_verify.check: v2+v3 line hashes, signatures, chain, text.mat,
floppy-switch rules, drafts, newer-format). This file only shapes it for the UI.
Never writes, never signs.
"""
from __future__ import annotations

import glob
import io
import zipfile
import base64
import os
import re
import sys
from pathlib import Path
from typing import Any

_VENDOR = str(Path(__file__).resolve().parent / "vendor" / "dxe")
if _VENDOR not in sys.path:
    sys.path.insert(0, _VENDOR)
import dxe_common as dc  # noqa: E402
import dxe_verify as dv  # noqa: E402

MAX_PIP = 2_000_000


def is_dxe(path: Path) -> bool:
    return path.name.lower().endswith(".dxe")


def _inside(root: Path, p: Path) -> bool:
    try:
        p.resolve().relative_to(root.resolve())
        return True
    except (ValueError, OSError):
        return False


def _read(root: Path, p: Path) -> str | None:
    if not p.is_file() or not _inside(root, p):
        return None
    try:
        if p.stat().st_size > MAX_PIP:
            return None
        return p.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def _body(raw: str) -> str:
    """Text between '<---' and the last '---@' of a pip (the verifier's rule)."""
    if "\n<---\n" not in raw:
        return raw
    return raw.split("\n<---\n", 1)[1].rsplit("\n---@", 1)[0]


def _head(raw: str) -> dict[str, str]:
    top = raw.split("\n<---\n", 1)[0] if "\n<---\n" in raw else ""
    return dict(l.split(": ", 1) for l in top.splitlines() if ": " in l)


def _letter(ver: str) -> str:
    m = re.match(r"[a-z]+", ver or "")
    return m.group(0) if m else "?"


def edit_state(meta: dict[str, str]) -> dict[str, Any]:
    raw = meta.get("can_edit")
    out: dict[str, Any] = {"raw": raw}
    if meta.get("locked_by"):
        out["locked_by"] = meta["locked_by"]
    if meta.get("locked"):
        out["locked"] = meta["locked"]
    if raw is None or raw.strip() == "":
        out["state"] = "unspecified"
        return out
    v = raw.split("#")[0].strip()
    lv = v.lower()
    if lv in ("any", "yes", "true", "open"):
        out["state"] = "open"
    elif lv in ("[]", "no", "false", "none", "locked"):
        out["state"] = "locked"
    elif v.startswith("[") and v.endswith("]"):
        out["state"] = "maker"
        out["keys"] = [k.strip().strip("'\"") for k in v[1:-1].split(",") if k.strip()]
    else:
        out["state"] = "unspecified"
    return out


FRIENDLY = "This .dxe was changed outside a .dxe tool, so it can't be trusted."


def _zip_directory(data: bytes) -> tuple[list[dict[str, Any]] | None, str]:
    """Entry names + declared sizes from the zip's central directory only; entry bytes are never opened."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            infos = z.infolist()
    except (zipfile.BadZipFile, ValueError, OSError, EOFError):
        return None, "this file isn't a readable zip, so there is no entry list to show"
    if len(infos) > dv.MAX_ENTRIES:
        return None, "the zip lists %d entries, over the %d-entry cap, so the list isn't shown" % (len(infos), dv.MAX_ENTRIES)
    rows = [{"name": i.orig_filename, "size": i.file_size, "stored": i.compress_type == zipfile.ZIP_STORED}
            for i in infos]
    return rows, ""


# DXEFOREIGN 20261022: the fixed packed layout, judged from directory names only.
_LAYOUT_TOP = ("dxe",) + tuple(dv.PIP_TOP)
_CHG = re.compile(r"change\.pip/[^/\\]+\.chg")
_DRF = re.compile(r"draft\.pip/[^/\\]+\.drf")


def _rank(name: str) -> tuple[int, str] | None:
    if name in _LAYOUT_TOP:
        return (_LAYOUT_TOP.index(name), "")
    if _CHG.fullmatch(name):
        return (len(_LAYOUT_TOP), name)
    if _DRF.fullmatch(name):
        return (len(_LAYOUT_TOP) + 1, name)
    return None


def _layout(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Mark each entry belongs/foreign, list missing required entries, flag order. Names only."""
    seen: set[str] = set()
    ranks = []
    for r in rows:
        k = _rank(r["name"])
        dup = r["name"] in seen
        seen.add(r["name"])
        r["belongs"] = k is not None and not dup
        if dup:
            r["why"] = "duplicate entry"
        elif k is None:
            r["why"] = "doesn't belong in a .dxe"
        else:
            ranks.append(k)
    missing = [n for n in _LAYOUT_TOP if n not in seen]
    if not any(_CHG.fullmatch(r["name"]) for r in rows):
        missing.append("change.pip/*.chg (at least one line)")
    foreign_first = bool(rows) and not rows[0]["belongs"]
    in_order = ranks == sorted(ranks) and not foreign_first
    note = ""
    if not in_order:
        note = ("entries are out of order: a packed .dxe starts with dxe, then header.meta, text.mat, "
                "version.pip, meta.xbase, then change.pip/ and draft.pip/ entries in name order")
    return {"missing": missing, "order_ok": in_order, "order_note": note}


def _rejected(reason: str, data: bytes | None) -> dict[str, Any]:
    entries, why = _zip_directory(data) if data is not None else (None, "the file was not read")
    out = {"ok": False, "packed": True, "rejected": True, "friendly": FRIENDLY, "error": reason,
           "entries": entries, "entries_note": why}
    if entries is not None:
        out.update(_layout(entries))
    return out


def _load(root: Path, path: Path) -> tuple[dict[str, str] | None, bool, Any]:
    """-> ({relpath: text}, packed, error). A packed .dxe is read in memory only, never extracted."""
    if not _inside(root, path):
        return None, False, "that .dxe points outside the connector"
    if path.is_dir():
        for f in glob.glob(os.path.join(str(path), "**", "*"), recursive=True):
            if not _inside(root, Path(f)):
                return None, False, "that .dxe points outside the connector"
        files: dict[str, str] = {}
        for rel in dv.PIP_TOP:
            raw = _read(root, path / rel)
            if raw is not None:
                files[rel] = raw
        for sub, ext in (("change.pip", ".chg"), ("draft.pip", ".drf")):
            for f in sorted(glob.glob(os.path.join(str(path), sub, "*" + ext))):
                raw = _read(root, Path(f))
                files[sub + "/" + os.path.basename(f)] = raw if raw is not None else ""
        return files, False, ""
    if not path.is_file():
        return None, False, "that .dxe is gone"
    try:
        if path.stat().st_size > dv.MAX_PACKED:
            return None, True, _rejected("not a valid packed .dxe: over the size cap", None)
        with path.open("rb") as fh:
            data = fh.read(dv.MAX_PACKED + 1)
    except OSError:
        return None, True, "that .dxe could not be read"
    try:
        return dv.load_packed(data), True, ""
    except dv.Rejected as exc:
        return None, True, _rejected("not a valid packed .dxe: " + str(exc), data)


def view(root: Path, folder: Path) -> dict[str, Any]:
    files, packed, err = _load(root, folder)
    if files is None:
        return err if isinstance(err, dict) else {"ok": False, "packed": packed, "error": err}
    out: dict[str, Any] = {"ok": True, "name": folder.name, "engine": dc.ENGINE, "warnings": [], "packed": packed}
    warn = out["warnings"]
    try:
        fmt = dc.parse_header(files["header.meta"])[3] if "header.meta" in files else 2
    except Exception:
        fmt = 2
    m = re.fullmatch(r"dxe/(\d+)", files.get("dxe", "").strip())
    if m:
        fmt = max(fmt, int(m.group(1)))
    out["format"] = fmt

    header_raw = files.get("header.meta") or ""
    if not header_raw:
        warn.append("header.meta is missing")
    hmeta = _head(header_raw)
    meta: dict[str, str] = {}
    keyring: dict[str, str] = {}
    in_ring = False
    for l in _body(header_raw).splitlines():
        if l.startswith("  ") and in_ring:
            if "ed25519:" in l:
                try:
                    n, k = l.split("#")[0].strip().split(": ")
                    keyring[n] = k
                except ValueError:
                    pass
            continue
        in_ring = False
        if ": " in l or l.rstrip().endswith(":"):
            k, _, v = l.partition(":")
            k, v = k.strip(), v.strip()
            if k == "keyring":
                in_ring = True
                continue
            meta[k] = v
    out["header"] = {**{k: hmeta[k] for k in ("dx_pip", "version_ctrl") if k in hmeta}, **meta}
    out["keyring"] = keyring
    out["edit"] = edit_state(meta)

    tm_raw = files.get("text.mat")
    out["text"] = _body(tm_raw) if tm_raw is not None else ""
    if tm_raw is None:
        warn.append("text.mat is missing")

    # change records
    recs: dict[str, tuple[dict[str, str], str, str]] = {}
    drafts: list[dict[str, Any]] = []
    for rel in sorted(k for k in files if k.startswith("change.pip/")):
        raw = files[rel]
        fn = rel.split("/", 1)[1]
        if not raw or "\n<---\n" not in raw:
            warn.append(fn + " could not be read")
            continue
        rec, content = _head(raw), _body(raw)
        if not rec.get("sig") or not rec.get("line_hash") or not rec.get("version"):
            drafts.append({"file": fn, "version": rec.get("version", ""), "maker": rec.get("maker", ""),
                           "note": rec.get("note", ""), "tps": rec.get("tps", "")})
            continue
        recs[rec["version"]] = (rec, content, fn)
    for rel in sorted(k for k in files if k.startswith("draft.pip/")):
        raw = files[rel]
        rec = _head(raw)
        drafts.append({"file": rel, "version": rec.get("version", ""),
                       "maker": rec.get("maker", ""), "note": rec.get("note", ""), "tps": rec.get("tps", "")})

    vp = files.get("version.pip") or ""
    order = [l.strip()[len("HASH-LINE/v."):] for l in vp.splitlines() if l.startswith("HASH-LINE/")]
    if not vp:
        warn.append("version.pip is missing")

    by_hash = {r[0].get("line_hash"): v for v, r in recs.items()}
    lines: list[dict[str, Any]] = []
    ok, prev, broken_at = True, "GENESIS", None
    last_rec = None
    for ver in order:
        item: dict[str, Any] = {"version": ver, "letter": _letter(ver)}
        if ver not in recs:
            item.update(status="BROKEN" if broken_at is None else "UNTRUSTED",
                        problems=["no change record for this line"])
            if broken_at is None:
                broken_at, ok = ver, False
            lines.append(item)
            continue
        rec, content, fn = recs[ver]
        pv = by_hash.get(rec.get("parent"))
        item.update(file=fn, maker=rec.get("maker", ""), kind=rec.get("kind", "text"), note=rec.get("note", ""), tps=rec.get("tps", ""),
                    dx_name=rec.get("dx_name", ""), line_hash=rec.get("line_hash", ""),
                    parent_version=pv or "")
        try:
            item["words"] = dc.word_name(rec["line_hash"])
        except Exception:
            item["words"] = ""
        if pv is None:
            item["relation"] = "genesis"
        elif _letter(pv) != _letter(ver):
            item["relation"] = "fork of " + pv
        else:
            item["relation"] = "after " + pv
        if broken_at is not None:
            item["status"] = "UNTRUSTED"
            item["problems"] = ["after the break at " + broken_at]
            lines.append(item)
            continue
        problems: list[str] = []
        try:
            if dc.sha256(content.encode()) != rec["content_sha256"]:
                problems.append("content does not match its fingerprint")
            if dc.line_hash_for(rec, fmt) != rec["line_hash"]:
                problems.append("hash-line does not match the record")
            if rec["parent"] != prev and rec["parent"] not in [r[0]["line_hash"] for r in recs.values()]:
                problems.append("parent hash not found (chain broken)")
            if keyring.get(rec["maker"]) != rec["maker_key"]:
                problems.append("maker key not in header keyring")
            mk = rec["maker_key"][8:]
            pub = base64.b32decode(mk.upper() + "=" * (-len(mk) % 8))
            sig = base64.b32decode(rec["sig"].upper() + "=" * (-len(rec["sig"]) % 8))
            if not dc.ed_verify(pub, dc.line_hash_for(rec, fmt).encode(), sig):
                problems.append("signature INVALID")
        except Exception as exc:  # malformed record
            problems.append("record is malformed (" + type(exc).__name__ + ")")
        if problems:
            ok, broken_at = False, ver
            item.update(status="BROKEN", problems=problems)
        else:
            item["status"] = "OK"
            prev = rec["line_hash"]
            last_rec = rec
        lines.append(item)

    listed = set(order)
    for v, (rec, _c, fn) in recs.items():
        if v not in listed:
            drafts.append({"file": fn, "version": v, "maker": rec.get("maker", ""), "note": rec.get("note", ""),
                           "tps": rec.get("tps", ""), "why": "signed but not listed in version.pip"})

    text_ok = None
    if ok and last_rec is not None and tm_raw is not None:
        text_ok = dc.sha256(out["text"].encode()) == last_rec["content_sha256"]
        if not text_ok:
            ok = False
    out["text_matches_newest"] = text_ok
    out["lines"] = lines
    out["drafts"] = drafts
    if recs:
        first = recs[min(recs, key=lambda v: recs[v][2])][0]
        out["genesis"] = first.get("dx_name", "")
    # canonical verdict (adds switch rules, nothing-after-final, draft bases, newer format)
    try:
        chk = dv.check_files(files, folder.name)
    except Exception as exc:
        chk = {"status": "tampered", "lines": [], "problems": ["verifier could not read it (" + type(exc).__name__ + ")"], "notes": []}
    if chk["status"] == "newer":
        out.update(intact=False, newer=True, result=chk["result"], lines=lines,
                   warnings=warn + ["newer .dxe format than this File Cabinet knows - not checked"])
        for it in lines:
            it.update(status="UNCHECKED", problems=["newer format, can't check"])
        return out
    if broken_at is None:
        for c in chk.get("lines", []):
            if c.get("problems"):
                broken_at, ok = c["version"], False
                for it in lines:
                    if it["version"] == c["version"]:
                        it.update(status="BROKEN", problems=c["problems"])
                    elif broken_at and lines.index(it) > [x["version"] for x in lines].index(c["version"]):
                        it.update(status="UNTRUSTED", problems=["after the break at " + broken_at])
                break
    for p in chk.get("problems", []):
        if p not in warn:
            warn.append(p)
    warn.extend(chk.get("notes", []))
    if chk["status"] != "intact":
        ok = False
    out["switch"] = chk.get("switch", {})
    out["intact"] = bool(ok and lines)
    out["result"] = ("lineage intact - every line chained and signed." if out["intact"]
                     else "TAMPERED - lineage broken." if lines else "no sealed lines yet")
    return out
