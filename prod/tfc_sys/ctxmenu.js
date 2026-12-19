/* TFC_CTXMENU 20261122: menu items and the shared 24px currentColor icon set. No lookbehind. */
(function (root) {
  "use strict";

  var ICO = {
    rename: '<path d="M4 16.6V20h3.4L19 8.4 15.6 5 4 16.6z"/><path d="M13.2 7.4l3.4 3.4"/>',
    move: '<path d="M4 9h5l2 2h9v9H4V9z"/><path d="M9 16h8"/><path d="M14 13l3 3-3 3"/>',
    trash: '<path d="M5 8h14"/><path d="M10 8V5h4v3"/><path d="M7 8l1 12h8l1-12"/>',
    folderPlus: '<path d="M4 9h5l2 2h9v9H4V9z"/><path d="M12 13v6"/><path d="M9 16h6"/>',
    filePlus: '<rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="M12 9v6"/><path d="M9 12h6"/>',
    folder: '<path d="M4 9h5l2 2h9v9H4V9z"/>',
    up: '<path d="M12 19V6"/><path d="M6 12l6-6 6 6"/>',
    /* ROSEIMG1 20261125: a picture settling into a tray (pack into a still) */
    pack: '<rect x="6.5" y="3" width="11" height="8.5" rx="1.5"/><path d="M8.5 9.5l2.3-2.3 1.9 1.9 1.3-1.3 1.9 1.9"/><path d="M3.5 14h4.2l1.4 2.2h5.8l1.4-2.2h4.2V20h-17z"/>'
  };
  var ACT = {
    "rename": "rename",
    "move": "move",
    "trash": "trash",
    "new-folder": "folderPlus",
    "new-file": "filePlus",
    "pack": "pack"
  };
  var SKIP = { "_trash": true, "_notes": true };

  /* opts.pack: this file is a plain picture that can become a still; opts.word is her word for it. */
  function items(kind, opts) {
    if (kind === "file") {
      var list = [
        ["rename", "Rename"],
        ["move", "Move to\u2026"],
        ["trash", "Trash"]
      ];
      if (opts && opts.pack && opts.word) list.unshift(["pack", "Pack as ." + opts.word]);
      return list;
    }
    if (kind === "folder") {
      return [
        ["new-file", "New file"],
        ["new-folder", "New folder"],
        ["rename", "Rename"],
        ["move", "Move to\u2026"],
        ["trash", "Trash"]
      ];
    }
    return [
      ["new-file", "New file"],
      ["new-folder", "New folder"]
    ];
  }

  function ico(name) {
    var inner = ICO[name];
    if (!inner) return "";
    return '<svg xmlns="http://www.w3.org/2000/svg" class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + "</svg>";
  }

  function icoName(act) { return ACT[act] || act; }

  function skipFolder(name) {
    var n = String(name || "").toLowerCase();
    return !!SKIP[n] || n.charAt(0) === ".";
  }

  var api = {
    ICO: ICO,
    items: items,
    ico: ico,
    icoName: icoName,
    skipFolder: skipFolder,
    HOLD_MS: 550
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TFCCtx = api;
})(typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : this);
