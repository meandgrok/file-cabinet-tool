/* TFC_CTXMENU 20261122: menu items and the shared 24px currentColor icon set. No lookbehind. */
(function (root) {
  "use strict";

  var ICO = {
    rename: '<rect x="2.75" y="6" width="18.5" height="12" rx="2.5"/><path d="M12 8.5v7"/><path d="M10.4 8.5h3.2M10.4 15.5h3.2"/><path d="M5.75 12h3M15.25 12h3"/>',
    move: '<path d="M4 9h5l2 2h9v9H4V9z"/><path d="M9 16h8"/><path d="M14 13l3 3-3 3"/>',
    trash: '<path d="M5 8h14"/><path d="M10 8V5h4v3"/><path d="M7 8l1 12h8l1-12"/>',
    folderPlus: '<path d="M4 9h5l2 2h9v9H4V9z"/><path d="M12 13v6"/><path d="M9 16h6"/>',
    filePlus: '<rect x="6" y="4" width="12" height="16" rx="1.5"/><path d="M12 9v6"/><path d="M9 12h6"/>',
    folder: '<path d="M4 9h5l2 2h9v9H4V9z"/>',
    up: '<path d="M12 19V6"/><path d="M6 12l6-6 6 6"/>',
    /* ROSEIMG1 20261125: a picture settling into a tray (pack into a still) */
    pack: '<rect x="6.5" y="3" width="11" height="8.5" rx="1.5"/><path d="M8.5 9.5l2.3-2.3 1.9 1.9 1.3-1.3 1.9 1.9"/><path d="M3.5 14h4.2l1.4 2.2h5.8l1.4-2.2h4.2V20h-17z"/>',
    pop: '<path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M10.5 13.5 19.5 4.5"/><path d="M14.75 4.5h4.75v4.75"/>',
    ret: '<path d="M12.5 4.5H6.5A2 2 0 0 0 4.5 6.5v11A2 2 0 0 0 6.5 19.5h11a2 2 0 0 0 2-2v-6"/><path d="M19.5 4.5 10.5 13.5"/><path d="M15.25 13.5H10.5V8.75"/>',
    edit: '<path d="M16.2 4.3a2.05 2.05 0 0 1 2.9 2.9L8.4 17.9l-3.9 1 1-3.9Z"/><path d="m14.3 6.2 3.5 3.5"/>',
    "copy-path": '<rect x="8.5" y="3.5" width="12" height="12" rx="2"/><path d="M15.5 18.5a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2"/><path d="m12.6 11.4 3.8-3.8"/>',
    "cabinet-data": '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M4.5 12h15"/><path d="M10 7.75h4M10 16.25h4"/>',
    "convert-rose": '<path d="M12 12C10.07 10.97 8.96 9.38 8.96 7.84C8.96 6.3 10.32 5.05 12 5.05C13.68 5.05 15.04 6.3 15.04 7.84C15.04 9.38 13.93 10.97 12 12Z"/><path d="M12 12C13.03 10.07 14.62 8.96 16.16 8.96C17.7 8.96 18.95 10.32 18.95 12C18.95 13.68 17.7 15.04 16.16 15.04C14.62 15.04 13.03 13.93 12 12Z"/><path d="M12 12C13.93 13.03 15.04 14.62 15.04 16.16C15.04 17.7 13.68 18.95 12 18.95C10.32 18.95 8.96 17.7 8.96 16.16C8.96 14.62 10.07 13.03 12 12Z"/><path d="M12 12C10.97 13.93 9.38 15.04 7.84 15.04C6.3 15.04 5.05 13.68 5.05 12C5.05 10.32 6.3 8.96 7.84 8.96C9.38 8.96 10.97 10.07 12 12Z"/>',
    open: '<path d="M4 9h5l2 2h9v9H4V9z"/>',
    "open-file": '<path d="M13.5 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5z"/><path d="M13.5 3.5v5h5"/><path d="M9 13h6M9 16.5h4"/>',
    pin: '<path d="M9 4h6l-1 5 3 3H7l3-3z"/><path d="M12 12v8"/>',
    reveal: '<path d="M4 9h5l2 2h9v9H4V9z"/><path d="M9 15h6"/><path d="M13 13l2 2-2 2"/>',
    connections: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    save: '<path d="m4.75 12.5 4.75 4.75L19.25 7"/>',
    preview: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.75"/>',
    crate: '<path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z"/><path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    keyboard: '<rect x="2.75" y="6" width="18.5" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    all: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.3 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.3-3.5-8.5s1.1-6.1 3.5-8.5Z"/>'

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
