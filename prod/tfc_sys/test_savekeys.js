"use strict";
/* Source checks for Ctrl+Enter save in THE FILE CABINET (TFC_SAVEKEYS 20261122). */
const fs = require("fs");
const path = require("path");
const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
const pop = fs.readFileSync(path.join(__dirname, "pop.js"), "utf8");
let fails = 0;
function ok(cond, msg) { if (cond) console.log("ok " + msg); else { fails++; console.error("FAIL " + msg); } }

ok(app.includes('e.key === "Enter"') && app.includes("saveMd();"), "cabinet markdown Ctrl+Enter calls saveMd");
ok(app.indexOf('if ((e.ctrlKey || e.metaKey) && e.key === "Enter")') > app.indexOf('e.key === "s" || e.key === "S"'), "Ctrl+Enter is a sibling of Ctrl+S, not folded into folder-open Enter");
ok(pop.includes('e.key === "s" || e.key === "S" || e.key === "Enter"') && pop.includes("save();"), "pop-out editor Ctrl+Enter saves");

if (fails) { console.error(fails + " failed"); process.exit(1); }
console.log("all ok");
