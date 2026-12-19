// TFC markdown preview tests: node --test tests/test_tfc_md.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const M = require(path.join(__dirname, "..", "md.js"));

test("FINDMD defaults still wrap and use fnd wiki class", () => {
  const h = M.render("[[Note]]").html;
  assert.ok(h.includes('class="fnd-md"'));
  assert.ok(h.includes("fnd-md-wiki"));
  assert.ok(h.includes('data-run="Note"'));
});

test("TFCMd uses tfc wiki class, no wrapper, title heading, front matter", () => {
  const r = M.TFCMd.render(null, "---\ntitle: \"Hello\"\ntags: a\n---\n\nSee [[KEYS|the keys]].\n");
  assert.ok(r.html.includes('class="doc-title"') && r.html.includes("Hello"));
  assert.ok(r.html.includes("front matter") && r.html.includes("<details"));
  assert.ok(r.html.includes('class="tfc-wiki"') && r.html.includes('data-wiki="KEYS"'));
  assert.ok(!r.html.includes('class="fnd-md"') && !r.html.includes("fnd-md-wiki"));
  assert.equal(r.html.match(/<h1/g).length, 1);
});

test("TFCMd empty file hint", () => {
  const r = M.TFCMd.render(null, "  \n  ");
  assert.ok(r.html.includes("This file is empty."));
});

test("GFM tables with alignment and inline cells", () => {
  const h = M.TFCMd.render(null, "| L | C | R |\n|:--|:--:|--:|\n| *a* | **b** | `c` |").html;
  assert.ok(h.includes("<table") && h.includes("<th") && h.includes("<td"));
  assert.ok(h.includes('class="t-l"') && h.includes('class="t-c"') && h.includes('class="t-r"'));
  assert.ok(h.includes("<em") && h.includes("<strong") && h.includes("<code"));
  assert.ok(h.includes("tfc-md-tablewrap"));
});

test("nested lists, task lists, strike, images, blockquotes", () => {
  const h = M.TFCMd.render(null, "- one\n  - two\n- [ ] open\n- [x] done\n\n~~gone~~\n\n![alt](pic.png)\n\n> q\n>\n> - inside", {
    asset: (p) => "api/raw?p=" + encodeURIComponent(p)
  }).html;
  assert.ok(h.includes('class="d1"'));
  assert.ok(h.includes("tfc-md-task"));
  assert.ok(h.includes("\u2610") && h.includes("\u2611"));
  assert.ok(h.includes("<del"));
  assert.ok(h.includes('src="api/raw?p=pic.png"'));
  assert.ok(h.includes("<blockquote") && h.includes("<ul"));
});

test("footnotes get numbers and a list", () => {
  const h = M.TFCMd.render(null, "See this[^note] and that[^2].\n\n[^note]: Hello *there*.\n[^2]: Second.\n").html;
  assert.ok(h.includes('href="#fn-note"') && h.includes('id="fn-note"'));
  assert.ok(h.includes('href="#fn-2"'));
  assert.ok(h.includes("tfc-md-footnotes") && h.includes("<sup"));
  assert.ok(h.includes("<em") && h.includes("there"));
  assert.ok(h.includes(">1</a></sup>") && h.includes(">2</a></sup>"));
});

test("no raw HTML and only safe hrefs under TFCMd", () => {
  const h = M.TFCMd.render(null, '<script>alert(1)</script>\n\n[a](javascript:alert(1)) [ok](https://x.y/p)\n').html;
  assert.ok(h.includes("&lt;script&gt;"));
  assert.ok(!/href="javascript/i.test(h));
  assert.ok(h.includes('href="https://x.y/p"'));
});

test("assetFor joins relative to the open file and rejects escapes", () => {
  const a = M.TFCMd.assetFor("abc", "folder/note.md", false);
  assert.equal(a("pic.png"), "/api/raw?c=abc&p=folder%2Fpic.png");
  assert.equal(a("../x.png"), "/api/raw?c=abc&p=x.png");
  assert.equal(a("../../secret.png"), null);
  const rose = M.TFCMd.assetFor("abc", "docs/page.rosedoc", true);
  assert.equal(rose("img/a.png"), "/api/raw?c=abc&p=docs%2Fpage.rosedoc%2Fimg%2Fa.png");
});

test("underscore emphasis does not hit snake_case", () => {
  const h = M.TFCMd.render(null, "snake_case_name and _yes_").html;
  assert.ok(!h.includes("snake</em>") && h.includes("<em"));
});

test("lookbehind is not used in the renderer source", () => {
  const fs = require("fs");
  const src = fs.readFileSync(path.join(__dirname, "..", "md.js"), "utf8");
  assert.ok(!src.includes("(?<=") && !src.includes("(?<!"));
});
