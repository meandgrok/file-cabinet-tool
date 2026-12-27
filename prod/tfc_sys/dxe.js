/* THE FILE CABINET · cc.tfc · DXE_VIEW 20261022: read-only .dxe envelope view */
(function () {
  "use strict";

  var HEB = { aleph: "\u05D0", bet: "\u05D1", gimel: "\u05D2", dalet: "\u05D3", he: "\u05D4", vav: "\u05D5", zayin: "\u05D6", het: "\u05D7", tet: "\u05D8", yod: "\u05D9" };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function when(tps) {
    var t = parseInt(tps, 10);
    if (!t) return "";
    try {
      return new Date(t * 1000).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    } catch (e) { return String(tps); }
  }

  function short(k) { return String(k || "").replace(/^(ed25519:)(.{10}).*$/, "$1$2\u2026"); }

  function badge(edit) {
    var st = (edit && edit.state) || "unspecified";
    var b = el("span", "dxe-badge " + st);
    var label = { open: "open", maker: "maker only", locked: "locked", unspecified: "open (unspecified)" }[st] || st;
    b.textContent = "\uD83D\uDCBE " + label + (edit && edit.locked === "final" ? " \u00B7 final" : "");
    var tip = "can_edit: " + (edit && edit.raw != null ? edit.raw : "(not set)");
    if (edit && edit.keys && edit.keys.length) tip += "\nwriters: " + edit.keys.join(", ");
    if (edit && edit.locked_by) tip += "\nlocked_by: " + edit.locked_by;
    b.setAttribute("data-rw-tip", tip);
    return b;
  }

  function tree(lines) {
    var letters = [], by = {};
    lines.forEach(function (l) {
      if (!by[l.letter]) { by[l.letter] = []; letters.push(l.letter); }
      by[l.letter].push(l);
    });
    var out = [];
    letters.forEach(function (L) {
      var row = by[L];
      var head = (HEB[L] || "?") + " " + L;
      var first = row[0] || {};
      var from = first.relation && first.relation.indexOf("fork of ") === 0 ? "  \u2190 forked from " + first.parent_version : "";
      var makers = [];
      row.forEach(function (l) { if (l.maker && makers.indexOf(l.maker) < 0) makers.push(l.maker); });
      out.push(head + from + (makers.length ? "  (" + makers.join(", ") + ")" : ""));
      out.push("  " + row.map(function (l) { return l.version + (l.status === "OK" ? "" : l.status === "BROKEN" ? " \u2717" : " ?"); }).join(" \u2192 "));
    });
    return out.join("\n");
  }

  function line(l) {
    var box = el("div", "dxe-line");
    var top = el("div", "top");
    top.appendChild(el("span", "ver", (HEB[l.letter] || "") + " v." + l.version));
    if (l.words) top.appendChild(el("span", "words", l.words));
    top.appendChild(el("span", "dxe-st " + l.status, l.status === "OK" ? "\u2713 OK" : l.status === "BROKEN" ? "\u2717 BROKEN" : l.status === "DRAFT" ? "draft" : "? untrusted"));
    box.appendChild(top);
    var sub = [];
    if (l.maker) sub.push("by " + l.maker);
    if (l.relation) sub.push(l.relation === "genesis" ? "genesis" : l.relation);
    if (l.tps) sub.push(when(l.tps));
    if (sub.length) box.appendChild(el("div", "sub", sub.join(" \u00B7 ")));
    if (l.note) box.appendChild(el("div", "", l.note));
    if (l.problems && l.problems.length) box.appendChild(el("div", "why", l.problems.join("; ")));
    if (l.dx_name) { var d = el("div", "sub", l.dx_name); d.setAttribute("data-rw-tip", l.line_hash || ""); box.appendChild(d); }
    return box;
  }

  // DXEFRIENDLY 20261022: structurally rejected packed .dxe -> friendly line, reason, zip directory (text only).
  function rejected(d) {
    var box = el("div", "dxe-rejected");
    box.appendChild(el("div", "dxe-result bad", "\u2717 " + (d.friendly || "This .dxe can't be trusted.")));
    var why = el("div", "sub", d.error || ""); why.style.fontSize = "0.8em"; why.style.opacity = "0.75"; box.appendChild(why);
    if (d.entries && d.entries.length) {
      box.appendChild(el("div", "sub", "What the zip says is inside (from its directory only; nothing was opened):"));
      var ul = el("ul", "dxe-zipdir"); ul.style.fontFamily = "var(--dxe-font-mono)"; ul.style.fontSize = "0.85em";
      var RED = "var(--dxe-bad)"; // skinroles: was #d33, now the rom token
      d.entries.forEach(function (e) {
        var li = el("li", e.belongs === false ? "dxe-foreign" : null, String(e.name) + "  \u2014  " + Number(e.size) + " bytes" + (e.stored ? "" : "  (compressed)"));
        if (e.belongs === false) { li.style.color = RED; li.appendChild(el("span", null, "  \u2190 " + (e.why || "doesn't belong in a .dxe"))); }
        ul.appendChild(li);
      });
      (d.missing || []).forEach(function (m) {
        var li = el("li", "dxe-missing", String(m) + "  \u2014  missing"); li.style.color = RED; ul.appendChild(li);
      });
      box.appendChild(ul);
      if (d.order_ok === false) { var on = el("div", "sub dxe-order", "\u26a0 " + (d.order_note || "entries are out of order")); on.style.color = RED; box.appendChild(on); }
    } else {
      box.appendChild(el("div", "sub", d.entries_note || "no entry list available"));
    }
    return box;
  }

  function fill(stage, d) {
    while (stage.firstChild) stage.removeChild(stage.firstChild);
    if (!d) { stage.appendChild(el("p", "hint", "Opening envelope\u2026")); return; }
    if (!d.ok && d.rejected) { stage.appendChild(rejected(d)); return; }
    if (!d.ok) { stage.appendChild(el("p", d.packed ? "dxe-result bad" : "hint", (d.packed ? "\u2717 " : "") + (d.error || "could not open that .dxe"))); return; }
    stage.className = "stage dxe";
    var text = el("div", "dxe-text");
    if (window.TFCMd && window.TFCMd.render) window.TFCMd.render(text, d.text || "");
    else text.appendChild(el("pre", "text", d.text || ""));
    var side = el("div", "dxe-side");
    var res = el("div", "dxe-result " + (d.intact ? "ok" : "bad"), (d.intact ? "\u2713 " : "\u2717 ") + d.result + (d.packed ? " (packed .dxe, read-only)" : ""));
    res.setAttribute("data-rw-tip", "checked with " + (d.engine || ""));
    side.appendChild(res);
    if (d.text_matches_newest === false) side.appendChild(el("div", "why dxe-line", "text.mat does not match the newest version"));
    (d.warnings || []).forEach(function (w) { side.appendChild(el("div", "dxe-warn", w)); });

    side.appendChild(el("h4", "", "Write tab"));
    var tab = el("div", "");
    tab.appendChild(badge(d.edit));
    if (d.edit && d.edit.keys && d.edit.keys.length) {
      var names = {};
      Object.keys(d.keyring || {}).forEach(function (n) { names[d.keyring[n]] = n; });
      tab.appendChild(el("div", "sub", "writers: " + d.edit.keys.map(function (k) { return (names[k] ? names[k] + " " : "") + short(k); }).join(", ")));
    }
    side.appendChild(tab);

    side.appendChild(el("h4", "", "Forks"));
    side.appendChild(el("pre", "dxe-tree", tree(d.lines || [])));

    side.appendChild(el("h4", "", "History"));
    (d.lines || []).slice().reverse().forEach(function (l) { side.appendChild(line(l)); });
    if (d.drafts && d.drafts.length) {
      side.appendChild(el("h4", "", "Drafts"));
      d.drafts.forEach(function (x) {
        side.appendChild(line({ version: x.version || x.file, letter: "", status: "DRAFT", maker: x.maker, note: x.note, tps: x.tps,
          relation: x.why || "draft, not part of lineage" }));
      });
    }
    if (d.genesis) side.appendChild(el("div", "sub", "genesis: " + d.genesis));
    stage.appendChild(text);
    stage.appendChild(side);
  }

  window.TFCDxe = { fill: fill, badge: badge };
})();
