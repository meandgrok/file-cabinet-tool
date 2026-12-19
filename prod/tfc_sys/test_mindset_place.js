/* TFC_MINDSET 20261120: static checks that TFC keeps a last place per Surface mindset. */
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const here = __dirname;
const tfc = fs.existsSync(path.join(here, "app.js"))
  ? here
  : path.join(here, "..", "prod", "tfc_sys");

const app = fs.readFileSync(path.join(tfc, "app.js"), "utf8");
const html = fs.readFileSync(path.join(tfc, "index.html"), "utf8");

assert.ok(app.indexOf("TFC_MINDSET 20261120") >= 0, "client marker");
assert.ok(app.indexOf("function placeStorageKey") >= 0, "per-mindset storage key");
assert.ok(app.indexOf("PLACE_KEY + \".\" + mindset") >= 0, "keys by mindset id");
assert.ok(app.indexOf("function waitMindset") >= 0, "waits for mindset");
assert.ok(app.indexOf("function onDeskMindset") >= 0, "switch handler");
assert.ok(app.indexOf("function bootPlace") >= 0, "boot uses mindset place");
assert.ok(app.indexOf("desk-mindset") >= 0, "listens for desk-mindset");
assert.ok(app.indexOf('d.t === "mindset"') >= 0, "listens for mindset post");
assert.ok(app.indexOf("writePlace()") >= 0, "saves place");
assert.ok(app.indexOf("if (mindset && id !== mindset) writePlace();") >= 0, "saves old mindset before switch");
assert.ok(html.indexOf("app.js?v=20261122-savekeys") >= 0, "TFC cache bust");
console.log("test_mindset_place.js ok");
