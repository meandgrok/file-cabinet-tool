"""Cabinet search (cc.tfc).

Reads names, titles, and supported text under the folders already connected
to this cabinet. Nothing is written, and nothing outside a connector root
is opened. There is no index file and no network call.

Supported text (bounded reads, UTF-8, no NUL in the first 8 KB):
  the cabinet's edit and code extensions (notes, markdown, source, yaml, …),
  plus .chip and .notes.
Titles: rosedoc.yaml `title`, markdown front matter, a leading `#` heading,
  and an HTML `<title>`.
Crate ids: `crate.` plus 16 hex digits in rosedoc.yaml, when that file is present.

Not read: images, PDF and office documents, .dxe envelopes, other binaries,
  files larger than the per-file cap, and directories named .git, node_modules,
  __pycache__, or anything starting with a dot. Master note chips that live
  only in the blotters folder are outside the connector and are not searched;
  carbon copies under a rosedoc's notes/ folder are.
"""

from __future__ import annotations

import os
import re
import stat
import time
from pathlib import Path
from typing import Any, Callable

SKIP_DIRS = {"node_modules", "__pycache__", ".git"}
NOTE_EXT = {".chip", ".notes"}
ROSE_SIDE = ("meta.yaml", "cu-tags.yaml", "cabinet.notes")
TITLE_RE = re.compile(r"(?m)^[ \t]*title[ \t]*:[ \t]*(.*?)[ \t]*$")
CRATE_RE = re.compile(r"(?m)^[ \t]*crate[ \t]*:[ \t]*['\"]?(crate\.[0-9A-Fa-f]{16})")
HTML_TITLE_RE = re.compile(r"(?is)<title[^>]*>(.*?)</title>")
TAG_RE = re.compile(r"(?is)<[^>]+>")
WHERE_ORDER = {"title": 0, "name": 1, "crate": 2, "text": 3}


class Limits:
    """Caps so one search cannot read the disk without end."""

    def __init__(
        self,
        max_results: int = 40,
        max_entries: int = 8000,
        max_file_bytes: int = 256 * 1024,
        max_total_bytes: int = 8 * 1024 * 1024,
        max_seconds: float = 3.0,
        snippet: int = 140,
    ) -> None:
        self.max_results = max_results
        self.max_entries = max_entries
        self.max_file_bytes = max_file_bytes
        self.max_total_bytes = max_total_bytes
        self.max_seconds = max_seconds
        self.snippet = snippet


def search(
    query: str,
    cid: str,
    host: Any,
    *,
    limits: Limits | None = None,
    cancel: Callable[[], bool] | None = None,
    clock: Callable[[], float] | None = None,
) -> dict[str, Any]:
    """Search one connector (`cid`) or every connector (`cid` blank)."""
    limits = limits or Limits()
    clock = clock or time.monotonic
    text = " ".join((query or "").split())
    base = {
        "ok": True,
        "query": text,
        "terms": text.split() if text else [],
        "scope": "connector" if (cid or "").strip() else "all",
        "c": (cid or "").strip(),
        "connector": "",
        "empty": not text,
        "hits": [],
        "truncated": False,
        "limit": "",
        "scanned": 0,
    }
    if not text:
        return base
    if len(text) > 240:
        text = text[:240].rstrip()
        base["query"] = text
        base["terms"] = text.split()
    cid = (cid or "").strip()
    rows, err = _rows(host, cid)
    if err:
        return err
    if cid and rows:
        base["connector"] = str(rows[0].get("name") or "")
    eng = _Engine(host, text, base["terms"], limits, cancel, clock)
    eng.scan(rows)
    hits = eng.hits
    hits.sort(key=lambda h: (WHERE_ORDER.get(h["where"], 9), h["connector"].casefold(), h["rel"].casefold()))
    if len(hits) > limits.max_results:
        hits = hits[: limits.max_results]
        eng.stop("results")
    base["hits"] = hits
    base["truncated"] = eng.truncated
    base["limit"] = eng.limit
    base["scanned"] = eng.scanned
    return base


