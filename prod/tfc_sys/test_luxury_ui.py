"""Live UI checks for the Luxury v1 fileCAB pass: menus, toggles, hidden actions, toasts, search and shortcuts."""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import server  # noqa: E402

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover
    sync_playwright = None

CHROME = next((c for c in (os.environ.get("TFC_CHROME", ""), "/usr/local/bin/google-chrome",
                           shutil.which("google-chrome") or "", shutil.which("chromium") or "") if c and os.path.exists(c)), "")


class SourceTests(unittest.TestCase):
    def test_no_native_tooltips_or_dialogs(self) -> None:
        for name in ("app.js", "plate.js", "dxe.js", "view.js", "md.js", "pop.js", "pic-ink.js", "ctxmenu.js"):
            src = (HERE / name).read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"(?<![\w.])(?:window\.)?(alert|confirm|prompt)\(", src), name)
            self.assertIsNone(re.search(r"""(?:attr|setAttribute)\(\s*["']title["']|\stitle=["']""", src), name)
            for m in re.finditer(r"(\w+)\.title\s*=", src):
                self.assertIn(m.group(1), ("document", "d", "still", "data"), f"{name}: {m.group(0)}")

    def test_shared_helpers_load_first(self) -> None:
        for page, main in (("index.html", "app.js"), ("pop.html", "pop.js")):
            html = (HERE / page).read_text(encoding="utf-8")
            self.assertLess(html.index("rw-ui.js"), html.index(main))

    def test_primary_cta_uses_mira_tokens(self) -> None:
        css = (HERE / "app.css").read_text(encoding="utf-8")
        self.assertIn("var(--dex-role-cta-bg", css)
        self.assertIsNone(re.search(r"(rw-btn-primary|rw-dialog-ok)[^{]*\{[^}]*--dex-role-btn-primary", css))
        self.assertNotRegex(css, r"rw-btn-primary span \{ color: #")


