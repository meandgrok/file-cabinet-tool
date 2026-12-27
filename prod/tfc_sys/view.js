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

  function fill(node, file) {
    if (!file) {
      hint(node, "Select a file to view");
      return;
    }
    clear(node);
    if ((file.kind === "edit" || file.kind === "code") && file.note) {
      hint(node, file.name + " — " + file.note);
      return;
    }
    if (file.kind === "edit" || file.kind === "code") {
      var pre = document.createElement("pre");
      pre.className = file.kind === "code" ? "code" : "text";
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
    hint(node, (file.name || "File") + " — preview only");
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

  window.TFCView = { fill: fill, hint: hint, clear: clear, stillFigure: stillFigure };
})();
