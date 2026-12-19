/* ROSEIMG1 4b: the plate (plate.js) on a tiny fake DOM. Run: node test_plate.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

/* ---- a minimal DOM: just what plate.js touches ---- */
class Node {
  constructor(tag) { this.tag = (tag || "").toUpperCase(); this.children = []; this.parent = null; this.cls = ""; this._text = ""; this.attrs = {}; this.on = {}; this.value = ""; this.complete = true; this.naturalWidth = 1; }
  get className() { return this.cls; } set className(v) { this.cls = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get firstChild() { return this.children[0] || null; }
  get isConnected() { return true; }
  get title() { return this.attrs.title || ""; } set title(v) { this.attrs.title = v; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parent = null; return c; }
  replaceChild(n, o) { this.children = this.children.map((x) => (x === o ? n : x)); n.parent = this; return o; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] == null ? null : this.attrs[k]; }
  addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }
  fire(t, ev) { (this.on[t] || []).forEach((f) => f(Object.assign({ key: "", preventDefault() {}, stopPropagation() {} }, ev || {}))); }
  focus() {} setSelectionRange() {}
  has(c) { return this.cls.split(/\s+/).includes(c); }
  all(out) { out = out || []; this.children.forEach((c) => { out.push(c); c.all(out); }); return out; }
  match(sel) {
    return sel.split(/(?=[.\[])/).every((p) => (p[0] === "." ? this.has(p.slice(1)) : p[0] === "[" ? Object.prototype.hasOwnProperty.call(this.attrs, p.slice(1, -1).split("=")[0]) : this.tag === p.toUpperCase()));
  }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+/);
    return this.all().filter((n) => {
      if (!n.match(parts[parts.length - 1])) return false;
      let up = n.parent, i = parts.length - 2;
      while (i >= 0 && up) { if (up.match(parts[i])) i--; up = up.parent; }
      return i < 0;
    });
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const document = { createElement: (t) => new Node(t), createTextNode: (t) => { const n = new Node("#text"); n._text = t; return n; } };
const timers = [];
const sandbox = { document, setTimeout: (f) => { timers.push(f); }, Date, module: { exports: {} } };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, "plate.js"), "utf8"), sandbox);
const Plate = sandbox.TFCPlate;
const pure = Plate._pure;
const text = (n) => n.textContent;
const byClass = (root, c) => root.all().filter((n) => n.has(c));

/* ---- pure formatters ---- */
assert.strictEqual(pure.kb(0), "0 B");
assert.strictEqual(pure.kb(41000), "40 KB");
assert.strictEqual(pure.kb(1572864), "1.5 MB");
assert.strictEqual(pure.factsLine({ format: "PNG", width: 960, height: 540, bytes: 41000 }, "ink"), "PNG \u00b7 960 \u00d7 540 \u00b7 40 KB \u00b7 line art, takes the skin ink");
assert.strictEqual(pure.factsLine({ format: "SVG", bytes: 900 }, "asis"), "SVG \u00b7 900 B \u00b7 shown as drawn");
assert.strictEqual(pure.factsLine({}, ""), "");
assert.strictEqual(pure.valueText({ type: "bool", value: true }), "yes");
assert.strictEqual(pure.valueText({ type: "bool", value: false }), "no");
assert.strictEqual(pure.valueText({ type: "input", value: "ink" }), "ink");
assert.strictEqual(pure.valueText({ type: "input", value: null }), "");
assert.ok(/^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/.test(pure.when(1795600000, "day")));
assert.strictEqual(pure.when(0, "day"), "");
assert.strictEqual(pure.when(1795600000, "year"), "2026");
console.log("ok formatters");

/* ---- the plate on a fake host ---- */
let writable = true, calls = [], said = [], opened = [], faces = [];
let payload = null;
const reply = (v) => Promise.resolve(v);
const host = {
  cid: () => "c1",
  writable: () => writable,
  api: (url, opt) => {
    calls.push({ url, opt });
    if (url.indexOf("/api/pictures/plate") === 0) return reply(payload);
    if (url.indexOf("/api/pictures/face") === 0) return reply(host.faceReply);
    return reply({ ok: false });
  },
  say: (m, bad) => said.push([m, !!bad]),
  openCab: (h, f) => opened.push(["cab", h, f]),
  openStill: (c, p) => opened.push(["still", c, p]),
  openCard: (c, d) => opened.push(["card", c, d]),
  updateFace: (f) => faces.push(f)
};
Plate.setHost(host);
const file = { rel: "leaf.roseimg", name: "leaf.roseimg", raw: "/api/raw?x", path: "C:\\x", still: { crate: "crate.AAAAAAAAAAAAAAAA", title: "Leaf", caption: "", picture: "leaf.png", word: "roseimg" } };
const flush = () => new Promise((r) => setImmediate(r));
function mount() { const stage = new Node("div"); assert.strictEqual(Plate.fill(stage, file), true); return stage; }

