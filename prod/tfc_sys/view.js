/* THE FILE CABINET · cc.tfc · fill a node with a file preview */
(function () {
  "use strict";

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function hint(node, text) {
    clear(node);
    var p = document.createElement("p");
    p.className = "hint";
    p.textContent = text;
    node.appendChild(p);
  }

  var ICONS = {
    dir: '<path d="M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>',
    image: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="5.7" cy="6.4" r="1.1"/><path d="m2.5 11.5 3.5-3 2.5 2 2.3-2.5 3 3.5"/>',
    code: '<path d="m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13"/>',
    text: '<path d="M4 2.5h5.2L12.5 5.8V13.5h-8.5z"/><path d="M9 2.5V6h3.5M6 8.3h4.5M6 10.8h4.5"/>',
    rose: '<circle cx="8" cy="7" r="2"/><path d="M8 2a2.5 2.5 0 0 1 2.4 2 2.5 2.5 0 0 1 2.1 3.7 2.5 2.5 0 0 1-2.5 3.8A2.5 2.5 0 0 1 8 12a2.5 2.5 0 0 1-2.5-.5A2.5 2.5 0 0 1 3.3 7.6 2.5 2.5 0 0 1 5.5 4 2.5 2.5 0 0 1 8 2zM8 12v2.5"/>',
    binary: '<path d="m8 2 5.5 3v6L8 14l-5.5-3V5z"/><path d="m2.5 5 5.5 3 5.5-3M8 8v6"/>'
  };

  function iconMarkup(file, size) {
    var ext = String((file && file.ext) || "").toLowerCase();
    var kind = file && file.kind;
    var type = "binary";
    if (kind === "dir") type = "dir";
    else if (kind === "image" || (file && file.still)) type = "image";
    else if (/^\.rose/.test(ext) || (file && file.rosedoc)) type = "rose";
    else if (kind === "edit" || kind === "doc") type = "text";
    else if (kind === "code" || ext === ".sky") type = "code";
    else if (kind === "preview") type = "text";
    var n = size || 15;
    return '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" width="' + n + '" height="' + n + '" aria-hidden="true">' + ICONS[type] + '</svg>';
  }

  function sizeText(n) {
    if (n < 1024) return n + (n === 1 ? " byte" : " bytes");
    var units = ["KB", "MB", "GB", "TB"];
    var v = n / 1024, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v < 10 ? v.toFixed(1) : Math.round(v)) + " " + units[i];
  }

  function noPreview(node, file, reason) {
    clear(node);
    var card = document.createElement("section");
    card.className = "file-no-preview";
    card.setAttribute("aria-label", "No preview");
    var ico = document.createElement("div");
    ico.className = "file-no-preview-icon";
    ico.innerHTML = iconMarkup(file, 36);
    card.appendChild(ico);
    function add(parent, tag, cls, text) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      e.textContent = text;
      parent.appendChild(e);
      return e;
    }
    add(card, "h2", "file-no-preview-name", file.name || "File");
    var msg = reason || file.note || "no preview";
    if (msg === "no preview" || msg === "preview only" || msg === "not a text file") msg = "No preview is available for this file.";
    else msg = msg.charAt(0).toUpperCase() + msg.slice(1);
    add(card, "p", "file-no-preview-note", msg);
    var dl = document.createElement("dl");
    var type = file.ext ? String(file.ext).replace(/^\./, "").toUpperCase() + " file" : "File";
    var date = file.mtime ? new Date(file.mtime * 1000).toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
    }) : "Unknown";
    var rows = [["Type", type]];
    if (typeof file.size === "number") rows.push(["Size", sizeText(file.size)]);
    rows.push(["Modified", date]);
    rows.forEach(function (r) {
      add(dl, "dt", "", r[0]);
      add(dl, "dd", "", r[1]);
    });
    card.appendChild(dl);
    node.appendChild(card);
  }

  function fill(node, file) {
    if (!file) {
      hint(node, "Select a file to view");
      return;
    }
    clear(node);
    if ((file.kind === "edit" || file.kind === "code") && file.note) {
      noPreview(node, file);
      return;
    }
    if (file.kind === "edit" || file.kind === "code" || file.kind === "preview") {
      var pre = document.createElement("pre");
      pre.className = file.kind === "code" || (file.kind === "preview" && file.ext) ? "code" : "text";
      pre.textContent = file.text || "";
      node.appendChild(pre);
      return;
    }
    if (file.kind === "image" && file.raw && file.still) {
      node.appendChild(stillFigure(file));
      return;
    }
    if (file.kind === "image" && file.raw) {
      var img = document.createElement("img");
      img.alt = file.name || "";
      img.src = file.raw;
      img.draggable = false;
      img.setAttribute("data-hand", "image");
      img.setAttribute("data-hand-name", file.name || "image");
      if (file.path) img.setAttribute("data-hand-path", file.path);
      img.setAttribute("data-rw-tip", "Drag onto the sheet or BIOS");
      img.addEventListener("error", function () {
        if (img.parentNode === node) noPreview(node, file, "This image could not be displayed.");
      });
      node.appendChild(img);
      return;
    }
    if (file.kind === "doc" && file.ext === ".pdf" && file.raw) {
      var frame = document.createElement("iframe");
      frame.setAttribute("aria-label", file.name || "document");
      frame.src = file.raw;
      node.appendChild(frame);
      return;
    }
    noPreview(node, file);
  }

  /* ROSEIMG1 20261125: a packed picture on the stage: the picture on a quiet mat, then its title,
     caption and crate in small type. Metadata editing comes later (Cabinets sidecar). */
  function stillFigure(file) {
    var s = file.still || {};
    var fig = document.createElement("figure");
    fig.className = "still";
    var mat = document.createElement("div");
    mat.className = "still-mat";
    var img = document.createElement("img");
    img.alt = s.caption || s.title || file.name || "";
    img.src = file.raw;
    img.draggable = false;
    img.setAttribute("data-hand", "image");
    img.setAttribute("data-hand-name", s.picture || file.name || "image");
    if (file.path) img.setAttribute("data-hand-path", file.path);
    mat.appendChild(img);
    fig.appendChild(mat);
    var cap = document.createElement("figcaption");
    var t = document.createElement("span");
    t.className = "still-title";
    t.textContent = s.title || file.name || "";
    cap.appendChild(t);
    if (s.caption) {
      var c = document.createElement("span");
      c.className = "still-caption";
      c.textContent = s.caption;
      cap.appendChild(c);
    }
    var meta = document.createElement("span");
    meta.className = "still-meta";
    if (s.word) {
      var w = document.createElement("span");
      w.className = "still-word";
      w.textContent = "." + s.word;
      meta.appendChild(w);
    }
    var cr = document.createElement("span");
    cr.className = "still-crate";
    cr.textContent = s.crate || "no crate";
    meta.appendChild(cr);
    cap.appendChild(meta);
    fig.appendChild(cap);
    return fig;
  }

  window.TFCView = { fill: fill, hint: hint, clear: clear, stillFigure: stillFigure, iconMarkup: iconMarkup };
})();
