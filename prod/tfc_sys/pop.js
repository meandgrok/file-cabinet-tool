/* THE FILE CABINET · cc.tfc · one file, out on the desk */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  var cid = params.get("c") || "";
  var rel = params.get("p") || "";
  var key = cid + "\n" + rel;
  var name = rel.split("/").pop() || "File";
  var stage = document.getElementById("stage");
  var saveBtn = document.getElementById("save");
  var capTitle = document.getElementById("capTitle");
  var area = null;
  var dirty = false;
  var editable = false;
  var leaving = false;
  var md = false;
  var mdMode = "preview";
  var modeBar = document.getElementById("mode");
  var fitBar = document.getElementById("fit");
  var lockBar = document.getElementById("lock");
  var fit = "center";
  var deskFit = "";
  var lock = "";
  var FITS = ["stretch", "fill", "center", "tile"];
  var modePreview = document.getElementById("modePreview");
  var modeEdit = document.getElementById("modeEdit");
  var chan = ("BroadcastChannel" in window) ? new BroadcastChannel("cc.tfc") : null;

  document.title = name;
  capTitle.textContent = name;

  function say(msg, bad) { window.RWUI.toast(msg, bad); }

  function announce() {
    if (leaving || !chan) return;
    try { chan.postMessage({ t: "out", key: key }); } catch (e) {}
  }

  function fileUrl() {
    return "/api/file?c=" + encodeURIComponent(cid) + "&p=" + encodeURIComponent(rel);
  }

  function save() {
    if (!area) return Promise.resolve();
    say("Saving…");
    return fetch(fileUrl(), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: area.value })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { say(j.error || "could not save", true); return; }
      dirty = false;
      say("Saved");
    }).catch(function () { say("the cabinet did not answer", true); });
  }

  function paintMd() {
    if (md) saveBtn.hidden = mdMode !== "edit";
    modePreview.classList.toggle("on", mdMode === "preview");
    modeEdit.classList.toggle("on", mdMode === "edit");
    var box = stage.querySelector(".md");
    if (mdMode === "preview") {
      if (area) area.hidden = true;
      if (!box) {
        box = document.createElement("div");
        box.className = "md";
        stage.appendChild(box);
      }
      window.TFCMd.render(box, area ? area.value : "", {
        asset: window.TFCMd.assetFor(cid, rel, /\.rosedoc$/i.test(rel))
      });
      return;
    }
    if (box) box.remove();
    if (area) area.hidden = false;
  }

  function showEditor(file) {
    window.TFCView.clear(stage);
    area = document.createElement("textarea");
    area.className = "editor" + (file.kind === "code" ? " code" : "");
    area.value = file.text || "";
    area.spellcheck = file.kind !== "code";
    area.addEventListener("input", function () {
      if (!dirty) say("Unsaved");
      dirty = true;
      if (md && mdMode === "preview") paintMd();
    });
    stage.appendChild(area);
    saveBtn.hidden = false;
    editable = true;
    md = window.TFCMd.isMd(file);
    modeBar.hidden = !md;
    if (md) {
      mdMode = "preview";
      paintMd();
    }
  }

  function load() {
    if (!cid || !rel) {
      window.TFCView.hint(stage, "Missing file.");
      return;
    }
    fetch(fileUrl()).then(function (r) { return r.json(); }).then(function (file) {
      if (!file.ok) {
        window.TFCView.hint(stage, file.error || "Could not open that file.");
        return;
      }
      name = file.name || name;
      document.title = name;
      capTitle.textContent = name;
      if (file.kind === "edit" || file.kind === "code") {
        if (file.note) {
          window.TFCView.hint(stage, file.name + " — " + file.note);
          return;
        }
        showEditor(file);
        return;
      }
      window.TFCView.fill(stage, file);
      document.body.classList.toggle("is-image", file.kind === "image");
      if (fitBar) fitBar.hidden = file.kind !== "image";
      if (lockBar) lockBar.hidden = file.kind !== "image";
      if (file.kind === "image") {
        applyFit(deskFit || fit);
        if (lock) applyLock(lock);
        else if (window.__DESK_EMBED) say("Drag onto ARCH-I-TECH");
      } else {
        FITS.forEach(function (name) { document.body.classList.remove("fit-" + name); });
        stage.style.backgroundImage = "";
      }
    }).catch(function () {
      window.TFCView.hint(stage, "The cabinet did not answer.");
    });
  }

  function putAway() {
    leaving = true;
    var done = (dirty && area) ? save() : Promise.resolve();
    done.finally(function () {
      if (chan) {
        try { chan.postMessage({ t: "back", key: key }); } catch (e) {}
      }
      var host = window.pywebview && window.pywebview.api;
      if (host && typeof host.close === "function") host.close();
      else window.close();
    });
  }

  window.addEventListener("desk-hand", function (e) {
    var d = e.detail || {};
    if (d.ok) say(d.where === "bios" ? "In the BIOS code" : "On the sheet");
    else say(d.error || "Let go over the sheet or the BIOS code", true);
  });

  function away(on) { document.body.classList.toggle("is-away", !!on); }
  var pinX = 0, pinY = 0, pinDown = false;
  window.addEventListener("pointerdown", function (e) {
    if (lock === "pin" && e.target.closest && e.target.closest("#stage img")) {
      pinDown = true; pinX = e.clientX; pinY = e.clientY;
      return;
    }
    pinDown = false;
    away(false);
  });
  window.addEventListener("pointerup", function (e) {
    if (!pinDown) return;
    pinDown = false;
    if (Math.hypot(e.clientX - pinX, e.clientY - pinY) < 6) {
      away(false);
      try { window.dispatchEvent(new CustomEvent("desk-wake")); } catch (err) {}
    }
  });
  window.addEventListener("focus", function () {
    if (lock === "pin" && document.body.classList.contains("is-away")) return;
    away(false);
  });
  window.addEventListener("blur", function () {
    setTimeout(function () { if (!document.hasFocus()) away(true); }, 0);
  });

  function applyFit(next) {
    if (FITS.indexOf(next) < 0) next = "center";
    fit = next;
    FITS.forEach(function (name) { document.body.classList.toggle("fit-" + name, name === fit); });
    var img = stage.querySelector("img");
    if (fit === "tile" && img && img.src) stage.style.backgroundImage = "url(\"" + String(img.src).replace(/"/g, "%22") + "\")";
    else stage.style.backgroundImage = "";
    try { window.dispatchEvent(new CustomEvent("desk-fit", { detail: { fit: fit } })); } catch (err) {}
    if (!fitBar) return;
    var buttons = fitBar.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle("on", buttons[i].getAttribute("data-fit") === fit);
    }
  }

  document.getElementById("putBack").addEventListener("click", putAway);
  saveBtn.addEventListener("click", function () { save(); });
  function paintLock() {
    if (!lockBar) return;
    var buttons = lockBar.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle("on", buttons[i].getAttribute("data-lock") === lock);
    }
  }
  function pinImage(on) {
    var img = stage.querySelector("img");
    if (!img) return;
    if (on) {
      img.setAttribute("data-deck-drag", "");
      img.removeAttribute("data-hand");
    } else {
      img.setAttribute("data-hand", "image");
      img.removeAttribute("data-deck-drag");
    }
  }
  function applyLock(mode) {
    if (mode !== "bg" && mode !== "pin") mode = "";
    lock = mode;
    document.body.classList.toggle("is-pin", lock === "pin");
    document.body.classList.toggle("is-back", lock === "bg");
    pinImage(lock === "pin");
    paintLock();
    if (lock === "bg") {
      say("Background. Click the top edge to wake it.");
      away(true);
    } else if (lock === "pin") say("Pinned. Drag to move it.");
    else if (document.body.classList.contains("is-image") && window.__DESK_EMBED) say("Drag onto ARCH-I-TECH");
    try { window.dispatchEvent(new CustomEvent("desk-layer", { detail: { mode: lock } })); } catch (err) {}
  }
  function setLock(mode) {
    if (mode !== "bg" && mode !== "pin") mode = "";
    if (mode === lock) mode = "";
    applyLock(mode);
  }
  window.addEventListener("desk-lock", function (e) {
    var d = e.detail || {};
    if (d.fit && FITS.indexOf(d.fit) >= 0) deskFit = d.fit;
    if (document.body.classList.contains("is-image") && deskFit) applyFit(deskFit);
    applyLock(d.mode);
  });

  if (fitBar) fitBar.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    applyFit(b.getAttribute("data-fit"));
  });
  if (lockBar) lockBar.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    setLock(b.getAttribute("data-lock"));
  });
  modePreview.addEventListener("click", function () { mdMode = "preview"; paintMd(); });
  modeEdit.addEventListener("click", function () { mdMode = "edit"; paintMd(); if (area) area.focus({ preventScroll: true }); });
  window.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S" || e.key === "Enter")) {
      if (!editable) return;
      e.preventDefault();
      save();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
    if (document.getElementById("ctx")) return;
    var t = e.target || {};
    if (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable) {
      if (e.key === "Escape" && t.blur) t.blur();
      return;
    }
    var k = String(e.key || "").toLowerCase();
    if (k === "e" && md && mdMode === "preview") { e.preventDefault(); modeEdit.click(); }
    else if (k === "escape" && md && mdMode === "edit") { e.preventDefault(); modePreview.click(); }
  });
  window.addEventListener("pagehide", function () {
    leaving = true;
    if (dirty && area) {
      try {
        fetch(fileUrl(), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: area.value }),
          keepalive: true
        });
      } catch (e) {}
    }
    if (chan) {
      try { chan.postMessage({ t: "back", key: key }); } catch (e) {}
    }
  });

  if (chan) {
    chan.onmessage = function (e) {
      if (e.data && e.data.t === "roll") announce();
    };
  }
  announce();
  setInterval(announce, 1000);
  load();
})();


