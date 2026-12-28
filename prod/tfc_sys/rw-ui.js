/* fileCAB · cc.tfc · shared Rosewood tooltip, toast and modal helpers.
 * Loaded by index.html and pop.html so both windows speak the same Mira DSC language. */
(function (root) {
  "use strict";

  var TOAST_MS = 3200;
  var TOAST_BAD_MS = 5000;
  var TIP_DELAY = 380;

  function tipOf(node) { return node && node.getAttribute ? (node.getAttribute("data-rw-tip") || "") : ""; }

  /* Any stray native title becomes a Rosewood tooltip. */
  function adoptTitles(scope) {
    if (!scope || !scope.querySelectorAll) return;
    var list = [].slice.call(scope.querySelectorAll("[title]"));
    if (scope.hasAttribute && scope.hasAttribute("title")) list.push(scope);
    list.forEach(function (n) {
      var v = n.getAttribute("title");
      n.removeAttribute("title");
      if (v && !n.hasAttribute("data-rw-tip")) n.setAttribute("data-rw-tip", v);
    });
  }

  var tipEl = null, tipNode = null, tipTimer = 0;
  function hideTip() {
    clearTimeout(tipTimer);
    tipTimer = 0;
    tipNode = null;
    if (tipEl) tipEl.classList.remove("is-on");
  }
  function menuOpen() {
    var ctx = document.getElementById("ctx");
    if (ctx && !ctx.hidden) return true;
    return !!document.querySelector('body > [data-dsc-role="menu"]:not([hidden])');
  }
  function clipped(node) {
    var sel = node.getAttribute("data-rw-tip-clip");
    if (!sel) return true;
    var t = sel === "self" ? node : node.querySelector(sel);
    return !!t && t.scrollWidth > t.clientWidth + 1;
  }
  function showTip(node) {
    var text = tipOf(node);
    if (!text || !node.isConnected || menuOpen() || !clipped(node)) { hideTip(); return; }
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.className = "rw-tip";
      tipEl.setAttribute("role", "tooltip");
      tipEl.setAttribute("data-dsc-role", "tooltip");
    }
    var host = (node.closest && node.closest("dialog[open]")) || document.body;
    if (tipEl.parentNode !== host) host.appendChild(tipEl);
    tipEl.textContent = "";
    var lab = document.createElement("span");
    lab.className = "rw-tip-lab";
    lab.textContent = text;
    tipEl.appendChild(lab);
    var keys = node.getAttribute("data-rw-keys");
    if (keys) {
      var k = document.createElement("kbd");
      k.className = "rw-kbd";
      k.textContent = keys;
      tipEl.appendChild(k);
    }
    tipEl.style.left = "0px";
    tipEl.style.top = "0px";
    tipEl.classList.add("is-on");
    var r = node.getBoundingClientRect();
    var tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    var side = node.getAttribute("data-rw-tip-side");
    var left = r.left + r.width / 2 - tw / 2;
    var top = r.bottom + 7;
    if (side === "right" && r.right + 8 + tw <= window.innerWidth - 6) { left = r.right + 8; top = r.top + r.height / 2 - th / 2; }
    else if (top + th > window.innerHeight - 6) top = r.top - th - 7;
    left = Math.max(6, Math.min(left, window.innerWidth - tw - 6));
    top = Math.max(6, Math.min(top, window.innerHeight - th - 6));
    tipEl.style.left = Math.round(left) + "px";
    tipEl.style.top = Math.round(top) + "px";
  }

  function bindTips() {
    adoptTitles(document.body);
    if (typeof MutationObserver === "function") {
      new MutationObserver(function (recs) {
        for (var i = 0; i < recs.length; i++) {
          var rec = recs[i];
          if (rec.type === "attributes") { if (rec.target.hasAttribute("title")) adoptTitles(rec.target); continue; }
          for (var j = 0; j < rec.addedNodes.length; j++) {
            var n = rec.addedNodes[j];
            if (n.nodeType === 1) adoptTitles(n);
          }
        }
        if (tipNode && !tipNode.isConnected) hideTip();
      }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["title"] });
    }
    document.addEventListener("pointerover", function (ev) {
      if (ev.pointerType && ev.pointerType !== "mouse") return;
      var n = ev.target && ev.target.closest && ev.target.closest("[data-rw-tip]");
      if (n === tipNode) return;
      hideTip();
      if (!n) return;
      tipNode = n;
      tipTimer = setTimeout(function () { if (tipNode === n) showTip(n); }, TIP_DELAY);
    });
    document.addEventListener("pointerout", function (ev) { if (!ev.relatedTarget) hideTip(); });
    document.addEventListener("focusin", function (ev) {
      var n = ev.target && ev.target.closest && ev.target.closest("[data-rw-tip]");
      if (n && n.closest("#ctx, [data-dsc-role=\"menu\"], .rw-dialog")) return;
      var kb = false;
      try { kb = !!(n && ev.target.matches(":focus-visible")); } catch (e) {}
      if (!kb || n.matches("input, textarea")) return;
      hideTip();
      tipNode = n;
      showTip(n);
    });
    document.addEventListener("focusout", hideTip);
    ["pointerdown", "click", "contextmenu", "scroll", "keydown"].forEach(function (t) {
      document.addEventListener(t, hideTip, true);
    });
    window.addEventListener("blur", hideTip);
  }

  var toastTimer = 0, toastAt = 0;
  function isHosted() {
    try {
      return !!(
        (window.RosewoodToast && window.RosewoodToast.hosted) ||
        document.documentElement.getAttribute("data-rosewood-hosted") === "true" ||
        (window.parent && window.parent !== window)
      );
    } catch (e) { return false; }
  }
  function toast(msg, bad) {
    var el = document.getElementById("status");
    clearTimeout(toastTimer);
    msg = msg ? String(msg) : "";
    var kind = bad ? "error" : "info";
    if (msg && isHosted()) {
      toastAt = Date.now();
      if (el) { el.textContent = ""; el.classList.remove("bad"); }
      try {
        if (window.RosewoodToast && window.RosewoodToast.hosted && typeof window.RosewoodToast.show === "function") {
          window.RosewoodToast.show(msg, { kind: kind, source: "fileCAB" });
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: "rosewood:toast", message: msg, kind: kind, rom: "cc.tfc", source: "fileCAB" }, "*");
        }
      } catch (e) {}
      try { window.dispatchEvent(new CustomEvent("rosewood-toast", { detail: { rom: "cc.tfc", text: msg, bad: !!bad } })); } catch (e) {}
      return;
    }
    if (!el) return;
    el.setAttribute("role", bad ? "alert" : "status");
    el.setAttribute("aria-live", bad ? "assertive" : "polite");
    el.setAttribute("data-dsc-role", "toast");
    el.textContent = msg;
    el.classList.toggle("bad", !!bad);
    if (!msg) return;
    toastAt = Date.now();
    toastTimer = setTimeout(function () { el.textContent = ""; el.classList.remove("bad"); }, bad ? TOAST_BAD_MS : TOAST_MS);
    try { window.dispatchEvent(new CustomEvent("rosewood-toast", { detail: { rom: "cc.tfc", text: msg, bad: !!bad } })); } catch (e) {}
  }
  /* Navigation clears stale notices but lets a just-shown confirmation finish. */
  function settleToast() {
    var el = document.getElementById("status");
    if (!el || !el.textContent) return;
    if (Date.now() - toastAt < 1500 && !/\u2026$|\.\.\.$/.test(el.textContent)) return;
    toast("");
  }

  function modal(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      hideTip();
      var opener = document.activeElement;
      var back = document.createElement("div");
      back.className = "rw-dialog-back";
      var box = document.createElement("div");
      box.className = "rw-dialog" + (opts.cls ? " " + opts.cls : "");
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      box.setAttribute("data-dsc-role", "modal");
      if (opts.title) {
        var h = document.createElement("p");
        h.className = "dlg-title";
        h.textContent = opts.title;
        box.setAttribute("aria-label", opts.title);
        box.appendChild(h);
      }
      if (opts.message) {
        var msg = document.createElement("p");
        msg.className = "rw-dialog-msg";
        msg.textContent = opts.message;
        box.appendChild(msg);
      }
      if (opts.body) box.appendChild(opts.body);
      var row = document.createElement("div");
      row.className = "rw-dialog-actions";
      var cancel = null;
      if (!opts.single) {
        cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "rw-dialog-cancel";
        cancel.textContent = opts.cancel || "Cancel";
        row.appendChild(cancel);
      }
      var ok = document.createElement("button");
      ok.type = "button";
      ok.className = "rw-dialog-ok" + (opts.danger ? " is-danger" : "");
      ok.textContent = opts.ok || "OK";
      row.appendChild(ok);
      box.appendChild(row);
      back.appendChild(box);
      document.body.appendChild(back);
      function done(v) {
        back.remove();
        document.removeEventListener("keydown", onKey, true);
        try { if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true }); } catch (e) {}
        hideTip();
        resolve(v);
      }
      function onKey(ev) {
        if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); done(false); return; }
        if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); done(document.activeElement !== cancel); return; }
        if (ev.key === "Tab") {
          ev.preventDefault();
          if (cancel) (document.activeElement === ok ? cancel : ok).focus();
          return;
        }
        ev.stopPropagation();
      }
      if (cancel) cancel.addEventListener("click", function () { done(false); });
      ok.addEventListener("click", function () { done(true); });
      back.addEventListener("click", function (ev) { if (ev.target === back) done(false); });
      document.addEventListener("keydown", onKey, true);
      ok.focus();
    });
  }

  /* Arrow-key travel inside any open menu. */
  function menuKeys(ev, menu) {
    if (!menu) return false;
    var items = [].slice.call(menu.querySelectorAll("button"));
    if (!items.length) return false;
    var i = items.indexOf(document.activeElement);
    var k = ev.key;
    if (k === "ArrowDown" || k === "ArrowUp" || k === "Home" || k === "End") {
      ev.preventDefault();
      ev.stopPropagation();
      var n = k === "Home" ? 0 : k === "End" ? items.length - 1 : k === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
      items[n].focus();
      return true;
    }
    return false;
  }

  var api = { toast: toast, settleToast: settleToast, hideTip: hideTip, showTip: showTip, modal: modal, menuKeys: menuKeys,
    adoptTitles: adoptTitles, TOAST_MS: TOAST_MS, TOAST_BAD_MS: TOAST_BAD_MS, TIP_DELAY: TIP_DELAY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RWUI = api;
  if (typeof document !== "undefined" && document.body) bindTips();
})(typeof window !== "undefined" ? window : globalThis);
