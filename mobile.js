// Mobile layout helpers: pane switching, compact driver tabs, touch controls.
// Loaded in <head> so the root classes exist before the first paint.
(() => {
  "use strict";

  const mq = window.matchMedia(
    "(max-width: 760px), (pointer: coarse) and (max-width: 1400px), (pointer: coarse) and (max-height: 540px)"
  );
  const standaloneMq = window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)");
  const root = document.documentElement;
  const $ = (sel) => document.querySelector(sel);
  const SPEED_SEQ = [1, 2, 4, 8];

  let on = false;
  let lastPlay = 1;
  let lastW = innerWidth;
  let lastH = innerHeight;

  const isVertical = () => innerHeight >= innerWidth;

  // Pane (data-mpane) change: dispatch resize once so the engine re-fits its canvases
  function setMode(next) {
    if (root.dataset.mpane === next) return false;
    root.dataset.mpane = next;
    refreshPaneButtons();
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return true;
  }

  function refreshPaneButtons() {
    const cur = root.dataset.mpane || "";
    document.querySelectorAll("#mob-tabs [data-pane]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.pane === cur));
    });
  }

  // Recompute mobile classes; runs on load, resize, orientation and media query changes.
  // It never dispatches resize itself, so it cannot loop.
  function apply() {
    on = mq.matches;
    const vert = isVertical();
    root.classList.toggle("mob", on);
    root.classList.toggle("mob-p", on && vert);
    root.classList.toggle("mob-l", on && !vert);
    root.classList.toggle("mob-wide", on && vert && innerWidth >= 700);
    root.classList.toggle("mob-tall", on && !vert && innerHeight >= 640);
    const canvas = document.getElementById("track-canvas");
    if (canvas) canvas.style.touchAction = on ? "none" : "";

    if (!on) {
      root.removeAttribute("data-mpane");
      return;
    }
    const cur = root.dataset.mpane;
    if (!cur) root.dataset.mpane = vert || innerWidth >= 740 ? "d1" : "none";
    else if (vert && cur === "none") root.dataset.mpane = "d1";
    if ((root.classList.contains("mob-wide") || root.classList.contains("mob-tall")) && root.dataset.mpane === "d2") root.dataset.mpane = "d1";
    refreshPaneButtons();
  }

  // Tap on a pane: opens it; in landscape tapping the open pane closes it
  function setPane(name) {
    if (!on) return;
    const cur = root.dataset.mpane || "none";
    let next = name;
    if (!isVertical() && cur === name) next = "none";
    setMode(next);
  }

  // Driver tabs: list = [{code, pos, tire, alert, out}], one or two cars
  function sync(list) {
    const btns = [
      document.querySelector('#mob-tabs [data-pane="d1"]'),
      document.querySelector('#mob-tabs [data-pane="d2"]'),
    ];
    // Tablet: one tab opens both cards
    if ((root.classList.contains("mob-wide") || root.classList.contains("mob-tall")) && list.length) {
      if (btns[0]) btns[0].classList.toggle("is-alert", list.some((c) => c.alert));
      if (btns[1]) btns[1].classList.add("hidden");
      const b = btns[0] && btns[0].querySelector("b");
      const small = btns[0] && btns[0].querySelector("small");
      const names = list.map((c) => `${c.code} ${c.pos}`).join(" · ");
      if (b && b.textContent !== "Pilotos") b.textContent = "Pilotos";
      if (small && small.textContent !== names) small.textContent = names;
      return;
    }
    list.slice(0, 2).forEach((c, i) => {
      const btn = btns[i];
      if (!btn) return;
      const b = btn.querySelector("b");
      const small = btn.querySelector("small");
      const label = c.pos + (c.tire ? " · " + c.tire : "");
      if (b && b.textContent !== c.code) b.textContent = c.code;
      if (small && small.textContent !== label) small.textContent = label;
      btn.classList.toggle("is-alert", !!c.alert);
    });
    const d2 = btns[1];
    if (d2) {
      const single = list.length < 2;
      d2.classList.toggle("hidden", single);
      if (single && root.dataset.mpane === "d2") setMode("d1");
    }
  }

  function dpr(max) {
    return on ? Math.min(window.devicePixelRatio || 1, max) : null;
  }

  // Current speed from the real desktop controls (0 = paused)
  function curSpeed() {
    const a = document.querySelector("#speed-controls button.active");
    return a ? Number(a.dataset.speed) : 1;
  }
  function clickSpeed(v) {
    const b = document.querySelector(`#speed-controls button[data-speed="${v}"]`);
    if (b) b.click();
  }

  function refreshSpeedUi() {
    const cur = curSpeed();
    if (cur > 0) lastPlay = cur;
    const p = $("#mob-pause");
    const s = $("#mob-speed");
    if (p) {
      const paused = cur === 0;
      const txt = paused ? "▶" : "⏸";
      const lab = paused ? "Reanudar" : "Pausar";
      if (p.textContent !== txt) p.textContent = txt;
      if (p.getAttribute("aria-label") !== lab) p.setAttribute("aria-label", lab);
    }
    if (s) {
      const txt = (cur > 0 ? cur : lastPlay) + "x";
      if (s.textContent !== txt) s.textContent = txt;
    }
  }

  // Pointer state for the 2D map gestures
  const view2d = { z: 1, x: 0, y: 0, q: 1 };

  function clampView(canvas) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    view2d.x = Math.min(0, Math.max(w * (1 - view2d.z), view2d.x));
    view2d.y = Math.min(0, Math.max(h * (1 - view2d.z), view2d.y));
  }

  function resetView() {
    view2d.z = 1;
    view2d.x = 0;
    view2d.y = 0;
    view2d.q = 1;
    const one = $("#mob-zoom-reset");
    if (one) one.classList.add("hidden");
  }

  function initGestures() {
    const canvas = document.getElementById("track-canvas");
    if (!canvas) return;
    const pts = new Map();
    let drag = null; // {x, y, sx, sy} one-finger pan start
    let pinch = null; // {d, mx, my, z, mapX, mapY} two-finger start
    let lastTap = { t: 0, x: 0, y: 0 };

    const local = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const startDrag = (p) => {
      drag = { x: p.x, y: p.y, sx: view2d.x, sy: view2d.y };
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (!on || e.pointerType !== "touch") return;
      const p = local(e);
      pts.set(e.pointerId, p);
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (pts.size === 1) {
        const now = performance.now();
        if (now - lastTap.t < 300 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 24) {
          resetView();
          lastTap.t = 0;
        } else {
          lastTap = { t: now, x: p.x, y: p.y };
        }
        pinch = null;
        startDrag(p);
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        // Map point under the midpoint; it stays under the midpoint while zooming
        pinch = {
          d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          mx,
          my,
          z: view2d.z,
          mapX: (mx - view2d.x) / view2d.z,
          mapY: (my - view2d.y) / view2d.z,
        };
        drag = null;
      }
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      const p = local(e);
      pts.set(e.pointerId, p);
      if (pts.size === 1 && drag && view2d.z > 1) {
        view2d.x = drag.sx + (p.x - drag.x);
        view2d.y = drag.sy + (p.y - drag.y);
        clampView(canvas);
      } else if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        view2d.z = Math.min(4, Math.max(1, pinch.z * (d / pinch.d)));
        view2d.x = mx - pinch.mapX * view2d.z;
        view2d.y = my - pinch.mapY * view2d.z;
        clampView(canvas);
      }
    });

    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      pinch = null;
      if (pts.size === 0) {
        drag = null;
        view2d.q = view2d.z < 1.5 ? 1 : 2;
      } else if (pts.size === 1) {
        // Continue panning from the remaining finger without jumping
        startDrag([...pts.values()][0]);
      }
    };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
  }

  function toggleFullscreen() {
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        const r = exit && exit.call(document);
        if (r && r.catch) r.catch(() => {});
      } else {
        const req = root.requestFullscreen || root.webkitRequestFullscreen;
        const r = req && req.call(root);
        if (r && r.catch) r.catch(() => {});
      }
    } catch (_) { /* silent: fullscreen is optional */ }
  }

  let toastTimer = null;
  function toast(text, warn) {
    let el = $("#mob-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "mob-toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.className = "is-on" + (warn ? " is-warn" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ""; }, 3500);
  }

  function initNotices() {
    const feed = $("#radio-feed");
    const tab = document.querySelector('#mob-tabs [data-pane="radio"]');
    if (feed) {
      new MutationObserver((muts) => {
        if (!on || root.dataset.mpane === "radio") return;
        muts.forEach((m) => m.addedNodes.forEach((n) => {
          if (tab) tab.classList.add("is-alert");
          if (n.classList && n.classList.contains("warn")) toast(n.textContent.replace(/^V\d+/, ""), true);
        }));
      }).observe(feed, { childList: true });
    }
    if (tab) tab.addEventListener("click", () => tab.classList.remove("is-alert"));

    // Touch screens have no hover: a tap shows the text of traits and engine parts
    let start = null;
    document.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY };
    }, { passive: true });
    document.addEventListener("touchend", (e) => {
      const t = e.changedTouches[0];
      if (!on || !start || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 12) return;
      const hit = document.elementFromPoint(t.clientX, t.clientY);
      const tip = hit && hit.closest && hit.closest(".trait-pill, .mx-parts [title]");
      if (tip) toast(tip.dataset.tip || tip.title, false);
    }, { passive: true });

    const panel = document.querySelector(".track-panel");
    const canvas = $("#track-canvas");
    if (panel && canvas) {
      const one = document.createElement("button");
      one.type = "button";
      one.id = "mob-zoom-reset";
      one.textContent = "1:1";
      one.className = "hidden";
      one.addEventListener("click", resetView);
      panel.appendChild(one);
      canvas.addEventListener("pointerup", () => one.classList.toggle("hidden", !(view2d.z > 1)));
    }
  }

  function init() {
    initNotices();
    // Pane tabs
    document.querySelectorAll("#mob-tabs [data-pane]").forEach((b) => {
      b.addEventListener("click", () => setPane(b.dataset.pane));
    });
    refreshPaneButtons();

    // Pause / speed buttons mirror the desktop speed controls
    const pauseBtn = $("#mob-pause");
    const speedBtn = $("#mob-speed");
    if (pauseBtn) {
      pauseBtn.addEventListener("click", () => {
        if (curSpeed() === 0) clickSpeed(lastPlay);
        else clickSpeed(0);
      });
    }
    if (speedBtn) {
      speedBtn.addEventListener("click", () => {
        const cur = curSpeed();
        if (cur === 0) {
          clickSpeed(lastPlay);
          return;
        }
        const i = SPEED_SEQ.indexOf(cur);
        clickSpeed(SPEED_SEQ[(i + 1) % SPEED_SEQ.length]);
      });
    }
    const speedBox = $("#speed-controls");
    if (speedBox) {
      new MutationObserver(refreshSpeedUi).observe(speedBox, { attributes: true, attributeFilter: ["class"], subtree: true });
    }
    refreshSpeedUi();

    // Camera / view bar drawer
    const cam = $("#mob-cam");
    const bar = document.querySelector(".view-bar");
    if (cam && bar) {
      cam.addEventListener("click", () => {
        const open = bar.classList.toggle("is-open");
        cam.setAttribute("aria-expanded", String(open));
      });
      ["track-canvas", "track-3d-wrap"].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("pointerdown", () => {
          bar.classList.remove("is-open");
          cam.setAttribute("aria-expanded", "false");
        });
      });
    }

    // Proxy buttons that forward a tap to a desktop control
    document.querySelectorAll("[data-mob-click]").forEach((b) => {
      b.addEventListener("click", () => {
        const target = document.getElementById(b.dataset.mobClick);
        if (!target) return;
        // The pause sheet sits above everything: close it before opening the target
        const resume = b.closest("#pause-modal") && $("#btn-pause-resume");
        if (resume) resume.click();
        target.click();
        const online = window.FMNet2P && FMNet2P.getState().connected;
        if (b.dataset.mobClick === "btn-mp-top" && !online) clickSpeed(0);
      });
    });

    // Fullscreen buttons: hidden where the API is missing or already running as an app
    const fsOk = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
    const asApp = standaloneMq.matches;
    document.querySelectorAll(".mob-full").forEach((b) => {
      if (!fsOk || asApp) b.classList.add("hidden");
      b.addEventListener("click", toggleFullscreen);
    });

    initGestures();
  }

  function onViewportChange() {
    const el = document.activeElement;
    if (on && el && el.matches && el.matches("input:not([type=range]):not([type=checkbox]), textarea") && innerWidth === lastW) {
      el.scrollIntoView({ block: "center" });
      return;
    }
    apply();
    if (innerWidth !== lastW || innerHeight !== lastH) {
      lastW = innerWidth;
      lastH = innerHeight;
      resetView();
    }
  }

  apply();
  mq.addEventListener("change", apply);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("orientationchange", onViewportChange);
  document.addEventListener("DOMContentLoaded", init);

  // iOS pinch zoom would zoom the whole page over the map
  document.addEventListener("gesturestart", (e) => {
    if (on && e.target.closest && e.target.closest(".track-panel")) e.preventDefault();
  }, { passive: false });

  window.FMMobile = {
    get on() { return on; },
    view2d,
    setPane,
    resetView,
    sync,
    dpr,
  };
})();