def _rows(host: Any, cid: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    if cid:
        row = host.find_connector(cid)
        if not row:
            return [], {"ok": False, "error": "no such connector"}
        if host.connector_root(row) is None:
            return [], {"ok": False, "error": "that folder is not on this machine"}
        return [row], None
    return list(host.load_connectors()), None


class _Engine:
    def __init__(self, host: Any, query: str, terms: list[str], limits: Limits, cancel, clock) -> None:
        self.host = host
        self.query = query
        self.terms = terms
        self.folded = [t.casefold() for t in terms]
        self.limits = limits
        self.cancel = cancel
        self.clock = clock
        self.t0 = clock()
        self.hits: list[dict[str, Any]] = []
        self.scanned = 0
        self.total = 0
        self.truncated = False
        self.limit = ""
        self.stopped = False
        self.exts = set(getattr(host, "EDIT_EXT", ())) | set(getattr(host, "CODE_EXT", ())) | set(NOTE_EXT) | {".sky"}
        self.collect_cap = max(limits.max_results * 8, limits.max_results)

    def stop(self, reason: str) -> None:
        self.truncated = True
        self.stopped = True
        if not self.limit:
            self.limit = reason

    def budget(self) -> bool:
        """True when the walk should continue."""
        self.scanned += 1
        if self.cancel and self.cancel():
            self.stop("cancel")
            return False
        if self.clock() - self.t0 > self.limits.max_seconds:
            self.stop("time")
            return False
        if self.scanned > self.limits.max_entries:
            self.stop("files")
            return False
        if len(self.hits) >= self.collect_cap:
            self.stop("results")
            return False
        return True

    def scan(self, rows: list[dict[str, Any]]) -> None:
        for row in rows:
            if self.stopped:
                return
            root = self.host.connector_root(row)
            if root is None:
                continue
            cid = str(row.get("id") or "")
            name = str(row.get("name") or "")
            self._walk(root, cid, name)

    def _walk(self, root: Path, cid: str, cname: str) -> None:
        def onerror(_err: OSError) -> None:
            self.truncated = True
            if not self.limit:
                self.limit = "files"

        try:
            walker = os.walk(root, followlinks=False, onerror=onerror)
        except OSError:
            self.stop("files")
            return
        root_r = _resolved(root)
        if root_r is None:
            return
        for dirpath, dirnames, filenames in walker:
            if not self.budget():
                return
            here = _resolved(Path(dirpath))
            if here is None or (here != root_r and root_r not in here.parents):
                dirnames[:] = []
                continue
            rel_dir = "" if here == root_r else here.relative_to(root_r).as_posix()
            if _bad_rel(rel_dir):
                dirnames[:] = []
                continue
            dirnames.sort(key=str.lower)
            filenames.sort(key=str.lower)
            kept: list[str] = []
            for name in dirnames:
                rel = _join(rel_dir, name)
                if rel is None:
                    continue
                path = self._inside(root, rel)
                if path is None or not path.is_dir():
                    continue
                if name.startswith(".") or name in SKIP_DIRS:
                    continue
                if not self.budget():
                    return
                if name.lower().endswith(".rosedoc"):
                    if not self._rose(root, cid, cname, rel, path):
                        return
                    continue
                kept.append(name)
                if not self._maybe(cid, cname, rel, name, "", "", [], "dir", ""):
                    return
            dirnames[:] = kept
            for name in filenames:
                rel = _join(rel_dir, name)
                if rel is None:
                    continue
                path = self._inside(root, rel)
                if path is None or not path.is_file():
                    continue
                if not self.budget():
                    return
                if not self._file(root, cid, cname, rel, path):
                    return

    def _file(self, root: Path, cid: str, cname: str, rel: str, path: Path) -> bool:
        ext = self.host.ext_of(path)
        title = ""
        chunks: list[tuple[str, str]] = []
        if ext in self.exts:
            raw = self._read(root, path)
            if raw:
                if ext in {".md", ".markdown"}:
                    title, _body = _page_title(self.host, raw)
                elif ext in {".html", ".htm"}:
                    title = _html_title(raw)
                chunks.append(("", raw))
        try:
            kind = self.host.kind_of(path)
        except OSError:
            kind = "other"
        return self._maybe(cid, cname, rel, path.name, title, "", chunks, kind, ext)

    def _rose(self, root: Path, cid: str, cname: str, rel: str, folder: Path) -> bool:
        title = ""
        crate = ""
        chunks: list[tuple[str, str]] = []
        marker = self._read(root, folder / "rosedoc.yaml")
        if marker:
            title = _yaml_title(marker)
            crate = _crate(marker)
            chunks.append(("rosedoc.yaml", marker))
        page_path = folder / "file.md"
        if page_path.is_file():
            if not self.budget():
                return False
            page = self._read(root, page_path)
            if page:
                page_title, _body = _page_title(self.host, page)
                if not title:
                    title = page_title
                chunks.append(("file.md", page))
        if self.stopped:
            return False
        for side in ROSE_SIDE:
            side_path = folder / side
            if not side_path.is_file():
                continue
            if not self.budget():
                return False
            text = self._read(root, side_path)
            if text:
                chunks.append((side, text))
        notes = folder / "notes"
        if notes.is_dir():
            try:
                kids = sorted(notes.iterdir(), key=lambda p: p.name.lower())
            except OSError:
                kids = []
            for kid in kids:
                if self.stopped:
                    return False
                if not kid.is_file() or kid.suffix.lower() not in self.exts:
                    continue
                child = _join(_join(rel, "notes") or "", kid.name)
                if child is None or self._inside(root, child) is None:
                    continue
                if not self.budget():
                    return False
                text = self._read(root, kid)
                if text:
                    chunks.append((f"notes/{kid.name}", text))
        try:
            kind = self.host.kind_of(folder)
        except OSError:
            kind = "edit"
        return self._maybe(cid, cname, rel, folder.name, title, crate, chunks, kind, ".rosedoc")

    def _read(self, root: Path, path: Path) -> str:
        try:
            if not path.is_file():
                return ""
            resolved = path.resolve()
            root_r = root.resolve()
            if resolved != root_r and root_r not in resolved.parents:
                return ""
            st = path.stat()
            if not stat.S_ISREG(st.st_mode):
                return ""
            size = st.st_size
        except OSError:
            return ""
        if size > self.limits.max_file_bytes or self.total + size > self.limits.max_total_bytes:
            self.truncated = True
            if not self.limit:
                self.limit = "bytes"
            return ""
        try:
            data = path.read_bytes()
        except OSError:
            return ""
        self.total += len(data)
        if b"\x00" in data[:8192]:
            return ""
        try:
            return data.decode("utf-8")
        except UnicodeDecodeError:
            return ""

    def _inside(self, root: Path, rel: str) -> Path | None:
        path = self.host.under_root(root, rel)
        if path is None:
            return None
        try:
            root_r = root.resolve()
            got = path.resolve()
        except OSError:
            return None
        if got != root_r and root_r not in got.parents:
            return None
        guard = getattr(self.host, "in_clasped", None)
        if guard is not None and (guard(root, root / rel) or guard(root, path)):
            return None  # CLASPED_GUARD: nothing inside a roseDIARY clasped/ folder
        return path

    def _maybe(
        self,
        cid: str,
        cname: str,
        rel: str,
        name: str,
        title: str,
        crate: str,
        chunks: list[tuple[str, str]],
        kind: str,
        ext: str,
    ) -> bool:
        if len(self.hits) >= self.collect_cap:
            self.stop("results")
            return False
        name_s = _one(name, 240)
        title_s = _one(title, 200)
        crate_s = _one(crate, 80)
        where, blob, via = _pick(name_s, title_s, crate_s, chunks, self.folded)
        if where is None:
            return True
        snippet = _snippet(blob, self.folded, self.limits.snippet)
        bits = [cname, rel]
        if via:
            bits.append(via)
        if crate_s and where == "crate":
            bits.append(crate_s)
        self.hits.append({
            "c": cid,
            "connector": cname,
            "rel": rel,
            "name": name_s,
            "title": title_s,
            "kind": kind,
            "ext": ext,
            "where": where,
            "via": via,
            "crate": crate_s,
            "snippet": snippet,
            "context": " · ".join(b for b in bits if b),
        })
        return True


def _pick(
    name: str,
    title: str,
    crate: str,
    chunks: list[tuple[str, str]],
    folded: list[str],
) -> tuple[str | None, str, str]:
    fields = [("title", title, ""), ("name", name, ""), ("crate", crate, "")]
    for via, text in chunks:
        fields.append(("text", text, via))
    if not all(any(term in _fold(text) for _where, text, _via in fields) for term in folded):
        return None, "", ""
    for key in ("title", "name", "crate"):
        text = {"title": title, "name": name, "crate": crate}[key]
        if text and all(term in _fold(text) for term in folded):
            return key, text, ""
    for via, text in chunks:
        if text and any(term in _fold(text) for term in folded):
            return "text", text, via
    for key, text, via in fields:
        if text and any(term in _fold(text) for term in folded):
            return key, text, via
    return None, "", ""


def _fold(text: str) -> str:
    return text.casefold()


def _snippet(text: str, folded: list[str], width: int) -> str:
    flat = " ".join((text or "").split())
    if not flat:
        return ""
    low = flat.casefold()
    at = -1
    length = 0
    for term in folded:
        j = low.find(term)
        if j >= 0 and (at < 0 or j < at):
            at = j
            length = len(term)
    if at < 0:
        return flat[:width]
    radius = max(24, width // 2)
    start = max(0, at - radius)
    end = min(len(flat), at + length + radius)
    out = flat[start:end]
    if start > 0:
        out = "…" + out
    if end < len(flat):
        out = out + "…"
    if len(out) > width + 2:
        out = out[: width + 1] + "…"
    return out


def _one(text: str, limit: int) -> str:
    return " ".join((text or "").replace("\x00", " ").split())[:limit]


def _join(parent: str, name: str) -> str | None:
    if not name or name in (".", ".."):
        return None
    if any(ch in name for ch in "/\\:\x00"):
        return None
    rel = f"{parent}/{name}" if parent else name
    if len(rel) > 4000 or _bad_rel(rel):
        return None
    return rel


def _bad_rel(rel: str) -> bool:
    if not rel:
        return False
    for part in rel.split("/"):
        if part in ("", ".", "..") or ":" in part or "\\" in part:
            return True
    return False


def _resolved(path: Path) -> Path | None:
    try:
        return path.resolve()
    except OSError:
        return None


def _yaml_title(text: str) -> str:
    match = TITLE_RE.search(text or "")
    if not match:
        return ""
    val = match.group(1).strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
        val = val[1:-1]
    return _one(val, 200)


def _crate(text: str) -> str:
    match = CRATE_RE.search(text or "")
    if not match:
        return ""
    raw = match.group(1)
    return "crate." + raw[6:].upper()


def _page_title(host: Any, text: str) -> tuple[str, str]:
    title, _tags, body = host._split_page(text)
    if not title:
        title = _heading(body)
    return _one(title, 200), body


def _heading(body: str) -> str:
    for line in (body or "").splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("#"):
            return _one(stripped.lstrip("#").strip(), 200)
        return ""
    return ""


def _html_title(text: str) -> str:
    match = HTML_TITLE_RE.search(text or "")
    if not match:
        return ""
    return _one(TAG_RE.sub(" ", match.group(1)), 200)
