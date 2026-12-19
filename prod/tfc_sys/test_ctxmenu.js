"use strict";
var assert = require("assert");
var ctx = require("./ctxmenu.js");

assert.strictEqual(ctx.ico("rename").indexOf('viewBox="0 0 24 24"') >= 0, true);
assert.strictEqual(ctx.ico("rename").indexOf('stroke="currentColor"') >= 0, true);
assert.strictEqual(ctx.ico("rename").indexOf('stroke-width="1.75"') >= 0, true);

var file = ctx.items("file").map(function (r) { return r[0]; });
assert.deepStrictEqual(file, ["rename", "move", "trash"]);

var folder = ctx.items("folder").map(function (r) { return r[0]; });
assert.deepStrictEqual(folder, ["new-file", "new-folder", "rename", "move", "trash"]);

var blank = ctx.items("blank").map(function (r) { return r[0]; });
assert.deepStrictEqual(blank, ["new-file", "new-folder"]);

assert.strictEqual(ctx.items("folder").filter(function (r) { return r[0] === "trash"; })[0][1], "Trash");
assert.strictEqual(ctx.skipFolder("_trash"), true);
assert.strictEqual(ctx.skipFolder("_notes"), true);
assert.strictEqual(ctx.skipFolder(".git"), true);
assert.strictEqual(ctx.skipFolder("inbox"), false);
assert.strictEqual(ctx.HOLD_MS, 550);

// Guard against lookbehind in this helper (older Safari).
var src = require("fs").readFileSync(require("path").join(__dirname, "ctxmenu.js"), "utf8");
assert.strictEqual(/\(\?<=/.test(src) || /\(\?<!/.test(src), false);

console.log("test_ctxmenu.js ok");
