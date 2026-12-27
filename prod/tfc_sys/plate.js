/* THE FILE CABINET · cc.tfc · ROSEIMG1 4b: the plate.
   A packed picture on the stage: the picture on its mat, and beside it a small museum label (not a form).
   Crate, title, caption, tags, then only the houses that hold something, relations as titled chips,
   "used on", and one door to the Cabinets panel. Title and caption edit in place through the face door
   (PUT api/pictures/face); everything else is edited in the Cabinets panel, which already guards stale saves.
   Colours all come from the TFC tokens (--tfc-*, --dex-role-*) in app.css, so every skin follows. */
(function (root) {
  "use strict";

  var HOUSES = [
    ["io", "IO", "facts"],
    ["ab", "AB", "suspicions"],
    ["dx", "DX", "rules"],
    ["cu", "CU", "relations"]
  ];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var FRESH_MS = 2000;

  var host = null;       // set by app.js: { cid, writable, api, say, openCab, openStill, openCard, updateFace, cabOpen }
  var cache = {};        // "cid|rel" -> { data, at, stale }
  var edit = null;       // { key, field, draft } while a title or caption is open
  var inflight = {};     // "cid|rel" -> true while a read is running

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null && text !== "") n.textContent = text;
    return n;
  }

  function keyOf(file) { return host ? host.cid() + "|" + (file.rel || "") : ""; }

  /* ---- small formatters (pure; tests load them) ---- */

  function when(at, grain) {
    var n = Number(at);
    if (!n) return "";
    var d = new Date(n * 1000);
    var y = d.getFullYear(), now = new Date().getFullYear();
    var day = MONTHS[d.getMonth()] + " " + d.getDate();
    if (grain === "year") return String(y);
    if (grain === "month") return MONTHS[d.getMonth()] + (y !== now ? " " + y : "");
    return day + (y !== now ? ", " + y : "");
  }

  function kb(n) {
    n = Number(n) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + " MB";
    if (n >= 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
    return n + " B";
  }

  function factsLine(f, ink) {
    f = f || {};
    var bits = [];
    if (f.format) bits.push(f.format);
    if (f.width && f.height) bits.push(f.width + " \u00d7 " + f.height);
    if (f.bytes) bits.push(kb(f.bytes));
    if (ink === "ink") bits.push("line art, takes the skin ink");
    else if (ink === "asis") bits.push("shown as drawn");
    return bits.join(" \u00b7 ");
  }

  function valueText(row) {
    var v = row.value;
    if (row.type === "bool") return v === true || v === "true" || v === "yes" || v === 1 ? "yes" : "no";
    if (row.type === "time" && /^\d{9,11}$/.test(String(v))) return when(Number(v), "day");
    return v == null ? "" : String(v);
  }

  /* pic-ink marks the picture it handled: "mask" and "svg" took the skin ink, "no" was left as drawn.
     Anything else (not yet decided) says nothing rather than guessing. */
  function inkMode(node) {
    var m = node && node.querySelector ? node.querySelector(".still-mat [data-pic-ink]") : null;
    var v = m ? m.getAttribute("data-pic-ink") : "";
    return v === "mask" || v === "svg" ? "ink" : v === "no" ? "asis" : "";
  }

  /* ---- the picture side (built once per fill; never rebuilt by a data refresh) ---- */

  function figure(file) {
    var s = file.still || {};
    var fig = el("figure", "plate-fig");
    var mat = el("div", "still-mat");
    var img = document.createElement("img");
    img.alt = s.caption || s.title || file.name || "";
    img.src = file.raw;
    img.draggable = false;
    img.setAttribute("data-hand", "image");
    img.setAttribute("data-hand-name", s.picture || file.name || "image");
    if (file.path) img.setAttribute("data-hand-path", file.path);
    mat.appendChild(img);
    fig.appendChild(mat);
    var line = el("p", "plate-facts");
    line.setAttribute("data-rw-tip", "Read from the picture file each time. Nothing here is stored.");
    fig.appendChild(line);
    return fig;
  }

  /* ---- in-place edit of title and caption ---- */

  function editable(kind, text, placeholder, file, data) {
    var can = host && host.writable();
    var box = el(kind === "title" ? "h2" : "p", "plate-" + kind);
    var on = edit && edit.key === keyOf(file) && edit.field === kind;
    if (on) {
      var input = document.createElement(kind === "title" ? "input" : "textarea");
      input.className = "plate-input";
      if (kind === "title") input.type = "text";
      else input.rows = 2;
      input.maxLength = kind === "title" ? 120 : 280;
      input.value = edit.draft;
      input.spellcheck = true;
      input.setAttribute("aria-label", kind === "title" ? "Title" : "Caption");
      var done = false;
      var finish = function (save) {
        if (done) return;
        done = true;
        var draft = input.value.replace(/\s+/g, " ").trim();
        edit = null;
        if (!save || draft === (text || "")) { repaint(file); return; }
        if (kind === "title" && !draft) { repaint(file); return; }
        commit(file, kind, draft);
      };
      input.addEventListener("input", function () { edit.draft = input.value; });
      input.addEventListener("keydown", function (e) {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false); }
      });
      input.addEventListener("blur", function () { finish(true); });
      box.appendChild(input);
      setTimeout(function () { if (input.isConnected) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); } }, 0);
      return box;
    }
    var shown = text || "";
    if (!can) {
      if (!shown) return el("span", "plate-gap");
      box.appendChild(el("span", "plate-edit is-static", shown));
      return box;
    }
    var b = el("button", "plate-edit" + (shown ? "" : " is-empty"), shown || placeholder);
    b.type = "button";
    b.setAttribute("data-rw-tip", kind === "title" ? "Click to change the title" : "Click to change the caption");
    b.addEventListener("click", function () {
      edit = { key: keyOf(file), field: kind, draft: shown };
      repaint(file);
    });
    box.appendChild(b);
    return box;
  }

  function commit(file, kind, draft) {
    var key = keyOf(file);
    var entry = cache[key];
    var sig = entry && entry.data ? entry.data.sig : "";
    var body = { sig: sig };
    body[kind] = draft;
    host.say("");
    host.api("/api/pictures/face?c=" + encodeURIComponent(host.cid()) + "&p=" + encodeURIComponent(file.rel), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (j) {
      if (!j || !j.ok) {
        host.say((j && j.error) || "could not save that", true);
        if (j && j.stale) load(file, true);
        else repaint(file);
        return;
      }
      if (entry && entry.data) {
        entry.data.title = j.face.title;
        entry.data.caption = j.face.caption;
        entry.data.sig = j.sig || entry.data.sig;
      }
      host.updateFace(j.face);
      host.say(j.changed ? "filed" : "");
      repaint(file);
    }).catch(function () { host.say("the cabinet did not answer", true); repaint(file); });
  }

  /* ---- the label side ---- */

  function houseMark(id) {
    var m = el("span", "plate-mark");
    m.setAttribute("data-house", id);
    m.setAttribute("aria-hidden", "true");
    return m;
  }

  function group(id, label, sub) {
    var g = el("section", "plate-group");
    g.setAttribute("data-house", id);
    var h = el("h3", "plate-house");
    h.appendChild(houseMark(id));
    h.appendChild(el("span", "plate-house-name", label + " \u00b7 " + sub));
    g.appendChild(h);
    return g;
  }

  function openAt(house, focus) { return function () { if (host) host.openCab(house, focus || ""); }; }

  function rowButton(label, value, house, italic) {
    var r = el("button", "plate-row" + (italic ? " is-ab" : ""));
    r.type = "button";
    r.setAttribute("data-rw-tip", "Edit in Cabinets");
    r.appendChild(el("span", "plate-lab", label));
    r.appendChild(el("span", "plate-val", value));
    r.addEventListener("click", openAt(house));
    return r;
  }

  function relationRow(rel, dbx) {
    var r = el("div", "plate-row plate-rel");
    r.appendChild(el("span", "plate-lab", rel.rel || "relates to"));
    var chip;
    if (rel.kind === "picture" && rel.open && host) {
      chip = el("button", "plate-chip is-picture", rel.title);
      chip.type = "button";
      chip.setAttribute("data-rw-tip", "Open this picture");
      chip.addEventListener("click", function () { host.openStill(rel.open.c, rel.open.p); });
    } else if (rel.kind === "card" && rel.to && host && host.openCard) {
      chip = el("button", "plate-chip is-card", rel.title);
      chip.type = "button";
      chip.setAttribute("data-rw-tip", "Open this card in DATBOX" + (rel.where ? " \u00b7 " + rel.where : ""));
      chip.addEventListener("click", function () { host.openCard(rel.to, dbx); });
    } else {
      chip = el("span", "plate-chip" + (rel.kind === "card" ? " is-card" : ""), rel.title);
      if (rel.kind === "card") chip.setAttribute("data-rw-tip", "Card" + (rel.where ? " in " + rel.where : ""));
    }
    var v = el("span", "plate-val");
    v.appendChild(chip);
    r.appendChild(v);
    return r;
  }

  function usedOn(data) {
    var u = data.used_on;
    if (!u || !u.n) return null;
    var r = el("div", "plate-row plate-used");
    r.appendChild(el("span", "plate-lab", "used on"));
    var v = el("span", "plate-val");
    v.appendChild(el("span", "plate-n", u.n + (u.n === 1 ? " card" : " cards")));
    var cards = (u.cards || []).slice(0, 4);
    if (cards.length) {
      var list = el("span", "plate-cards");
      cards.forEach(function (c, i) {
        var s;
        if (c.crate && host && host.openCard) {
          s = el("button", "plate-card-title", c.title);
          s.type = "button";
          s.setAttribute("data-rw-tip", "Open in DATBOX" + (c.path ? " \u00b7 " + c.path : ""));
          s.addEventListener("click", function () { host.openCard(c.crate, data.dbx_url); });
        } else {
          s = el("span", "plate-card-title", c.title);
          s.setAttribute("data-rw-tip", "Card" + (c.path ? " \u00b7 " + c.path : ""));
        }
        list.appendChild(s);
        if (i < cards.length - 1) list.appendChild(document.createTextNode(" \u00b7 "));
      });
      if (u.n > cards.length) list.appendChild(document.createTextNode(" \u00b7 +" + (u.n - cards.length) + " more"));
      v.appendChild(list);
    }
    r.appendChild(v);
    return r;
  }

  function label(file, data) {
    var s = file.still || {};
    var d = data || {};
    var c = el("div", "plate-card");
    var crate = el("p", "plate-crate");
    crate.textContent = (d.crate || s.crate || "no crate") + " \u00b7 " + (s.word || d.word || "still");
    c.appendChild(crate);
    c.appendChild(editable("title", d.title != null ? d.title : s.title || file.name || "", "Add a title", file, d));
    c.appendChild(editable("caption", d.caption != null ? d.caption : s.caption || "", "Add a caption", file, d));

    var tags = el("div", "plate-tags");
    (d.tags || []).forEach(function (t) {
      var b = el("button", "plate-tag", t);
      b.type = "button";
      b.setAttribute("data-rw-tip", "Edit in Cabinets");
      b.addEventListener("click", openAt("cu"));
      tags.appendChild(b);
    });
    if (host && host.writable()) {
      var add = el("button", "plate-tag-add", "+ tag");
      add.type = "button";
      add.setAttribute("data-rw-tip", "Add a tag in Cabinets");
      add.addEventListener("click", openAt("cu", "loom"));
      tags.appendChild(add);
    }
    c.appendChild(tags);

    var filled = 0;
    HOUSES.forEach(function (h) {
      var id = h[0];
      var rows = (d.houses && d.houses[id]) || [];
      var rels = id === "cu" ? (d.relations || []) : [];
      var used = id === "cu" ? usedOn(d) : null;
      if (!rows.length && !rels.length && !used) return;
      filled++;
      var g = group(id, h[1], h[2]);
      rows.forEach(function (row) { g.appendChild(rowButton(row.label || "\u2014", valueText(row), id, id === "ab")); });
      rels.forEach(function (rel) { g.appendChild(relationRow(rel, d.dbx_url)); });
      if (used) g.appendChild(used);
      c.appendChild(g);
    });
    var stamps = d.stamps || [];
    if (stamps.length) {
      filled++;
      var tg = group("tps", "TPS", "stamps");
      stamps.forEach(function (st) { tg.appendChild(rowButton(st.title || "stamp", when(st.at, st.grain), "tps", false)); });
      c.appendChild(tg);
    }
    if (data && !filled && !(d.tags || []).length) {
      c.appendChild(el("p", "plate-hush", "Nothing filed yet. Facts, tags and relations are added in Cabinets."));
    }

    var foot = el("div", "plate-foot");
    var bits = [];
    if (d.created) bits.push("created " + when(d.created, "day"));
    if (d.notes) bits.push(d.notes + (d.notes === 1 ? " note" : " notes"));
    foot.appendChild(el("span", "plate-stamp", bits.join(" \u00b7 ")));
    if (host) {
      var go = el("button", "plate-go", "Edit in Cabinets \u203a");
      go.type = "button";
      go.addEventListener("click", function () {
        var first = "io";
        if (data) {
          for (var i = 0; i < HOUSES.length; i++) {
            var id = HOUSES[i][0];
            if ((d.houses && d.houses[id] && d.houses[id].length) || (id === "cu" && ((d.relations || []).length || (d.tags || []).length))) { first = id; break; }
          }
        }
        host.openCab(first, "");
      });
      foot.appendChild(go);
    }
    c.appendChild(foot);
    return c;
  }

  /* ---- paint and load ---- */

  var mounted = null; // { node, file }

  function paintLabel(node, file) {
    var entry = cache[keyOf(file)];
    var old = node.querySelector(".plate-card");
    var next = label(file, entry && entry.data);
    if (old) node.replaceChild(next, old);
    else node.appendChild(next);
    var line = node.querySelector(".plate-facts");
    if (line) line.textContent = factsLine(entry && entry.data && entry.data.facts, inkMode(node));
  }

  function repaint(file) {
    if (mounted && mounted.node.isConnected && mounted.file.rel === file.rel) paintLabel(mounted.node, file);
  }

  function load(file, force) {
    var key = keyOf(file);
    var entry = cache[key];
    if (!force && entry && !entry.stale && Date.now() - entry.at < FRESH_MS) return;
    if (inflight[key]) return;
    inflight[key] = true;
    host.api("/api/pictures/plate?c=" + encodeURIComponent(host.cid()) + "&p=" + encodeURIComponent(file.rel)).then(function (j) {
      inflight[key] = false;
      if (!j || !j.ok) return;
      cache[key] = { data: j, at: Date.now(), stale: false };
      if (edit && edit.key === key) return; // never pull the label out from under a field being typed in
      repaint(file);
    }).catch(function () { inflight[key] = false; });
  }

  function fill(node, file) {
    if (!host) return false;
    while (node.firstChild) node.removeChild(node.firstChild);
    var plate = el("div", "plate");
    plate.appendChild(figure(file));
    node.appendChild(plate);
    mounted = { node: plate, file: file };
    paintLabel(plate, file);
    load(file, false);
    // pic-ink decides on its own once the picture has loaded; say what it chose
    [250, 900, 2200].forEach(function (ms) {
      setTimeout(function () {
        if (!plate.isConnected) return;
        var line = plate.querySelector(".plate-facts");
        var entry = cache[keyOf(file)];
        if (line) line.textContent = factsLine(entry && entry.data && entry.data.facts, inkMode(plate));
      }, ms);
    });
    return true;
  }

  function invalidate() {
    Object.keys(cache).forEach(function (k) { cache[k].stale = true; });
  }

  var api = {
    fill: fill,
    invalidate: invalidate,
    setHost: function (h) { host = h; },
    _pure: { when: when, kb: kb, factsLine: factsLine, valueText: valueText }
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.TFCPlate = api;
})(typeof window !== "undefined" ? window : this);
