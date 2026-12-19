/* THE FILE CABINET · cc.tfc · one file, out on the desk */
(function () {
  "use strict";

  var params = new URLSearchParams(location.search);
  var cid = params.get("c") || "";
  var rel = params.get("p") || "";
  var key = cid + "\n" + rel;
  var name = rel.split("/").pop() || "File";
  var stage = document.getElementById("stage");
  var statusEl = document.getElementById("status");
  var saveBtn = document.getElementById("save");
  var capTitle = document.getElementById("capTitle");
  var area = null;
  var dirty = false;
  var editable = false;
  var leaving = false;
  var md = false;
  var mdMode = "edit";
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

  function say(msg, bad) {
    statusEl.textContent = msg || "";
    statusEl.classList.toggle("bad", !!bad);
  }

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
      dirty = true;
      say("Unsaved");
      if (md && mdMode === "preview") paintMd();
    });
    stage.appendChild(area);
    saveBtn.hidden = false;
    editable = true;
    md = window.TFCMd.isMd(file);
    modeBar.hidden = !md;
    if (md) {
      mdMode = file.rosedoc || String(file.ext || "").toLowerCase() === ".rosedoc" ? "preview" : "edit";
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
  modeEdit.addEventListener("click", function () { mdMode = "edit"; paintMd(); });
  window.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S" || e.key === "Enter")) {
      if (!editable) return;
      e.preventDefault();
      save();
    }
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