(function () {
  var back = document.getElementById("putBack");
  if (back) {
    back.textContent = "";
    back.setAttribute("data-rw-tip", "Return to cabinet");
    back.setAttribute("aria-label", "Return to cabinet");
    back.classList.add("rw-action-btn", "rw-return-btn");
    back.innerHTML = '<svg class="rw-ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M19.5 4.5 10.5 13.5"/><path d="M15.25 13.5H10.5V8.75"/></svg>';
  }
  var edit = document.getElementById("modeEdit");
  if (edit) edit.textContent = "Quick Edit";
  if (edit) { edit.setAttribute("data-rw-tip", "Edit this page here"); edit.setAttribute("data-rw-keys", "E"); }
  var UI = window.RWUI;

  var menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  function ico(kind) {
    var paths = {
      edit: '<path d="M16.2 4.3a2.05 2.05 0 0 1 2.9 2.9L8.4 17.9l-3.9 1 1-3.9Z"/><path d="m14.3 6.2 3.5 3.5"/>',
      ret: '<path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M19.5 4.5 10.5 13.5"/><path d="M15.25 13.5H10.5V8.75"/>',
      copy: '<rect x="8.5" y="3.5" width="12" height="12" rx="2"/><path d="M15.5 18.5a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2"/><path d="m12.6 11.4 3.8-3.8"/>',
      preview: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.75"/>',
      pin: '<path d="M9 4h6l-1 5 3 3H7l3-3z"/><path d="M12 12v8"/>'
    };
    return '<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[kind] || "") + "</svg>";
  }
  document.addEventListener("contextmenu", function (e) {
    var t = e.target;
    if (t && t.closest && (t.closest("input, textarea, select") || t.isContentEditable)) return;
    e.preventDefault();
    closeMenu();
    menu = document.createElement("div");
    menu.id = "ctx";
    menu.setAttribute("role", "menu");
    var items = [];
    var modeBar = document.getElementById("mode");
    if (modeBar && !modeBar.hidden) {
      var previewOn = document.getElementById("modePreview").classList.contains("on");
      items.push([previewOn ? "Quick Edit" : "Preview", previewOn ? "edit" : "preview", function () {
        document.getElementById(previewOn ? "modeEdit" : "modePreview").click();
      }]);
    }
    items.push(["Return to cabinet", "ret", function () { document.getElementById("putBack").click(); }]);
    items.push(["Copy path", "copy", function () {
      var q = new URLSearchParams(location.search);
      var rel = q.get("p") || "";
      fetch("/api/connectors").then(function (r) { return r.json(); }).then(function (j) {
        var c = ((j && j.connectors) || []).filter(function (x) { return x.id === q.get("c"); })[0];
        var root = (c && c.path) || "";
        var win = /^[a-zA-Z]:[\\/]/.test(root) || (root.indexOf("\\") >= 0 && root.charAt(0) !== "/");
        var sep = win ? "\\" : "/";
        var text = root ? root.replace(/[\\/]+$/, "") + sep + rel.replace(/[\\/]+/g, sep) : rel;
        return navigator.clipboard.writeText(text).then(function () { UI.toast("Copied " + text); });
      }).catch(function () { UI.toast("could not copy that path", true); });
    }]);
    var pin = document.querySelector('[data-lock="pin"]');
    if (pin && pin.parentNode && !pin.parentNode.hidden) {
      items.push([pin.classList.contains("on") ? "Unpin" : "Pin", "pin", function () { pin.click(); }]);
    }
    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.innerHTML = ico(it[1]) + '<span class="ctx-lab"></span>';
      b.querySelector(".ctx-lab").textContent = it[0];
      b.addEventListener("click", function () { closeMenu(); it[2](); });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    var x = e.clientX, y = e.clientY;
    var box = menu.getBoundingClientRect();
    if (x + box.width > window.innerWidth - 8) x = window.innerWidth - box.width - 8;
    if (y + box.height > window.innerHeight - 8) y = window.innerHeight - box.height - 8;
    menu.style.left = Math.max(8, x) + "px";
    menu.style.top = Math.max(8, y) + "px";
    UI.hideTip();
    var first = menu.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  });
  document.addEventListener("click", closeMenu);
  document.addEventListener("keydown", function (e) {
    if (!menu) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(); return; }
    UI.menuKeys(e, menu);
  }, true);
})();