(async () => {
  // fresh: nothing but crate, title, caption prompt, + tag, footer; no house, no relation
  payload = { ok: true, rel: file.rel, crate: "crate.AAAAAAAAAAAAAAAA", title: "Leaf", caption: "", sig: "s1", word: "roseimg", tags: [], houses: { io: [], ab: [], dx: [], cu: [] }, stamps: [], created: 0, relations: [], notes: 0, facts: { format: "PNG", width: 1, height: 1, bytes: 70 }, used_on: null };
  let stage = mount();
  assert.ok(text(stage).indexOf("crate.AAAAAAAAAAAAAAAA \u00b7 roseimg") >= 0, "crate and word");
  assert.strictEqual(text(byClass(stage, "plate-title")[0]), "Leaf");
  assert.ok(byClass(stage, "plate-edit").length === 2 && byClass(stage, "plate-edit")[1].has("is-empty"), "caption prompt");
  await flush();
  assert.strictEqual(byClass(stage, "plate-group").length, 0, "empty houses stay hidden");
  assert.ok(byClass(stage, "plate-hush").length === 1, "fresh note");
  assert.ok(byClass(stage, "plate-tag-add").length === 1, "+ tag");
  assert.strictEqual(text(byClass(stage, "plate-facts")[0]), "PNG \u00b7 1 \u00d7 1 \u00b7 70 B", "no ink verdict yet says nothing");
  const img = stage.querySelector(".still-mat img");
  const verdict = (v) => { if (v) img.setAttribute("data-pic-ink", v); else delete img.attrs["data-pic-ink"]; timers.slice().forEach((f) => f()); return text(byClass(stage, "plate-facts")[0]); };
  assert.ok(verdict("mask").endsWith("line art, takes the skin ink"), "mask");
  assert.ok(verdict("svg").endsWith("line art, takes the skin ink"), "svg");
  assert.ok(verdict("no").endsWith("shown as drawn"), "no");
  assert.ok(!/ink|drawn/.test(verdict("pending")), "undecided says nothing");
  console.log("ok fresh picture shows just the face");

  // full: only houses with content, relations as titled chips, used on, footer
  Plate.invalidate();
  payload = Object.assign({}, payload, { caption: "The field lines.", tags: ["magnetism", "diagram"], created: 1795600000, notes: 2,
    houses: { io: [{ label: "medium", value: "ink on paper", type: "input" }, { label: "scanned", value: true, type: "bool" }], ab: [{ label: "looks like", value: "the firmament folding", type: "input" }], dx: [], cu: [] },
    relations: [{ rel: "depicts", to: "crate.C", title: "Field notes", kind: "card", open: null, where: "Notes" }, { rel: "pairs with", to: "crate.D", title: "Other", kind: "picture", open: { c: "c1", p: "other.roseimg" } }],
    stamps: [{ title: "drawn", at: 1795600000, grain: "month" }], dbx_url: "http://127.0.0.1:43186",
    used_on: { n: 6, cards: ["a", "b", "c", "d", "e", "f"].map((x) => ({ crate: "crate." + x, title: "Card " + x, path: "p/" + x })) } });
  stage = mount();
  await flush();
  const groups = byClass(stage, "plate-group").map((g) => g.getAttribute("data-house"));
  assert.deepStrictEqual(groups, ["io", "ab", "cu", "tps"], "houses with content, in order; dx hidden");
  assert.strictEqual(byClass(stage, "plate-tag").length, 2);
  assert.ok(byClass(stage, "is-ab").length === 1, "AB row is italic-marked");
  const rows = byClass(stage, "plate-row").map(text);
  assert.ok(rows.includes("scannedyes") && rows.includes("mediumink on paper"));
  const chips = byClass(stage, "plate-chip");
  assert.deepStrictEqual(chips.map(text), ["Field notes", "Other"], "titles not ids");
  assert.ok(chips[0].has("is-card") && chips[0].tag === "BUTTON" && chips[1].has("is-picture") && chips[1].tag === "BUTTON");
  chips[0].fire("click");
  assert.deepStrictEqual(opened.pop(), ["card", "crate.C", "http://127.0.0.1:43186"], "a card relation opens that card in DATBOX");
  chips[1].fire("click");
  assert.deepStrictEqual(opened.pop(), ["still", "c1", "other.roseimg"], "a picture relation opens that picture");
  const used = byClass(stage, "plate-used")[0];
  const titles = byClass(stage, "plate-card-title");
  assert.ok(titles.length === 4 && titles.every((n) => n.tag === "BUTTON"), "used-on titles are doors");
  titles[1].fire("click");
  assert.deepStrictEqual(opened.pop(), ["card", "crate.b", "http://127.0.0.1:43186"], "a used-on title opens that card in DATBOX");
  assert.ok(text(used).indexOf("6 cards") >= 0 && text(used).indexOf("+2 more") >= 0 && text(used).indexOf("Card d") >= 0 && text(used).indexOf("Card e") < 0, "used on lists four then more");
  assert.ok(text(byClass(stage, "plate-stamp")[0]).indexOf("2 notes") >= 0 && /created /.test(text(byClass(stage, "plate-stamp")[0])));
  byClass(stage, "plate-go")[0].fire("click");
  assert.deepStrictEqual(opened.pop(), ["cab", "io", ""], "Edit in Cabinets opens the first house with content");
  byClass(stage, "plate-row").find((r) => text(r).indexOf("looks like") === 0).fire("click");
  assert.deepStrictEqual(opened.pop(), ["cab", "ab", ""], "a fact opens its house");
  byClass(stage, "plate-tag-add")[0].fire("click");
  assert.deepStrictEqual(opened.pop(), ["cab", "cu", "loom"], "+ tag opens the word form");
  console.log("ok houses, relations, used on and doors");

  // used on hidden when DATBOX is down or the picture is on no card
  for (const u of [null, { n: 0, cards: [] }]) {
    Plate.invalidate(); payload = Object.assign({}, payload, { used_on: u }); stage = mount(); await flush();
    assert.strictEqual(byClass(stage, "plate-used").length, 0, "no used-on line");
    assert.ok(byClass(stage, "plate-group").some((g) => g.getAttribute("data-house") === "cu"), "relations still show");
  }
  console.log("ok used on fails soft");

  // title edit: Enter saves with the sig; Escape cancels; empty title cancels; unchanged sends nothing
  Plate.invalidate(); payload = Object.assign({}, payload, { sig: "s9" }); stage = mount(); await flush();
  calls.length = 0;
  host.faceReply = { ok: true, changed: true, face: { title: "Leaf, wet", caption: "The field lines." }, sig: "s10" };
  byClass(stage, "plate-edit")[0].fire("click");
  let input = byClass(stage, "plate-input")[0];
  assert.ok(input && input.tag === "INPUT" && input.value === "Leaf", "title opens as a field with its text");
  input.value = "  Leaf,   wet "; input.fire("input"); input.fire("keydown", { key: "Enter" });
  const put = calls.find((c) => c.url.indexOf("/api/pictures/face") === 0);
  assert.ok(put && put.opt.method === "PUT" && /c=c1&p=leaf\.roseimg/.test(put.url));
  assert.deepStrictEqual(JSON.parse(put.opt.body), { sig: "s9", title: "Leaf, wet" });
  await flush();
  assert.strictEqual(text(byClass(stage, "plate-title")[0]), "Leaf, wet", "label shows the saved title");
  assert.deepStrictEqual(faces.pop(), { title: "Leaf, wet", caption: "The field lines." }, "the app is told");
  assert.deepStrictEqual(said.pop(), ["filed", false]);

  calls.length = 0;
  byClass(stage, "plate-edit")[0].fire("click"); input = byClass(stage, "plate-input")[0];
  input.value = "something else"; input.fire("input"); input.fire("keydown", { key: "Escape" });
  assert.strictEqual(calls.length, 0, "Escape sends nothing");
  assert.strictEqual(text(byClass(stage, "plate-title")[0]), "Leaf, wet");
  byClass(stage, "plate-edit")[0].fire("click"); input = byClass(stage, "plate-input")[0];
  input.value = "   "; input.fire("input"); input.fire("keydown", { key: "Enter" });
  assert.strictEqual(calls.length, 0, "an empty title is dropped, not sent");
  byClass(stage, "plate-edit")[0].fire("click"); input = byClass(stage, "plate-input")[0];
  input.fire("keydown", { key: "Enter" });
  assert.strictEqual(calls.length, 0, "an unchanged title sends nothing");
  console.log("ok title edit");

  // caption edit and a stale refusal reloads
  byClass(stage, "plate-edit")[1].fire("click");
  input = byClass(stage, "plate-input")[0];
  assert.ok(input.tag === "TEXTAREA" && input.maxLength === 280);
  host.faceReply = { ok: false, stale: true, error: "changed since you opened it" };
  calls.length = 0;
  input.value = "New words"; input.fire("input"); input.fire("blur");
  await flush(); await flush();
  assert.deepStrictEqual(said.pop(), ["changed since you opened it", true]);
  assert.ok(calls.some((c) => c.url.indexOf("/api/pictures/plate") === 0), "a stale save re-reads the picture");
  console.log("ok caption edit and stale");

  // a host that cannot jump leaves plain text (nothing that looks like a door and is not)
  Plate.setHost(Object.assign({}, host, { openCard: undefined })); Plate.invalidate(); stage = mount(); await flush();
  assert.ok(byClass(stage, "plate-chip")[0].tag === "SPAN" && byClass(stage, "plate-card-title").every((n) => n.tag === "SPAN"), "no jump, no door");
  Plate.setHost(host);
  console.log("ok card jumps");

  // read-only: no edit buttons, no + tag, an empty caption leaves no prompt
  writable = false; Plate.invalidate(); payload = Object.assign({}, payload, { caption: "" }); stage = mount(); await flush();
  assert.strictEqual(byClass(stage, "plate-edit").filter((n) => n.tag === "BUTTON").length, 0, "no edit buttons");
  assert.strictEqual(byClass(stage, "plate-tag-add").length, 0);
  assert.strictEqual(byClass(stage, "plate-gap").length, 1, "no caption prompt");
  console.log("ok read-only");

  // without a host the stage falls back (fill answers false so the app draws the old figure)
  Plate.setHost(null);
  assert.strictEqual(Plate.fill(new Node("div"), file), false);
  console.log("plate tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