@unittest.skipUnless(sync_playwright and CHROME, "needs Playwright and Chrome")
class LuxuryUiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path=CHROME)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.browser.close()
        cls.pw.stop()

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        root = Path(self.tmp.name)
        self.saved = (server.STORE, server.CONNECTORS, server.CONNECTORS_JSON)
        server.STORE = root / "store"
        server.STORE.mkdir()
        server.CONNECTORS = server.STORE / "connectors.yaml"
        server.CONNECTORS_JSON = server.STORE / "connectors.json"
        self.alpha, self.beta = root / "alpha", root / "beta"
        (self.alpha / "Shelf" / "Deep").mkdir(parents=True)
        self.beta.mkdir()
        (self.alpha / "notes.md").write_text("# Notes\n\nriver reed\n", encoding="utf-8")
        (self.alpha / "other.md").write_text("# Other\n", encoding="utf-8")
        (self.alpha / "Shelf" / "kept.md").write_text("# Kept\n", encoding="utf-8")
        (self.beta / "river-reed.md").write_text("river reed\n", encoding="utf-8")
        server.save_connectors([{"id": "aaaa0001", "name": "Alpha", "path": str(self.alpha)},
                                {"id": "bbbb0002", "name": "Beta", "path": str(self.beta)}])
        made = server.new_file("aaaa0001", "", "letter.rosedoc")
        self.assertTrue(made.get("ok"), made)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        self.ctx = self.browser.new_context(viewport={"width": 1060, "height": 720})
        self.ctx.route(re.compile(r"^http://127\.0\.0\.1:43170/.*"), lambda r: r.abort())
        self.page = self.ctx.new_page()
        self.errors: list[str] = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("dialog", lambda dlg: (self.errors.append("native " + dlg.type), dlg.dismiss()))

    def tearDown(self) -> None:
        self.ctx.close()
        self.httpd.shutdown()
        self.thread.join(5)
        self.httpd.server_close()
        server.STORE, server.CONNECTORS, server.CONNECTORS_JSON = self.saved
        self.tmp.cleanup()
        self.assertEqual(self.errors, [])

    def open(self, path: str = "/") -> None:
        self.page.goto(self.base + path)
        if path == "/":
            self.page.wait_for_selector(".rw-place-row")

    def enter(self, name: str = "Alpha") -> None:
        self.page.locator(".rw-place-row", has_text=name).click()
        self.page.wait_for_selector(".rw-folder-row")

    def title(self) -> str:
        return self.page.locator(".rw-canvas-title").inner_text()

    def wait_title(self, text: str) -> None:
        self.page.wait_for_function("t => (document.querySelector('.rw-canvas-title')||{}).textContent === t", arg=text)

    def menu_labels(self, sel: str = ".rw-menu-item .rw-menu-lab") -> list[str]:
        return self.page.locator(sel).all_inner_texts()

    def open_doc(self, name: str, heading: str) -> None:
        self.page.locator(".rw-folder-row", has_text=name).click()
        self.wait_title(heading)

    def test_new_rosedoc_creates_a_rosedoc(self) -> None:
        self.open(); self.enter()
        self.page.click(".rw-act-new")
        self.assertEqual(self.page.locator(".rw-menu-item .rw-menu-ico").count(), 3)
        self.page.locator(".rw-menu-item", has_text="New roseDOC").click()
        self.page.fill("#tfcaskin", "idea")
        self.page.click("#tfcaskok")
        self.page.wait_for_function("document.querySelector('#status').textContent.indexOf('New roseDOC') === 0")
        self.assertTrue((self.alpha / "idea.rosedoc" / "rosedoc.yaml").is_file())
        self.assertFalse((self.alpha / "idea").exists())

    def test_doc_canvas_and_overflow(self) -> None:
        self.open(); self.enter(); self.open_doc("notes.md", "Notes")
        for sel in (".rw-act-edit", ".rw-act-pop", ".rw-act-rename"):
            self.assertTrue(self.page.is_visible(sel), sel)
        self.assertEqual(self.page.locator(".rw-act-copy, .rw-action-btn--rose").count(), 0)
        self.page.click(".rw-overflow-btn")
        labels = self.menu_labels()
        self.assertIn("Convert to roseDOC", labels)
        self.assertIn("Copy path", labels)
        self.assertEqual(self.page.locator(".rw-menu-item .rw-menu-ico").count(), len(labels))
        self.page.click(".rw-overflow-btn")
        self.assertEqual(self.page.locator(".rw-menu-item").count(), 0)

    def test_folder_row_context_menu(self) -> None:
        self.open(); self.enter()
        self.page.locator(".rw-folder-row", has_text="notes.md").click(button="right")
        labels = self.menu_labels("#ctx .ctx-lab")
        self.assertIn("Rename", labels)
        self.assertNotIn("New folder", labels)
        box = self.page.evaluate("""() => { const b = document.querySelector('#ctx button'); const s = getComputedStyle(b);
            return [b.getBoundingClientRect().height, s.fontSize, getComputedStyle(document.querySelector('#ctx')).borderTopWidth]; }""")
        self.assertEqual(box, [27, "12px", "1px"])

    def test_toggles(self) -> None:
        self.open(); self.enter()
        self.page.locator(".rw-tree-item", has_text="Shelf").click(); self.wait_title("Shelf")
        self.page.locator(".rw-tree-item", has_text="Shelf").click(); self.wait_title("Alpha")
        self.page.locator(".rw-place-row", has_text="Alpha").click(); self.wait_title("Cabinet Overview")
        self.enter()
        self.page.locator(".rw-place-row", has_text="Beta").click(button="right")
        self.page.locator("#ctx button", has_text="Manage connections").click()
        self.wait_title("Cabinet Overview")
        self.assertFalse(self.page.evaluate("document.querySelector('#add').open"))
        self.page.click(".rw-rail-add"); self.wait_title("Alpha")

    def test_unavailable_actions_hidden(self) -> None:
        self.open()
        self.assertFalse(self.page.is_visible(".rw-hist"))
        self.page.click(".rw-act-new")
        self.assertEqual(self.page.is_visible("#addBrowse"), sys.platform == "win32")
        self.page.keyboard.press("Escape")

        def readonly(route):
            resp = route.fetch(); body = resp.json(); body["writable"] = False
            route.fulfill(response=resp, body=json.dumps(body))
        self.page.route(re.compile(r".*/api/list\?.*"), readonly)
        self.enter()
        self.assertEqual(self.page.locator(".rw-act-new").count(), 0)
        self.assertTrue(self.page.is_visible('[data-nav="back"]'))
        self.assertFalse(self.page.is_visible('[data-nav="forward"]'))

    def test_search_scope_and_errors(self) -> None:
        self.open(); self.enter()
        self.page.fill(".rw-rail-search input", "river reed"); self.page.keyboard.press("Enter")
        self.page.wait_for_selector(".rw-search-hit")
        cids = "() => [...new Set([...document.querySelectorAll('.rw-search-hit')].map(h => h.dataset.hitC))].sort()"
        self.assertEqual(self.page.evaluate(cids), ["aaaa0001", "bbbb0002"])
        self.page.click(".rw-search-scope")
        self.page.locator(".rw-menu-item", has_text="Alpha").click()
        self.page.wait_for_function("() => { const h=[...document.querySelectorAll('.rw-search-hit')]; return h.length && h.every(x => x.dataset.hitC==='aaaa0001'); }")
        self.page.route(re.compile(r".*/api/search\?.*"), lambda r: r.fulfill(status=400, content_type="application/json", body='{"ok":false,"error":"search broke"}'))
        self.page.fill(".rw-rail-search input", "again"); self.page.keyboard.press("Enter")
        self.page.wait_for_function("(document.querySelector('.rw-search-msg')||{}).textContent === 'search broke'")

    def test_toast_survives_reload_and_times_out(self) -> None:
        self.open(); self.enter(); self.open_doc("notes.md", "Notes")
        self.page.click(".rw-act-rename")
        self.page.fill("input.rename", "renamed"); self.page.keyboard.press("Enter")
        self.page.wait_for_function("document.querySelector('#status').textContent === 'Renamed'")
        self.page.wait_for_selector(".rw-act-edit"); self.page.wait_for_timeout(400)
        self.assertEqual(self.page.inner_text("#status"), "Renamed")
        self.page.wait_for_function("document.querySelector('#status').textContent === ''", timeout=6000)

    def test_tree_refreshes_after_change(self) -> None:
        self.open(); self.enter()
        self.page.locator(".rw-tree-item", has_text="Shelf").click(); self.wait_title("Shelf")
        self.page.locator(".rw-tree-item", has_text="Deep").click(); self.wait_title("Deep")
        self.page.locator(".rw-tree-item", has_text="kept.md").click(button="right")
        self.page.locator("#ctx button", has_text="Trash").click()
        self.page.click("#tfctrashok")
        self.page.wait_for_function("document.querySelector('#status').textContent === 'Moved to trash'")
        self.page.wait_for_function("!document.querySelector('.rw-tree-item[data-name=\"kept.md\"]') && !!document.querySelector('.rw-tree-item[data-name=\"Deep\"]')")

    def test_open_in_rosedoc_on_desk(self) -> None:
        self.ctx.add_init_script("window.__DESK_EMBED = {desk: location.origin}; window.pywebview = {api: {open_rom: (s, p) => { window.__opened = [s, p]; }}};")
        self.open(); self.enter()
        self.page.locator(".rw-folder-row", has_text="letter.rosedoc").click()
        self.page.click(".rw-act-rose")
        opened = self.page.evaluate("window.__opened")
        self.assertEqual(opened[0], "cc.rdm")
        self.assertTrue(opened[1].endswith("letter.rosedoc"))

    def test_tooltip_delay_and_wrap(self) -> None:
        self.open(); self.enter(); self.open_doc("notes.md", "Notes")
        self.page.mouse.move(700, 650)
        self.page.hover(".rw-act-pop")
        self.page.wait_for_timeout(100)
        self.assertEqual(self.page.locator(".rw-tip.is-on").count(), 0)
        self.page.wait_for_selector(".rw-tip.is-on")
        self.page.evaluate("""() => { const b = document.querySelector('.rw-act-pop'); b.dataset.rwTip = '/x'.repeat(200); RWUI.showTip(b); }""")
        w = self.page.evaluate("() => { const t = document.querySelector('.rw-tip'); return [t.scrollWidth <= t.clientWidth + 1, t.offsetHeight]; }")
        self.assertTrue(w[0]); self.assertGreater(w[1], 40)
        self.assertEqual(self.page.locator("[title]").count(), 0)

    def test_shortcuts(self) -> None:
        self.open(); self.enter()
        self.page.keyboard.press("n"); self.page.wait_for_selector(".rw-menu-item")
        self.page.keyboard.press("Escape")
        self.open_doc("notes.md", "Notes")
        self.page.keyboard.press("e"); self.page.wait_for_selector("textarea.editor")
        self.page.keyboard.press("Escape"); self.page.keyboard.press("Escape")
        self.page.wait_for_selector(".rw-act-edit")
        self.page.keyboard.press("?"); self.page.wait_for_selector(".rw-keys")
        self.page.keyboard.press("Escape")
        self.page.keyboard.press("Control+b"); self.page.wait_for_selector(".rw-rail.is-strip")
        self.page.keyboard.press("Control+k")
        self.assertTrue(self.page.evaluate("document.activeElement.matches('.rw-rail-search input')"))

    def test_pop_window_toast(self) -> None:
        self.open("/pop.html?c=aaaa0001&p=notes.md")
        self.page.wait_for_selector("#mode:not([hidden])")
        self.page.keyboard.press("e")
        self.page.wait_for_selector("#save:not([hidden])")
        self.page.keyboard.press("Control+s")
        self.page.wait_for_function("document.querySelector('#status').textContent === 'Saved'")
        self.page.wait_for_function("document.querySelector('#status').textContent === ''", timeout=6000)
        self.assertEqual(self.page.locator("[title]").count(), 0)


if __name__ == "__main__":
    unittest.main()
