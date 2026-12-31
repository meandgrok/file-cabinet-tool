/* THE FILE CABINET · cc.tfc · connector list and folder view */
(function () {
  "use strict";

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var app = $("#app");
  var statusEl = $("#status");
  var capTitle = $("#capTitle");
  var state = {
    connectors: [], cid: "", rel: "", entries: [], selected: "", file: null,
    mdMode: "preview", mdDraft: null,
    searchQ: "", searchScope: "all", searchStatus: "", searchHits: null,
    searchError: "", searchEmpty: false, searchTruncated: false, searchLimit: "",
    searchTerms: [], searchScopeUsed: "all"
  };
  var searchSeq = 0;
  var searchAbort = null;
  var out = {}; // "cid\\nrel" -> last ping from a pop window
  var lastSig = "";
  var listKey = "";
  var listTop = 0;
  var cabScroll = 0;
  var cab = { open: false, rel: "", data: null, house: "io", dirty: false, base: null, stale: false, staleMsg: "", clashes: [] };
  var chan = ("BroadcastChannel" in window) ? new BroadcastChannel("cc.tfc") : null;

  var UI = window.RWUI;
  function say(msg, bad) { UI.toast(msg, bad); }
  function settle() { UI.settleToast(); }

  function api(path, opts) {
    return fetch(path, opts || {}).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "bad reply" }; });
    });
  }

  function fileKey(cid, rel) { return cid + "\n" + rel; }

  var OUT_MS = 8000;

  function isOut(cid, rel) {
    var at = out[fileKey(cid, rel)];
    return !!at && (Date.now() - at) < OUT_MS;
  }

  function outSig() {
    if (!state.cid) return "";
    return state.entries.map(function (e) { return isOut(state.cid, e.rel) ? "1" : "0"; }).join("");
  }

  function sortedConnectors() {
    return state.connectors.map(function (c, i) { return [c, i]; }).sort(function (a, b) {
      return ((b[0].starred ? 1 : 0) - (a[0].starred ? 1 : 0)) || (a[1] - b[1]);
    }).map(function (p) { return p[0]; });
  }

  function iconUrl(c) {
    return "/api/connector-icon/" + encodeURIComponent(c.icon_file) + "?t=" + (c.iconBust || "");
  }


  function sealMonogram(name) {
    var raw = String(name || "").trim();
    if (!raw) return "";
    var words = raw.split(/[\s._-]+/).filter(Boolean);
    if (words.length >= 2) return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
    var parts = raw.replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
    return raw.charAt(0).toUpperCase();
  }
  function sealFor(c, cls) {
    var seal = el("span", "rw-seal" + (cls ? " " + cls : ""));
    seal.setAttribute("aria-hidden", "true");
    if (c && c.icon_file) {
      var img = el("img");
      img.src = iconUrl(c);
      img.alt = "";
      seal.classList.add("has-image");
      seal.appendChild(img);
    } else {
      seal.textContent = sealMonogram(c && c.name);
    }
    return seal;
  }

  function markFor(c, cls) {
    var mark = el("span", cls || "mark");
    if (c.icon_file) {
      var img = el("img");
      img.src = iconUrl(c);
      img.alt = "";
      mark.appendChild(img);
    } else {
      mark.textContent = c.icon || "▤";
    }
    return mark;
  }

  function tint(node, c) {
    if (c && c.color) node.style.setProperty("--conn-color", c.color);
    return node;
  }

  function toggleStar(c) {
    api("/api/connectors/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: c.id, starred: !c.starred })
    }).then(function (j) {
      if (!j.ok) { say(j.error || "could not star that", true); return; }
      loadConnectors();
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function current() {
    for (var i = 0; i < state.connectors.length; i++) {
      if (state.connectors[i].id === state.cid) return state.connectors[i];
    }
    return null;
  }

  var PLACE_KEY = "cc.tfc.place";
  /* TFC_MINDSET 20261120: each Surface mindset keeps its own last cabinet/folder/file.
     Standalone TFC still uses cc.tfc.place. */
  var mindset = "";
  var mindsetApplied = false;
  function mindsetId(raw) {
    var s = String(raw || "").trim().toLowerCase();
    return /^[a-z0-9][a-z0-9-]{0,23}$/.test(s) ? s : "";
  }
  function mindsetFromDesk() {
    try { if (window.__DESK_EMBED && window.__DESK_EMBED.mindset) return mindsetId(window.__DESK_EMBED.mindset); } catch (err) {}
    try { return mindsetId(new URLSearchParams(location.search).get("mindset")); } catch (err) { return ""; }
  }
  function seatedOnDesk() {
    try { return !!(window.__DESK_EMBED || (window.parent && window.parent !== window)); } catch (err) { return false; }
  }
  function placeStorageKey() {
    return mindset ? PLACE_KEY + "." + mindset : PLACE_KEY;
  }
  function storePlaces(data) {
    try { localStorage.setItem(placeStorageKey(), JSON.stringify(data)); } catch (err) { /* the place is only a convenience */ }
  }


  function readPlaces() {
    function parse(raw) {
      var data = JSON.parse(raw || "");
      if (!data || typeof data !== "object") return null;
      if (!data.places || typeof data.places !== "object") data.places = {};
      return data;
    }
    try {
      var mine = parse(localStorage.getItem(placeStorageKey()) || "");
      if (mine) return mine;
    } catch (err) { /* fall through */ }
    if (mindset) {
      try {
        var shared = parse(localStorage.getItem(PLACE_KEY) || "");
        if (shared) return shared;
      } catch (err) { /* first visit stays empty */ }
    }
    return { cid: "", places: {} };
  }

  // CAB_ACTIVE 20261023: tell the desk (its cc.cab dock) which rosedoc / .md is selected
  var lastActive = "";
  function announceActive() {
    var sel = state.selected || "";
    if (!sel || !/\.rosedoc$|\.(md|markdown)$/i.test(sel)) return;
    var fp = fullPath(sel), de = window.__DESK_EMBED;
    if (fp === lastActive || !de || !de.post) return;
    lastActive = fp;
    de.post("active", { path: fp });
  }

  function writePlace() {
    var data = readPlaces();
    data.cid = state.cid || "";
    if (state.cid) {
      data.places[state.cid] = { rel: state.rel || "", file: state.selected || "" };
    }
    storePlaces(data);
    announceActive();
    histCommit();
  }


  /* TFC_BACKNAV 20261120: in-app history of cabinet/folder/file. Wiki links, crumbs,
     search hits and folder moves push a place; Back/Forward restore it without pushing
     again. View and list scroll are kept. Stacks are per mindset for the window session. */
  var nv = (typeof makeNavHist === "function") ? makeNavHist({ cap: 100 }) : null;
  var booted = null;
  var histBooting = false;
  function histStorageKey(id) { return "tfc.navhist." + (id || mindset || "session"); }
  function histStore() {
    if (!nv) return;
    try { sessionStorage.setItem(histStorageKey(), JSON.stringify(nv.snapshot())); } catch (err) { /* session only */ }
  }
  function histLoad(id) {
    if (!nv) return;
    try {
      var raw = sessionStorage.getItem(histStorageKey(id));
      if (raw) nv.load(JSON.parse(raw));
      else nv.clear();
    } catch (err) { nv.clear(); }
    histPaint();
  }
  function histPaint() {
    app.querySelectorAll(".navhist [data-nav], .rw-hist [data-nav]").forEach(function (b) {
      var dir = b.getAttribute("data-nav");
      var off = !nv || (dir === "back" ? !nv.canBack() : !nv.canFwd());
      if (b.classList.contains("rw-hist-btn")) b.hidden = off;
      else b.disabled = off;
    });
    app.querySelectorAll(".rw-hist").forEach(function (h) {
      h.hidden = !h.querySelector("[data-nav]:not([hidden])");
    });
  }

  function histRestoreScroll() {
    if (!nv || !nv.isRestoring()) return;
    var cur = nv.current();
    if (!cur) return;
    var stage = app.querySelector(".stage");
    var files = app.querySelector(".files");
    if (stage && cur.scroll) stage.scrollTop = cur.scroll;
    if (files && cur.listScroll) files.scrollTop = cur.listScroll;
  }
  function readScrolls() {
    var stage = app.querySelector(".stage");
    var files = app.querySelector(".files");
    return {
      scroll: stage ? stage.scrollTop : 0,
      listScroll: files ? files.scrollTop : listTop || 0
    };
  }
  function placeNow() {
    var s = readScrolls();
    return { cid: state.cid || "", rel: state.rel || "", selected: state.selected || "", scroll: s.scroll, listScroll: s.listScroll };
  }
  function histCaptureScroll() {
    if (!nv || !nv.current()) return;
    var cur = nv.current();
    var s = readScrolls();
    nv.replace({ cid: cur.cid, rel: cur.rel, selected: cur.selected, scroll: s.scroll, listScroll: s.listScroll });
  }
  function histCommit() {
    if (!nv || nv.isRestoring() || histBooting) return;
    var place = placeNow();
    var cur = nv.current();
    if (cur && nv.key(cur) !== nv.key(place)) {
      histCaptureScroll();
      place.scroll = 0;
      place.listScroll = 0;
    }
    nv.push(place);
    histPaint();
    histStore();
  }
  function histButtons() {
    var box = el("span", "navhist");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "History");
    [["back", "\u2190", "Back (Alt+Left)"], ["fwd", "\u2192", "Forward (Alt+Right)"]].forEach(function (spec) {
      var b = el("button", "icon", spec[1]);
      b.type = "button";
      b.setAttribute("data-nav", spec[0]);
      b.setAttribute("aria-label", spec[0] === "back" ? "Back" : "Forward");
      b.setAttribute("data-rw-tip", spec[2]);
      b.disabled = !nv || (spec[0] === "back" ? !nv.canBack() : !nv.canFwd());
      b.addEventListener("click", function () { histGo(spec[0] === "back" ? -1 : 1); });
      box.appendChild(b);
    });
    return box;
  }
  function histPlaceGone(entry) {
    if (!entry) return true;
    if (!entry.cid) return false; // home
    if (entry.cid !== state.cid) return true;
    if (entry.rel && state.rel !== entry.rel) return true;
    if (entry.selected) {
      if (state.selected !== entry.selected) return true;
      if (state.file && state.file.error) return true;
    }
    return false;
  }
  function histApply(entry, done) {
    if (!entry.cid) {
      goHome();
      if (done) done(!histPlaceGone(entry));
      return;
    }
    var known = false;
    for (var i = 0; i < state.connectors.length; i++) {
      if (state.connectors[i].id === entry.cid) known = true;
    }
    if (!known) { if (done) done(false); return; }
    state.cid = entry.cid;
    state.rel = entry.rel || "";
    state.selected = entry.selected || "";
    state.file = null;
    state.mdDraft = null;
    state.mdMode = "preview";
    state.connMenu = false;
    state.searchStatus = "";
    clearCab();
    writePlace();
    var cid = state.cid, rel = state.rel, sel = state.selected;
    api("/api/list?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
      if (state.cid !== cid || state.rel !== rel) { if (done) done(false); return; }
      if (!j.ok) { if (done) done(false); return; }
      state.entries = j.entries || [];
      state.entriesKey = treeKey(cid, rel);
      state.writable = j.writable !== false;
      state.readonly = j.readonly || "";
      if (sel) {
        var hit = null;
        for (var n = 0; n < state.entries.length; n++) {
          if (state.entries[n].rel === sel) hit = state.entries[n];
        }
        if (!hit) { if (done) done(false); return; }
        listKey = folderKey();
        listTop = entry.listScroll || 0;
        if (isDxe(hit)) {
          selectDxe(sel);
          window.setTimeout(function () {
            var stage = app.querySelector(".stage");
            if (stage && entry.scroll) stage.scrollTop = entry.scroll;
            if (done) done(true);
          }, 0);
          return;
        }
        if (hit.kind === "dir") {
          state.selected = sel;
          writePlace();
          render();
          var files = app.querySelector(".files");
          if (files && entry.listScroll) files.scrollTop = entry.listScroll;
          if (done) done(true);
          return;
        }
        openFile(sel);
        window.setTimeout(function () {
          var stage = app.querySelector(".stage");
          if (stage && entry.scroll) stage.scrollTop = entry.scroll;
          var filesEl = app.querySelector(".files");
          if (filesEl && entry.listScroll) filesEl.scrollTop = entry.listScroll;
          if (done) done(true);
        }, 40);
        return;
      }
      render();
      var files2 = app.querySelector(".files");
      if (files2 && entry.listScroll) files2.scrollTop = entry.listScroll;
      if (done) done(!histPlaceGone(entry));
    }).catch(function () { if (done) done(false); });
  }
  function histGo(dir) {
    if (!nv || nv.isRestoring() || histBooting) return;
    if (dir < 0 && !nv.canBack()) return;
    if (dir > 0 && !nv.canFwd()) return;
    if (mdDirty()) {
      saveMd().then(function () { if (!mdDirty()) histGo(dir); });
      return;
    }
    guardLeave("", function () {
      histCaptureScroll();
      nv.setRestoring(true);
      function step() {
        var entry = dir < 0 ? nv.back() : nv.forward();
        if (!entry) {
          nv.setRestoring(false);
          histPaint();
          histStore();
          return;
        }
        histApply(entry, function (ok) {
          if (ok) {
            nv.setRestoring(false);
            histPaint();
            histStore();
            announceActive();
            return;
          }
          step();
        });
      }
      step();
    });
  }
  function goWiki(title) {
    var q = String(title || "").trim();
    if (!q) return;
    var path = "/api/search?q=" + encodeURIComponent('"' + q + '"');
    if (state.cid) path += "&c=" + encodeURIComponent(state.cid);
    api(path).then(function (j) {
      var hits = (j && j.hits) || [];
      var norm = q.replace(/\s+/g, " ").toLowerCase();
      var hit = null, i;
      for (i = 0; i < hits.length; i++) {
        var t = String(hits[i].title || "").replace(/\s+/g, " ").toLowerCase();
        if (t === norm) { hit = hits[i]; break; }
      }
      if (!hit) {
        for (i = 0; i < hits.length; i++) {
          var nm = String(hits[i].name || "").replace(/\s+/g, " ").toLowerCase();
          if (nm === norm || nm.replace(/\.(rosedoc|md|markdown)$/i, "") === norm) { hit = hits[i]; break; }
        }
      }
      if (!hit) { say("No page named “" + q + "”", true); return; }
      openSearchHit(hit);
    }).catch(function () { say("the cabinet did not answer", true); });
  }


  function remembered(cid) {
    var spot = readPlaces().places[cid];
    if (!spot || typeof spot !== "object") return { rel: "", file: "" };
    return { rel: String(spot.rel || ""), file: String(spot.file || "") };
  }

  function forgetPlace(cid) {
    var data = readPlaces();
    if (data.places) delete data.places[cid];
    if (data.cid === cid) data.cid = "";
    storePlaces(data);
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function folderKey() { return state.cid + "\n" + state.rel; }

  var rwOpenMenuEl = null;
  var rwOpenMenuBtn = null;
  function closeRwMenu() {
    if (rwOpenMenuEl) { rwOpenMenuEl.remove(); rwOpenMenuEl = null; }
    if (rwOpenMenuBtn) { rwOpenMenuBtn.setAttribute("aria-expanded", "false"); rwOpenMenuBtn = null; }
  }
  document.addEventListener("pointerdown", function (e) {
    if (!rwOpenMenuEl) return;
    if (rwOpenMenuEl.contains(e.target) || (rwOpenMenuBtn && rwOpenMenuBtn.contains(e.target))) return;
    closeRwMenu();
  }, true);
  document.addEventListener("keydown", function (e) {
    if (!rwOpenMenuEl) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      var back = rwOpenMenuBtn;
      closeRwMenu();
      if (back && back.isConnected) back.focus({ preventScroll: true });
      return;
    }
    UI.menuKeys(e, rwOpenMenuEl);
  }, true);

  function openRwMenu(anchorBtn, items, label) {
    if (rwOpenMenuBtn === anchorBtn && rwOpenMenuEl) { closeRwMenu(); return; }
    closeRwMenu();
    closeCtx();
    hideRwTip();
    var list = [];
    items.forEach(function (it) {
      if (!it || it.disabled || it.hidden) return;
      if (it.sep && (!list.length || list[list.length - 1].sep)) return;
      list.push(it);
    });
    while (list.length && list[list.length - 1].sep) list.pop();
    if (!list.length) return;
    rwOpenMenuBtn = anchorBtn;
    anchorBtn.setAttribute("aria-expanded", "true");
    var rect = anchorBtn.getBoundingClientRect();
    var menu = document.createElement("div");
    menu.setAttribute("data-dsc-role", "menu");
    menu.setAttribute("role", "menu");
    if (label) menu.setAttribute("aria-label", label);
    list.forEach(function (it) {
      if (it.sep) {
        var sep = el("div", "rw-menu-sep");
        sep.setAttribute("role", "separator");
        menu.appendChild(sep);
        return;
      }
      var b = el("button", "rw-menu-item");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      if (it.danger) b.classList.add("is-danger");
      if (it.lg) b.classList.add("is-special");
      if (it.on) b.classList.add("is-selected");
      var icon = it.icon ? svgIco(it.icon) : null;
      if (icon) { icon.classList.add("rw-menu-ico"); b.appendChild(icon); }
      b.appendChild(el("span", "rw-menu-lab", it.label));
      if (it.keys) b.appendChild(el("kbd", "rw-kbd rw-menu-kbd", it.keys));
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        closeRwMenu();
        if (it.run) it.run();
      });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    var mw = menu.offsetWidth || 200;
    var mh = menu.offsetHeight || 160;
    var want = anchorBtn.closest(".rw-rail") ? rect.left : rect.right - mw;
    var left = Math.min(window.innerWidth - mw - 10, Math.max(8, want));
    var top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 10) top = Math.max(8, rect.top - mh - 6);
    menu.style.left = left + "px";
    menu.style.top = top + "px";
    rwOpenMenuEl = menu;
    var kb = false;
    try { kb = anchorBtn.matches(":focus-visible"); } catch (e) {}
    var first = menu.querySelector("button");
    if (kb && first) first.focus({ preventScroll: true });
  }

  function placeDotColor(c, idx) {
    if (c && c.color) return c.color;
    var nm = String((c && c.name) || "").toLowerCase();
    if (nm === "my files") return "#2B8F96";
    if (nm === "help") return "#DFB460";
    if (c && c.appdata) return "#7C6AE6";
    var pal = ["#2B8F96", "#DFB460", "#7C6AE6", "#E45735", "#2E8F63", "#2F66C4"];
    return pal[(idx || 0) % pal.length];
  }

  function mdHeadingTitle(text) {
    if (!text) return "";
    var s = String(text).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    var fm = s.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {
      var tm = fm[1].match(/^title:\s*(.+)$/m);
      if (tm) return tm[1].trim().replace(/^["']|["']$/g, "");
      s = s.slice(fm[0].length);
    }
    var h1 = s.match(/^\s*#\s+(.+)$/m);
    return h1 ? h1[1].trim() : "";
  }

  function render() {
    closeRwMenu();
    hideRwTip();
    app.innerHTML = "";
    if (state.cid && !current()) {
      state.cid = "";
      state.rel = "";
      state.entries = [];
      state.selected = "";
      state.file = null;
    }
    renderOption1();
    histPaint();
    announceActive();
  }

  function searchScopeValue() {
    return state.searchScope === "connector" && state.cid ? "connector" : "all";
  }

  function searchForm() {
    var form = el("form", "cab-search");
    form.setAttribute("role", "search");
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var input = form.querySelector("input");
      var scope = form.querySelector("select");
      if (input) state.searchQ = input.value;
      if (scope) state.searchScope = scope.value;
      runSearch();
    });
    var lab = el("label", "cab-search-q", "Search");
    var input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Names, titles, and text";
    input.setAttribute("aria-label", "Search the cabinet");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = state.searchQ || "";
    input.addEventListener("input", function () { state.searchQ = input.value; });
    lab.appendChild(input);
    form.appendChild(lab);
    var scopeLab = el("label", "cab-search-scope", "Scope");
    var sel = document.createElement("select");
    sel.setAttribute("aria-label", "Where to search");
    var optAll = el("option", "", "All connectors");
    optAll.value = "all";
    sel.appendChild(optAll);
    if (state.cid) {
      var optHere = el("option", "", "This connector");
      optHere.value = "connector";
      sel.appendChild(optHere);
    }
    sel.value = searchScopeValue();
    sel.addEventListener("change", function () { state.searchScope = sel.value; });
    scopeLab.appendChild(sel);
    form.appendChild(scopeLab);
    var go = el("button", "", "Search");
    go.type = "submit";
    form.appendChild(go);
    if (state.searchQ || state.searchStatus) {
      var clear = el("button", "ghost", "Clear");
      clear.type = "button";
      clear.addEventListener("click", function () {
        searchSeq += 1;
        if (searchAbort) searchAbort.abort();
        state.searchQ = "";
        state.searchStatus = "";
        state.searchHits = null;
        state.searchError = "";
        state.searchEmpty = false;
        state.searchTruncated = false;
        render();
      });
      form.appendChild(clear);
    }
    return form;
  }

  function appendMarked(node, text, terms) {
    var src = String(text || "");
    var folded = [];
    (terms || []).forEach(function (term) {
      var t = String(term || "").toLowerCase();
      if (t) folded.push(t);
    });
    if (!src || !folded.length) {
      node.appendChild(document.createTextNode(src));
      return;
    }
    var lower = src.toLowerCase();
    var i = 0;
    while (i < src.length) {
      var at = -1;
      var len = 0;
      for (var n = 0; n < folded.length; n++) {
        var j = lower.indexOf(folded[n], i);
        if (j >= 0 && (at < 0 || j < at)) { at = j; len = folded[n].length; }
      }
      if (at < 0 || len < 1) {
        node.appendChild(document.createTextNode(src.slice(i)));
        return;
      }
      if (at > i) node.appendChild(document.createTextNode(src.slice(i, at)));
      var mark = document.createElement("mark");
      mark.textContent = src.slice(at, at + len);
      node.appendChild(mark);
      i = at + len;
    }
  }

  function searchHitButton(hit) {
    var b = el("button", "search-hit");
    b.type = "button";
    var title = el("span", "search-title");
    appendMarked(title, hit.title || hit.name || hit.rel || "", state.searchTerms);
    b.appendChild(title);
    var ctx = el("span", "search-context");
    ctx.textContent = hit.context || [hit.connector, hit.rel, hit.via, hit.where].filter(Boolean).join(" · ");
    b.appendChild(ctx);
    if (hit.snippet) {
      var snip = el("span", "search-snippet");
      appendMarked(snip, hit.snippet, state.searchTerms);
      b.appendChild(snip);
    }
    b.addEventListener("click", function () { openSearchHit(hit); });
    return b;
  }

  function searchPanel() {
    var panel = el("div", "search-panel");
    panel.setAttribute("aria-live", "polite");
    if (state.searchStatus === "working") {
      panel.setAttribute("aria-busy", "true");
      var where = state.searchScopeUsed === "connector" ? "this connector" : "the cabinet";
      panel.appendChild(el("p", "search-status", "Searching " + where + "…"));
      return panel;
    }
    if (state.searchError) {
      panel.appendChild(el("p", "search-status bad", state.searchError));
      return panel;
    }
    if (state.searchEmpty) {
      panel.appendChild(el("p", "search-status", "Type something to search."));
      return panel;
    }
    var hits = state.searchHits || [];
    var scopeName = state.searchScopeUsed === "connector" ? "this connector" : "all connectors";
    if (!hits.length) {
      panel.appendChild(el("p", "search-status", "No matches in " + scopeName + "."));
      return panel;
    }
    var line = hits.length === 1 ? "1 match" : hits.length + " matches";
    line += " in " + scopeName;
    if (state.searchTruncated) line += " · stopped early (" + (state.searchLimit || "limit") + ")";
    panel.appendChild(el("p", "search-status", line));
    hits.forEach(function (hit) { panel.appendChild(searchHitButton(hit)); });
    return panel;
  }

  function runSearch() {
    var seq = ++searchSeq;
    if (searchAbort) searchAbort.abort();
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    searchAbort = ctrl;
    state.searchScopeUsed = searchScopeValue();
    state.searchStatus = "working";
    state.searchError = "";
    state.searchHits = [];
    state.searchEmpty = false;
    state.searchTruncated = false;
    state.searchLimit = "";
    render();
    var path = "/api/search?q=" + encodeURIComponent(state.searchQ || "");
    if (state.searchScopeUsed === "connector" && state.cid) path += "&c=" + encodeURIComponent(state.cid);
    var opts = ctrl ? { signal: ctrl.signal } : {};
    api(path, opts).then(function (j) {
      if (seq !== searchSeq) return;
      if (!j || !j.ok) {
        state.searchStatus = "done";
        state.searchError = (j && j.error) || "could not search";
        render();
        return;
      }
      state.searchStatus = "done";
      state.searchHits = j.hits || [];
      state.searchEmpty = !!j.empty;
      state.searchTruncated = !!j.truncated;
      state.searchLimit = j.limit || "";
      state.searchTerms = j.terms || [];
      render();
    }).catch(function (err) {
      if (seq !== searchSeq) return;
      if (err && err.name === "AbortError") return;
      state.searchStatus = "done";
      state.searchError = "the cabinet did not answer";
      render();
    });
  }

  function parentRel(rel) {
    var s = String(rel || "");
    var i = s.lastIndexOf("/");
    return i < 0 ? "" : s.slice(0, i);
  }

  function openSearchHit(hit) {
    if (!hit || !hit.c || hit.rel == null) return;
    function go() {
      guardLeave("", function () {
        searchSeq += 1;
        if (searchAbort) searchAbort.abort();
        state.searchStatus = "";
        state.cid = hit.c;
        state.connMenu = false;
        state.file = null;
        state.mdDraft = null;
        state.mdMode = "preview";
        if (hit.kind === "dir") {
          state.rel = hit.rel;
          state.selected = "";
          clearCab();
          writePlace();
          loadList();
          return;
        }
        state.rel = parentRel(hit.rel);
        state.selected = hit.rel;
        writePlace();
        loadList(hit.rel);
      });
    }
    if (mdDirty()) saveMd().then(function () { if (!mdDirty()) go(); });
    else go();
  }


  /* TFC_CTXMENU 20261122: right-click / long-press file menu. Dialogs use showModal(). */
  function postJson(path, body) {
    return api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
  }
  function svgIco(name) {
    var T = window.TFCCtx;
    var markup = T && T.ico(name);
    if (!markup || typeof DOMParser === "undefined") return null;
    var doc = new DOMParser().parseFromString(markup, "image/svg+xml");
    var svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== "svg") return null;
    return document.importNode(svg, true);
  }
  function openModal(node) {
    if (!node) return;
    hideRwTip();
    closeRwMenu();
    if (node.tagName === "DIALOG" && typeof node.showModal === "function") {
      if (!node.open) node.showModal();
    }
  }
  function closeModal(node) {
    if (node && node.tagName === "DIALOG" && node.open && typeof node.close === "function") node.close();
  }

  var ctxHold = { t: 0, pid: 0, x0: 0, y0: 0, held: false, skipClick: 0 };
  // cc.spl: a rom menu never takes a text field (input, textarea, contenteditable); those get the shared text menu.
  function isTextTarget(t) {
    return !!(t && t.closest && (t.closest("input, textarea, select") || t.isContentEditable));
  }
  function bindHoldMenu(node, opener) {
    var HOLD_MS = (window.TFCCtx && window.TFCCtx.HOLD_MS) || 550;
    var clear = function () { if (ctxHold.t) { clearTimeout(ctxHold.t); ctxHold.t = 0; } };
    node.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" || isTextTarget(e.target)) return;
      clear();
      ctxHold.held = false;
      ctxHold.pid = e.pointerId;
      ctxHold.x0 = e.clientX;
      ctxHold.y0 = e.clientY;
      ctxHold.t = setTimeout(function () { ctxHold.held = true; ctxHold.t = 0; opener(e); }, HOLD_MS);
    });
    var cancel = function (e) {
      if (ctxHold.pid && e.pointerId !== ctxHold.pid) return;
      if (e.type === "pointermove" && (Math.abs((e.clientX || 0) - ctxHold.x0) > 12 || Math.abs((e.clientY || 0) - ctxHold.y0) > 12)) clear();
      if (e.type !== "pointermove") {
        if (ctxHold.held && (e.type === "pointerup" || e.type === "pointercancel")) {
          e.preventDefault();
          e.stopPropagation();
          ctxHold.skipClick = Date.now() + 400;
        }
        clear();
        ctxHold.pid = 0;
      }
    };
    ["pointerup", "pointercancel", "pointermove"].forEach(function (ty) { node.addEventListener(ty, cancel); });
  }

  function closeCtx() {
    var m = $("#ctx");
    if (m) m.hidden = true;
    state.ctx = null;
    var marked = app.querySelectorAll(".is-ctx");
    for (var i = 0; i < marked.length; i++) marked[i].classList.remove("is-ctx");
  }

  function placeMenu(at) {
    var m = $("#ctx");
    if (!m) return;
    m.hidden = false;
    var x = 16, y = 16;
    if (at && at.clientX != null) { x = at.clientX; y = at.clientY; }
    var box = m.getBoundingClientRect();
    if (x + box.width > window.innerWidth - 8) x = window.innerWidth - box.width - 8;
    if (y + box.height > window.innerHeight - 8) y = window.innerHeight - box.height - 8;
    m.style.left = Math.max(8, x) + "px";
    m.style.top = Math.max(8, y) + "px";
  }

  function openCtx(kind, rel, title, at, row) {
    closeCtx();
    closeRwMenu();
    var m = $("#ctx");
    var T = window.TFCCtx;
    if (!m || !T) return;
    state.ctx = { kind: kind, rel: rel || "", title: title || rel || "" };
    if (row) row.classList.add("is-ctx");
    var where = $("#ctxwhere");
    if (where) where.hidden = true;
    m.setAttribute("aria-label", (state.writable === false && state.readonly) ? state.readonly : (title || rel || "this folder"));
    var btns = m.querySelectorAll("button, .ctx-sep");
    for (var i = 0; i < btns.length; i++) btns[i].parentNode.removeChild(btns[i]);
    var list = (state.writable === false) ? [] : T.items(kind, { pack: !!(row && row.getAttribute("data-pack") === "1"), word: state.stillWord || "" });
    if (!list.length) { closeCtx(); return; }
    list.forEach(function (rowAct) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.act = rowAct[0];
      if (rowAct[0] === "trash") b.classList.add("is-danger");
      var icon = svgIco(T.icoName(rowAct[0]));
      if (icon) b.appendChild(icon);
      var span = document.createElement("span");
      span.className = "ctx-lab";
      span.textContent = rowAct[1];
      b.appendChild(span);
      m.appendChild(b);
    });
    hideRwTip();
    placeMenu(at);
    var first = m.querySelector("button");
    if (first) first.focus();
  }

  function askName(opts) {
    return new Promise(function (resolve) {
      if (state.nameAsk && state.nameAsk.resolve) state.nameAsk.resolve(null);
      state.nameAsk = { resolve: resolve };
      $("#tfcasktitle").textContent = opts.title || "Name";
      $("#tfcaskwhere").textContent = opts.where || "";
      $("#tfcasklab").textContent = opts.label || "Name";
      $("#tfcaskhint").textContent = opts.hint || "";
      $("#tfcaskerr").textContent = "";
      $("#tfcaskin").value = opts.value || "";
      $("#tfcaskok").textContent = opts.ok || "OK";
      $("#tfcaskin").maxLength = opts.max || 120;
      openModal($("#tfcask"));
      try { $("#tfcaskin").focus(); $("#tfcaskin").select(); } catch (err) {}
    });
  }
  function finishName(val) {
    var ask = state.nameAsk;
    state.nameAsk = null;
    closeModal($("#tfcask"));
    if (ask && ask.resolve) ask.resolve(val);
  }

  function rewritePrefix(oldRel, newRel) {
    var oldP = String(oldRel || "").split("/").filter(Boolean);
    var newP = String(newRel || "").split("/").filter(Boolean);
    function fix(path) {
      var cur = String(path || "").split("/").filter(Boolean);
      var ok = oldP.length && cur.length >= oldP.length;
      var i;
      if (ok) { for (i = 0; i < oldP.length; i++) if (cur[i] !== oldP[i]) { ok = false; break; } }
      if (!ok) return path || "";
      return newP.concat(cur.slice(oldP.length)).join("/");
    }
    state.rel = fix(state.rel);
    if (state.selected) state.selected = fix(state.selected);
  }

  function leaveGone(oldRel) {
    var oldP = String(oldRel || "").split("/").filter(Boolean);
    var cur = String(state.rel || "").split("/").filter(Boolean);
    var inside = oldP.length && cur.length >= oldP.length;
    var i;
    if (inside) { for (i = 0; i < oldP.length; i++) if (cur[i] !== oldP[i]) { inside = false; break; } }
    if (inside) {
      state.rel = oldP.slice(0, -1).join("/");
      state.selected = "";
      state.file = null;
      clearCab();
    } else if (state.selected === oldRel) {
      state.selected = "";
      state.file = null;
      if (cab.rel === oldRel) clearCab();
    }
  }


  function copyPathOf(cid, rel) {
    var c = null;
    state.connectors.forEach(function (x) { if (x.id === cid) c = x; });
    var root = (c && c.path) || "";
    if (!rel) return root;
    var isWin = /^[a-zA-Z]:[\\/]/.test(root) || (root.indexOf("\\") >= 0 && root.charAt(0) !== "/");
    var sep = isWin ? "\\" : "/";
    var tail = String(rel).replace(/[\\/]+/g, sep).replace(isWin ? /^\\+/ : /^\/+/, "");
    return root.replace(/[\\/]+$/, "") + sep + tail;
  }
  function copyPathSay(cid, rel) {
    var pth = copyPathOf(cid, rel);
    if (pth) copyText(pth).then(function () { say("Copied " + pth); }, function () { say("could not copy that path", true); });
  }
  function isMdName(name) {
    return /\.(md|markdown)$/i.test(String(name || ""));
  }
  function showRoseCtx(where, items, at, mark) {
    closeCtx();
    closeRwMenu();
    var m = $("#ctx");
    var T = window.TFCCtx;
    if (!m || !T) return;
    state.ctx = { custom: true };
    state.ctxRuns = {};
    if (mark) mark.classList.add("is-ctx");
    var wh = $("#ctxwhere");
    if (wh) wh.hidden = true;
    if (where) m.setAttribute("aria-label", where);
    var btns = m.querySelectorAll("button, .ctx-sep");
    for (var i = 0; i < btns.length; i++) btns[i].parentNode.removeChild(btns[i]);
    var shown = 0;
    items.forEach(function (it, n) {
      if (it.sep) {
        if (!shown) return;
        var prev = m.lastElementChild;
        if (prev && prev.classList && prev.classList.contains("ctx-sep")) return;
        var sep = document.createElement("div");
        sep.className = "ctx-sep";
        m.appendChild(sep);
        return;
      }
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.dataset.act = "custom-" + n;
      state.ctxRuns[b.dataset.act] = it.run;
      if (it.danger) b.classList.add("is-danger");
      var icon = it.icon ? svgIco(it.icon) : null;
      if (icon && it.lg) icon.classList.add("ctx-ico-lg");
      if (it.lg) b.classList.add("is-special");
      if (icon) b.appendChild(icon);
      else {
        var gap = document.createElement("span");
        gap.className = "ico";
        b.appendChild(gap);
      }
      var span = document.createElement("span");
      span.className = "ctx-lab";
      span.textContent = it.label;
      b.appendChild(span);
      if (it.keys) b.appendChild(el("kbd", "rw-kbd rw-menu-kbd", it.keys));
      m.appendChild(b);
      shown++;
    });
    while (m.lastElementChild && m.lastElementChild.classList && m.lastElementChild.classList.contains("ctx-sep")) m.removeChild(m.lastElementChild);
    if (!shown) { closeCtx(); return; }
    hideRwTip();
    placeMenu(at);
    var first = m.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  }

  function fileMenuItems(cid, rel, name, kind, opts) {
    opts = opts || {};
    var items = [];
    var writable = state.writable !== false;
    if (kind === "folder") {
      items.push({ label: "Open", icon: "open", run: function () { guardLeave("", function () { if (cid !== state.cid) { state.cid = cid; } enterFolder(rel); }); } });
      if (writable) {
        items.push({ label: "New file", icon: "filePlus", run: function () { guardLeave("", function () { createAt("new-file", rel, true); }); } });
        items.push({ label: "New folder", icon: "folderPlus", run: function () { guardLeave("", function () { createAt("new-folder", rel, true); }); } });
        items.push({ label: "Rename", icon: "rename", run: function () { guardLeave("", function () { renameTarget("folder", rel, name); }); } });
        items.push({ label: "Move to\u2026", icon: "move", run: function () { guardLeave("", function () { openMove(rel, name, "folder"); }); } });
      }
      items.push({ label: "Copy path", icon: "copy-path", run: function () { copyPathSay(cid, rel); } });
      if (writable) {
        items.push({ sep: true });
        items.push({ label: "Trash", icon: "trash", danger: true, run: function () { guardLeave("", function () { askTrash("folder", rel, name); }); } });
      }
      return items;
    }
    var top = [];
    if (isMdName(name) && writable) {
      top.push({ label: "Convert to roseDOC", icon: "convert-rose", lg: true, run: function () {
        guardLeave("", function () {
          if (cid !== state.cid) state.cid = cid;
          state.rel = parentRel(rel);
          whenOpen(rel, function () { if (canConvert()) convertMd(); });
          loadList(rel);
        });
      } });
    }
    if (opts.pack && writable) {
      top.push({ label: "Convert to Rose image", icon: "convert-rose", lg: true, run: function () { guardLeave("", function () { packPicture(rel); }); } });
    }
    if (!isDxe({ name: name })) top.push({ label: "Pop", icon: "pop", run: function () {
      var prev = state.cid;
      state.cid = cid;
      popFile(rel, name);
      state.cid = prev;
    } });
    if (top.length) { items.push.apply(items, top); items.push({ sep: true }); }
    items.push({ label: "Open", icon: "open-file", run: function () {
      guardLeave("", function () {
        var parent = parentRel(rel);
        function sel() { state.rel = parent; state.selected = ""; state.file = null; loadList(rel); }
        if (cid !== state.cid) { state.cid = cid; state.searchStatus = ""; writePlace(); }
        sel();
      });
    } });
    if (/\.rosedoc$/i.test(name) && canOpenRose()) {
      items.push({ label: "Open in roseDOC", icon: "convert-rose", lg: true, run: function () {
        guardLeave("", function () {
          state.searchStatus = "";
          if (cid !== state.cid) state.cid = cid;
          state.rel = parentRel(rel);
          whenOpen(rel, function () { editInMed(); });
          loadList(rel);
        });
      } });
    }
    if ((isMdName(name) || /\.rosedoc$/i.test(name)) && writable) {
      items.push({ label: "Quick Edit", icon: "edit", run: function () {
        guardLeave("", function () {
          state.searchStatus = "";
          if (cid !== state.cid) state.cid = cid;
          state.rel = parentRel(rel);
          whenOpen(rel, function () { state.mdMode = "edit"; render(); focusEditor(); });
          loadList(rel);
        });
      } });
    }
    items.push({ label: "Copy path", icon: "copy-path", run: function () { copyPathSay(cid, rel); } });
    if (opts.reveal) {
      items.push({ label: "Reveal in folder", icon: "reveal", run: function () {
        guardLeave("", function () {
          state.searchStatus = "";
          state.cid = cid;
          state.rel = parentRel(rel);
          state.selected = "";
          state.file = null;
          writePlace();
          loadList();
        });
      } });
    }
    if (writable) {
      items.push({ label: "Rename", icon: "rename", run: function () { guardLeave("", function () { if (cid !== state.cid) state.cid = cid; renameTarget("file", rel, name); }); } });
      items.push({ label: "Move to\u2026", icon: "move", run: function () { guardLeave("", function () { openMove(rel, name, "file"); }); } });
      items.push({ sep: true });
      items.push({ label: "Trash", icon: "trash", danger: true, run: function () { guardLeave("", function () { askTrash("file", rel, name); }); } });
    }
    return items;
  }

  function connectorMenuItems(c) {
    var items = [];
    items.push({ label: "Open", icon: "open", run: function () { enter(c.id); } });
    if (!c.appdata) {
      items.push({ label: "Edit connector", icon: "edit", run: function () { openAdd(c); } });
    }
    if (state.cid) items.push({ label: "Manage connections", icon: "connections", run: function () { openConnections(); } });
    else items.push({ label: "Add connector", icon: "plus", run: function () { openAdd(); } });
    items.push({ label: "Copy path", icon: "copy-path", run: function () { copyPathSay(c.id, ""); } });
    if (!c.appdata) {
      items.push({ label: c.starred ? "Unpin place" : "Pin to top", icon: "pin", run: function () { toggleStar(c); } });
      items.push({ sep: true });
      items.push({ label: "Remove connector", icon: "trash", danger: true, run: function () { removeConnector(c); } });
    }
    return items;
  }

  function onFilesContext(e) {
    if (state.searchStatus) return;
    if (!state.cid) return;
    if (e.target && e.target.closest && e.target.closest("#ctx, dialog")) return;
    if (isTextTarget(e.target)) return; // cc.spl: the folder name box keeps the shared text menu (spelling)
    if (e.preventDefault) e.preventDefault();
    var treeRow = e.target && e.target.closest && e.target.closest(".rw-tree-item, .rw-folder-row");
    if (treeRow) {
      var trel = treeRow.getAttribute("data-rel") || "";
      var tname = treeRow.getAttribute("data-name") || trel.split("/").pop();
      var tkind = treeRow.getAttribute("data-kind") === "dir" ? "folder" : "file";
      showRoseCtx(tname, fileMenuItems(state.cid, trel, tname, tkind, { pack: treeRow.getAttribute("data-pack") === "1" }), e, treeRow);
      return;
    }
    var row = e.target && e.target.closest && e.target.closest(".row");
    if (row) {
      var rel = row.getAttribute("data-rel") || "";
      var name = row.getAttribute("data-name") || rel.split("/").pop();
      var kind = row.getAttribute("data-kind") === "dir" ? "folder" : "file";
      openCtx(kind, rel, name, e, row);
      return;
    }
    var here = state.rel ? state.rel.split("/").pop() : ((current() && current().name) || "this folder");
    openCtx("blank", state.rel || "", here, e, null);
  }

  function bindFilesMenu(files) {
    files.addEventListener("contextmenu", onFilesContext);
    bindHoldMenu(files, function (e) { onFilesContext(e); });
    files.addEventListener("click", function (e) {
      if (Date.now() < (ctxHold.skipClick || 0)) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  function createAt(act, parent, thenEnter) {
    var rose = act === "new-rosedoc";
    var file = act === "new-file" || rose;
    return askName({
      title: rose ? "New roseDOC" : file ? "New file" : "New folder",
      where: parent || ((current() && current().name) || ""),
      label: rose ? "Document name" : file ? "File name" : "Folder name",
      hint: rose ? "Saved as a .rosedoc in this folder." : file ? "A name like notes.md, or idea.rosedoc for a roseDOC." : "Spaces become hyphens.",
      ok: "Create"
    }).then(function (name) {
      if (!name) return;
      name = String(name).trim();
      if (!name) return;
      if (rose && !/\.rosedoc$/i.test(name)) name += ".rosedoc";
      var path = (file ? "/api/new-file?c=" : "/api/new-folder?c=") + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(parent || "");
      return postJson(path, { name: name }).then(function (j) {
        if (!j.ok) { say(j.error || (file ? "could not make that file" : "could not make that folder"), true); return; }
        say((rose ? "New roseDOC " : file ? "New file " : "New folder ") + j.name);
        invalidateTree(state.cid);
        if (thenEnter && parent) {
          state.rel = parent;
          writePlace();
          loadList(j.rel);
        } else loadList(j.rel);
      });
    });
  }

  function renameTarget(kind, rel, title) {
    var cur = String(rel || "").split("/").filter(Boolean).pop() || title || "";
    var folder = kind === "folder";
    return askName({
      title: folder ? "Rename folder" : "Rename",
      where: rel,
      value: cur,
      label: folder ? "Folder name" : "File name",
      hint: folder ? "Spaces become hyphens." : "The file type stays the same.",
      ok: "Rename"
    }).then(function (name) {
      if (!name || name === cur) return;
      var path = (folder ? "/api/rename-folder?c=" : "/api/rename?c=") + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(rel);
      return postJson(path, { name: name }).then(function (j) {
        if (!j.ok) { say(j.error || "could not rename that", true); return; }
        if (j.rel) rewritePrefix(rel, j.rel);
        say(folder ? ("Renamed folder to " + j.name) : "Renamed");
        invalidateTree(state.cid);
        writePlace();
        loadList(state.selected);
      });
    });
  }

  function moveHereOk(to) {
    var mv = state.move;
    if (!mv) return false;
    var rel = mv.rel || "";
    if (!rel) return false;
    if (to === rel) return false;
    if (to.indexOf(rel + "/") === 0) return false;
    return true;
  }

  function closeMove() {
    closeModal($("#tfcmove"));
    state.move = null;
  }

  function paintMoveList(j) {
    var T = window.TFCCtx;
    var box = $("#tfcmovelist");
    var crumb = $("#tfcmovecrumb");
    var up = $("#tfcmoveup");
    var mv = state.move;
    if (!box || !mv) return;
    var here = mv.to || "";
    if (crumb) crumb.textContent = here || ((current() && current().name) || "top");
    if (up) up.hidden = !here;
    box.textContent = "";
    if (!j || !j.ok) {
      box.appendChild(el("p", "empty", (j && j.error) || "could not list that folder"));
      return;
    }
    var entries = (j.entries || []).filter(function (e) {
      if (e.kind !== "dir") return false;
      if (T && T.skipFolder(e.name)) return false;
      if (mv.rel && e.rel === mv.rel) return false;
      return true;
    });
    if (!entries.length) {
      box.appendChild(el("p", "empty", "No folders in here. You can still move it here."));
    }
    entries.forEach(function (e) {
      var b = document.createElement("button");
      b.type = "button";
      b.dataset.rel = e.rel;
      var icon = svgIco("folder");
      if (icon) b.appendChild(icon);
      var span = document.createElement("span");
      span.textContent = e.name;
      b.appendChild(span);
      b.addEventListener("click", function () { browseMove(e.rel); });
      box.appendChild(b);
    });
    var ok = $("#tfcmoveok");
    if (ok) ok.hidden = !moveHereOk(here);
  }

  function browseMove(to) {
    if (!state.move || !state.cid) return;
    state.move.to = to || "";
    api("/api/list?c=" + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(state.move.to)).then(paintMoveList)
      .catch(function () { paintMoveList({ ok: false, error: "the cabinet did not answer" }); });
  }

  function openMove(rel, title, kind) {
    var parentBits = String(rel || "").split("/").filter(Boolean);
    parentBits.pop();
    state.move = { rel: rel, title: title || rel, kind: kind, to: parentBits.join("/") };
    $("#tfcmovewho").textContent = "Moving \u201c" + (title || rel) + "\u201d";
    $("#tfcmoveerr").textContent = "";
    openModal($("#tfcmove"));
    browseMove(state.move.to);
  }

  function commitMove() {
    var mv = state.move;
    if (!mv) return;
    $("#tfcmoveerr").textContent = "";
    if (!moveHereOk(mv.to || "")) {
      $("#tfcmoveerr").textContent = "cannot move a folder into itself";
      return;
    }
    postJson("/api/move?c=" + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(mv.rel), { to: mv.to || "" }).then(function (j) {
      if (!j.ok) { $("#tfcmoveerr").textContent = j.error || "could not move that"; return; }
      closeMove();
      if (j.rel) rewritePrefix(mv.rel, j.rel);
      say("Moved " + (j.name || mv.title));
      invalidateTree(state.cid);
      writePlace();
      loadList(state.selected);
    }).catch(function () { $("#tfcmoveerr").textContent = "the cabinet did not answer"; });
  }

  function askTrash(kind, rel, title) {
    var who = title || rel;
    var extra = kind === "folder" ? " and everything in it" : "";
    $("#tfctrashmsg").textContent = "Move \u201c" + who + "\u201d" + extra + " to the trash? It will go to _trash and can be put back later. Nothing is deleted for good.";
    state.trashAsk = { rel: rel };
    openModal($("#tfctrash"));
  }

  function commitTrash() {
    var ask = state.trashAsk;
    state.trashAsk = null;
    closeModal($("#tfctrash"));
    if (!ask || !ask.rel) return;
    postJson("/api/trash?c=" + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(ask.rel), {}).then(function (j) {
      if (!j.ok) { say(j.error || "could not move that to the trash", true); return; }
      leaveGone(ask.rel);
      say("Moved to trash");
      invalidateTree(state.cid);
      writePlace();
      loadList();
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function onCtxAct(act) {
    var tgt = state.ctx;
    var runs = state.ctxRuns || {};
    closeCtx();
    if (!tgt) return;
    if (tgt.custom) {
      if (runs[act]) runs[act]();
      return;
    }
    var kind = tgt.kind, rel = tgt.rel, title = tgt.title;
    var parent = state.rel || "";
    if (kind === "folder") parent = rel || "";
    if (act === "new-file" || act === "new-folder") {
      guardLeave("", function () { createAt(act, parent, kind === "folder"); });
      return;
    }
    if (act === "rename") {
      guardLeave("", function () { renameTarget(kind, rel, title); });
      return;
    }
    if (act === "move") {
      guardLeave("", function () { openMove(rel, title, kind); });
      return;
    }
    if (act === "trash") {
      guardLeave("", function () { askTrash(kind, rel, title); });
    }
    if (act === "pack") {
      guardLeave("", function () { packPicture(rel); });
    }
  }


  document.addEventListener("contextmenu", function (e) {
    if (isTextTarget(e.target)) return;
    if (e.target && e.target.closest && e.target.closest("#ctx, dialog, .rw-dialog")) return;
    var hit = e.target && e.target.closest && e.target.closest(".rw-search-hit, .search-hit");
    if (hit && hit.getAttribute("data-hit-rel") != null) {
      e.preventDefault();
      var hc = hit.getAttribute("data-hit-c") || state.cid;
      var hrel = hit.getAttribute("data-hit-rel") || "";
      var hname = hit.getAttribute("data-hit-name") || hrel.split("/").pop();
      var hkind = hit.getAttribute("data-hit-kind") === "dir" ? "folder" : "file";
      var items = fileMenuItems(hc, hrel, hname, hkind, { reveal: true });
      if (hkind === "folder") {
        items = [
          { label: "Open", icon: "open", run: function () { openSearchHit({ c: hc, rel: hrel, kind: "dir" }); } },
          { label: "Copy path", icon: "copy-path", run: function () { copyPathSay(hc, hrel); } },
          { label: "Reveal in folder", icon: "reveal", run: function () { openSearchHit({ c: hc, rel: hrel, kind: "dir" }); } }
        ];
      } else {
        items = items.filter(function (it) { return it.label !== "Move to\u2026" && it.label !== "Trash" && it.label !== "Rename"; });
      }
      showRoseCtx(hname, items, e, hit);
      return;
    }
    var place = e.target && e.target.closest && e.target.closest(".rw-place-row, .rw-overview-card, .rw-rail-dot");
    if (place) {
      var cid = place.getAttribute("data-cid");
      if (!cid) return;
      var conn = null;
      state.connectors.forEach(function (x) { if (x.id === cid) conn = x; });
      if (!conn) return;
      e.preventDefault();
      showRoseCtx(conn.name, connectorMenuItems(conn), e, place);
      return;
    }
    var preview = e.target && e.target.closest && e.target.closest(".rw-canvas-body, .rw-canvas");
    if (preview && state.selected && state.file) {
      e.preventDefault();
      var fname = state.file.name || state.selected.split("/").pop();
      var dxe = !!state.file.dxe;
      var canW = state.writable !== false && !dxe;
      var items = [];
      if (canW && window.TFCMd.isMd(state.file) && !state.file.note) {
        var editing = state.mdMode === "edit";
        items.push({ label: editing ? "Preview" : "Quick Edit", icon: editing ? "preview" : "edit", keys: editing ? "" : "E", run: function () {
          state.mdMode = editing ? "preview" : "edit";
          render();
          if (!editing) focusEditor();
        } });
      }
      if (!dxe && isRose() && canOpenRose()) items.push({ label: "Open in roseDOC", icon: "convert-rose", lg: true, keys: "O", run: function () { editInMed(); } });
      if (!dxe) items.push({ label: "Pop", icon: "pop", keys: "P", run: function () { popFile(state.selected, fname); } });
      if (canW && canConvert()) items.push({ label: "Convert to roseDOC", icon: "convert-rose", lg: true, run: function () { convertMd(); } });
      if (canW && canPack()) items.push({ label: "Convert to Rose image", icon: "convert-rose", lg: true, run: function () { packPicture(state.selected); } });
      items.push({ sep: true });
      if (isPackage()) items.push({ label: cab.open ? "Hide cabinet data" : "Cabinet data", icon: "cabinet-data", keys: "I", run: function () { toggleCab(); } });
      if (canW) items.push({ label: "Rename", icon: "rename", keys: "F2", run: function () { state.naming = true; render(); } });
      items.push({ label: "Copy path", icon: "copy-path", keys: "C", run: function () { copyPathSay(state.cid, state.selected); } });
      showRoseCtx(fname, items, e, null);
      return;
    }
    if (preview && state.cid && current() && !(e.target.closest && e.target.closest(".rw-folder-list"))) {
      onFilesContext(e);
    }
  }, true);

  function bindCtxChrome() {
    if (bindCtxChrome.done) return;
    bindCtxChrome.done = true;
    var T = window.TFCCtx;
    var ctxEl = $("#ctx");
    if (ctxEl) {
      ctxEl.addEventListener("click", function (e) {
        var b = e.target.closest && e.target.closest("[data-act]");
        if (b) { e.stopPropagation(); onCtxAct(b.dataset.act); }
      });
      ctxEl.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    }
    document.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest("#ctx")) return;
      closeCtx();
    });
    document.addEventListener("keydown", function (e) {
      var m = $("#ctx");
      if (!m || m.hidden) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCtx(); return; }
      UI.menuKeys(e, m);
    }, true);
    window.DSC_ASK = function (title, label) {
      return askName({ title: title, label: label, ok: "Install", max: 1024 }).then(function (v) { return v || ""; });
    };
    var ask = $("#tfcask");
    if (ask) {
      $("#tfcaskcancel").addEventListener("click", function () { finishName(null); });
      $("#tfcaskok").addEventListener("click", function () { finishName($("#tfcaskin").value); });
      ask.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && e.target !== $("#tfcaskcancel")) { e.preventDefault(); finishName($("#tfcaskin").value); }
      });
      ask.addEventListener("close", function () { if (state.nameAsk) finishName(null); });
    }
    var mv = $("#tfcmove");
    if (mv) {
      var up = $("#tfcmoveup");
      if (up && T) {
        up.textContent = "";
        var icon = svgIco("up");
        if (icon) up.appendChild(icon);
        var lab = document.createElement("span");
        lab.textContent = "Up";
        up.appendChild(lab);
      }
      if (up) up.addEventListener("click", function () {
        if (!state.move) return;
        var bits = String(state.move.to || "").split("/").filter(Boolean);
        bits.pop();
        browseMove(bits.join("/"));
      });
      $("#tfcmovecancel").addEventListener("click", closeMove);
      $("#tfcmoveok").addEventListener("click", commitMove);
      mv.addEventListener("close", function () { state.move = null; });
    }
    var tr = $("#tfctrash");
    if (tr) {
      $("#tfctrashcancel").addEventListener("click", function () {
        state.trashAsk = null;
        closeModal(tr);
      });
      $("#tfctrashok").addEventListener("click", commitTrash);
      tr.addEventListener("close", function () { state.trashAsk = null; });
    }
  }
  function renderHome() { return renderOption1(); }

  function stopSearch() {
    searchSeq += 1;
    if (searchAbort) searchAbort.abort();
    searchAbort = null;
    state.searchError = "";
  }
  function clearSearch() {
    stopSearch();
    state.searchQ = "";
    state.searchStatus = "";
    state.searchHits = [];
    state.searchTerms = [];
    state.searchExpanded = false;
    render();
  }

  function renderRailSearch() {
    var box = el("div", "rw-rail-search-wrap" + (state.searchExpanded || state.searchStatus ? " is-expanded" : ""));
    var pill = el("form", "rw-rail-search cab-search");
    pill.setAttribute("role", "search");
    pill.innerHTML = '<svg class="rw-search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><line x1="10.7" y1="10.7" x2="14" y2="14" stroke-linecap="round"/></svg>';
    var input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Search\u2026";
    input.value = state.searchQ || "";
    input.setAttribute("aria-label", "Search files");
    input.setAttribute("aria-keyshortcuts", "Control+K");
    input.addEventListener("focus", function () {
      if (!state.searchExpanded) {
        state.searchExpanded = true;
        box.classList.add("is-expanded");
      }
    });
    input.addEventListener("keydown", function (ev) {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (state.searchQ || state.searchStatus) clearSearch();
      else { state.searchExpanded = false; input.blur(); box.classList.remove("is-expanded"); }
    });
    input.addEventListener("input", function () {
      state.searchQ = input.value;
      if (!input.value.trim() && state.searchStatus) {
        stopSearch();
        state.searchStatus = "";
        state.searchHits = [];
        state.searchTerms = [];
        render();
      }
    });
    pill.appendChild(input);
    if (state.searchQ || state.searchStatus) {
      var clr = el("button", "rw-search-clr", "\u00D7");
      clr.type = "button";
      clr.setAttribute("data-rw-tip", "Clear search");
      clr.setAttribute("aria-label", "Clear search");
      clr.addEventListener("click", clearSearch);
      pill.appendChild(clr);
    }
    pill.addEventListener("submit", function (ev) {
      ev.preventDefault();
      state.searchQ = input.value;
      state.searchExpanded = true;
      if (!state.searchQ.trim()) {
        stopSearch();
        state.searchStatus = "";
        state.searchHits = [];
        render();
        return;
      }
      runSearch();
    });
    box.appendChild(pill);
    return box;
  }

  function renderRailSearchResults() {
    var wrap = el("div", "rw-search-panel");
    var bar = el("div", "rw-search-meta");
    var here = state.cid && current();
    if (here) {
      var scope = searchScopeValue();
      var sel = el("button", "rw-search-scope");
      sel.type = "button";
      sel.setAttribute("aria-haspopup", "menu");
      sel.setAttribute("aria-expanded", "false");
      sel.setAttribute("aria-label", "Search scope");
      sel.appendChild(el("span", "", scope === "connector" ? here.name : "All places"));
      sel.insertAdjacentHTML("beforeend", iconSvg("chevron", 12));
      var pick = function (v) {
        state.searchScope = v;
        if (state.searchQ && state.searchQ.trim()) runSearch();
        else render();
      };
      sel.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openRwMenu(sel, [
          { label: "All places", icon: scope === "all" ? "check" : "all", on: scope === "all", run: function () { pick("all"); } },
          { label: here.name, icon: scope === "connector" ? "check" : "folder", on: scope === "connector", run: function () { pick("connector"); } }
        ], "Search scope");
      });
      bar.appendChild(sel);
      wrap.appendChild(bar);
    }
    if (state.searchStatus === "working") {
      wrap.appendChild(el("p", "rw-search-msg", "Searching\u2026"));
    } else if (state.searchError) {
      wrap.appendChild(el("p", "rw-search-msg", state.searchError));
    } else if (!(state.searchHits && state.searchHits.length)) {
      wrap.appendChild(el("p", "rw-search-msg", "No matches."));
    } else {
      var ul = el("div", "rw-search-hits");
      state.searchHits.slice(0, 40).forEach(function (hit) {
        var b = el("button", "rw-search-hit search-hit");
        b.type = "button";
        b.setAttribute("data-hit-c", hit.c || "");
        b.setAttribute("data-hit-rel", hit.rel || "");
        b.setAttribute("data-hit-name", hit.name || hit.rel || "");
        b.setAttribute("data-hit-kind", hit.kind || "file");
        b.setAttribute("data-rw-tip", copyPathOf(hit.c || state.cid, hit.rel || ""));
        var nm = el("span", "rw-hit-name", hit.name || hit.rel);
        var pl = el("span", "rw-hit-place", hit.connector || "");
        b.appendChild(nm);
        b.appendChild(pl);
        b.addEventListener("click", function () { openSearchHit(hit); });
        ul.appendChild(b);
      });
      wrap.appendChild(ul);
    }
    return wrap;
  }

  // RW_ICONS (ARS-241): one named inline-SVG map for canvas-head actions.
  // Swap any entry for Voss's signed-off Rosewood OS SVG Action-Icon Kit without touching callers.
  var RW_ICONS = {
    edit: '<path d="M16.2 4.3a2.05 2.05 0 0 1 2.9 2.9L8.4 17.9l-3.9 1 1-3.9Z"/><path d="m14.3 6.2 3.5 3.5"/>',
    save: '<path d="m4.75 12.5 4.75 4.75L19.25 7"/>',
    pop: '<path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M10.5 13.5 19.5 4.5"/><path d="M14.75 4.5h4.75v4.75"/>',
    ret: '<path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M19.5 4.5 10.5 13.5"/><path d="M15.25 13.5H10.5V8.75"/>',
    "convert-rose": '<path d="M12 12C10.07 10.97 8.96 9.38 8.96 7.84C8.96 6.3 10.32 5.05 12 5.05C13.68 5.05 15.04 6.3 15.04 7.84C15.04 9.38 13.93 10.97 12 12Z"/><path d="M12 12C13.03 10.07 14.62 8.96 16.16 8.96C17.7 8.96 18.95 10.32 18.95 12C18.95 13.68 17.7 15.04 16.16 15.04C14.62 15.04 13.03 13.93 12 12Z"/><path d="M12 12C13.93 13.03 15.04 14.62 15.04 16.16C15.04 17.7 13.68 18.95 12 18.95C10.32 18.95 8.96 17.7 8.96 16.16C8.96 14.62 10.07 13.03 12 12Z"/><path d="M12 12C10.97 13.93 9.38 15.04 7.84 15.04C6.3 15.04 5.05 13.68 5.05 12C5.05 10.32 6.3 8.96 7.84 8.96C9.38 8.96 10.97 10.07 12 12Z"/>',
    rename: '<rect x="2.75" y="6" width="18.5" height="12" rx="2.5"/><path d="M12 8.5v7"/><path d="M10.4 8.5h3.2M10.4 15.5h3.2"/><path d="M5.75 12h3M15.25 12h3"/>',
    "copy-path": '<rect x="8.5" y="3.5" width="12" height="12" rx="2"/><path d="M15.5 18.5a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2"/><path d="m12.6 11.4 3.8-3.8"/>',
    "cabinet-data": '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M4.5 12h15"/><path d="M10 7.75h4M10 16.25h4"/>',
    overflow: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    back: '<path d="m14.5 6-6 6 6 6"/>',
    forward: '<path d="m9.5 6 6 6-6 6"/>',
    rail: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
    connections: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    chevron: '<path d="m6 9.5 6 6 6-6"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>'
  };
  var RW_KIT = {};
  Object.keys(RW_ICONS).forEach(function (k) { RW_KIT[k] = 1; });
  function iconSvg(name, size) {
    var inner = RW_ICONS[name] || "";
    var kit = !!RW_KIT[name];
    var px = size || (kit ? 18 : 15);
    return '<svg class="rw-ico rw-ic rw-ico-' + name + '" viewBox="' + (kit ? "0 0 24 24" : "0 0 16 16") + '" width="' + px + '" height="' + px + '" fill="none" stroke="currentColor" stroke-width="' + (kit ? "2" : "1.4") + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + inner + "</svg>";
  }
  function iconButton(cls, icon, label, title, keys) {
    var b = el("button", cls);
    b.type = "button";
    b.setAttribute("data-rw-icon", icon);
    var tip = title || label || icon;
    b.setAttribute("data-rw-tip", tip);
    b.setAttribute("aria-label", tip);
    if (keys) b.setAttribute("data-rw-keys", keys);
    b.innerHTML = iconSvg(icon);
    if (label) b.appendChild(el("span", "rw-ico-label", label));
    return b;
  }

  function hideRwTip() { UI.hideTip(); }
  function rwConfirm(message, opts) {
    opts = opts || {};
    closeRwMenu();
    return UI.modal({ title: opts.title, message: message, ok: opts.ok, cancel: opts.cancel, danger: opts.danger });
  }
  function primaryButton(icon, label, tip, keys) {
    var b = el("button", "rw-btn-primary");
    b.type = "button";
    b.innerHTML = iconSvg(icon, 15);
    b.appendChild(el("span", "", label));
    if (tip) b.setAttribute("data-rw-tip", tip);
    if (keys) b.setAttribute("data-rw-keys", keys);
    return b;
  }
  function focusEditor() {
    var area = app.querySelector("textarea.editor");
    if (area) area.focus({ preventScroll: true });
  }
  var pendingOpen = null;
  function whenOpen(rel, fn) { pendingOpen = { rel: rel, fn: fn, at: Date.now() }; }

  var SHORTCUTS = [
    ["Search", "Ctrl K"], ["Show or hide the rail", "Ctrl B"], ["Quick Edit", "E"], ["Save", "Ctrl S"],
    ["Pop onto desk", "P"], ["Rename", "F2"], ["New file or folder", "N"], ["Cabinet data", "I"],
    ["Copy path", "C"], ["Up one folder", "Alt \u2191"], ["Back and forward", "Alt \u2190 \u2192"],
    ["Previous or next item", "\u2191 \u2193"], ["Close", "Esc"], ["Keyboard shortcuts", "?"]
  ];
  function shortcutList() {
    return canOpenRose() ? SHORTCUTS.slice(0, 5).concat([["Open in roseDOC", "O"]], SHORTCUTS.slice(5)) : SHORTCUTS;
  }
  function showShortcuts() {
    var list = el("div", "rw-keys-list");
    shortcutList().forEach(function (s) {
      var row = el("div", "rw-keys-row");
      row.appendChild(el("span", "", s[0]));
      row.appendChild(el("kbd", "rw-kbd", s[1]));
      list.appendChild(row);
    });
    closeRwMenu();
    UI.modal({ title: "Keyboard shortcuts", body: list, ok: "Done", single: true, cls: "rw-keys" });
  }

  // Full connector tree: every level along the open path stays listed, so sibling
  // folders and files never disappear when a subfolder is opened.
  var treeCache = {};
  var treePending = {};
  var treeGen = 0;
  function treeKey(cid, rel) { return cid + "\n" + (rel || ""); }
  function ensureTreeLevel(cid, rel) {
    var k = treeKey(cid, rel);
    if (treeCache[k] || treePending[k]) return;
    var gen = treeGen;
    treePending[k] = true;
    api("/api/list?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel || "")).then(function (j) {
      if (gen !== treeGen) return;
      delete treePending[k];
      if (!j || !j.ok) return;
      treeCache[k] = j.entries || [];
      if (state.cid === cid) render();
    }).catch(function () { if (gen === treeGen) delete treePending[k]; });
  }
  function invalidateTree(cid) {
    treeGen += 1;
    treePending = {};
    Object.keys(treeCache).forEach(function (k) { if (!cid || k.indexOf(cid + "\n") === 0) delete treeCache[k]; });
  }
  function openAncestors(rel) {
    var parts = String(rel || "").split("/").filter(Boolean);
    var out = { "": true };
    var acc = "";
    parts.forEach(function (part) { acc = acc ? acc + "/" + part : part; out[acc] = true; });
    return out;
  }
  function renderTreeLevel(tree, c, rel, depth, open) {
    var here = rel === (state.rel || "") && state.entriesKey === treeKey(c.id, rel);
    var entries = here ? state.entries : treeCache[treeKey(c.id, rel)];
    if (!entries) { ensureTreeLevel(c.id, rel); return; }
    var indent = 18 + depth * 14;
    if (!entries.length) {
      var emp = el("p", "rw-tree-empty", "Empty folder");
      emp.style.paddingLeft = (indent + 6) + "px";
      tree.appendChild(emp);
      return;
    }
    entries.forEach(function (e) {
      var isDir = e.kind === "dir";
      var isSel = !isDir && e.rel === state.selected && rel === (state.rel || "");
      var isHere = isDir && e.rel === state.rel;
      var tr = el("button", "rw-tree-item" + (isSel ? " is-active" : "") + (isDir ? " is-dir" : "") + (isHere ? " is-here" : ""));
      tr.type = "button";
      tr.style.paddingLeft = (isDir ? indent : indent + 10) + "px";
      tr.setAttribute("data-rel", e.rel);
      tr.setAttribute("data-name", e.name);
      tr.setAttribute("data-kind", e.kind);
      if (e.pack) tr.setAttribute("data-pack", "1");
      tr.setAttribute("data-rw-tip", e.name);
      tr.setAttribute("data-rw-tip-clip", ".rw-tree-label");
      tr.setAttribute("data-rw-tip-side", "right");
      if (isDir) {
        var expanded = !!open[e.rel];
        tr.setAttribute("aria-expanded", expanded ? "true" : "false");
        tr.appendChild(el("span", "rw-tree-caret" + (expanded ? " is-open" : ""), "\u25B8"));
        tr.insertAdjacentHTML("beforeend", '<svg class="rw-tree-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" width="13" height="13" aria-hidden="true"><path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/></svg>');
      } else {
        tr.insertAdjacentHTML("beforeend", window.TFCView.iconMarkup(e, 13).replace("<svg ", '<svg class="rw-tree-ico" '));
      }
      tr.appendChild(el("span", "rw-tree-label", e.name));
      if (!isDir && (e.kind === "edit" || e.kind === "code") && window.__DESK_EMBED) {
        tr.setAttribute("data-hand", "doc");
        tr.setAttribute("data-hand-name", e.name);
        tr.setAttribute("data-hand-url", "/api/carry?c=" + encodeURIComponent(c.id) + "&p=" + encodeURIComponent(e.rel));
      }
      tr.addEventListener("click", function () {
        if (isDxe(e) && rel === (state.rel || "")) selectDxe(e.rel);
        else if (isDir) enterFolder(open[e.rel] ? parentRel(e.rel) : e.rel);
        else if (rel !== (state.rel || "")) {
          guardLeave("", function () {
            state.rel = rel;
            state.selected = "";
            state.file = null;
            loadList(e.rel);
          });
        } else selectFile(e.rel);
      });
      tree.appendChild(tr);
      if (isDir && open[e.rel]) {
        var kids = el("div", "rw-tree-kids");
        renderTreeLevel(kids, c, e.rel, depth + 1, open);
        tree.appendChild(kids);
      }
    });
  }

  function renderRail() {
    var rail = el("aside", "rw-rail");
    if (state.listOpen === false) {
      rail.classList.add("is-strip");
      var stripTop = el("div", "rw-rail-strip");
      var reopen = iconButton("rw-rail-toggle rw-rail-expand", "rail", "", "Show connectors", "Ctrl B");
      reopen.setAttribute("aria-expanded", "false");
      reopen.setAttribute("data-rw-tip-side", "right");
      reopen.addEventListener("click", function () { state.listOpen = true; render(); });
      stripTop.appendChild(reopen);
      rail.appendChild(stripTop);
      var dots = el("div", "rw-rail-dots");
      sortedConnectors().forEach(function (c, idx) {
        var d = el("button", "rw-rail-dot" + (c.id === state.cid ? " is-active" : ""));
        d.type = "button";
        d.setAttribute("data-rw-tip", c.name);
        d.setAttribute("aria-label", c.name);
        d.setAttribute("data-rw-tip-side", "right");
        d.setAttribute("data-cid", c.id);
        d.appendChild(sealFor(c, "rw-seal-sm"));
        d.addEventListener("click", function () {
          if (c.id !== state.cid) enter(c.id);
          else guardLeave("", goHome);
        });
        dots.appendChild(d);
      });
      rail.appendChild(dots);
      if (connectionsToggleable()) {
        var stripFoot = el("div", "rw-rail-strip rw-rail-strip-foot");
        var manage = iconButton("rw-rail-toggle rw-rail-manage" + (state.cid ? "" : " is-on"), "connections", "", state.cid ? "Manage connections" : "Close connections");
        manage.setAttribute("data-rw-tip-side", "right");
        manage.setAttribute("aria-expanded", state.cid ? "false" : "true");
        manage.addEventListener("click", toggleConnections);
        stripFoot.appendChild(manage);
        rail.appendChild(stripFoot);
      }
      return rail;
    }
    var top = el("div", "rw-rail-top");
    var tog = iconButton("rw-rail-toggle", "rail", "", "Collapse sidebar", "Ctrl B");
    tog.setAttribute("aria-expanded", "true");
    tog.addEventListener("click", function () {
      state.listOpen = false;
      render();
    });
    top.appendChild(tog);
    top.appendChild(renderRailSearch());
    rail.appendChild(top);

    var scroll = el("div", "rw-rail-scroll");
    if (state.searchStatus) {
      scroll.appendChild(renderRailSearchResults());
    }

    var sec = el("div", "rw-rail-section", "Connectors");
    scroll.appendChild(sec);

    var plist = el("div", "rw-place-list");
    var conns = sortedConnectors();
    if (!conns.length) {
      plist.appendChild(el("p", "rw-rail-empty", "No places yet."));
    }
    conns.forEach(function (c, idx) {
      var active = c.id === state.cid;
      var item = el("div", "rw-place" + (active ? " is-open" : ""));
      var row = el("button", "rw-place-row" + (active && !state.selected && !state.rel ? " is-active" : (active ? " is-current-place" : "")));
      row.type = "button";
      row.setAttribute("data-rw-tip", c.path || c.name);
      row.setAttribute("data-rw-tip-side", "right");
      row.setAttribute("aria-expanded", active ? "true" : "false");
      row.setAttribute("data-cid", c.id);
      row.appendChild(sealFor(c));
      row.appendChild(el("span", "rw-place-name", c.name));
      if (c.starred) row.appendChild(el("span", "rw-place-star", "\u2605"));
      if (c.exists === false) row.appendChild(el("span", "rw-badge-missing", "Missing"));
      if (active) row.appendChild(el("span", "rw-place-caret", "\u25BE"));
      row.addEventListener("click", function () {
        if (active && state.rel) {
          guardLeave("", function () { enterFolder(""); });
        } else if (active && state.selected) {
          guardLeave("", function () { state.selected = ""; state.file = null; render(); });
        } else if (active) {
          guardLeave("", goHome);
        } else {
          enter(c.id);
        }
      });
      item.appendChild(row);

      if (active) {
        var tree = el("div", "rw-place-tree");
        renderTreeLevel(tree, c, "", 0, openAncestors(state.rel));
        bindFilesMenu(tree);
        item.appendChild(tree);
      }
      plist.appendChild(item);
    });
    scroll.appendChild(plist);
    rail.appendChild(scroll);

    var foot = el("div", "rw-rail-foot");
    var addBtn = el("button", "rw-rail-add" + (state.cid ? "" : " is-on"));
    addBtn.type = "button";
    addBtn.setAttribute("aria-expanded", state.cid ? "false" : "true");
    if (!state.cid) addBtn.setAttribute("data-rw-tip", "Back to where you were");
    addBtn.innerHTML = iconSvg("connections", 14);
    addBtn.appendChild(el("span", "", "Manage connections"));
    addBtn.addEventListener("click", toggleConnections);
    foot.appendChild(addBtn);
    rail.appendChild(foot);
    return rail;
  }

  function renderWhisperCrumb(c, includeFolder) {
    if (!c) return null;
    var parts = state.rel ? state.rel.split("/").filter(Boolean) : [];
    if (!parts.length && !includeFolder) return null;
    var nav = el("nav", "rw-crumb");
    nav.setAttribute("aria-label", "Path");
    var rootBtn = el("button", "", c.name);
    rootBtn.type = "button";
    rootBtn.addEventListener("click", function () {
      guardLeave("", function () { enterFolder(""); });
    });
    nav.appendChild(rootBtn);
    var acc = "";
    parts.forEach(function (seg) {
      acc = acc ? acc + "/" + seg : seg;
      nav.appendChild(el("span", "rw-crumb-sep", "/"));
      (function (target) {
        var b = el("button", "", seg);
        b.type = "button";
        b.addEventListener("click", function () {
          guardLeave("", function () {
            if (target === state.rel && state.selected) {
              state.selected = ""; state.file = null; render();
            } else {
              enterFolder(target);
            }
          });
        });
        nav.appendChild(b);
      })(acc);
    });
    return nav;
  }

  /* Manage connections opens the overview and remembers the place it came from, so a second click goes back. */
  var connectionsFrom = "";
  function connectionsReturn() {
    var known = function (id) { return state.connectors.some(function (x) { return x.id === id; }); };
    if (connectionsFrom && known(connectionsFrom)) return connectionsFrom;
    var places = readPlaces().places || {};
    var list = sortedConnectors();
    for (var i = 0; i < list.length; i++) if (places[list[i].id]) return list[i].id;
    return "";
  }
  function connectionsToggleable() { return !!state.cid || !!connectionsReturn(); }
  function openConnections() {
    if (!state.cid) return;
    guardLeave("", function () {
      connectionsFrom = state.cid;
      goHome();
    });
  }
  function toggleConnections() {
    if (state.cid) { openConnections(); return; }
    var back = connectionsReturn();
    if (back) { connectionsFrom = ""; enter(back); }
  }

  function historyPair() {
    var box = el("span", "rw-hist");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "History");
    [["back", "Back", "Alt \u2190"], ["forward", "Forward", "Alt \u2192"]].forEach(function (spec) {
      var b = iconButton("rw-hist-btn", spec[0], "", spec[1], spec[2]);
      b.setAttribute("data-nav", spec[0]);
      b.hidden = !nv || (spec[0] === "back" ? !nv.canBack() : !nv.canFwd());
      b.addEventListener("click", function () { histGo(spec[0] === "back" ? -1 : 1); });
      box.appendChild(b);
    });
    return box;
  }

  function renderCanvasOverview(canvas) {
    var head = el("div", "rw-canvas-head");
    var left = el("div", "rw-canvas-head-left");
    left.appendChild(el("h1", "rw-canvas-title", "Cabinet Overview"));
    left.appendChild(el("p", "rw-canvas-sub", "Connections: the folders connected to this cabinet"));
    head.appendChild(left);
    var acts = el("div", "rw-canvas-actions");
    acts.appendChild(historyPair());
    var add = primaryButton("plus", "Add connector", "Connect a folder", "N");
    add.classList.add("rw-act-new");
    add.addEventListener("click", function () { openAdd(); });
    acts.appendChild(add);
    head.appendChild(acts);
    canvas.appendChild(head);

    var conns = sortedConnectors();
    if (!conns.length) {
      canvas.appendChild(el("p", "rw-empty-note", "No connectors yet. Add a connector to bring a folder in."));
      return;
    }
    var list = el("div", "rw-overview-list");
    conns.forEach(function (c, idx) {
      var card = el("div", "rw-overview-card" + (c.exists === false ? " is-missing" : ""));
      card.setAttribute("data-cid", c.id);
      var main = el("button", "rw-overview-open");
      main.type = "button";
      main.appendChild(sealFor(c));
      var meta = el("span", "rw-overview-meta");
      var topLine = el("span", "rw-overview-name-line");
      topLine.appendChild(el("span", "rw-overview-name", c.name));
      if (c.starred) topLine.appendChild(el("span", "rw-badge-pin", "Pinned"));
      if (c.exists === false) topLine.appendChild(el("span", "rw-badge-missing", "Missing"));
      else if (c.appdata) topLine.appendChild(el("span", "rw-badge-soft", "App data"));
      else topLine.appendChild(el("span", "rw-badge-soft", "Folder"));
      meta.appendChild(topLine);
      var pEl = el("span", "rw-overview-path", c.path);
      pEl.setAttribute("data-rw-tip", c.path);
      pEl.setAttribute("data-rw-tip-clip", "self");
      meta.appendChild(pEl);
      main.appendChild(meta);
      main.addEventListener("click", function () { enter(c.id); });
      card.appendChild(main);

      if (!c.appdata) {
        var ov = iconButton("rw-overflow-btn", "overflow", "", "Place actions");
        ov.setAttribute("aria-label", "Place actions");
        ov.setAttribute("aria-haspopup", "menu");
        ov.addEventListener("click", function (ev) {
          ev.stopPropagation();
          openRwMenu(ov, [
            { label: c.starred ? "Unpin place" : "Pin to top", icon: "pin", run: function () { toggleStar(c); } },
            { label: "Edit connector\u2026", icon: "edit", run: function () { openAdd(c); } },
            { label: "Copy path", icon: "copy-path", run: function () { copyPathSay(c.id, ""); } },
            { sep: true },
            { label: "Remove connector", icon: "trash", danger: true, run: function () { removeConnector(c); } }
          ], c.name + " actions");
        });
        card.appendChild(ov);
      }
      list.appendChild(card);
    });
    canvas.appendChild(list);
  }

  function renderCanvasFolder(canvas, c) {
    var here = state.rel ? state.rel.split("/").pop() : c.name;
    var head = el("div", "rw-canvas-head");
    var left = el("div", "rw-canvas-head-left");
    var crumb = renderWhisperCrumb(c, false);
    if (crumb) left.appendChild(crumb);
    if (state.folderNaming && state.rel) {
      left.appendChild(folderRenameField());
    } else {
      left.appendChild(el("h1", "rw-canvas-title", here));
      var sub = el("p", "rw-canvas-sub", fullPath(state.rel));
      sub.setAttribute("data-rw-tip", fullPath(state.rel));
      sub.setAttribute("data-rw-tip-clip", "self");
      left.appendChild(sub);
    }
    head.appendChild(left);

    var acts = el("div", "rw-canvas-actions");
    acts.appendChild(historyPair());
    var canW = state.writable !== false;
    if (state.rel && canW) {
      var fren = iconButton("rw-action-btn rw-act-rename", "rename", "", "Rename folder", "F2");
      fren.addEventListener("click", function () {
        guardLeave("", function () { state.folderNaming = true; render(); });
      });
      acts.appendChild(fren);
    }
    if (canW) {
      var newBtn = primaryButton("plus", "New", "New file or folder", "N");
      newBtn.classList.add("rw-act-new");
      newBtn.setAttribute("aria-haspopup", "menu");
      newBtn.setAttribute("aria-expanded", "false");
      newBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openRwMenu(newBtn, [
          { label: "New file\u2026", icon: "filePlus", run: function () { createAt("new-file", state.rel, true); } },
          { label: "New roseDOC\u2026", icon: "convert-rose", lg: true, run: function () { createAt("new-rosedoc", state.rel, true); } },
          { label: "New folder\u2026", icon: "folderPlus", run: function () { createAt("new-folder", state.rel, true); } }
        ], "New item");
      });
      acts.appendChild(newBtn);
    } else {
      var ro = el("span", "rw-badge-soft", "Read-only");
      if (state.readonly) ro.setAttribute("data-rw-tip", state.readonly);
      acts.appendChild(ro);
    }

    var ov = iconButton("rw-overflow-btn", "overflow", "", "More actions");
    ov.setAttribute("aria-haspopup", "menu");
    ov.setAttribute("aria-expanded", "false");
    ov.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var items = [{ label: "Copy path", icon: "copy-path", keys: "C", run: function () { copyPathSay(state.cid, state.rel); } }];
      if (!c.appdata) {
        items.push({ sep: true });
        items.push({ label: c.starred ? "Unpin place" : "Pin place", icon: "pin", run: function () { toggleStar(c); } });
        items.push({ label: "Edit connector\u2026", icon: "edit", run: function () { openAdd(c); } });
        items.push({ label: "Remove connector", icon: "trash", danger: true, run: function () { removeConnector(c); } });
      }
      items.push({ sep: true });
      items.push({ label: "Keyboard shortcuts", icon: "keyboard", keys: "?", run: showShortcuts });
      openRwMenu(ov, items, "Folder actions");
    });
    acts.appendChild(ov);
    head.appendChild(acts);
    canvas.appendChild(head);

    var body = el("div", "rw-folder-list");
    if (!state.entries.length) {
      body.appendChild(el("p", "rw-empty-note", "This folder is empty."));
    }
    state.entries.forEach(function (e) {
      var row = el("button", "rw-folder-row");
      row.type = "button";
      row.setAttribute("data-rel", e.rel);
      row.setAttribute("data-name", e.name);
      row.setAttribute("data-kind", e.kind);
      if (e.pack) row.setAttribute("data-pack", "1");
      var ico = el("span", "rw-folder-ico");
      ico.innerHTML = window.TFCView.iconMarkup(e, 15);
      row.appendChild(ico);
      row.appendChild(el("span", "rw-folder-name", e.name));
      row.appendChild(el("span", "rw-folder-kind", isDxe(e) ? ".dxe" : (e.kind === "dir" ? "folder" : (e.ext || (e.kind === "other" ? "file" : e.kind)))));
      row.addEventListener("click", function () {
        if (isDxe(e)) selectDxe(e.rel);
        else if (e.kind === "dir") enterFolder(e.rel);
        else selectFile(e.rel);
      });
      body.appendChild(row);
    });
    bindFilesMenu(body);
    canvas.appendChild(body);
  }

  function renderCanvasDoc(canvas, c) {
    var dxeOpen = !!(state.file && state.file.dxe && state.selected);
    var mdOpen = !dxeOpen && state.file && state.selected && window.TFCMd.isMd(state.file) && !state.file.note;
    var fname = (state.file && state.file.name) || state.selected.split("/").pop();
    var h1Title = mdOpen ? mdHeadingTitle(mdText()) : "";
    var dispTitle = h1Title || fname;

    var head = el("div", "rw-canvas-head");
    var left = el("div", "rw-canvas-head-left");
    var crumb = renderWhisperCrumb(c, true);
    if (crumb) left.appendChild(crumb);
    if (state.naming) {
      left.appendChild(renameField());
    } else {
      left.appendChild(el("h1", "rw-canvas-title", dispTitle));
      if (h1Title && h1Title !== fname) {
        left.appendChild(el("p", "rw-canvas-sub", fname));
      }
    }
    head.appendChild(left);

    var acts = el("div", "rw-canvas-actions");
    acts.appendChild(historyPair());
    var canWrite = state.writable !== false;

    if (!dxeOpen && isRose() && canOpenRose()) {
      var roseBtn = iconButton("rw-action-btn rw-action-btn--rose rw-act-rose", "convert-rose", "", "Open in roseDOC", "O");
      roseBtn.addEventListener("click", function () { editInMed(); });
      acts.appendChild(roseBtn);
    }
    if (!dxeOpen) {
      var popBtn = iconButton("rw-action-btn rw-act-pop", "pop", "", "Pop onto desk", "P");
      popBtn.addEventListener("click", function () { popFile(state.selected, fname); });
      acts.appendChild(popBtn);
    }
    if (!dxeOpen && canWrite) {
      var renBtn = iconButton("rw-action-btn rw-act-rename", "rename", "", "Rename", "F2");
      renBtn.addEventListener("click", function () { state.naming = true; render(); });
      acts.appendChild(renBtn);
    }
    if (isPackage()) {
      var cabBtn = iconButton("rw-action-btn rw-act-cabinets" + (cab.open ? " is-on" : ""), "cabinet-data", "", cab.open ? "Hide cabinet data" : "Cabinet data", "I");
      cabBtn.setAttribute("aria-pressed", cab.open ? "true" : "false");
      cabBtn.addEventListener("click", function () { toggleCab(); });
      acts.appendChild(cabBtn);
    }

    var ov = iconButton("rw-action-btn rw-overflow-btn", "overflow", "", "More actions");
    ov.setAttribute("aria-haspopup", "menu");
    ov.setAttribute("aria-expanded", "false");
    ov.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var items = [];
      if (mdOpen && state.mdMode === "edit") {
        if (mdDirty()) items.push({ label: "Save now", icon: "save", keys: "Ctrl S", run: function () { saveMd(); } });
        items.push({ label: "Preview", icon: "preview", run: function () { state.mdMode = "preview"; render(); } });
        items.push({ sep: true });
      }
      if (!dxeOpen && canWrite && canConvert()) {
        items.push({ label: "Convert to roseDOC", icon: "convert-rose", lg: true, run: function () { convertMd(); } });
      } else if (!dxeOpen && canPack()) {
        items.push({ label: "Convert to Rose image", icon: "convert-rose", lg: true, run: function () { packPicture(state.selected); } });
      }
      if (mdOpen && isRose()) {
        var inCrate = state.mdMode === "crate";
        items.push({ label: inCrate ? "Preview" : "Crate view", icon: inCrate ? "preview" : "crate", run: function () { state.mdMode = inCrate ? "preview" : "crate"; render(); } });
      }
      items.push({ label: "Copy path", icon: "copy-path", keys: "C", run: function () { copyPathSay(state.cid, state.selected); } });
      if (!dxeOpen && canWrite) {
        items.push({ label: "Move to\u2026", icon: "move", run: function () { guardLeave("", function () { openMove(state.selected, fname, "file"); }); } });
      }
      items.push({ sep: true });
      items.push({ label: "Keyboard shortcuts", icon: "keyboard", keys: "?", run: showShortcuts });
      if (!dxeOpen && canWrite) {
        items.push({ sep: true });
        items.push({ label: "Trash", icon: "trash", danger: true, run: function () { guardLeave("", function () { askTrash("file", state.selected, fname); }); } });
      }
      openRwMenu(ov, items, "Document actions");
    });
    acts.appendChild(ov);

    if (mdOpen && canWrite) {
      if (state.mdMode === "edit") {
        var saveBtn = primaryButton("save", mdDirty() ? "Save" : "Done", "Save and finish", "Ctrl S");
        saveBtn.classList.add("rw-act-save");
        saveBtn.addEventListener("click", function () {
          if (mdDirty()) {
            saveMd().then(function () { if (mdDirty()) return; state.mdMode = "preview"; render(); });
          } else {
            state.mdMode = "preview";
            render();
          }
        });
        acts.appendChild(saveBtn);
      } else {
        var editBtn = primaryButton("edit", "Quick Edit", "Edit this page here", "E");
        editBtn.classList.add("rw-act-edit");
        editBtn.addEventListener("click", function () {
          state.mdMode = "edit";
          render();
          focusEditor();
        });
        acts.appendChild(editBtn);
      }
    } else if (dxeOpen || (mdOpen && !canWrite)) {
      acts.appendChild(el("span", "rw-badge-soft", "Read-only"));
    }

    head.appendChild(acts);
    canvas.appendChild(head);

    var body = el("div", "rw-canvas-body view-body");
    var stage = el("div", "stage");
    if (dxeOpen) window.TFCDxe.fill(stage, state.dxe);
    else if (mdOpen) {
      fillMd(stage);
      // Avoid duplicate H1 when the editorial header already displays the document H1
      if (state.mdMode !== "edit" && h1Title) {
        var firstH1 = stage.querySelector(".md > h1:first-child");
        if (firstH1 && firstH1.textContent.trim() === h1Title) firstH1.remove();
      }
    } else if (!(state.file && state.selected && state.file.still && state.file.raw && window.TFCPlate && window.TFCPlate.fill(stage, state.file))) {
      window.TFCView.fill(stage, state.selected ? state.file : null);
      var addPop = function () {
        var card = stage.querySelector(".file-no-preview");
        if (!card || card.querySelector(".file-no-preview-actions")) return;
        var actions = el("div", "file-no-preview-actions");
        var pop = el("button", "file-no-preview-btn", "Pop onto desk");
        pop.type = "button";
        var selectedRel = state.selected;
        pop.addEventListener("click", function () { popFile(selectedRel, fname); });
        actions.appendChild(pop);
        card.appendChild(actions);
      };
      addPop();
      var previewImage = stage.querySelector(":scope > img");
      if (previewImage) previewImage.addEventListener("error", addPop);
    }
    body.appendChild(stage);
    if (cab.open && isPackage() && cab.data && cab.rel === state.selected) body.appendChild(paintCab());
    canvas.appendChild(body);
  }

  function renderOption1() {
    var c = current();
    if (capTitle) capTitle.textContent = "fileCAB";
    document.title = c ? (c.name + " \u00B7 fileCAB") : "fileCAB";

    var shut = state.listOpen === false;
    var body = el("div", "rw-body" + (shut ? " is-rail-shut" : ""));
    body.appendChild(renderRail());

    var canvas = el("main", "rw-canvas");

    var inner = el("div", "rw-canvas-inner");
    if (!c) renderCanvasOverview(inner);
    else if (state.selected && state.file) renderCanvasDoc(inner, c);
    else renderCanvasFolder(inner, c);
    canvas.appendChild(inner);

    body.appendChild(canvas);
    app.appendChild(body);
  }

  // COPY_PATH (ARS-241): preserve native OS path separator ('/' on POSIX, '\\' on Windows).
  function fullPath(rel) {
    var c = current();
    var root = (c && c.path) || "";
    if (!rel) return root;
    var isWin = /^[a-zA-Z]:[\\/]/.test(root) || (root.indexOf("\\") >= 0 && root.charAt(0) !== "/");
    var sep = isWin ? "\\" : "/";
    var tail = String(rel).replace(/[\\/]+/g, sep).replace(isWin ? /^\\+/ : /^\/+/, "");
    return root.replace(/[\\/]+$/, "") + sep + tail;
  }

  function copyText(text) {
    function fallback() {
      return new Promise(function (ok, no) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        var done = false;
        try { done = document.execCommand("copy"); } catch (e) { done = false; }
        document.body.removeChild(ta);
        if (done) ok(); else no();
      });
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(fallback);
    }
    return fallback();
  }

  function copyPathButton(rel, cls, label) {
    var b = el("button", cls, label);
    b.type = "button";
    b.setAttribute("data-rw-tip", "Copy the full path");
    b.setAttribute("aria-label", "Copy path");
    b.addEventListener("click", function (ev) {
      ev.stopPropagation();
      var p = fullPath(rel);
      if (!p) { say("no path to copy", true); return; }
      copyText(p).then(function () {
        b.textContent = "Copied";
        b.classList.add("is-copied");
        say("Copied " + p);
        setTimeout(function () { b.textContent = label; b.classList.remove("is-copied"); }, 1200);
      }, function () { say("could not copy that path", true); });
    });
    return b;
  }

  function newMenu() {
    var wrap = el("div", "conn-menu new-menu");
    var pick = el("button", "", "New \u25BE");
    pick.type = "button";
    pick.setAttribute("data-rw-tip", "New rosedoc or folder here");
    pick.setAttribute("aria-haspopup", "menu");
    pick.setAttribute("aria-expanded", state.newMenu ? "true" : "false");
    pick.addEventListener("click", function (e) {
      e.stopPropagation();
      state.newMenu = !state.newMenu;
      state.connMenu = false;
      render();
    });
    wrap.appendChild(pick);
    if (!state.newMenu) return wrap;
    var drop = el("div", "conn-drop");
    drop.setAttribute("role", "menu");
    drop.addEventListener("click", function (e) { e.stopPropagation(); });
    [["New rosedoc", newRose], ["New folder", newFolder]].forEach(function (it) {
      var b = el("button", "", it[0]);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.addEventListener("click", function () {
        state.newMenu = false;
        render();
        it[1]();
      });
      drop.appendChild(b);
    });
    wrap.appendChild(drop);
    return wrap;
  }

  function newFolder() {
    if (!state.cid) return;
    createAt("new-folder", state.rel || "", false);
  }

  function connectorMenu() {
    var c = current();
    var wrap = el("div", "conn-menu");
    var pick = tint(el("button", "conn-pick"), c);
    if (c) pick.appendChild(el("span", "dot"));
    pick.appendChild(document.createTextNode((c && c.name) || "Connections"));
    pick.type = "button";
    pick.setAttribute("data-rw-tip", "Connections");
    pick.setAttribute("aria-haspopup", "menu");
    pick.setAttribute("aria-expanded", state.connMenu ? "true" : "false");
    pick.addEventListener("click", function (e) {
      e.stopPropagation();
      state.connMenu = !state.connMenu;
      render();
    });
    wrap.appendChild(pick);
    if (!state.connMenu) return wrap;
    var drop = el("div", "conn-drop");
    drop.setAttribute("role", "menu");
    drop.addEventListener("click", function (e) { e.stopPropagation(); });
    if (!state.connectors.length) drop.appendChild(el("p", "empty", "No connectors."));
    sortedConnectors().forEach(function (row) {
      var b = tint(el("button", row.id === state.cid ? "on" : ""), row);
      b.type = "button";
      b.setAttribute("role", "menuitem");
      var nm = el("span", "name");
      nm.appendChild(el("span", "dot"));
      if (row.starred) nm.appendChild(el("span", "star", "\u2605 "));
      nm.appendChild(document.createTextNode((row.icon && !row.icon_file ? row.icon + " " : "") + row.name));
      b.appendChild(nm);
      b.appendChild(el("span", "path", row.path));
      b.addEventListener("click", function () {
        state.connMenu = false;
        if (row.id === state.cid) { render(); return; }
        enter(row.id);
      });
      drop.appendChild(b);
    });
    var add = el("button", "menu-add", "Add connector");
    add.type = "button";
    add.addEventListener("click", function () {
      state.connMenu = false;
      render();
      openAdd();
    });
    var manage = el("button", "", "Manage connectors");
    manage.type = "button";
    manage.addEventListener("click", function () {
      state.connMenu = false;
      guardLeave("", goHome);
    });
    drop.appendChild(add);
    drop.appendChild(manage);
    wrap.appendChild(drop);
    return wrap;
  }

  function crumbs(c) {
    var box = el("div", "crumbs");
    var root = el("button", "", (c && c.name) || "folder");
    root.type = "button";
    root.addEventListener("click", function () { enterFolder(""); });
    box.appendChild(root);
    var acc = "";
    (state.rel ? state.rel.split("/") : []).forEach(function (part, i, all) {
      acc = acc ? acc + "/" + part : part;
      box.appendChild(document.createTextNode(" / "));
      if (i === all.length - 1) {
        box.appendChild(el("span", "here", part));
      } else {
        var at = acc;
        var b = el("button", "", part);
        b.type = "button";
        b.addEventListener("click", function () { enterFolder(at); });
        box.appendChild(b);
      }
    });
    return box;
  }

  function mdText() {
    if (state.mdDraft != null) return state.mdDraft;
    return (state.file && state.file.text) || "";
  }

  function mdDirty() {
    return !!(state.file && window.TFCMd.isMd(state.file) && state.mdDraft != null &&
      state.mdDraft !== (state.file.text || ""));
  }

  function modeToggle() {
    var box = el("span", "mode");
    var modes = [["preview", "Preview"], ["edit", "Quick Edit"]];
    if (isRose()) modes.push(["crate", "Crate"]);
    if (state.mdMode === "crate" && !isRose()) state.mdMode = "preview";
    modes.forEach(function (pair) {
      var b = el("button", state.mdMode === pair[0] ? "on" : "", pair[1]);
      b.type = "button";
      b.addEventListener("click", function () {
        state.mdMode = pair[0];
        render();
      });
      box.appendChild(b);
    });
    if (state.mdMode === "edit") {
      var save = el("button", "save", "Save");
      save.type = "button";
      save.addEventListener("click", function () { saveMd(); });
      box.appendChild(save);
    }
    return box;
  }

  function fillMd(stage) {
    var text = mdText();
    if (state.mdMode === "crate" && isRose()) {
      fillCrate(stage);
      return;
    }
    if (state.mdMode === "edit") {
      stage.className = "stage editing";
      var area = document.createElement("textarea");
      area.className = "editor";
      area.value = text;
      area.addEventListener("input", function () {
        var was = mdDirty();
        state.mdDraft = area.value;
        var now = mdDirty();
        var lab = app.querySelector(".rw-act-save span");
        if (lab) lab.textContent = now ? "Save" : "Done";
        if (now && !was) say("Unsaved");
      });
      stage.appendChild(area);
      return;
    }
    var box = el("div", "md");
    var rose = !!(state.file && (state.file.rosedoc || state.file.ext === ".rosedoc"));
    var rel = (state.file && state.file.rel) || state.selected || "";
    window.TFCMd.render(box, text, {
      asset: window.TFCMd.assetFor(state.cid, rel, rose)
    });
    stage.appendChild(box);
  }

  /* CRATE_VIEW 20261021: read-only crate report, shaped like a crate lookup.
     Local package data only; edits stay in the Cabinets panel. */
  var crateCache = { key: "", data: null };
  var BIN_KEY = "tfc.crateBins";
  var BIN_OK = { rel: 1, word: 1, list: 1 };

  function binMode() {
    try { var v = localStorage.getItem(BIN_KEY); if (BIN_OK[v]) return v; } catch (err) { /* default */ }
    return "rel";
  }

  function crateWhen(at) {
    var d = new Date(Number(at) * 1000);
    if (isNaN(d.getTime())) return String(at || "");
    return d.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function crateVal(v) {
    if (v === true) return "yes";
    if (v === false) return "no";
    if (Array.isArray(v)) return v.map(crateVal).join(", ");
    if (v && typeof v === "object") return Object.keys(v).map(function (k) { return k + ": " + crateVal(v[k]); }).join(", ");
    return v == null ? "" : String(v);
  }

  function chest(label, n, layout) {
    var box = el("details", "crate-chest" + (layout ? " " + layout : ""));
    box.open = true;
    var sum = el("summary", "crate-chest-head");
    sum.appendChild(el("span", "crate-chest-name", label));
    sum.appendChild(el("span", "crate-chest-n", String(n)));
    box.appendChild(sum);
    var list = el("ul", "crate-hits");
    box.appendChild(list);
    return { box: box, list: list };
  }

  function rowHit(list, mark, val, cls) {
    var li = el("li", "crate-hit" + (cls ? " " + cls : ""));
    li.appendChild(el("span", "crate-mark", mark));
    li.appendChild(el("span", "crate-val", val));
    list.appendChild(li);
  }

  function threadBins(threads) {
    var wrap = el("div", "crate-bins");
    var mode = binMode();
    wrap.setAttribute("data-crate-bin-mode", mode);
    var bar = el("div", "crate-bin-bar");
    ["rel", "word", "list"].forEach(function (m) {
      var b = el("button", "crate-bin-btn", m);
      b.type = "button";
      b.setAttribute("aria-pressed", m === mode ? "true" : "false");
      b.addEventListener("click", function () {
        try { localStorage.setItem(BIN_KEY, m); } catch (err) { /* only a preference */ }
        var fresh = threadBins(threads);
        wrap.parentNode.replaceChild(fresh, wrap);
      });
      bar.appendChild(b);
    });
    wrap.appendChild(bar);
    if (mode === "list") {
      var ul = el("ul", "crate-hits");
      threads.forEach(function (t) {
        var li = el("li", "crate-hit crate-chain");
        li.appendChild(el("span", "crate-word", t.from || "—"));
        li.appendChild(el("span", "crate-rel", t.rel || "—"));
        li.appendChild(el("span", "crate-word", t.to || ""));
        ul.appendChild(li);
      });
      wrap.appendChild(ul);
      return wrap;
    }
    // rel: subject → connector → targets. word: target → connector → subjects.
    var groups = {};
    threads.forEach(function (t) {
      var head = (mode === "word" ? t.to : t.from) || "—";
      var other = (mode === "word" ? t.from : t.to) || "";
      var rel = t.rel || "—";
      var g = groups[head] || (groups[head] = {});
      var tos = g[rel] || (g[rel] = []);
      if (other && tos.indexOf(other) < 0) tos.push(other);
    });
    var sortKeys = function (o) { return Object.keys(o).sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; }); };
    sortKeys(groups).forEach(function (head) {
      var sub = el("div", "crate-subject");
      sub.appendChild(el("div", "crate-subject-word", head));
      var bins = el("div", "crate-bin-row");
      sortKeys(groups[head]).forEach(function (rel) {
        var bin = el("div", "crate-bin");
        bin.appendChild(el("div", "crate-rel", rel));
        var chips = el("ul", "crate-chips");
        groups[head][rel].forEach(function (w) { chips.appendChild(el("li", "crate-chip", w)); });
        bin.appendChild(chips);
        bins.appendChild(bin);
      });
      sub.appendChild(bins);
      wrap.appendChild(sub);
    });
    return wrap;
  }

  function paintCrate(box, d) {
    box.textContent = "";
    var mast = el("header", "crate-mast");
    mast.appendChild(el("p", "crate-sys", "crate · read only"));
    mast.appendChild(el("h1", "crate-title", d.title || "rosedoc"));
    var bits = [d.crate, d.path].filter(Boolean);
    if (bits.length) mast.appendChild(el("p", "crate-sub", bits.join(" · ")));
    box.appendChild(mast);
    /* CRATE_PREVIEW 20261022: about the first 500 characters of file.md's body (no YAML header). */
    var page = String((state.file && state.file.text) || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    page = page.replace(/^---\n[\s\S]*?\n---[^\n]*(\n|$)/, "").replace(/\n{3,}/g, "\n\n").trim();
    if (page) {
      if (page.length > 500) {
        var cut = page.slice(0, 500);
        var sp = cut.search(/\s\S*$/);
        page = (sp > 400 ? cut.slice(0, sp) : cut).replace(/[\s.,;:]+$/, "") + "\u2026";
      }
      box.appendChild(el("p", "crate-preview", page));
    }
    var any = false;
    var add = function (c) { box.appendChild(c.box); any = true; };

    var heads = d.headers || {};
    var hk = Object.keys(heads).filter(function (k) { return crateVal(heads[k]) !== ""; });
    if (hk.length) {
      var h = chest("headers", hk.length);
      hk.forEach(function (k) { rowHit(h.list, k, crateVal(heads[k])); });
      add(h);
    }
    [["io", "librarian"], ["cu", "gamemaker"], ["ab", "detective"], ["dx", "developer"]].forEach(function (pair) {
      var rows = ((pair[0] === "cu" ? (d.cu || {}).fields : d[pair[0]]) || [])  /* CRATE_CU 20261022 */.filter(function (f) { return f && f.label; });
      if (!rows.length) return;
      var c = chest(pair[1], rows.length, "house-" + pair[0]);
      rows.forEach(function (f) { rowHit(c.list, f.label, crateVal(f.value)); });
      add(c);
    });
    var stamps = d.tps || [];
    if (stamps.length) {
      var t = chest("tps", stamps.length, "house-tps");
      stamps.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (s) {
        rowHit(t.list, s.title, crateWhen(s.at), "crate-stamp");
      });
      add(t);
    }
    var cu = d.cu || {};
    var notes = d.notes || [];
    if (notes.length) {
      var n = chest("notes", notes.length, "is-tiles");
      var ids = {};
      notes.forEach(function (x) { if (x.id) ids[x.id] = true; });
      var kids = {};
      notes.forEach(function (x) { if (x.on && ids[x.on] && x.on !== x.id) (kids[x.on] = kids[x.on] || []).push(x); });
      var tile = function (note, depth) {
        var li = el("li", "crate-tile house-" + (note.house || "") + (depth ? " is-child" : ""));
        li.tabIndex = 0;
        li.appendChild(el("span", "crate-tile-house", String(note.house || "").toUpperCase()));
        if (depth && note.rel) li.appendChild(el("span", "crate-tile-rel", note.rel));
        li.appendChild(el("span", "crate-tile-title", note.title || "note"));
        if (note.classification) li.appendChild(el("span", "crate-tile-class", note.classification));
        if (note.on && !ids[note.on]) li.appendChild(el("span", "crate-tile-orphan", "orphaned from " + note.on.slice(0, 4)));
        if (note.conflict) li.appendChild(el("span", "crate-two", "⚠ two versions"));
        if (note.body) li.appendChild(el("div", "crate-peek", note.body));
        if (note.id) {
          li.classList.add("is-open-able");
          li.addEventListener("click", function (e) { e.stopPropagation(); openMini(note.id); });
          li.addEventListener("keydown", function (e) { if (e.key === "Enter") openMini(note.id); });
        }
        var mine = (kids[note.id] || []).slice().sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
        if (!mine.length) return li;
        var fam = el("li", "crate-family");
        var inner = el("ul", "crate-family-list");
        inner.appendChild(li);
        var stem = el("ul", "crate-stem house-" + (note.house || ""));
        mine.forEach(function (k) { stem.appendChild(tile(k, depth + 1)); });
        inner.appendChild(stem);
        fam.appendChild(inner);
        return fam;
      };
      notes.forEach(function (note) {
        if (note.on && ids[note.on] && note.on !== note.id) return;
        n.list.appendChild(tile(note, 0));
      });
      add(n);
    }
    var pins = (cu.pins || []).map(function (p) { return p.leaf || p.id; }).filter(Boolean);
    if (pins.length) {
      var p = chest("as pin", pins.length, "is-chips");
      pins.forEach(function (w) { p.list.appendChild(el("li", "crate-chip", w)); });
      add(p);
    }
    var threads = cu.threads || [];
    if (threads.length) {
      var th = chest("as thread", threads.length, "house-cu");
      th.box.removeChild(th.list);
      th.box.appendChild(threadBins(threads));
      add(th);
    }
    if (!any) box.appendChild(el("p", "crate-void", "nothing in the cabinets yet."));
  }

  /* NOTE_CHIPS 20261021: a note's own mini crate, in a drawer. */
  function openMini(id) {
    var old = document.querySelector(".mini-crate");
    if (old) old.remove();
    var box = el("aside", "mini-crate");
    var shut = el("button", "ghost mini-shut", "Close");
    shut.type = "button";
    shut.addEventListener("click", function () { box.remove(); });
    box.appendChild(shut);
    box.appendChild(el("p", "crate-void", "opening the note…"));
    document.body.appendChild(box);
    api("/api/note?id=" + encodeURIComponent(id)).then(function (j) {
      while (box.childNodes.length > 1) box.removeChild(box.lastChild);
      if (!j.ok || !j.note) { box.appendChild(el("p", "crate-void", j.error || "could not open that note")); return; }
      var n = j.note;
      box.setAttribute("data-house", n.house || "");
      box.appendChild(el("p", "crate-sys", "note chip · " + (n.type || "") + " · rev " + n.rev));
      box.appendChild(el("h2", "crate-title", n.title || "note"));
      if (n.parent) {
        var up = el("button", "mini-link", "↳ " + (n.rel || "insight") + " on " + n.parent.title);
        up.type = "button";
        up.addEventListener("click", function () { openMini(n.parent.id); });
        box.appendChild(up);
      }
      var meta = chest("meta", "");
      [["house", String(n.house || "").toUpperCase()], ["classification", n.classification], ["author", n.author],
       ["created", crateWhen(n.created)], ["updated", crateWhen(n.updated)], ["id", n.id]].forEach(function (r) {
        if (r[1]) rowHit(meta.list, r[0], r[1]);
      });
      box.appendChild(meta.box);
      if (n.body) box.appendChild(el("div", "mini-body", n.body));
      if ((n.pins || []).length) {
        var p = chest("pins", n.pins.length, "is-chips");
        n.pins.forEach(function (w) { p.list.appendChild(el("li", "crate-chip", w)); });
        box.appendChild(p.box);
      }
      if ((n.threads || []).length) {
        var t = chest("threads", n.threads.length, "house-cu");
        n.threads.forEach(function (x) { rowHit(t.list, x.rel, x.word, "crate-chain"); });
        box.appendChild(t.box);
      }
      if ((n.answered_by || []).length) {
        var a = chest("answered by", n.answered_by.length);
        n.answered_by.forEach(function (k) {
          var li = el("li", "crate-hit");
          var b = el("button", "mini-link", k.title);
          b.type = "button";
          b.addEventListener("click", function () { openMini(k.id); });
          li.appendChild(el("span", "crate-mark", k.rel || "insight"));
          li.appendChild(b);
          a.list.appendChild(li);
        });
        box.appendChild(a.box);
      }
      (n.versions || []).forEach(function (v) {
        var o = v.note || {};
        var c = chest("⚠ two versions", 2, "is-two");
        var pair = el("div", "mini-two");
        [["this one (master)", n, "master"], ["that one", o, "other"]].forEach(function (side) {
          var col = el("div", "mini-side");
          col.appendChild(el("p", "crate-sys", side[0] + " · rev " + (side[1].rev || "?") + " · " + crateWhen(side[1].updated)));
          col.appendChild(el("div", "mini-body", side[1].body || ""));
          var keep = el("button", "", side[2] === "master" ? "Keep this one" : "Keep that one");
          keep.type = "button";
          keep.addEventListener("click", function () { resolveNote(n.id, side[2]); });
          col.appendChild(keep);
          pair.appendChild(col);
        });
        c.box.appendChild(pair);
        var both = el("button", "ghost", "Keep both as sibling notes");
        both.type = "button";
        both.addEventListener("click", function () { resolveNote(n.id, "both"); });
        c.box.appendChild(both);
        box.appendChild(c.box);
      });
      if ((n.shadowed_versions || []).length) {
        var sh = chest("shadowed versions", n.shadowed_versions.length, "is-quiet");
        sh.box.open = false;
        n.shadowed_versions.forEach(function (v) { rowHit(sh.list, "rev " + v.rev, v.body || ""); });
        box.appendChild(sh.box);
      }
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function resolveNote(id, keep) {
    api("/api/note/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: id, keep: keep })
    }).then(function (j) {
      if (!j.ok) { say(j.error || "could not settle that note", true); return; }
      say("settled");
      crateCache = { key: "", data: null };
      if (cab.open) loadCab(); else render();
      openMini(id);
    });
  }

  function fillCrate(stage) {
    var box = el("article", "crate");
    stage.appendChild(box);
    var cid = state.cid;
    var rel = state.selected;
    var key = fileKey(cid, rel);
    if (crateCache.key === key && crateCache.data) {
      paintCrate(box, crateCache.data);
    } else {
      box.appendChild(el("p", "crate-void", "opening the crate…"));
    }
    api("/api/crate.json?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
      if (state.cid !== cid || state.selected !== rel || state.mdMode !== "crate") return;
      if (!j.ok) { box.textContent = ""; box.appendChild(el("p", "crate-void", j.error || "could not open the crate")); return; }
      var same = crateCache.key === key && JSON.stringify(crateCache.data) === JSON.stringify(j);
      crateCache = { key: key, data: j };
      if (!same) paintCrate(box, j);
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function canOpenRose() {
    var host = window.pywebview && window.pywebview.api;
    return !!(window.__DESK_EMBED && host && typeof host.open_rom === "function");
  }
  function editInMed() {
    var folder = state.file && state.file.folder;
    if (!folder) {
      say("That roseDOC has no folder yet", true);
      return;
    }
    var go = function () {
      var host = window.pywebview && window.pywebview.api;
      if (!host || typeof host.open_rom !== "function") {
        say("Reload the desk to open this in roseDOC", true);
        return;
      }
      host.open_rom("cc.rdm", folder);
      say("Opening in roseDOC");
    };
    if (mdDirty()) saveMd().then(function () { if (!mdDirty()) go(); });
    else go();
  }

  function saveMd() {
    if (!state.file || !state.selected) return Promise.resolve();
    var text = mdText();
    var cid = state.cid;
    var rel = state.selected;
    say("Saving…");
    return api("/api/file?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text })
    }).then(function (j) {
      if (state.cid !== cid || state.selected !== rel) return;
      if (!j.ok) { say(j.error || "could not save", true); return; }
      state.mdDraft = text;
      if (state.file) state.file.text = text;
      say("Saved");
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function selectedEntry() {
    for (var i = 0; i < state.entries.length; i++) {
      if (state.entries[i].rel === state.selected) return state.entries[i];
    }
    return null;
  }

  function canConvert() {
    if (!state.file || state.file.rosedoc || state.file.ext === ".rosedoc") return false;
    var ext = String(state.file.ext || "").toLowerCase();
    return ext === ".md" || ext === ".markdown";
  }

  function convertButton() {
    var b = el("button", "", "Convert");
    b.type = "button";
    b.setAttribute("data-rw-tip", "Turn this markdown into a rosedoc");
    b.addEventListener("click", convertMd);
    return b;
  }

  function convertMd() {
    var cid = state.cid;
    var rel = state.selected;
    function go() {
      say("Converting…");
      api("/api/convert?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }).then(function (j) {
        if (state.cid !== cid) return;
        if (!j.ok) { say(j.error || "could not convert that file", true); return; }
        state.justConverted = true;
        invalidateTree(cid);
        openFile(j.rel);
        loadList();
      }).catch(function () { say("the cabinet did not answer", true); });
    }
    if (mdDirty()) {
      saveMd().then(function () {
        if (mdDirty()) return;
        go();
      });
      return;
    }
    go();
  }

  /* ROSEIMG1 20261125: pack a plain picture into a still (name.<her word>) in the same spot. */
  function canPack() {
    return !!(state.file && state.file.pack && state.file.word && state.writable !== false);
  }

  function packButton() {
    var b = el("button", "vb-ico", "");
    b.type = "button";
    b.setAttribute("data-rw-tip", "Pack this picture into a ." + state.file.word + " crate, in this folder");
    var icon = svgIco("pack");
    if (icon) b.appendChild(icon);
    b.appendChild(el("span", "", "Pack"));
    b.addEventListener("click", function () { packPicture(state.selected); });
    return b;
  }

  function packPicture(rel) {
    var cid = state.cid;
    if (!cid || !rel) return;
    say("Packing\u2026");
    api("/api/pack?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    }).then(function (j) {
      if (state.cid !== cid) return;
      if (!j.ok) { say(j.error || "could not pack that picture", true); return; }
      state.justPacked = j.name || "";
      invalidateTree(cid);
      openFile(j.rel);
      loadList();
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function isRose() {
    var e = selectedEntry();
    if (e && e.ext === ".rosedoc") return true;
    return !!(state.file && (state.file.rosedoc || state.file.ext === ".rosedoc"));
  }

  /* A rosedoc, or a still (her names.yaml word): both keep the same cabinet files, so both take the Cabinets panel. */
  function isPackage() {
    if (isRose()) return true;
    return !!(state.file && state.file.still && state.selected);
  }

  /* ROSEIMG1 20261125 (4b): the plate (plate.js) asks the app for these. It edits only title and caption itself;
     every other edit is a door into the Cabinets panel. */
  function openCabAt(house, focus) {
    if (!isPackage() || !state.selected) return;
    var h = CAB_HINT[house] ? house : "io";
    if (cab.house !== h) { cab.house = h; blankDrafts(); }
    ensureDraft();
    cab.focus = focus || "";
    if (focus === "loom") openFold("loom");
    if (cab.data && cab.rel === state.selected) { cab.open = true; render(); }
    else loadCab();
  }

  function openStillAt(c, p) {
    if (c && p) openSearchHit({ c: c, rel: p, kind: "file" });
  }

  /* STEP4D1 20261125: jumps between roms. Inside the desk, open_rom(sku, crate) is how one rom opens another at a
     crate (the desk opens the rom, then posts "open-path"). Outside the desk, ask this window's host for a window,
     else open a tab, on ?crate=. Under the Surface /rom/ door the sibling lives at /rom/<sku>/. */
  function crateOf(raw) {
    var m = String(raw || "").trim().match(/^(?:crate\.)?([0-9A-Fa-f]{16})$/);
    return m ? "crate." + m[1].toUpperCase() : "";
  }
  function openInRom(sku, crate, base) {
    var host = window.pywebview && window.pywebview.api;
    if (host && typeof host.open_rom === "function") { host.open_rom(sku, crate); return true; }
    var root = location.pathname.indexOf("/rom/") === 0 ? "/rom/" + sku + "/" : String(base || "").replace(/\/+$/, "") + "/";
    if (root === "/") return false;
    var url = root + "?crate=" + encodeURIComponent(crate);
    if (host && typeof host.new_window === "function") {
      var r = host.new_window(url, 1100, 760, 600, 420, "", "");
      if (!(r && String(r).indexOf("err") === 0)) return true;
    }
    return !!window.open(url, "_blank", "noopener");
  }
  function openCardAt(crate, dbxUrl) {
    var id = crateOf(crate);
    if (!id) return;
    say(openInRom("cc.dbx", id, dbxUrl) ? "Opening in DATBOX" : "Could not open DATBOX", false);
  }
  /* a picture by crate: the other roms (DATBOX's "open") land here. Not found says so and stays put. */
  function openCrate(raw) {
    var id = crateOf(raw);
    if (!id) return Promise.resolve(false);
    return api("/api/pictures/resolve?crate=" + encodeURIComponent(id)).then(function (j) {
      if (!j || !j.ok || !j.connection || !j.rel) { say("No picture with that crate in your connections", true); return false; }
      openStillAt(j.connection, j.rel);
      return true;
    }).catch(function () { say("the cabinet did not answer", true); return false; });
  }
  function dropCrateParam() {
    try {
      var u = new URL(location.href);
      u.searchParams.delete("crate");
      var h = new URLSearchParams(u.hash.replace(/^#/, ""));
      h.delete("crate");
      var hs = h.toString();
      u.hash = hs ? "#" + hs : "";
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (e) {}
  }
  function crateFromUrl() {
    try {
      return crateOf(new URLSearchParams(location.search).get("crate")) ||
        crateOf(new URLSearchParams(location.hash.replace(/^#/, "")).get("crate"));
    } catch (e) { return ""; }
  }

  if (window.TFCPlate) {
    window.TFCPlate.setHost({
      cid: function () { return state.cid; },
      writable: function () { return state.writable !== false; },
      api: api,
      say: say,
      openCab: openCabAt,
      openStill: openStillAt,
      openCard: openCardAt,
      updateFace: function (face) {
        if (state.file && state.file.still && face) {
          state.file.still.title = face.title;
          state.file.still.caption = face.caption;
        }
      }
    });
  }

  function typingTarget(node) {
    if (!node || !node.tagName) return false;
    var tag = node.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node.isContentEditable;
  }

  function guardLeave(nextRel, then) {
    if (nextRel && nextRel === cab.rel) { then(); return; }
    var wait = cabSave || Promise.resolve(true);
    wait.then(function () {
      if (!cab.dirty) { then(); return; }
      rwConfirm("Save cabinet changes before leaving this page?", { ok: "Save", cancel: "Stay" }).then(function (yes) {
        if (!yes) {
          state.reveal = false;
          return;
        }
        saveCab().then(function (ok) {
          if (ok) then();
          else state.reveal = false;
        });
      });
    });
  }

  function clearCab() {
    cab.open = false;
    cab.rel = "";
    cab.data = null;
    cab.dirty = false;
    cab.draft = null;
    cab.base = null;
    cab.stale = false;
    cab.staleMsg = "";
    cab.clashes = [];
  }

  function goHome() {
    writePlace();
    state.cid = "";
    state.rel = "";
    state.entries = [];
    state.selected = "";
    state.file = null;
    state.mdMode = "preview";
    state.mdDraft = null;
    state.connMenu = false;
    clearCab();
    writePlace();
    render();
  }

  function goUp() {
    if (!state.rel) return;
    var i = state.rel.lastIndexOf("/");
    enterFolder(i < 0 ? "" : state.rel.slice(0, i));
  }

  function step(delta) {
    var rows = state.entries;
    if (!rows.length) return;
    var i = -1;
    for (var n = 0; n < rows.length; n++) if (rows[n].rel === state.selected) i = n;
    var j = i < 0 ? (delta > 0 ? 0 : rows.length - 1) : i + delta;
    if (j < 0 || j >= rows.length) return;
    var entry = rows[j];
    if (isDxe(entry)) { selectDxe(entry.rel, true); return; }
    if (entry.kind === "dir") {
      guardLeave("", function () {
        state.reveal = true;
        state.selected = entry.rel;
        state.file = null;
        state.mdMode = "preview";
        state.mdDraft = null;
        clearCab();
        render();
      });
      return;
    }
    selectFile(entry.rel, true);
  }

  var CAB_HINT = {
    io: "Librarian. Fields and notes on this page.",
    cu: "Gamemaker. Words, threads, fields, and notes.",
    ab: "Detective. Fields and notes on this page.",
    dx: "Developer. Fields and notes on this page.",
    tps: "Stamps. When this page happened, and notes."
  };
  var FIELD_TYPES = [["input", "Line"], ["textbox", "Text"], ["bool", "Yes or no"], ["time", "When"]];
  var GRAINS = [["day", "Day"], ["clock", "Clock"], ["hour", "Hour"], ["month", "Month"], ["year", "Year"]];

  function fileCab() {
    cab.dirty = true;
    var focus = cab.focus;
    render();
    cab.focus = focus;
    return saveCab();
  }

  function blankDrafts() {
    cab.draft = {
      field: { edit: -1, type: "input", label: "", value: "" },
      stamp: { edit: -1, title: "", at: Math.floor(Date.now() / 1000), grain: "day" },
      loom: { from: "", rel: "", to: "" },
      note: { edit: null, title: "", classification: "", body: "", on: "", rel: "", pins: "", threads: "" }
    };
  }

  function ensureDraft() {
    if (!cab.draft) blankDrafts();
  }

  function openFold(key) {
    if (!cab.folds) cab.folds = {};
    cab.folds[key] = true;
  }

  function foldForm(box, title, key) {
    if (!cab.folds) cab.folds = {};
    var open = !!cab.folds[key];
    var head = el("button", "cab-fold" + (open ? " is-open" : ""), title);
    head.type = "button";
    head.setAttribute("aria-expanded", open ? "true" : "false");
    head.addEventListener("click", function () {
      cab.folds[key] = !open;
      render();
    });
    box.appendChild(head);
    return open;
  }

  function typeName(kind) {
    for (var i = 0; i < FIELD_TYPES.length; i++) {
      if (FIELD_TYPES[i][0] === kind) return FIELD_TYPES[i][1];
    }
    return kind || "Line";
  }

  function grainName(kind) {
    for (var i = 0; i < GRAINS.length; i++) {
      if (GRAINS[i][0] === kind) return GRAINS[i][1];
    }
    return kind || "Day";
  }

  function fmtWhen(ts) {
    var n = Number(ts);
    var d = new Date(n * 1000);
    if (!n || isNaN(d.getTime())) return "";
    return d.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
    });
  }

  function fmtField(field) {
    var kind = field.type || "input";
    var val = field.value;
    if (kind === "bool") return val ? "yes" : "no";
    if (kind === "time") {
      var n = Number(val);
      if (n && String(val).trim() === String(n)) return fmtWhen(n);
      return String(val == null ? "" : val);
    }
    return String(val == null ? "" : val);
  }

  function houseNotes(house) {
    var notes = (cab.data && cab.data.notes) || [];
    return notes.filter(function (n) { return n && n.house === house; });
  }

  function unixToLocal(ts) {
    var d = new Date(Number(ts) * 1000);
    if (isNaN(d.getTime())) return "";
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function localToUnix(s) {
    if (!s) return 0;
    var d = new Date(s);
    if (isNaN(d.getTime())) return 0;
    return Math.floor(d.getTime() / 1000);
  }

  function lineInput(value, on) {
    var input = document.createElement("input");
    input.type = "text";
    input.value = value == null ? "" : String(value);
    input.autocomplete = "off";
    input.addEventListener("input", function () { on(input.value); });
    return input;
  }

  function areaInput(value, on) {
    var area = document.createElement("textarea");
    area.value = value == null ? "" : String(value);
    area.spellcheck = true;
    area.addEventListener("input", function () { on(area.value); });
    return area;
  }

  function pickInput(options, value, on) {
    var sel = document.createElement("select");
    options.forEach(function (pair) {
      var opt = document.createElement("option");
      opt.value = pair[0];
      opt.textContent = pair[1];
      sel.appendChild(opt);
    });
    sel.value = value;
    sel.addEventListener("change", function () { on(sel.value); });
    return sel;
  }

  function labeled(name, control) {
    var lab = el("label", "cab-lab");
    lab.appendChild(el("span", "", name));
    lab.appendChild(control);
    return lab;
  }

  function formActions(editing, onCancel) {
    var row = el("div", "cab-actions");
    var add = el("button", "", editing ? "Keep" : "Add");
    add.type = "submit";
    row.appendChild(add);
    if (editing) {
      var cancel = el("button", "ghost", "Cancel");
      cancel.type = "button";
      cancel.addEventListener("click", function () { onCancel(); });
      row.appendChild(cancel);
    }
    return row;
  }

  function printTools(onEdit, onRemove) {
    var tools = el("span", "cab-tools");
    if (onEdit) {
      var edit = el("button", "ghost", "Edit");
      edit.type = "button";
      edit.addEventListener("click", onEdit);
      tools.appendChild(edit);
    }
    var remove = el("button", "ghost", "Remove");
    remove.type = "button";
    remove.addEventListener("click", onRemove);
    tools.appendChild(remove);
    return tools;
  }

  function fieldValueControl(d) {
    if (d.type === "bool") {
      var check = document.createElement("input");
      check.type = "checkbox";
      check.checked = !!d.value;
      check.addEventListener("change", function () { d.value = check.checked; });
      var lab = el("label", "check");
      lab.appendChild(check);
      lab.appendChild(document.createTextNode(" yes"));
      return lab;
    }
    if (d.type === "textbox") {
      var area = areaInput(d.value, function (v) { d.value = v; });
      area.placeholder = "the value";
      return area;
    }
    var input = lineInput(d.value, function (v) { d.value = v; });
    input.placeholder = d.type === "time" ? "unix or 2026-08-30 15:00" : "the value";
    return input;
  }

  function commitField(house) {
    var d = cab.draft.field;
    var editing = d.edit >= 0;
    var label = String(d.label || "").trim();
    if (!label) { say("a field needs a label", true); return; }
    var sec = cab.data[house] || (cab.data[house] = { fields: [] });
    if (!sec.fields) sec.fields = [];
    var item = {
      type: d.type || "input",
      label: label,
      value: d.type === "bool" ? !!d.value : (d.value == null ? "" : d.value)
    };
    if (editing && sec.fields[d.edit]) sec.fields[d.edit] = item;
    else sec.fields.push(item);
    cab.draft.field = { edit: -1, type: "input", label: "", value: "" };
    cab.focus = "field";
    fileCab();
  }

  function paintFields(box, house) {
    ensureDraft();
    var sec = cab.data[house] || (cab.data[house] = { fields: [] });
    if (!sec.fields) sec.fields = [];
    var d = cab.draft.field;
    var formOpen = foldForm(box, "Fields", "field");
    var form = el("form", "cab-form");
    form.addEventListener("submit", function (e) { e.preventDefault(); commitField(house); });
    var type = pickInput(FIELD_TYPES, d.type || "input", function (v) {
      d.type = v;
      if (v === "bool") d.value = !!d.value;
      render();
    });
    form.appendChild(labeled("type", type));
    var label = lineInput(d.label, function (v) { d.label = v; });
    label.placeholder = "author";
    label.setAttribute("data-draft", "field");
    form.appendChild(labeled("label", label));
    form.appendChild(labeled("value", fieldValueControl(d)));
    form.appendChild(formActions(d.edit >= 0, function () {
      cab.draft.field = { edit: -1, type: "input", label: "", value: "" };
      cab.focus = "field";
      render();
    }));
    if (formOpen) box.appendChild(form);
    sec.fields.forEach(function (field, index) {
      var row = el("div", "cab-print");
      var head = el("div", "cab-print-head");
      head.appendChild(el("span", "cab-type", typeName(field.type)));
      head.appendChild(el("span", "cab-label", field.label || ""));
      head.appendChild(printTools(function () {
        cab.draft.field = {
          edit: index,
          type: field.type || "input",
          label: field.label || "",
          value: field.value
        };
        openFold("field");
        cab.focus = "field";
        render();
      }, function () {
        sec.fields.splice(index, 1);
        if (cab.draft.field.edit === index) cab.draft.field = { edit: -1, type: "input", label: "", value: "" };
        fileCab();
      }));
      row.appendChild(head);
      var shown = fmtField(field);
      if (shown) row.appendChild(el("div", "cab-value", shown));
      box.appendChild(row);
    });
  }

  function commitStamp() {
    var d = cab.draft.stamp;
    var editing = d.edit >= 0;
    var title = String(d.title || "").trim();
    if (!title) { say("a stamp needs a title", true); return; }
    var at = Number(d.at) || 0;
    if (at <= 0) { say("a stamp needs a when", true); return; }
    var sec = cab.data.tps || (cab.data.tps = { stamps: [] });
    if (!sec.stamps) sec.stamps = [];
    var prev = editing ? sec.stamps[d.edit] : null;
    var item = {
      id: prev && prev.id ? prev.id : "",
      title: title,
      at: at,
      grain: d.grain || "day"
    };
    if (prev) sec.stamps[d.edit] = item;
    else sec.stamps.push(item);
    cab.draft.stamp = { edit: -1, title: "", at: Math.floor(Date.now() / 1000), grain: "day" };
    cab.focus = "stamp";
    fileCab();
  }

  function paintStamps(box) {
    ensureDraft();
    var sec = cab.data.tps || (cab.data.tps = { stamps: [] });
    if (!sec.stamps) sec.stamps = [];
    var d = cab.draft.stamp;
    var formOpen = foldForm(box, "Stamps", "stamp");
    var form = el("form", "cab-form");
    form.addEventListener("submit", function (e) { e.preventDefault(); commitStamp(); });
    var title = lineInput(d.title, function (v) { d.title = v; });
    title.placeholder = "imported on";
    title.setAttribute("data-draft", "stamp");
    form.appendChild(labeled("title", title));
    var when = document.createElement("input");
    when.type = "datetime-local";
    when.value = unixToLocal(d.at);
    when.addEventListener("input", function () { d.at = localToUnix(when.value); });
    form.appendChild(labeled("when", when));
    form.appendChild(labeled("as known", pickInput(GRAINS, d.grain || "day", function (v) { d.grain = v; })));
    form.appendChild(formActions(d.edit >= 0, function () {
      cab.draft.stamp = { edit: -1, title: "", at: Math.floor(Date.now() / 1000), grain: "day" };
      cab.focus = "stamp";
      render();
    }));
    if (formOpen) box.appendChild(form);
    sec.stamps.forEach(function (stamp, index) {
      var row = el("div", "cab-print");
      var head = el("div", "cab-print-head");
      head.appendChild(el("span", "cab-label", stamp.title || ""));
      head.appendChild(printTools(function () {
        cab.draft.stamp = {
          edit: index,
          title: stamp.title || "",
          at: stamp.at,
          grain: stamp.grain || "day"
        };
        openFold("stamp");
        cab.focus = "stamp";
        render();
      }, function () {
        sec.stamps.splice(index, 1);
        if (cab.draft.stamp.edit === index) {
          cab.draft.stamp = { edit: -1, title: "", at: Math.floor(Date.now() / 1000), grain: "day" };
        }
        fileCab();
      }));
      row.appendChild(head);
      var whenText = fmtWhen(stamp.at);
      var known = grainName(stamp.grain);
      if (whenText || known) row.appendChild(el("div", "cab-meta", [whenText, known].filter(Boolean).join(" · ")));
      box.appendChild(row);
    });
  }

  function commitLoom() {
    var d = cab.draft.loom;
    var from = String(d.from || "").trim();
    var rel = String(d.rel || "").trim();
    var to = String(d.to || "").trim();
    var filled = [from, rel, to].filter(Boolean);
    if (!filled.length) { say("nothing to add", true); return; }
    var sec = cab.data.cu || (cab.data.cu = { thoughts: [], threads: [] });
    if (!sec.thoughts) sec.thoughts = [];
    if (!sec.threads) sec.threads = [];
    var now = Math.floor(Date.now() / 1000);
    if (filled.length === 1) {
      var added = 0;
      (from || rel || to).split(",").forEach(function (part) {
        var word = part.trim();
        if (!word) return;
        var have = sec.thoughts.some(function (t) {
          return String(t.leaf || t.id || "").toLowerCase() === word.toLowerCase();
        });
        if (have) return;
        sec.thoughts.push({ id: word, at: now, leaf: word });
        added += 1;
      });
      if (!added) { say("already there", true); return; }
    } else {
      if (!from || !to) { say("a thread needs a from and a to", true); return; }
      if (!rel) rel = "is";
      sec.threads.push({ id: "", at: now, from: from, rel: rel, to: to });
    }
    cab.draft.loom = { from: "", rel: "", to: "" };
    cab.focus = "loom";
    fileCab();
  }

  function paintThoughts(box) {
    ensureDraft();
    var sec = cab.data.cu || (cab.data.cu = { thoughts: [], threads: [] });
    if (!sec.thoughts) sec.thoughts = [];
    if (!sec.threads) sec.threads = [];
    var d = cab.draft.loom;
    var formOpen = foldForm(box, "Words and threads", "loom");
    var form = el("form", "cab-form");
    form.addEventListener("submit", function (e) { e.preventDefault(); commitLoom(); });
    var tri = el("div", "cab-loom");
    [["from", "a word", "from"], ["rel", "is", "rel"], ["to", "", "to"]].forEach(function (spec, i) {
      if (i === 1) tri.appendChild(el("span", "sep", "*"));
      if (i === 2) tri.appendChild(el("span", "sep", ">"));
      var input = lineInput(d[spec[0]], function (v) { d[spec[0]] = v; });
      input.placeholder = spec[1];
      if (spec[0] === "from") input.setAttribute("data-draft", "loom");
      tri.appendChild(labeled(spec[2], input));
    });
    form.appendChild(tri);
    form.appendChild(formActions(false));
    if (formOpen) box.appendChild(form);
    if (sec.threads.length) box.appendChild(el("h3", "", "Threads"));
    sec.threads.forEach(function (thread, index) {
      var row = el("div", "cab-print");
      var line = el("div", "cab-thread");
      line.appendChild(el("span", "cab-label", thread.from || ""));
      line.appendChild(el("span", "sep", "*"));
      line.appendChild(el("span", "", thread.rel || "is"));
      line.appendChild(el("span", "sep", ">"));
      line.appendChild(el("span", "cab-label", thread.to || ""));
      line.appendChild(printTools(null, function () {
        sec.threads.splice(index, 1);
        fileCab();
      }));
      row.appendChild(line);
      box.appendChild(row);
    });
    if (sec.thoughts.length) box.appendChild(el("h3", "", "Words"));
    sec.thoughts.forEach(function (thought, index) {
      var row = el("div", "cab-print");
      var head = el("div", "cab-print-head");
      head.appendChild(el("span", "cab-label", thought.leaf || thought.id || ""));
      head.appendChild(printTools(null, function () {
        sec.thoughts.splice(index, 1);
        fileCab();
      }));
      row.appendChild(head);
      box.appendChild(row);
    });
  }

  function commitNote(house) {
    var d = cab.draft.note;
    var title = String(d.title || "").trim();
    if (!title) { say("a note needs a title", true); return; }
    if (!cab.data.notes) cab.data.notes = [];
    var item = {
      note_id: d.edit && d.edit.note_id ? d.edit.note_id : "",
      house: house,
      title: title,
      classification: String(d.classification || "").trim(),
      date: (d.edit && d.edit.date) || Math.floor(Date.now() / 1000),
      body: d.body || ""
    };
    if (d.edit && d.edit.spawned) item.spawned = d.edit.spawned;
    if (cab.data.chips) {
      /* NOTE_CHIPS 20261021: chip fields ride along; rev guards stale saves. */
      if (d.edit) { item.id = d.edit.id; item.rev = d.edit.rev; item.created = d.edit.created; }
      item.on = d.on || "";
      item.rel = d.on ? (String(d.rel || "").trim() || "insight") : "";
      item.pins = String(d.pins || "").split(",").map(function (w) { return w.trim(); }).filter(Boolean);
      item.threads = String(d.threads || "").split("\n").map(function (ln) {
        var t = ln.trim();
        if (!t) return null;
        var sp = t.search(/\s/);
        return sp < 0 ? { rel: t, word: "" } : { rel: t.slice(0, sp), word: t.slice(sp).trim() };
      }).filter(Boolean);
    }
    if (d.edit) {
      var at = cab.data.notes.indexOf(d.edit);
      if (at >= 0) cab.data.notes[at] = item;
      else cab.data.notes.push(item);
    } else {
      cab.data.notes.push(item);
    }
    cab.draft.note = { edit: null, title: "", classification: "", body: "", on: "", rel: "", pins: "", threads: "" };
    cab.focus = "note";
    fileCab();
  }

  function noteById(id) {
    var notes = (cab.data && cab.data.notes) || [];
    for (var i = 0; i < notes.length; i++) if (notes[i].id === id) return notes[i];
    return null;
  }

  function relList() {
    var list = document.getElementById("tfc-rels");
    if (!list) { list = document.createElement("datalist"); list.id = "tfc-rels"; document.body.appendChild(list); }
    list.textContent = "";
    ((cab.data && cab.data.rels) || ["insight", "counter", "echo"]).forEach(function (r) {
      var o = document.createElement("option"); o.value = r; list.appendChild(o);
    });
    return list.id;
  }

  function paintNotes(box, house) {
    ensureDraft();
    if (!cab.data.notes) cab.data.notes = [];
    var mine = houseNotes(house);
    var d = cab.draft.note;
    var formOpen = foldForm(box, "Notes", "note");
    var form = el("form", "cab-form");
    form.addEventListener("submit", function (e) { e.preventDefault(); commitNote(house); });
    var title = lineInput(d.title, function (v) { d.title = v; });
    title.placeholder = "a note";
    title.setAttribute("data-draft", "note");
    form.appendChild(labeled("title", title));
    var klass = lineInput(d.classification, function (v) { d.classification = v; });
    klass.placeholder = "optional";
    form.appendChild(labeled("classification", klass));
    var body = areaInput(d.body, function (v) { d.body = v; });
    body.placeholder = "the note";
    form.appendChild(labeled("body", body));
    if (cab.data.chips) {
      if (d.on) {
        var par = noteById(d.on);
        form.appendChild(el("div", "cab-meta", "↳ on " + (par ? par.title : d.on)));
        var rel = lineInput(d.rel || "insight", function (v) { d.rel = v; });
        rel.setAttribute("list", relList());
        form.appendChild(labeled("rel", rel));
      }
      var pins = lineInput(d.pins, function (v) { d.pins = v; });
      pins.placeholder = "words, with commas";
      form.appendChild(labeled("pins", pins));
      var threads = areaInput(d.threads, function (v) { d.threads = v; });
      threads.placeholder = "one per line: rel word";
      form.appendChild(labeled("threads", threads));
    }
    form.appendChild(formActions(!!d.edit, function () {
      cab.draft.note = { edit: null, title: "", classification: "", body: "", on: "", rel: "", pins: "", threads: "" };
      cab.focus = "note";
      render();
    }));
    if (formOpen) box.appendChild(form);
    mine.forEach(function (note) {
      var row = el("div", "cab-print");
      var head = el("div", "cab-print-head");
      head.appendChild(el("span", "cab-label", note.title || ""));
      if (note.old) head.appendChild(el("span", "cab-meta", "old note (read-only)"));
      if (!note.old) head.appendChild(printTools(function () {
        cab.draft.note = {
          edit: note,
          title: note.title || "",
          classification: note.classification || "",
          body: note.body || "",
          on: note.on || "",
          rel: note.rel || "",
          pins: (note.pins || []).join(", "),
          threads: (note.threads || []).map(function (t) { return (t.rel || "") + " " + (t.word || ""); }).join("\n")
        };
        openFold("note");
        cab.focus = "note";
        render();
      }, function () {
        if (cab.draft.note.edit === note) {
          cab.draft.note = { edit: null, title: "", classification: "", body: "", on: "", rel: "", pins: "", threads: "" };
        }
        cab.data.notes = cab.data.notes.filter(function (n) { return n !== note; });
        fileCab();
      }));
      if (cab.data.chips && note.id && !note.old) {
        var tools = head.querySelector(".cab-tools");
        var on = el("button", "ghost", "↳ note on this");
        on.type = "button";
        on.addEventListener("click", function () {
          cab.draft.note = { edit: null, title: "", classification: "", body: "", on: note.id, rel: "insight", pins: "", threads: "" };
          openFold("note");
          cab.focus = "note";
          render();
        });
        tools.insertBefore(on, tools.firstChild);
        if (note.conflict) head.appendChild(el("span", "cab-two", "⚠ two versions"));
      }
      row.appendChild(head);
      if (note.on) {
        var up = noteById(note.on);
        row.appendChild(el("div", "cab-meta", "↳ " + (note.rel || "insight") + " on " + (up ? up.title : note.on)));
      }
      if (note.classification) row.appendChild(el("div", "cab-meta", note.classification));
      if (note.body) row.appendChild(el("div", "cab-value", note.body));
      box.appendChild(row);
    });
  }

  function paintCab() {
    var house = CAB_HINT[cab.house] ? cab.house : "io";
    cab.house = house;
    var aside = el("aside", "sidecar");
    aside.setAttribute("data-house", house);
    var bar = el("div", "cab-bar");
    var options = (cab.data.houses || []).map(function (h) { return [h.id, h.name + " · " + h.place]; });
    if (!options.length) options = [["io", "IO"], ["cu", "CU"], ["ab", "AB"], ["dx", "DX"], ["tps", "TPS"]];
    bar.appendChild(pickInput(options, house, function (v) {
      cab.house = v;
      blankDrafts();
      render();
    }));
    var close = el("button", "ghost", "Close");
    close.type = "button";
    close.addEventListener("click", function () { cab.open = false; render(); });
    bar.appendChild(close);
    aside.appendChild(bar);
    aside.appendChild(el("p", "cab-place", CAB_HINT[house] || ""));
    paintStaleNote(aside);
    var body = el("div", "cab-body");
    if (house === "cu") { paintThoughts(body); paintFields(body, house); }
    else if (house === "tps") paintStamps(body);
    else paintFields(body, house);
    paintNotes(body, house);
    aside.appendChild(body);
    if (cab.focus) {
      var slot = aside.querySelector('[data-draft="' + cab.focus + '"]');
      cab.focus = "";
      if (slot && slot.focus) {
        try { slot.focus(); } catch (e) {}
      }
    }
    return aside;
  }

  function toggleCab() {
    if (cab.open) { cab.open = false; render(); return; }
    if (cab.data && cab.rel === state.selected) { cab.open = true; render(); return; }
    loadCab();
  }

  function cloneCab(j) {
    return JSON.parse(JSON.stringify(j || {}));
  }

  function sameVal(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function copyItem(item) {
    return item == null ? item : JSON.parse(JSON.stringify(item));
  }

  function indexBy(arr, keyFn) {
    var map = {};
    (arr || []).forEach(function (item, i) {
      var k = keyFn(item, i);
      if (k === "") k = "__blank__" + i;
      if (map[k] === undefined) map[k] = item;
      else map[k + "#" + i] = item;
    });
    return map;
  }

  function fieldKey(f) {
    return String((f && f.type) || "input") + "\n" + String((f && f.label) || "");
  }

  function stampKey(s) {
    if (s && s.id) return String(s.id);
    return String((s && s.title) || "") + "|" + String((s && s.at) || "") + "|" + String((s && s.grain) || "");
  }

  function thoughtKey(t) {
    return String((t && (t.leaf || t.id)) || "").toLowerCase();
  }

  function threadKey(t) {
    return String((t && t.from) || "") + "*" + String((t && t.rel) || "") + ">" + String((t && t.to) || "");
  }

  function makeClash(kind, house, key, yours, theirs) {
    var label = key;
    var sample = yours || theirs || {};
    if (sample.label) label = sample.label;
    else if (sample.title) label = sample.title;
    else if (sample.leaf) label = sample.leaf;
    else if (kind === "thread") label = threadKey(sample) || key;
    return {
      id: kind + ":" + house + ":" + key,
      kind: kind,
      house: house,
      key: key,
      label: String(label || kind),
      yours: yours == null ? null : copyItem(yours),
      theirs: theirs == null ? null : copyItem(theirs),
      pick: "yours"
    };
  }

  function mergeList(baseArr, mineArr, theirsArr, keyFn, kind, house, clashes) {
    var baseM = indexBy(baseArr, keyFn);
    var mineM = indexBy(mineArr, keyFn);
    var theirsM = indexBy(theirsArr, keyFn);
    var seen = {};
    var out = [];
    function consider(k) {
      if (seen[k]) return;
      seen[k] = true;
      var b = baseM[k], m = mineM[k], t = theirsM[k];
      var hadB = b !== undefined, hadM = m !== undefined, hadT = t !== undefined;
      if (hadM && hadT && sameVal(m, t)) { out.push(copyItem(m)); return; }
      if (hadM && !hadB && !hadT) { out.push(copyItem(m)); return; }
      if (hadT && !hadB && !hadM) { out.push(copyItem(t)); return; }
      if (hadB && !hadM && hadT && sameVal(t, b)) return;
      if (hadB && hadM && !hadT && sameVal(m, b)) return;
      if (hadM && !hadT && hadB && !sameVal(m, b)) {
        clashes.push(makeClash(kind, house, k, m, null));
        out.push(copyItem(m));
        return;
      }
      if (hadT && !hadM && hadB && !sameVal(t, b)) {
        clashes.push(makeClash(kind, house, k, null, t));
        return;
      }
      if (hadM && hadT && hadB) {
        if (sameVal(m, b)) { out.push(copyItem(t)); return; }
        if (sameVal(t, b)) { out.push(copyItem(m)); return; }
        clashes.push(makeClash(kind, house, k, m, t));
        out.push(copyItem(m));
        return;
      }
      if (hadM && hadT && !hadB && !sameVal(m, t)) {
        clashes.push(makeClash(kind, house, k, m, t));
        out.push(copyItem(m));
        return;
      }
      if (hadM) out.push(copyItem(m));
      else if (hadT) out.push(copyItem(t));
    }
    (theirsArr || []).forEach(function (item, i) { consider(keyFn(item, i)); });
    (mineArr || []).forEach(function (item, i) { consider(keyFn(item, i)); });
    return out;
  }

  function noteId(n) {
    return String((n && (n.id || n.note_id)) || "");
  }

  function noteContent(n) {
    if (!n) return null;
    return {
      title: n.title || "",
      body: n.body || "",
      classification: n.classification || "",
      house: n.house || ""
    };
  }

  function mergeNotes(baseNotes, mineNotes, theirsNotes, clashes) {
    var baseM = indexBy(baseNotes, noteId);
    var mineM = indexBy(mineNotes, noteId);
    var out = [];
    var seen = {};
    function keepMine(t, m) {
      var kept = copyItem(m);
      if (t && t.rev != null) kept.rev = t.rev;
      if (t) {
        ["id", "hash", "created", "type"].forEach(function (k) {
          if ((kept[k] == null || kept[k] === "") && t[k] != null) kept[k] = t[k];
        });
      }
      out.push(kept);
    }
    (theirsNotes || []).forEach(function (t) {
      var k = noteId(t);
      if (!k || t.old || String(k).indexOf("old-") === 0) { out.push(copyItem(t)); return; }
      seen[k] = true;
      var b = baseM[k], m = mineM[k];
      if (m === undefined) {
        if (b !== undefined && !sameVal(noteContent(t), noteContent(b))) {
          clashes.push(makeClash("note", t.house || "", k, null, t));
        }
        return;
      }
      if (sameVal(noteContent(m), noteContent(t))) { keepMine(t, m); return; }
      if (b !== undefined && sameVal(noteContent(m), noteContent(b))) { out.push(copyItem(t)); return; }
      if (b !== undefined && sameVal(noteContent(t), noteContent(b))) { keepMine(t, m); return; }
      clashes.push(makeClash("note", (m && m.house) || t.house || "", k, m, t));
      keepMine(t, m);
    });
    (mineNotes || []).forEach(function (m) {
      var k = noteId(m);
      if (m.old || (k && String(k).indexOf("old-") === 0)) return;
      if (k && seen[k]) return;
      out.push(copyItem(m));
    });
    return out;
  }

  function applyClashValue(clash, val) {
    if (!cab.data) return;
    if (clash.kind === "field") {
      var house = clash.house === "cu" ? "cu" : clash.house;
      var sec = cab.data[house] || (cab.data[house] = { fields: [] });
      if (!sec.fields) sec.fields = [];
      var idx = -1;
      sec.fields.forEach(function (f, i) { if (fieldKey(f) === clash.key) idx = i; });
      if (val == null) { if (idx >= 0) sec.fields.splice(idx, 1); }
      else if (idx >= 0) sec.fields[idx] = copyItem(val);
      else sec.fields.push(copyItem(val));
      return;
    }
    if (clash.kind === "stamp") {
      var tps = cab.data.tps || (cab.data.tps = { stamps: [] });
      if (!tps.stamps) tps.stamps = [];
      var si = -1;
      tps.stamps.forEach(function (s, i) { if (stampKey(s) === clash.key) si = i; });
      if (val == null) { if (si >= 0) tps.stamps.splice(si, 1); }
      else if (si >= 0) tps.stamps[si] = copyItem(val);
      else tps.stamps.push(copyItem(val));
      return;
    }
    if (clash.kind === "thought") {
      var cu = cab.data.cu || (cab.data.cu = { thoughts: [], threads: [] });
      if (!cu.thoughts) cu.thoughts = [];
      var ti = -1;
      cu.thoughts.forEach(function (t, i) { if (thoughtKey(t) === clash.key) ti = i; });
      if (val == null) { if (ti >= 0) cu.thoughts.splice(ti, 1); }
      else if (ti >= 0) cu.thoughts[ti] = copyItem(val);
      else cu.thoughts.push(copyItem(val));
      return;
    }
    if (clash.kind === "thread") {
      var cu2 = cab.data.cu || (cab.data.cu = { thoughts: [], threads: [] });
      if (!cu2.threads) cu2.threads = [];
      var thi = -1;
      cu2.threads.forEach(function (t, i) { if (threadKey(t) === clash.key) thi = i; });
      if (val == null) { if (thi >= 0) cu2.threads.splice(thi, 1); }
      else if (thi >= 0) cu2.threads[thi] = copyItem(val);
      else cu2.threads.push(copyItem(val));
      return;
    }
    if (clash.kind === "note") {
      if (!cab.data.notes) cab.data.notes = [];
      var ni = -1;
      cab.data.notes.forEach(function (n, i) { if (noteId(n) === clash.key) ni = i; });
      if (val == null) { if (ni >= 0) cab.data.notes.splice(ni, 1); }
      else if (ni >= 0) {
        var kept = copyItem(val);
        if (cab.data.notes[ni].rev != null) kept.rev = cab.data.notes[ni].rev;
        cab.data.notes[ni] = kept;
      } else cab.data.notes.push(copyItem(val));
    }
  }

  function pickClash(id, side) {
    if (!cab.clashes) return;
    cab.clashes.forEach(function (c) {
      if (c.id !== id) return;
      c.pick = side;
      applyClashValue(c, side === "theirs" ? c.theirs : c.yours);
    });
    cab.dirty = true;
    render();
  }

  function cabinetsQuery(cid, rel) {
    return "/api/cabinets" + "?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel);
  }

  function reloadAndReapply() {
    if (!cab.rel) return Promise.resolve();
    var pending = cloneCab(cab.data);
    var base = cab.base ? cloneCab(cab.base) : cloneCab(pending);
    var cid = state.cid;
    var rel = cab.rel;
    return api(cabinetsQuery(cid, rel)).then(function (j) {
      if (state.cid !== cid || cab.rel !== rel) return;
      if (!j.ok) { say(j.error || "could not reload the cabinets", true); return; }
      var clashes = [];
      var merged = cloneCab(j);
      ["io", "ab", "dx"].forEach(function (h) {
        merged[h] = merged[h] || { fields: [] };
        pending[h] = pending[h] || { fields: [] };
        base[h] = base[h] || { fields: [] };
        merged[h].fields = mergeList(base[h].fields, pending[h].fields, merged[h].fields, fieldKey, "field", h, clashes);
      });
      merged.cu = merged.cu || { thoughts: [], threads: [], fields: [] };
      pending.cu = pending.cu || { thoughts: [], threads: [], fields: [] };
      base.cu = base.cu || { thoughts: [], threads: [], fields: [] };
      merged.cu.fields = mergeList(base.cu.fields || [], pending.cu.fields || [], merged.cu.fields || [], fieldKey, "field", "cu", clashes);
      merged.cu.thoughts = mergeList(base.cu.thoughts || [], pending.cu.thoughts || [], merged.cu.thoughts || [], thoughtKey, "thought", "cu", clashes);
      merged.cu.threads = mergeList(base.cu.threads || [], pending.cu.threads || [], merged.cu.threads || [], threadKey, "thread", "cu", clashes);
      merged.tps = merged.tps || { stamps: [] };
      pending.tps = pending.tps || { stamps: [] };
      base.tps = base.tps || { stamps: [] };
      merged.tps.stamps = mergeList(base.tps.stamps || [], pending.tps.stamps || [], merged.tps.stamps || [], stampKey, "stamp", "tps", clashes);
      merged.notes = mergeNotes(base.notes || [], pending.notes || [], j.notes || [], clashes);
      cab.data = merged;
      cab.base = cloneCab(j);
      cab.stale = false;
      cab.staleMsg = "";
      cab.clashes = clashes;
      cab.dirty = true;
      say(clashes.length ? "reapplied your edits; some fields conflict" : "reapplied your edits");
      render();
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function restoreStash(stash) {
    if (!stash || !stash.payload || !cab.data) return;
    var pending = cloneCab(stash.payload);
    cab.data.io = pending.io || cab.data.io;
    cab.data.ab = pending.ab || cab.data.ab;
    cab.data.dx = pending.dx || cab.data.dx;
    cab.data.tps = pending.tps || cab.data.tps;
    if (pending.cu) cab.data.cu = pending.cu;
    if (pending.notes) cab.data.notes = pending.notes;
    if (cab.base) {
      cab.data.meta_sig = cab.base.meta_sig;
      cab.data.cu_sig = cab.base.cu_sig;
      cab.data.notes_sig = cab.base.notes_sig;
    }
    cab.dirty = true;
    say("restored a recoverable copy; review and file it");
    render();
  }

  function paintStaleNote(aside) {
    var hasStash = cab.data && cab.data.stashes && cab.data.stashes.length;
    var hasClash = cab.clashes && cab.clashes.length;
    if (!cab.stale && !hasClash && !hasStash) return;
    var note = el("div", "cab-stale");
    if (cab.stale) {
      note.appendChild(el("p", "", cab.staleMsg || "changed since you opened it"));
      var btn = el("button", "ghost", "Reload");
      btn.type = "button";
      btn.addEventListener("click", function () { reloadAndReapply(); });
      note.appendChild(btn);
    }
    if (hasClash) {
      cab.clashes.forEach(function (c) {
        var row = el("div", "cab-clash");
        row.appendChild(el("p", "", (c.label || c.kind) + " — pick yours or theirs"));
        var y = el("button", c.pick === "yours" ? "go" : "ghost", "Yours");
        var t = el("button", c.pick === "theirs" ? "go" : "ghost", "Theirs");
        y.type = "button";
        t.type = "button";
        y.addEventListener("click", function () { pickClash(c.id, "yours"); });
        t.addEventListener("click", function () { pickClash(c.id, "theirs"); });
        row.appendChild(y);
        row.appendChild(t);
        note.appendChild(row);
      });
    }
    if (hasStash) {
      var sh = el("div", "cab-shadows");
      sh.appendChild(el("h3", "", "recoverable copies"));
      cab.data.stashes.forEach(function (s) {
        var row = el("div", "cab-print");
        var when = (typeof fmtWhen === "function" && s.saved_at) ? fmtWhen(s.saved_at) : "";
        row.appendChild(el("div", "cab-meta", (s.error || "turned away") + (when ? " · " + when : "")));
        var rb = el("button", "ghost", "Restore this copy");
        rb.type = "button";
        rb.addEventListener("click", function () { restoreStash(s); });
        row.appendChild(rb);
        sh.appendChild(row);
      });
      note.appendChild(sh);
    }
    aside.appendChild(note);
  }

  function loadCab() {
    var cid = state.cid;
    var rel = state.selected;
    if (!rel) return;
    cab.open = true;
    cab.rel = rel;
    settle();
    api("/api/cabinets?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
      if (state.cid !== cid || state.selected !== rel) return;
      if (!j.ok) { say(j.error || "could not read the cabinets", true); cab.open = false; render(); return; }
      cab.data = j;
      cab.base = cloneCab(j);
      cab.dirty = false;
      cab.stale = false;
      cab.staleMsg = "";
      cab.clashes = [];
      render();
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  var cabSave = null;
  var cabSaveAgain = false;

  function saveCab() {
    if (!cab.data || !cab.rel) return Promise.resolve(false);
    if (cabSave) {
      cabSaveAgain = true;
      return cabSave;
    }
    var cid = state.cid;
    function run() {
      cabSaveAgain = false;
      var rel = cab.rel;
      return api("/api/cabinets?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cab.data)
      }).then(function (j) {
        if (!j.ok) {
          cabSave = null;
          if (j.stale) {
            cab.stale = true;
            cab.staleMsg = j.error || "changed since you opened it";
            say(cab.staleMsg, true);
            if (state.cid === cid && state.selected === rel && cab.open) render();
          } else {
            say(j.error || "could not save the cabinets", true);
          }
          return false;
        }
        if (cabSaveAgain && cab.data && cab.rel) return run();
        cabSave = null;
        if (window.TFCPlate) window.TFCPlate.invalidate();
        if (cab.rel === rel) {
          cab.data = j;
          cab.base = cloneCab(j);
          cab.dirty = false;
          cab.stale = false;
          cab.staleMsg = "";
          cab.clashes = [];
          if (state.cid === cid && state.selected === rel && cab.open) render();
        }
        say("filed");
        return true;
      }).catch(function () {
        cabSave = null;
        say("the cabinet did not answer", true);
        return false;
      });
    }
    cabSave = run();
    return cabSave;
  }

  function stemOf(name) {
    var raw = String(name || "");
    if (raw.toLowerCase().endsWith(".rosedoc")) return raw.slice(0, -8);
    var dot = raw.lastIndexOf(".");
    if (dot > 0) return raw.slice(0, dot);
    return raw;
  }

  function renameField() {
    var input = document.createElement("input");
    input.className = "rename";
    input.type = "text";
    input.maxLength = 80;
    input.setAttribute("aria-label", "File name");
    input.value = stemOf(state.file && state.file.name);
    var done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      var next = input.value;
      state.naming = false;
      if (!commit) { render(); return; }
      function go() {
        var cid = state.cid;
        var rel = state.selected;
        api("/api/rename?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: next })
        }).then(function (j) {
          if (state.cid !== cid) return;
          if (!j.ok) { say(j.error || "could not rename that file", true); render(); return; }
          state.selected = j.rel;
          writePlace();
          say("Renamed");
          invalidateTree(cid);
          loadList(j.rel);
        }).catch(function () { say("the cabinet did not answer", true); });
      }
      if (mdDirty()) saveMd().then(function () { if (!mdDirty()) go(); });
      else go();
    }
    input.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });
    setTimeout(function () {
      if (input.isConnected) { input.focus(); input.select(); }
    }, 0);
    return input;
  }

  // FOLDER_RENAME 20261022: rename the open folder; a rosebin keeps its -<id>.rosebin tail.
  function folderStem(name) {
    var m = /^(.*)-([0-9a-f]{8})\.rosebin$/i.exec(String(name || ""));
    return m ? m[1] : String(name || "");
  }

  function moveRel(rel, from, to) {
    rel = String(rel || "");
    if (rel === from) return to;
    if (rel.indexOf(from + "/") === 0) return to + rel.slice(from.length);
    return rel;
  }

  function followFolder(cid, from, to) {
    var data = readPlaces();
    var spot = data.places && data.places[cid];
    if (spot && typeof spot === "object") {
      spot.rel = moveRel(spot.rel, from, to);
      spot.file = moveRel(spot.file, from, to);
      storePlaces(data);
    }
    Object.keys(out).forEach(function (k) {
      var cut = k.indexOf("\n");
      if (k.slice(0, cut) !== cid) return;
      var moved = moveRel(k.slice(cut + 1), from, to);
      if (moved !== k.slice(cut + 1)) { out[fileKey(cid, moved)] = out[k]; delete out[k]; }
    });
  }

  function folderRenameField() {
    var input = document.createElement("input");
    input.className = "rename";
    input.type = "text";
    input.maxLength = 120;
    input.setAttribute("aria-label", "Folder name");
    var here = state.rel.split("/").pop();
    input.value = folderStem(here);
    var done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      var next = input.value.trim().replace(/\s+/g, "-");
      state.folderNaming = false;
      if (!commit || !next || next === folderStem(here)) { render(); return; }
      var cid = state.cid;
      var from = state.rel;
      api("/api/rename-folder?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(from), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: next })
      }).then(function (j) {
        if (state.cid !== cid) return;
        if (!j.ok) { say(j.error || "could not rename that folder", true); render(); return; }
        followFolder(cid, from, j.rel);
        var file = moveRel(state.selected, from, j.rel);
        state.rel = j.rel;
        state.selected = file;
        clearCab();
        writePlace();
        if (j.connectors) loadConnectors(true);
        invalidateTree(cid);
        loadList(file || "");
        say("Renamed folder to " + j.name);
      }).catch(function () { say("the cabinet did not answer", true); render(); });
    }
    input.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });
    setTimeout(function () {
      if (input.isConnected) { input.focus(); input.select(); }
    }, 0);
    return input;
  }
  function newRose() {
    if (!state.cid) return;
    guardLeave("", function () {
      say("Making a rosedoc");
      api("/api/new?c=" + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(state.rel || ""), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }).then(function (j) {
        if (!j.ok) { say(j.error || "could not make that rosedoc", true); return; }
        say("New rosedoc");
        invalidateTree(state.cid);
        loadList(j.rel);
      }).catch(function () { say("the cabinet did not answer", true); });
    });
  }

  function enter(cid) {
    guardLeave("", function () {
      writePlace();
      var spot = remembered(cid);
      state.cid = cid;
      state.rel = spot.rel;
      state.selected = spot.file;
      state.file = null;
      state.mdMode = "preview";
      state.mdDraft = null;
      state.connMenu = false;
      clearCab();
      writePlace();
      loadList(spot.file);
    });
  }

  function enterFolder(rel) {
    guardLeave("", function () {
      state.rel = rel;
      state.selected = "";
      state.file = null;
      state.mdMode = "preview";
      state.mdDraft = null;
      clearCab();
      writePlace();
      loadList();
    });
  }

  // DXE_VIEW 20261022: a .dxe envelope opens read-only (text, history, verify, floppy tab).
  function isDxe(e) { return !!(e && /\.dxe$/i.test(e.name || e.rel || "")); }
  function selectDxe(rel, reveal) {
    guardLeave(rel, function () {
      clearCab();
      if (reveal) state.reveal = true;
      state.selected = rel;
      state.file = { dxe: true, name: rel.split("/").pop(), kind: "dxe" };
      state.dxe = null;
      state.mdMode = "preview";
      state.mdDraft = null;
      writePlace();
      render();
      finishHistBoot();
      var cid = state.cid;
      api("/api/dxe?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
        if (state.cid !== cid || state.selected !== rel) return;
        state.dxe = j;
        if (!j.ok) say(j.error || "could not open that .dxe", true); else settle();
        render();
      }).catch(function () { say("the cabinet did not answer", true); });
    });
  }

  function selectFile(rel, reveal) {
    guardLeave(rel, function () { openFile(rel, reveal); });
  }

  function openFile(rel, reveal) {
    var keep = cab.open;
    if (rel !== cab.rel) {
      cab.data = null;
      cab.dirty = false;
      cab.rel = "";
      cab.base = null;
      cab.stale = false;
      cab.staleMsg = "";
      cab.clashes = [];
    }
    if (reveal) state.reveal = true;
    state.selected = rel;
    state.file = null;
    state.mdMode = "preview";
    state.mdDraft = null;
    writePlace();
    render();
    finishHistBoot();
    var cid = state.cid;
    api("/api/file?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
      if (state.cid !== cid || state.selected !== rel) return;
      if (!j.ok) { say(j.error || "could not open that file", true); return; }
      state.file = j;
      state.mdMode = "preview";
      state.mdDraft = window.TFCMd.isMd(j) ? (j.text || "") : null;
      if (state.justConverted) {
        state.justConverted = false;
        say("Converted to a rosedoc");
      } else if (state.justPacked) {
        say("Packed into " + state.justPacked);
        state.justPacked = "";
      } else settle();
      var rose = !!(j.rosedoc || j.ext === ".rosedoc" || j.still);
      var next = pendingOpen && pendingOpen.rel === rel && Date.now() - pendingOpen.at < 10000 ? pendingOpen.fn : null;
      pendingOpen = null;
      if (keep && rose) loadCab();
      else {
        if (!rose) cab.open = false;
        render();
      }
      if (next) next();
    }).catch(function () { say("the cabinet did not answer", true); });
  }
  function loadList(reopen) {
    var cid = state.cid;
    var rel = state.rel;
    settle();
    api("/api/list?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel)).then(function (j) {
      if (state.cid !== cid || state.rel !== rel) return;
      if (!j.ok) {
        if (rel) {
          state.rel = "";
          state.selected = "";
          state.file = null;
          state.mdDraft = null;
          clearCab();
          writePlace();
          loadList();
          say("That folder is not there anymore", true);
          return;
        }
        say(j.error || "could not read that folder", true);
        state.entries = [];
        render();
        finishHistBoot();
        return;
      }
      state.entries = j.entries || [];
      state.entriesKey = treeKey(cid, rel);
      treeCache[treeKey(cid, rel)] = state.entries;
      state.stillWord = (j.words && j.words.still) || "";
      state.writable = j.writable !== false;
      state.readonly = j.readonly || "";
      var hit = null;
      if (reopen) {
        for (var i = 0; i < state.entries.length; i++) {
          if (state.entries[i].rel === reopen) hit = state.entries[i];
        }
        if (!hit) {
          state.selected = "";
          state.file = null;
          writePlace();
        }
      }
      render();
      if (hit && isDxe(hit)) selectDxe(reopen);
      else if (hit && hit.kind !== "dir") openFile(reopen);
      else if (hit) {
        state.selected = reopen;
        writePlace();
        render();
        finishHistBoot();
      } else {
        finishHistBoot();
      }
    }).catch(function () { say("the cabinet did not answer", true); finishHistBoot(); });
  }

  function popWinKey(cid, rel) {
    var h = 0;
    for (var i = 0; i < rel.length; i++) h = (h * 31 + rel.charCodeAt(i)) >>> 0;
    var slug = rel.replace(/[^A-Za-z0-9_-]+/g, "-").slice(-20);
    return ("f-" + cid + "-" + h.toString(36) + "-" + slug).slice(0, 48);
  }

  function popFile(rel, name) {
    if (state.selected === rel && mdDirty()) {
      saveMd().then(function () { openPop(rel, name); });
      return;
    }
    openPop(rel, name);
  }

  function openPop(rel, name) {
    var url = "/pop.html?c=" + encodeURIComponent(state.cid) + "&p=" + encodeURIComponent(rel);
    var winKey = popWinKey(state.cid, rel);
    var host = window.pywebview && window.pywebview.api;
    var refused = false;
    if (host && typeof host.new_window === "function") {
      var r = host.new_window(url, 760, 640, 360, 240, name || rel, winKey);
      if (r && String(r).indexOf("err") === 0) refused = true;
    } else {
      var w = window.open(url, winKey, "width=760,height=640");
      if (!w) refused = true;
    }
    if (refused) { say("Could not open a window for that file.", true); return; }
    out[fileKey(state.cid, rel)] = Date.now();
    if (state.selected === rel) {
      state.selected = "";
      state.file = null;
      state.mdDraft = null;
    }
    settle();
    render();
  }

  function loadConnectors(quiet) {
    return api("/api/connectors").then(function (j) {
      state.connectors = (j && j.connectors) || [];
      state.canBrowse = !!(j && j.browse);
      if (state.cid && !current()) {
        state.cid = "";
        state.rel = "";
        state.selected = "";
        writePlace();
      }
      if (!quiet) render();
    }).catch(function () { say("the cabinet did not answer", true); if (!quiet) render(); });
  }

  function removeConnector(c) {
    rwConfirm("Remove “" + c.name + "”? The folder stays on disk.", { ok: "Remove", danger: true }).then(function (yes) {
    if (!yes) return;
    api("/api/connectors/" + encodeURIComponent(c.id), { method: "DELETE" }).then(function (j) {
      if (!j.ok) { say(j.error || "could not remove", true); return; }
      if (state.cid === c.id) {
        state.cid = "";
        state.rel = "";
        state.selected = "";
        state.file = null;
        clearCab();
      }
      forgetPlace(c.id);
      invalidateTree(c.id);
      loadConnectors();
    });
  });
  }

  function pickFolder() {
    // Inside the desk the iframe has no native dialog. Ask this rom's server,
    // which opens the Windows folder navigator in front of the desk.
    // A rom in its own Deck Host window can use the host picker directly.
    var host = window.pywebview && window.pywebview.api;
    var shim = window.pywebview && window.pywebview.__desk;
    if (host && typeof host.pick_folder === "function" && !shim) {
      return Promise.resolve(host.pick_folder()).then(function (p) {
        return { ok: true, path: String(p || "").trim() };
      }).catch(function () { return { ok: false, path: "" }; });
    }
    return fetch("/api/pick-folder", { method: "POST" }).then(function (r) {
      return r.json();
    }).then(function (j) {
      return { ok: !!(j && j.ok), path: (j && j.path) || "" };
    }).catch(function () { return { ok: false, path: "" }; });
  }

  var addDlg = $("#add");
  var addNote = $("#addNote");
  var editing = null;   // connector being edited, or null for a new one
  var imgPick = null;   // { filename, data } waiting to upload
  var imgClear = false;
  var pickedColor = "";

  function swatches() {
    var css = getComputedStyle(document.documentElement);
    var out = [];
    for (var i = 1; i <= 10; i++) out.push(css.getPropertyValue("--tfc-sw-" + i).trim().toLowerCase());
    return out;
  }

  function drawSwatches() {
    var row = $("#colorChoices");
    row.textContent = "";
    swatches().forEach(function (hex, i) {
      var val = i === 0 ? "" : hex;
      var b = el("button", val === pickedColor ? "on" : "");
      b.type = "button";
      b.style.background = hex;
      b.setAttribute("data-rw-tip", i === 0 ? "Default" : hex);
      b.addEventListener("click", function () { pickedColor = val; drawSwatches(); });
      row.appendChild(b);
    });
  }

  function drawImgShow() {
    var show = $("#addImgShow");
    show.textContent = "";
    show.classList.add("rw-seal");
    show.classList.remove("has-image");
    if (imgPick) {
      show.classList.add("has-image");
      var img = el("img");
      img.src = "data:" + (imgPick.type || "image/png") + ";base64," + imgPick.data;
      show.appendChild(img);
    } else if (editing && editing.icon_file && !imgClear) {
      show.classList.add("has-image");
      show.appendChild(markFor(editing, "inner").firstChild || el("span"));
    } else {
      show.classList.add("rw-seal");
      show.textContent = sealMonogram($("#addName").value);
    }
  }

  function openAdd(c) {
    editing = (c && c.id) ? c : null;
    imgPick = null;
    imgClear = false;
    pickedColor = (editing && editing.color) || "";
    $("#addTitle").textContent = editing ? "Edit connector" : "Add connector";
    $("#addName").value = editing ? editing.name : "";
    $("#addPath").value = editing ? editing.path : "";
    $("#addIcon").value = editing ? (editing.icon || "") : "";
    $("#addImg").value = "";
    drawSwatches();
    drawImgShow();
    addNote.textContent = "";
    var host = window.pywebview && window.pywebview.api;
    var shim = window.pywebview && window.pywebview.__desk;
    var browse = !!state.canBrowse || !!(host && typeof host.pick_folder === "function" && !shim);
    $("#addBrowse").hidden = !browse;
    $("#addPath").placeholder = state.canBrowse ? "C:\\Users\\\u2026" : "/home/\u2026";
    hideRwTip();
    closeRwMenu();
    addDlg.showModal();
    $("#addName").focus();
  }
  $("#iconChoices").addEventListener("click", function (e) {
    var b = e.target.closest("[data-icon]");
    if (!b) return;
    $("#addIcon").value = b.getAttribute("data-icon") || "";
    drawImgShow();
  });
  $("#addIcon").addEventListener("input", drawImgShow);
  if ($("#addName")) $("#addName").addEventListener("input", drawImgShow);
  $("#addImg").addEventListener("change", function () {
    var f = this.files && this.files[0];
    imgPick = null;
    if (!f) { drawImgShow(); return; }
    if (!/\.(png|ico|svg)$/i.test(f.name)) { addNote.textContent = "Use a .png, .ico or .svg file."; this.value = ""; drawImgShow(); return; }
    if (f.size > 256 * 1024) { addNote.textContent = "Icons must be 256 KB or less."; this.value = ""; drawImgShow(); return; }
    var rd = new FileReader();
    rd.onload = function () {
      var s = String(rd.result || "");
      imgPick = { filename: f.name, type: f.type, data: s.slice(s.indexOf(",") + 1) };
      imgClear = false;
      addNote.textContent = "";
      drawImgShow();
    };
    rd.readAsDataURL(f);
  });
  $("#addImgClear").addEventListener("click", function () {
    imgPick = null;
    imgClear = true;
    $("#addImg").value = "";
    drawImgShow();
  });

  function sendIcon(id) {
    if (!imgPick && !(imgClear && editing && editing.icon_file)) return Promise.resolve({ ok: true });
    var body = imgPick ? { id: id, filename: imgPick.filename, data: imgPick.data } : { id: id, clear: true };
    return api("/api/connector-icon", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  }
  $("#addCancel").addEventListener("click", function () {
    addDlg.close("cancel");
  });
  $("#addBrowse").addEventListener("click", function () {
    var btn = $("#addBrowse");
    btn.disabled = true;
    addNote.textContent = "Opening folder picker…";
    pickFolder().then(function (res) {
      btn.disabled = false;
      if (res.path) { $("#addPath").value = res.path; addNote.textContent = ""; }
      else if (res.ok) addNote.textContent = "";
      else addNote.textContent = "Type the folder path.";
    });
  });
  $("#addForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("#addName").value.trim();
    var path = $("#addPath").value.trim();
    var icon = $("#addIcon").value.trim();
    if (!name || !path) { addNote.textContent = "Name and folder are both required."; return; }
    var was = editing;
    var first = was
      ? api("/api/connectors/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: was.id, name: name, path: path, icon: icon, color: pickedColor })
        })
      : api("/api/connectors", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name, path: path, icon: icon })
        }).then(function (j) {
          if (!j.ok || !pickedColor) return j;
          return api("/api/connectors/update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: j.connector.id, color: pickedColor })
          });
        });
    first.then(function (j) {
      if (!j.ok) { addNote.textContent = j.error || (was ? "could not save" : "could not add"); return; }
      return sendIcon(j.connector.id).then(function (k) {
        if (!k.ok) { addNote.textContent = (k.error || "could not save that icon") + " (the rest was saved)"; loadConnectors(); return; }
        addDlg.close();
        invalidateTree(j.connector.id);
        loadConnectors().then(function () {
          state.connectors.forEach(function (c) { c.iconBust = Date.now(); });
          render();
        });
      });
    }).catch(function () { addNote.textContent = "the cabinet did not answer"; });
  });

  if (chan) {
    chan.onmessage = function (e) {
      var d = e.data || {};
      if (!d.key) return;
      if (d.t === "out") out[d.key] = Date.now();
      else if (d.t === "back") delete out[d.key];
      else return;
      if (state.selected && isOut(state.cid, state.selected)) {
        state.selected = "";
        state.file = null;
        render();
        return;
      }
      if (outSig() !== lastSig) render();
    };
    chan.postMessage({ t: "roll" });
  }
  setInterval(function () {
    var now = Date.now();
    var changed = false;
    Object.keys(out).forEach(function (k) {
      if (now - out[k] > OUT_MS) { delete out[k]; changed = true; }
    });
    if (changed && outSig() !== lastSig) render();
  }, 800);

  window.addEventListener("desk-hand", function (e) {
    var d = e.detail || {};
    if (d.ok && d.where === "terminal") say("Copied into " + (d.name || "the terminal"));
    else if (d.ok) say(d.where === "bios" ? "In the BIOS code" : "On the sheet");
    else say(d.error || "Let go over the sheet or the BIOS code", true);
  });

  window.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S")) {
      if (state.file && window.TFCMd.isMd(state.file) && state.mdMode === "edit") {
        e.preventDefault();
        saveMd();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      if (state.file && window.TFCMd.isMd(state.file) && state.mdMode === "edit") {
        e.preventDefault();
        saveMd();
      }
      return;
    }
    if (e.key === "Escape" && (state.connMenu || state.newMenu)) {
      state.connMenu = false;
      state.newMenu = false;
      render();
      return;
    }
    if (e.defaultPrevented || rwOpenMenuEl || document.querySelector("dialog[open], .rw-dialog-back, #ctx:not([hidden])")) return;
    var mod = e.ctrlKey || e.metaKey;
    var k = String(e.key || "");
    var low = k.toLowerCase();
    if (mod && !e.altKey && !e.shiftKey && low === "k") {
      e.preventDefault();
      if (state.listOpen === false) { state.listOpen = true; render(); }
      var find = app.querySelector(".rw-rail-search input");
      if (find) { find.focus(); find.select(); }
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && low === "b" && !typingTarget(e.target)) {
      e.preventDefault();
      state.listOpen = state.listOpen === false;
      render();
      return;
    }
    if (k === "Escape" && state.mdMode === "edit" && e.target && e.target.classList && e.target.classList.contains("editor")) {
      e.preventDefault();
      e.target.blur();
      return;
    }
    if (typingTarget(e.target) || mod) return;
    if (e.altKey) {
      if (k === "ArrowUp" && state.cid && state.rel) { e.preventDefault(); goUp(); }
      return;
    }
    if (k === "?") { e.preventDefault(); showShortcuts(); return; }
    if (k === "Escape") {
      if (state.mdMode === "edit" && !mdDirty()) { state.mdMode = "preview"; render(); return; }
      if (cab.open) { toggleCab(); return; }
      if (state.searchStatus) { clearSearch(); return; }
      if (!state.cid && connectionsFrom) { toggleConnections(); return; }
      return;
    }
    var press = function (sel) {
      var b = app.querySelector(sel);
      if (!b || b.hidden) return;
      e.preventDefault();
      b.focus({ preventScroll: true });
      b.click();
    };
    if (low === "n" && !e.shiftKey) { press(".rw-act-new"); return; }
    if (!state.cid) return;
    if (k === "F2") { press(".rw-act-rename"); return; }
    if (!e.shiftKey) {
      if (low === "e") { press(".rw-act-edit"); return; }
      if (low === "p") { press(".rw-act-pop"); return; }
      if (low === "i") { press(".rw-act-cabinets"); return; }
      if (low === "o") { press(".rw-act-rose"); return; }
      if (low === "c") {
        var picked = window.getSelection && String(window.getSelection());
        if (picked) return;
        e.preventDefault();
        copyPathSay(state.cid, state.selected && state.file ? state.selected : state.rel);
        return;
      }
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      step(e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.key === "Enter") {
      var entry = selectedEntry();
      if (entry && entry.kind === "dir") {
        e.preventDefault();
        enterFolder(entry.rel);
      }
    }
  });

  document.addEventListener("click", function (e) {
    var wiki = e.target && e.target.closest && e.target.closest("a.tfc-wiki[data-wiki]");
    if (wiki) {
      e.preventDefault();
      goWiki(wiki.getAttribute("data-wiki"));
      return;
    }
    if (!state.connMenu && !state.newMenu) return;
    if (e.target && e.target.closest && e.target.closest(".conn-menu")) return;
    state.connMenu = false;
    state.newMenu = false;
    render();
  });

  function waitMindset(ms) {
    var already = mindsetId(mindset) || mindsetFromDesk();
    if (already) { mindset = already; return Promise.resolve(already); }
    if (!seatedOnDesk()) return Promise.resolve("");
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (id) {
        if (done) return;
        done = true;
        window.removeEventListener("desk-mindset", onEvt);
        window.removeEventListener("message", onMsg);
        resolve(id || "");
      };
      var take = function (raw) {
        var id = mindsetId(raw);
        if (id) { mindset = id; finish(id); return true; }
        return false;
      };
      var onEvt = function (e) { take(e && e.detail && e.detail.id); };
      var onMsg = function (e) {
        var d = (e && e.data) || {};
        if (d.desk === "cc.srf" && d.t === "mindset") take(d.id);
      };
      window.addEventListener("desk-mindset", onEvt);
      window.addEventListener("message", onMsg);
      window.setTimeout(function () { take(mindsetFromDesk()); finish(mindset); }, ms || 500);
    });
  }

  function finishHistBoot() {
    if (!histBooting) return;
    histBooting = false;
    if (nv) {
      nv.setRestoring(false);
      if (!nv.current()) histCommit();
      else histPaint();
      histStore();
    }
  }

  function bootPlace() {
    var cid = readPlaces().cid || "";
    var known = false;
    for (var i = 0; i < state.connectors.length; i++) {
      if (state.connectors[i].id === cid) known = true;
    }
    histBooting = true;
    if (nv) nv.setRestoring(true);
    if (known) enter(cid);
    else { render(); finishHistBoot(); }
    mindsetApplied = !!mindset;
  }

  function onDeskMindset(id) {
    id = mindsetId(id);
    if (!id) return;
    if (id === mindset && mindsetApplied) return;
    if (mindset && id !== mindset) {
      histCaptureScroll();
      histStore();
      writePlace();
    }
    mindset = id;
    histLoad(id);
    bootPlace();
  }

  window.addEventListener("desk-mindset", function (e) { onDeskMindset(e && e.detail && e.detail.id); });
  window.addEventListener("message", function (e) {
    var d = (e && e.data) || {};
    if (d.desk === "cc.srf" && d.t === "mindset") onDeskMindset(d.id);
    if (d.desk === "cc.srf" && d.t === "open-path" && d.path) {  // another rom (DATBOX's "open") sends a picture's crate
      try { if (!window.__DESK_EMBED || e.source !== window.parent || e.origin !== window.__DESK_EMBED.desk) return; } catch (err) { return; }
      (booted || Promise.resolve()).then(function () { openCrate(d.path); });
    }
  });

  if (nv) {
    histLoad(mindset);
    nv.bindKeys(function () { histGo(-1); }, function () { histGo(1); }, typingTarget);
  }

  bindCtxChrome();
  booted = loadConnectors(true).then(function () {
    return waitMindset(500);
  }).then(function () {
    histLoad(mindset);
    bootPlace();
  });
  function openHelpBooklet(booklet) {
    if (!booklet) return;
    var helpConn = null;
    for (var i = 0; i < state.connectors.length; i++) {
      if (String(state.connectors[i].name || "").toLowerCase() === "help") { helpConn = state.connectors[i]; break; }
    }
    if (!helpConn) return;
    state.cid = helpConn.id;
    state.rel = booklet;
    state.selected = "";
    state.file = null;
    api("/api/list?c=" + encodeURIComponent(helpConn.id) + "&p=" + encodeURIComponent(booklet)).then(function (j) {
      if (!j || !j.ok) { enter(helpConn.id); return; }
      state.entries = j.entries || [];
      state.entriesKey = treeKey(helpConn.id, booklet);
      state.writable = j.writable !== false;
      state.readonly = j.readonly || "";
      var firstMd = null;
      for (var k = 0; k < state.entries.length; k++) {
        if (state.entries[k].kind !== "dir" && /\.md$/i.test(state.entries[k].name || "")) { firstMd = state.entries[k]; break; }
      }
      if (firstMd) selectFile(firstMd.rel);
      else render();
    }).catch(function () { enter(helpConn.id); });
  }
  window.addEventListener("rosewood-open-help", function (e) {
    var bk = e && e.detail && e.detail.booklet;
    if (!bk) return;
    (booted || Promise.resolve()).then(function () { openHelpBooklet(bk); });
  });
  booted.then(function () {
    if (window.__ROSEWOOD_PENDING_BOOKLET) {
      var bk = window.__ROSEWOOD_PENDING_BOOKLET;
      window.__ROSEWOOD_PENDING_BOOKLET = "";
      openHelpBooklet(bk);
    }
  });
  booted.then(function () {  // ?crate=HEX (a link from another rom outside the desk) opens that picture
    var want = crateFromUrl();
    if (!want) return;
    dropCrateParam();
    setTimeout(function () { openCrate(want); }, 350);
  });
})();
