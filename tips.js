// Floating tooltip for driver trait badges.
// One shared element lives in <body>, so cards with overflow hidden/auto
// cannot clip it. All listeners are delegated on document because the pills
// are re-rendered constantly.
(function () {
  "use strict";

  const SEL = ".trait-pill[data-tip]";
  const GAP = 8;   // px between pill and tooltip
  const EDGE = 8;  // minimum px from viewport edges
  let tip = null;        // the shared element, created lazily
  let current = null;    // pill the tooltip is showing for
  let pinned = null;     // pill pinned by a click
  let timer = 0;

  function ensureTip() {
    if (tip) return tip;
    tip = document.getElementById("fm-tip");
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "fm-tip";
      tip.className = "fm-tip";
      tip.setAttribute("role", "tooltip");
      tip.hidden = true;
      document.body.appendChild(tip);
    }
    return tip;
  }

  function fill(text) {
    const el = ensureTip();
    el.textContent = "";
    const cut = text.indexOf(" — ");
    if (cut < 0) {
      el.textContent = text;
      return;
    }
    const head = document.createElement("b");
    head.textContent = text.slice(0, cut);
    const rest = document.createElement("span");
    rest.textContent = text.slice(cut + 3);
    el.append(head, rest);
  }

  function place(pill) {
    const r = pill.getBoundingClientRect();
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let top = r.top - GAP - h;
    if (top < EDGE) top = r.bottom + GAP; // no room above: go below
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE));
    top = Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE));
    tip.style.left = left + "px";
    tip.style.top = top + "px";
  }

  function show(pill) {
    fill(pill.getAttribute("data-tip") || "");
    ensureTip().hidden = false;
    current = pill;
    place(pill); // measured after showing
    clearInterval(timer);
    timer = setInterval(() => {
      const r = pill.getBoundingClientRect();
      if (!pill.isConnected || r.width === 0 || r.height === 0) hide();
    }, 250);
  }

  function hide() {
    clearInterval(timer);
    timer = 0;
    if (tip) tip.hidden = true;
    current = null;
    pinned = null;
  }

  document.addEventListener("pointerover", (e) => {
    const pill = e.target.closest && e.target.closest(SEL);
    if (!pill || e.pointerType !== "mouse" || pinned) return;
    show(pill);
  });

  document.addEventListener("pointerout", (e) => {
    const pill = e.target.closest && e.target.closest(SEL);
    if (!pill || pinned) return;
    if (e.relatedTarget && pill.contains(e.relatedTarget)) return;
    if (current === pill) hide();
  });

  // Capture phase: we stop the click before it reaches a team-card
  // button, so clicking or tapping a pill does not select the team.
  document.addEventListener("click", (e) => {
    const pill = e.target.closest && e.target.closest(SEL);
    if (!pill) {
      hide();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (pinned === pill) {
      hide();
    } else {
      pinned = pill;
      show(pill);
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hide(); // do not stop the event
  });
  // Only a scroll that moves the pill closes it (not, say, the radio log)
  window.addEventListener("scroll", (e) => { if (current && e.target.contains(current)) hide(); }, true);
  window.addEventListener("resize", hide);
})();
