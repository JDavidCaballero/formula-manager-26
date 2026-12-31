/* menus.js — views of the new menus. DOM only: rules live in rules.js. */
(function () {
  "use strict";

  let onAct = null;
  let onInput = null;
  let installed = false;
  let councilRevealedSeason = 0;
  let councilRolling = false;
  let councilRollTimer = null;
  let lastCouncilEl = null;
  let lastCouncilModel = null;
  const cache = new WeakMap();

  const esc = (v) => FMLobbyCore.escapeHtml(v);
  const col = (c) => FMLobbyCore.cleanColor(c, "#8a95ad");
  const nz = (v, d) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d || 0);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEV = () => FMRules.DEV || { carStep: 1.2, carMax: 9.6, carBase: 2.6, carGrowth: 1.33 };
  const list = (a) => (Array.isArray(a) ? a : []);
  const teamsAll = () => (typeof TEAMS !== "undefined" ? TEAMS : []);
  const circuitsAll = () => (typeof CIRCUITS !== "undefined" ? CIRCUITS : []);
  // data.js declares top-level consts (not window properties), so read them by name.
  const catalog = (name) => {
    if (name === "SPONSOR_POOL") return typeof SPONSOR_POOL !== "undefined" ? SPONSOR_POOL : [];
    if (name === "GREY_PARTS_CATALOG") return typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : [];
    if (name === "FIA_RULE_PROPOSALS") return typeof FIA_RULE_PROPOSALS !== "undefined" ? FIA_RULE_PROPOSALS : [];
    return [];
  };

  const money = (n) => {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
    const v = Number(n);
    return (v < 0 ? "-$" : "$") + Math.abs(v).toFixed(1) + "M";
  };
  const pctOf = (v) => Math.round(nz(v, 0) * 100) + "%";
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  const teamById = (id) => teamsAll().find((t) => t.id === id) || null;
  const teamName = (id) => (teamById(id) ? teamById(id).name : id || "—");
  const driverOf = (teamId, idx) => {
    const t = teamById(teamId);
    const d = t && t.drivers ? t.drivers[idx] : null;
    return d || { code: "P" + (idx + 1), name: "Piloto " + (idx + 1), traits: [] };
  };
  const sponsorOf = (id) => catalog("SPONSOR_POOL").find((s) => s.id === id) || null;
  const greyOf = (id) => catalog("GREY_PARTS_CATALOG").find((p) => p.id === id) || null;
  const otherOf = (who) => (who === "guest" ? "host" : "guest");
  const posOf = (career, teamId) => {
    const pts = career.teamPts || {};
    const mine = nz(pts[teamId], 0);
    return 1 + Object.keys(pts).filter((k) => k !== teamId && nz(pts[k], 0) > mine).length;
  };
  const pendingBonus = (acc, idx) =>
    list(acc.pending)
      .filter((p) => list(p.cars).includes(idx))
      .reduce((s, p) => s + nz(p.bonus, 0), 0);

  /* ---------- DOM helpers ---------- */
  // Re-render only when the html changes; keep scroll of .mx-scroll areas and keyboard focus.
  function put(el, html) {
    if (!el || cache.get(el) === html) return;
    cache.set(el, html);
    const SCROLLERS = ".mx-scroll, .mx-col, .mx-tabs, .mx-circuit-grid";
    const scrolls = Array.from(el.querySelectorAll(SCROLLERS)).map((n) => ({ top: n.scrollTop, left: n.scrollLeft }));
    const a = document.activeElement;
    const key = a && el.contains(a) ? a.getAttribute("data-fk") : null;
    el.innerHTML = html;
    Array.from(el.querySelectorAll(SCROLLERS)).forEach((n, i) => {
      if (scrolls[i]) {
        n.scrollTop = scrolls[i].top;
        n.scrollLeft = scrolls[i].left;
      }
    });
    if (key) {
      const n = Array.from(el.querySelectorAll("[data-fk]")).find((x) => x.getAttribute("data-fk") === key);
      if (n && !n.disabled) n.focus({ preventScroll: true });
    }
  }

  function init(opts) {
    onAct = opts && typeof opts.on === "function" ? opts.on : null;
    onInput = opts && typeof opts.onInput === "function" ? opts.onInput : null;
    if (installed) return;
    installed = true;
    document.addEventListener("input", (ev) => {
      const el = ev.target && ev.target.closest ? ev.target.closest("[data-vol]") : null;
      if (!el) return;
      const out = el.parentElement ? el.parentElement.querySelector("output") : null;
      if (out) out.textContent = `${el.value}%`;
      if (onInput) onInput(el.dataset.vol, Number(el.value), el);
    });
    document.addEventListener("click", (ev) => {
      const scrBtn = ev.target && ev.target.closest ? ev.target.closest("#btn-fia-scrutiny") : null;
      if (scrBtn && !scrBtn.disabled) {
        startCouncilScrutiny();
        return;
      }
      const el = ev.target && ev.target.closest ? ev.target.closest("[data-m]") : null;
      if (!el || !onAct || el.disabled || el.getAttribute("aria-disabled") === "true") return;
      onAct(el.dataset.m, { ...el.dataset }, el);
    });
    document.addEventListener("keydown", (ev) => {
      const rules = document.getElementById("rules-modal");
      if (ev.key !== "Escape" || !rules || rules.classList.contains("hidden")) return;
      ev.stopPropagation(); // Esc closes only this window, not the one below
      closeRules();
    }, true);
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const el = ev.target && ev.target.closest ? ev.target.closest('[role="button"][data-m]') : null;
      if (!el || el.tagName === "BUTTON" || !onAct || el.getAttribute("aria-disabled") === "true") return;
      ev.preventDefault();
      onAct(el.dataset.m, { ...el.dataset }, el);
    });
  }

  function btn(o) {
    const attrs = Object.entries(o.attrs || {})
      .map(([k, v]) => ` ${k}="${esc(v)}"`)
      .join("");
    const cls = "mx-btn " + (o.cls || "mx-btn-ghost");
    const pressed = o.pressed === undefined ? "" : ` aria-pressed="${o.pressed ? "true" : "false"}"`;
    const fk = o.fk ? ` data-fk="${esc(o.fk)}"` : "";
    const icon = o.icon ? `<span class="mx-ico" aria-hidden="true">${esc(o.icon)}</span>` : "";
    const price = o.price ? ` <span class="mx-price">${esc(o.price)}</span>` : "";
    return `<button type="button" class="${cls}"${attrs}${fk}${pressed}${o.disabled ? " disabled" : ""}>${icon}<span>${esc(o.text)}</span>${price}</button>`;
  }

  function meter(label, v) {
    const n = clamp(Math.round(nz(v, 0)), 0, 100);
    const tone = n < 35 ? "ok" : n < 70 ? "warn" : "bad";
    return `<div class="mx-meter-box"><div class="mx-meter-lbl"><span>${esc(label)}</span><b>${n}%</b></div><div class="mx-meter is-${tone}" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}"><i style="width:${n}%"></i></div></div>`;
  }

  function track(points) {
    const pts = list(points)
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map(([x, y]) => `${(x * 100).toFixed(1)},${(y * 55).toFixed(1)}`)
      .join(" ");
    return `<svg class="mx-track-svg" viewBox="0 0 100 58" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><polygon points="${pts}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  function traitBadges(traits) {
    if (!Array.isArray(traits) || !traits.length) return "";
    const D = typeof DRIVER_TRAITS !== "undefined" ? DRIVER_TRAITS : {};
    const pills = traits
      .map((k) => {
        if (typeof k !== "string" || !Object.prototype.hasOwnProperty.call(D, k)) return "";
        const tr = D[k];
        return `<span class="trait-pill" data-tip="${esc(tr.label + " — " + tr.desc)}">${esc(tr.icon)}</span>`;
      })
      .join("");
    return `<span class="trait-badges">${pills}</span>`;
  }

  function traitLegend() {
    const D = typeof DRIVER_TRAITS !== "undefined" ? DRIVER_TRAITS : {};
    return `<p class="mx-legend">${Object.values(D)
      .map((t) => `<span>${esc(t.icon)} ${esc(t.label)}</span>`)
      .join("")}</p>`;
  }

  /* ---------- shared pieces ---------- */
  function teamCards(teams, o) {
    o = o || {};
    const cards = list(teams)
      .map((t) => {
        const perf = (o.accountPerf && o.accountPerf[t.id]) || t;
        const sel = o.selId === t.id;
        const taken = o.takenId === t.id;
        const dis = taken || !!o.lockedAll;
        const c1 = col(t.color);
        const c2 = t.secondaryColor ? col(t.secondaryColor) : c1;
        const bar = (label, v) =>
          `<span class="mx-mini"><small>${label}</small><span class="mx-bar"><i style="width:${clamp((nz(v, 60) - 60) / 40 * 100, 4, 100).toFixed(0)}%"></i></span><b>${Math.round(nz(v, 0))}</b></span>`;
        const drivers = list(t.drivers)
          .map((d) => `<span class="mx-drv"><em>${esc(d.code)}</em>${traitBadges(d.traits)}</span>`)
          .join("");
        return `<button type="button" class="mx-team${sel ? " is-sel" : ""}${taken ? " is-taken" : ""}" data-m="team" data-id="${esc(t.id)}" data-fk="team-${esc(t.id)}" style="--team-accent:${c1}" aria-pressed="${sel ? "true" : "false"}"${dis ? " disabled" : ""}><span class="mx-swatch" style="background:linear-gradient(135deg, ${c1} 50%, ${c2} 50%)"></span><span class="mx-team-txt"><b>${esc(t.name)}</b><span class="mx-drivers">${drivers}</span></span><span class="mx-minis">${bar("Auto", perf.carPerf)}${bar("Boxes", perf.pitSkill)}${bar("Radar", perf.strategyIQ)}</span>${taken ? `<span class="mx-taken">${esc(o.takenText || "Ocupado")}</span>` : ""}</button>`;
      })
      .join("");
    return `<div class="mx-team-grid">${cards}</div>${traitLegend()}`;
  }

  const DIFF_TEXT = {
    easy: "Planes sugeridos, goma recomendada y la radio te dice cuándo parar.",
    normal: "Sin sugerencias: tú armas el plan y la radio solo pregunta.",
  };
  const PLAN_HINT = "Elige la salida y añade tus paradas";

  function difficultyHtml(easy, o) {
    const seg = (val, label) =>
      btn({ cls: "mx-seg-btn", attrs: { "data-m": "extra", "data-id": "easy", "data-val": val }, fk: `ex-easy-${val}`, pressed: (val === "1") === !!easy, disabled: !!(o && o.locked), text: label });
    return `<div class="mx-sw mx-diff"><span class="mx-ico" aria-hidden="true">🎓</span><span class="mx-sw-txt"><b>Dificultad</b><small>${esc(easy ? DIFF_TEXT.easy : DIFF_TEXT.normal)}</small></span><div class="mx-seg" role="group" aria-label="Dificultad">${seg("1", "Fácil")}${seg("0", "Normal")}</div></div>`;
  }

  /* ---------- rules summary: lobby (live for the guest), confirmation and race ---------- */
  const CANNON_LABEL = { normal: "Normal", total: "Guerra total" };
  // m: { circuit, gameMode, cfg, career }
  function rulesOf(m) {
    const cfg = FMRules.sanitizeConfig(m.cfg);
    const career = m.gameMode === "career";
    const on = [];
    const off = [];
    list(FMRules.EXTRAS).forEach((e) => {
      if (e.careerOnly && !career) return;
      const active = e.options ? cfg.extras[e.id] !== "off" : FMRules.rule(m.career || null, cfg.extras, e.id);
      if (active) on.push({ id: e.id, icon: e.icon, name: e.name + (e.options ? `: ${CANNON_LABEL[cfg.extras[e.id]]}` : ""), desc: e.desc });
      else off.push(e.name);
    });
    if (career && cfg.shady) on.unshift({ id: "shady", icon: "🕶️", name: "Bajo la mesa", desc: "Piezas grises, sobornos y mercado negro. Sube la sospecha FIA." });
    if (career && cfg.mgmt) on.unshift({ id: "mgmt", icon: "🏭", name: "Gestión de escudería", desc: "Presupuesto, mejoras, personal y patrocinios." });
    const preset = FMRules.PRESETS.find((p) => p.id === cfg.preset);
    return { easy: cfg.extras.easy, mode: career ? `Carrera ${preset ? preset.name : ""} · ${cfg.len} GP` : "Carrera rápida", on, off };
  }
  function rulesHtml(m, o) {
    o = o || {};
    const r = rulesOf(m);
    const c = m.circuit;
    const facts = [["Modo", r.mode], ["Circuito", c ? `${c.flag} ${c.gpName}` : "Por elegir"], ["Vueltas", c ? String(c.totalLaps) : "—"], ...list(o.facts)];
    const row = (x) => `<li class="mx-rule${o.hot && o.hot.has(x.id) ? " is-hot" : ""}"><span class="mx-ico" aria-hidden="true">${esc(x.icon)}</span><span><b>${esc(x.name)}</b><small>${esc(x.desc)}</small></span></li>`;
    const diff = { id: "easy", icon: "🎓", name: `Dificultad ${r.easy ? "Fácil" : "Normal"}`, desc: r.easy ? DIFF_TEXT.easy : DIFF_TEXT.normal };
    const base = { id: "base", icon: "🛞", name: "Siempre: 2 compuestos en seco", desc: "Si no llueve, usa dos gomas distintas o recibes +15 s." };
    return `<div class="mx-rules"><dl class="mx-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl><ul class="mx-rule-list">${[diff, ...r.on, base].map(row).join("")}</ul><p class="mx-muted">${r.off.length ? `Apagado: ${esc(r.off.join(", "))}` : "Todos los extras están activos"}</p></div>`;
  }
  function rulesShort(m) {
    const r = rulesOf(m);
    return [r.easy ? "🎓 Fácil" : "🎓 Normal", ...r.on.map((x) => `${x.icon} ${x.name}`)].join(" · ");
  }

  // Rules window. With onOk it is a confirmation (two buttons), otherwise just a view.
  let rulesClose = null;
  function closeRules() {
    const el = document.getElementById("rules-modal");
    if (!el || el.classList.contains("hidden")) return;
    el.classList.add("hidden");
    const fn = rulesClose;
    rulesClose = null;
    if (fn) fn();
  }
  function openRules(o) {
    const el = document.getElementById("rules-modal");
    if (!el) return;
    closeRules();
    rulesClose = o.onClose || null;
    document.getElementById("rules-title").textContent = o.title || "Reglas de esta carrera";
    put(document.getElementById("rules-body"), rulesHtml(o.model, { facts: o.facts }));
    const back = document.getElementById("btn-rules-back");
    const ok = document.getElementById("btn-rules-ok");
    back.classList.toggle("hidden", !o.onOk);
    back.onclick = closeRules;
    ok.textContent = o.onOk ? o.okText : "Cerrar";
    ok.onclick = () => {
      closeRules();
      if (o.onOk) o.onOk();
    };
    el.classList.remove("hidden");
    ok.focus({ preventScroll: true });
  }

  function extrasHtml(extras, o) {
    o = o || {};
    const ex = extras || {};
    const labels = { off: "Apagado", normal: "Normal", total: "Guerra total" };
    const rows = list(FMRules.EXTRAS)
      .filter((e) => o.career || !e.careerOnly)
      .map((e) => {
        const offEq = !!o.mgmt && e.id === "equalCars";
        const dis = !!o.locked || offEq;
        const note = offEq ? `<small class="mx-reason">No va con Gestión</small>` : "";
        if (e.options) {
          const cur = ex[e.id] || "off";
          const segs = e.options
            .map((v) =>
              btn({
                cls: "mx-seg-btn",
                attrs: { "data-m": "extra", "data-id": e.id, "data-val": v },
                fk: `ex-${e.id}-${v}`,
                pressed: cur === v,
                disabled: dis,
                text: labels[v] || v,
              })
            )
            .join("");
          return `<div class="mx-sw"><span class="mx-ico" aria-hidden="true">${esc(e.icon)}</span><span class="mx-sw-txt"><b>${esc(e.name)}</b><small>${esc(e.desc)}</small></span><div class="mx-seg" role="group" aria-label="${esc(e.name)}">${segs}</div></div>`;
        }
        const on = ex[e.id] === true;
        return `<div class="mx-sw"><span class="mx-ico" aria-hidden="true">${esc(e.icon)}</span><span class="mx-sw-txt"><b>${esc(e.name)}</b><small>${esc(e.desc)}</small>${note}</span>${btn({
          cls: "mx-switch",
          attrs: { "data-m": "extra", "data-id": e.id, "data-val": on ? "0" : "1" },
          fk: `ex-${e.id}`,
          pressed: on,
          disabled: dis,
          text: on ? "Activo" : "Apagado",
        })}</div>`;
      })
      .join("");
    return `<div class="mx-extras">${o.noDiff ? "" : difficultyHtml(ex.easy, o)}${rows}</div>`;
  }

  function configHtml(cfg, o) {
    o = o || {};
    const c = cfg || {};
    const lock = !!o.locked;
    const presets = list(FMRules.PRESETS)
      .map((p) => {
        const sel = c.preset === p.id;
        return `<button type="button" class="mx-preset${sel ? " is-sel" : ""}" data-m="preset" data-id="${esc(p.id)}" data-fk="preset-${esc(p.id)}" aria-pressed="${sel ? "true" : "false"}"${lock ? " disabled" : ""}><span class="mx-ico" aria-hidden="true">${esc(p.icon)}</span><b>${esc(p.name)}</b><small>${esc(p.desc)}</small></button>`;
      })
      .join("");
    const layer = (id, title, desc, on, dis) =>
      `<div class="mx-sw"><span class="mx-sw-txt"><b>${esc(title)}</b><small>${esc(desc)}</small></span>${btn({
        cls: "mx-switch",
        attrs: { "data-m": "layer", "data-id": id, "data-val": on ? "0" : "1" },
        fk: `layer-${id}`,
        pressed: on,
        disabled: dis || lock,
        text: on ? "Activo" : "Apagado",
      })}</div>`;
    const lens = [5, 12, 24]
      .map((n) =>
        btn({
          cls: "mx-seg-btn",
          attrs: { "data-m": "len", "data-val": String(n) },
          fk: `len-${n}`,
          pressed: c.len === n,
          disabled: lock,
          text: n + " GP",
        })
      )
      .join("");
    return `<div class="mx-config">
      ${difficultyHtml(c.extras && c.extras.easy, { locked: lock })}
      <h4 class="mx-h4">Modo</h4>
      <div class="mx-presets">${presets}</div>
      <h4 class="mx-h4">Capas</h4>
      <div class="mx-layers">${layer("mgmt", "Gestión de escudería", "Presupuesto, mejoras, personal y patrocinios.", !!c.mgmt, false)}${layer("shady", "Bajo la mesa", "Piezas grises, sobornos y mercado negro. Sube la sospecha FIA.", !!c.shady, !c.mgmt)}</div>
      <h4 class="mx-h4">Duración</h4>
      <div class="mx-seg" role="group" aria-label="Duración">${lens}</div>
      <h4 class="mx-h4">Extras</h4>
      ${extrasHtml(c.extras, { mgmt: !!c.mgmt, career: true, locked: lock, noDiff: true })}
    </div>`;
  }

  /* ---------- 1. home ---------- */
  function startCouncilScrutiny() {
    if (councilRolling || !lastCouncilEl || !lastCouncilModel) return;
    const targetSeason = (lastCouncilModel.career && lastCouncilModel.career.season) || 1;
    councilRolling = true;
    const btnEl = lastCouncilEl.querySelector("#btn-fia-scrutiny");
    if (btnEl) btnEl.disabled = true;
    const tallies = Array.from(lastCouncilEl.querySelectorAll(".mx-tally.is-secret"));
    const started = Date.now();
    if (councilRollTimer) clearInterval(councilRollTimer);
    councilRollTimer = setInterval(() => {
      for (const el of tallies) {
        const y = Math.floor(Math.random() * 11);
        const n = 10 - y;
        el.innerHTML = `<span class="is-rolling">🗳️ Escrutinio en directo… Sí: <b>${y}</b> · No: <b>${n}</b></span>`;
      }
      if (Date.now() - started >= 1800) {
        clearInterval(councilRollTimer);
        councilRollTimer = null;
        councilRolling = false;
        councilRevealedSeason = targetSeason;
        if (lastCouncilEl && lastCouncilModel) {
          cache.delete(lastCouncilEl);
          council(lastCouncilEl, lastCouncilModel);
        }
      }
    }, 110);
  }

  function saveLine(s, withTeam) {
    const parts = [];
    if (withTeam) parts.push(s.teamName);
    parts.push("Temporada " + s.season);
    parts.push(`GP ${s.round}/${s.total} ${[s.flag, s.gpName].filter(Boolean).join(" ")}`.trim());
    if (s.budgetM !== null && s.budgetM !== undefined) parts.push(money(s.budgetM));
    return parts.join(" · ");
  }

  function saveChip(s) {
    if (s.seasonOver) return `<span class="mx-chip is-warn">Fin de temporada</span>`;
    if (s.inRace) return `<span class="mx-chip is-warn">Carrera a medias</span>`;
    return "";
  }

  function home(el, m) {
    councilRevealedSeason = 0;
    councilRolling = false;
    if (councilRollTimer) {
      clearInterval(councilRollTimer);
      councilRollTimer = null;
    }
    const saves = list(m.saves).slice(0, 3);
    while (saves.length < 3) saves.push(null);
    const used = saves.filter(Boolean).length;
    const latest = saves.find((s) => s && s.latest) || null;
    const hero = latest
      ? `<section class="mx-hero" style="--tc:${col(latest.teamColor)}"><div class="mx-hero-txt"><span class="mx-eyebrow">Continuar</span><h2>${esc(latest.teamName)}</h2><p>${esc(saveLine(latest, false))}</p>${saveChip(latest)}</div>${btn({ cls: "mx-btn-primary mx-btn-lg", attrs: { "data-m": "continue", "data-slot": latest.slot }, fk: "continue-hero", text: "Seguir carrera", icon: "▶" })}</section>`
      : "";
    const modeCard = (icon, title, sub, attrs, fk) =>
      `<button type="button" class="mx-mode" data-fk="${fk}" ${attrs}><span class="mx-ico" aria-hidden="true">${icon}</span><b>${esc(title)}</b><small>${esc(sub)}</small></button>`;
    const modes = `<div class="mx-modes">${modeCard("🏁", "Carrera rápida", "Un GP ya mismo", 'data-m="go" data-to="quick"', "mode-quick")}${modeCard("🏭", "Modo Carrera", "Tu escudería, temporada tras temporada", 'data-m="go" data-to="new"', "mode-new")}${modeCard("👥", "2 Jugadores", "Rivales o cooperativo", 'data-m="mp"', "mode-mp")}</div>`;
    const slots = saves
      .map((s, i) => {
        if (!s) return `<article class="mx-slot is-empty"><span>Espacio libre</span></article>`;
        const sid = s.slot !== undefined && s.slot !== null ? s.slot : i;
        return `<article class="mx-slot" style="--tc:${col(s.teamColor)}"><div class="mx-slot-txt"><b>${esc(s.teamName)}</b><small>${esc(saveLine(s, false))}</small>${saveChip(s)}</div><div class="mx-slot-acts">${btn({ cls: "mx-btn-primary", attrs: { "data-m": "continue", "data-slot": sid }, fk: "cont-" + i, text: "Continuar" })}${btn({ cls: "mx-btn-ghost", attrs: { "data-m": "delete", "data-slot": sid }, fk: "del-" + i, text: "Borrar" })}</div></article>`;
      })
      .join("");
    const foot = `<nav class="mx-foot">${btn({ attrs: { "data-m": "help" }, fk: "help", text: "Cómo se juega", icon: "❔" })}${btn({ attrs: { "data-m": "settings" }, fk: "settings", text: "Ajustes", icon: "⚙" })}${btn({ attrs: { "data-m": "logs" }, fk: "logs", text: "Registros", icon: "📜" })}${m.canInstall ? btn({ attrs: { "data-m": "install" }, fk: "install", text: "Instalar app", icon: "⬇" }) : ""}</nav>`;
    put(
      el,
      `<div class="mx-home"><header class="mx-home-head"><h1 class="mx-title">FORMULA MANAGER <span>26</span></h1><p class="mx-tag">Tu escudería, tu presupuesto, tu parrilla.</p></header>${hero}${modes}<section class="mx-saves"><h3 class="mx-h3">Partidas guardadas (${used}/3)</h3><div class="mx-slots">${slots}</div></section>${foot}</div>`
    );
  }

  /* ---------- 2. quick ---------- */
  function quick(el, m) {
    const circuits = list(m.circuits).length ? m.circuits : circuitsAll();
    const cards = circuits
      .map((c) => {
        const sel = m.circuitId === c.id;
        return `<button type="button" class="mx-circuit${sel ? " is-sel" : ""}" data-m="circuit" data-id="${esc(c.id)}" data-fk="circ-${esc(c.id)}" aria-pressed="${sel ? "true" : "false"}"><span class="mx-track">${track(c.points)}</span><span class="mx-circuit-txt"><b>${esc(c.flag || "")} ${esc(c.gpName)}</b><small>${esc(c.totalLaps)} vueltas · 🌧️ ${pctOf(c.rainChance)} · SC ${pctOf(c.scChance)}</small></span></button>`;
      })
      .join("");
    const left = `<section class="mx-col"><header class="mx-col-h"><h3 class="mx-h3">Circuito</h3>${btn({ attrs: { "data-m": "random" }, fk: "random", text: "Al azar", icon: "🎲" })}</header><div class="mx-scroll mx-circuit-grid">${cards}</div></section>`;
    const right = `<section class="mx-col">${difficultyHtml(m.extras && m.extras.easy)}<h3 class="mx-h3">Escudería</h3>${teamCards(m.teams, { selId: m.teamId })}<div class="mx-row">${btn({ cls: "mx-btn-primary", attrs: { "data-m": "myteam" }, fk: "myteam", text: "Crear mi escudería", icon: "＋" })}</div><h3 class="mx-h3">Extras</h3>${extrasHtml(m.extras, { mgmt: false, career: false, noDiff: true })}</section>`;
    put(el, `<div class="mx-split mx-quick">${left}${right}</div>`);
  }

  /* ---------- 3. newCareer ---------- */
  function newCareer(el, m) {
    const cfg = m.config || {};
    const info = cfg.mgmt
      ? `<div class="mx-info"><div><small>Presupuesto inicial</small><b>${money(m.budgetM)}</b></div><div><small>Objetivo</small><b>${esc(m.goalText || "Por definir")}</b></div></div>`
      : "";
    const notice =
      m.slotsFree === 0
        ? `<p class="mx-banner">No quedan espacios: al empezar te preguntaremos cuál reemplazar.</p>`
        : "";
    const left = `<section class="mx-col"><h3 class="mx-h3">Configura tu carrera</h3>${configHtml(cfg, {})}</section>`;
    const right = `<section class="mx-col"><h3 class="mx-h3">Escudería</h3>${notice}${info}${teamCards(m.teams, { selId: m.teamId })}<div class="mx-row">${btn({ cls: "mx-btn-primary", attrs: { "data-m": "myteam" }, fk: "myteam", text: "Crear mi escudería", icon: "＋" })}</div></section>`;
    put(el, `<div class="mx-split mx-new">${left}${right}</div>`);
  }

  /* ---------- 4. hub ---------- */
  function extrasChips(career) {
    const ex = career.extras || {};
    const chips = [];
    list(FMRules.EXTRAS).forEach((e) => {
      if (e.options) {
        const v = ex[e.id];
        if (v && v !== "off") chips.push(`${e.icon} ${e.name}${v === "total" ? " (guerra total)" : ""}`);
      } else if (FMRules.rule(career, ex, e.id)) {
        chips.push(`${e.icon} ${e.name}`);
      }
    });
    return chips.map((t) => `<span class="mx-chip">${esc(t)}</span>`).join("");
  }

  function hub(el, m) {
    const career = m.career || {};
    const who = m.who === "guest" ? "guest" : "host";
    const total = list(career.calendarIds).length;
    const base = `<div class="mx-hub-row"><span class="mx-chip is-strong">Temporada ${esc(career.season || 1)} · GP ${(career.roundIdx || 0) + 1}/${total}</span>${extrasChips(career)}</div>`;
    if (!career.mgmt) {
      put(el, `<div class="mx-hub mx-hub-slim">${base}${btn({ attrs: { "data-m": "standings" }, fk: "standings", text: "Tabla", icon: "🏆" })}</div>`);
      return;
    }
    const acc = career.accounts ? career.accounts[who] : null;
    if (!acc) {
      put(el, `<div class="mx-hub">${base}<p class="mx-muted">Sin escudería todavía.</p></div>`);
      return;
    }
    const canBuy = m.canBuy !== false;
    const pos = posOf(career, acc.teamId);
    const goal = nz(acc.goalPos, 0);
    const dev = (career.teamsDev || {})[acc.teamId] || {};
    const share = list(acc.cars).length === 1 ? 0.5 : 1;
    const len = FMRules.lenScale(career.seasonLen);
    const spList =
      Array.isArray(acc.gpSponsors) && acc.gpSponsors.length
        ? acc.gpSponsors
            .map((gpSp) => {
              const baseSp = sponsorOf(gpSp.id);
              return baseSp ? { ...baseSp, rewardM: gpSp.rewardM } : null;
            })
            .filter(Boolean)
        : FMRules.availableSponsors(nz(dev.carPerf, 0));
    const sponsors = spList
      .map((s) => {
        const reward = nz(s.rewardM, 0) * len * share;
        const sel = acc.sponsorId === s.id;
        return `<button type="button" class="mx-sponsor${sel ? " is-sel" : ""}" data-m="buy" data-act="sponsor-${esc(s.id)}" data-fk="sp-${esc(s.id)}" aria-pressed="${sel ? "true" : "false"}"${canBuy ? "" : " disabled"}><span class="mx-ico" aria-hidden="true">${esc(s.icon)}</span><b>${esc(s.name)}</b><small>${esc(s.desc)}</small><span class="mx-price">+${money(reward)} / GP</span></button>`;
      })
      .join("");
    const factoryState = list(acc.pending).length ? "Mejora en camino" : acc.carDone ? "Proyecto hecho" : "Proyecto libre";
    const lowest = list(acc.cars).reduce((best, idx) => {
      const mo = nz(acc.morale[idx], 80);
      return best === null || mo < best.mo ? { idx, mo } : best;
    }, null);
    const staffCount = Object.values(acc.staff || {}).filter((v) => nz(v, 0) > 0).length;
    const other = otherOf(who);
    const oth = career.accounts ? career.accounts[other] : null;
    const tile = (tab, label, title, sub) =>
      `<button type="button" class="mx-tile" data-m="manage" data-tab="${tab}" data-fk="tile-${tab}"><small>${esc(label)}</small><b>${esc(title)}</b><span>${esc(sub)}</span></button>`;
    const pu = partWorst(career, acc);
    const puTitle = !pu.worst
      ? "Sin piezas"
      : pu.worst.h >= 60
        ? "Todo en orden"
        : driverOf(acc.teamId, pu.worst.idx).code + " " + FMRules.PART_INFO[pu.worst.w].name + " " + Math.round(pu.worst.h) + "%";
    const tiles = [
      tile("factory", "Fábrica", factoryState, `${money(acc.budgetM)} disponibles`),
      tile("parts", "Piezas", puTitle, pu.pen > 0 ? "Sanción en parrilla pendiente" : "Motor, caja y batería"),
      tile("team", "Equipo", lowest ? driverOf(acc.teamId, lowest.idx).code + " " + Math.round(lowest.mo) + " de moral" : "Sin pilotos", staffCount + " de 3 contratados"),
      career.shady ? tile("shady", "Bajo la mesa", plural(list(acc.offers).length, "oferta", "ofertas"), plural(list(acc.greyParts).length, "pieza gris", "piezas grises")) : "",
      m.twoP && oth
        ? tile(
            "rival",
            career.mp === "coop" ? "Compañero" : "Rival",
            teamName(oth.teamId),
            career.mp === "rivals"
              ? `P${posOf(career, oth.teamId)} · ${nz((career.teamPts || {})[oth.teamId], 0)} pts · 🔒 Confidencial`
              : money(oth.budgetM) + " · " + Math.round(nz(oth.suspicion, 0)) + "% sospecha"
          )
        : "",
      `<button type="button" class="mx-tile" data-m="standings" data-fk="standings"><small>Clasificación</small><b>Tabla</b><span>Pilotos y constructores</span></button>`,
    ].join("");
    const raced = nz((career.teamPts || {})[acc.teamId], 0) > 0 || nz(career.roundIdx, 0) > 0;
    const objective = `<div class="mx-objective ${!raced ? "" : pos <= goal ? "is-ok" : "is-bad"}">Objetivo: P${goal} o mejor en constructores${raced ? ` · vas P${pos}` : ""}</div>`;
    put(
      el,
      `<div class="mx-hub"><div class="mx-hub-head">${base}<div class="mx-money"><small>Presupuesto</small><b>${money(acc.budgetM)}</b></div>${career.shady ? meter("Sospecha FIA", acc.suspicion) : ""}${objective}</div>${canBuy ? "" : `<p class="mx-banner">Hay un GP en curso: el patrocinio solo cambia antes o después de la carrera.</p>`}<div class="mx-sponsors"><h4 class="mx-h4">Patrocinador</h4><div class="mx-sponsor-row">${sponsors}</div></div><div class="mx-tiles">${tiles}</div></div>`
    );
  }

  /* ---------- 5. manage ---------- */
  function reasonText(reason, costM, acc) {
    switch (reason) {
      case "no_money":
        return "Te faltan " + money(Math.max(0, nz(costM, 0) - nz(acc && acc.budgetM, 0)));
      case "maxed":
        return "Al máximo";
      case "already":
        return "Ya usado este GP";
      case "full":
        return "Sin espacio";
      case "already_fixed":
        return "Ya se reparó una vez";
      case "no_spare":
        return "Sin repuesto";
      case "nothing":
        return "Nada que cambiar";
      case "no_protests":
        return "Sin protestas restantes esta temporada";
      case "not_allowed":
      case "unknown":
        return "No disponible";
      default:
        return "";
    }
  }

  function actText(career, act, who) {
    const a = String(act || "");
    const acc = career && career.accounts ? career.accounts[who || "host"] : null;
    const drv = (i) => (acc ? driverOf(acc.teamId, i).code : "P" + (i + 1));
    const staffName = (id) => {
      const s = list(FMRules.STAFF).find((x) => x.id === id);
      return s ? s.name : id;
    };
    let m;
    if (a === "car-both") return "Mejora de chasis (ambos)";
    if ((m = a.match(/^car-(\d)$/))) return "Mejora de chasis: " + drv(Number(m[1]));
    if ((m = a.match(/^morale-(\d)$/))) return "Prima a " + drv(Number(m[1]));
    if (a === "reliability") return "Fiabilidad del motor";
    if (a === "pitSkill") return "Mejora de boxes";
    if (a === "strategyIQ") return "Radar de estrategia";
    if (a === "t34-buy") return "Munición de obús";
    if (a === "chaos-lv") return "Taller de trucos";
    if (a === "chaos-fia") return "Contacto en la FIA";
    if ((m = a.match(/^staff-([\w-]+)$/))) return "Contrata: " + staffName(m[1]);
    if ((m = a.match(/^unstaff-([\w-]+)$/))) return "Despide: " + staffName(m[1]);
    if ((m = a.match(/^sponsor-([\w-]+)$/))) return "Patrocinador: " + (sponsorOf(m[1]) ? sponsorOf(m[1]).name : m[1]);
    if ((m = a.match(/^grey-add-([\w-]+)$/))) return "Pieza gris: " + (greyOf(m[1]) ? greyOf(m[1]).name : m[1]);
    if ((m = a.match(/^grey-rm-([\w-]+)$/))) return "Quita pieza gris: " + (greyOf(m[1]) ? greyOf(m[1]).name : m[1]);
    if (a === "bribe-inspector") return "Soborno al inspector";
    if ((m = a.match(/^bribe-tip-([\w-]+)$/))) return "Soplo a " + teamName(m[1]);
    if ((m = a.match(/^bribe-(yes|no)-(\d)$/))) return "Voto comprado " + (m[1] === "yes" ? "a favor" : "en contra");
    if (a.startsWith("market-")) return "Compra en el mercado negro";
    if ((m = a.match(/^vote-(\d)-(yes|no)$/))) return "Voto " + (m[2] === "yes" ? "a favor" : "en contra") + " (propuesta " + (Number(m[1]) + 1) + ")";
    if ((m = a.match(/^pu-(new|fix|swap)-([01])-(ice|tc|mgu|bat|ecu|gbx)$/))) {
      const pn = FMRules.PART_INFO[FMRules.PARTS.indexOf(m[3])].name;
      if (m[1] === "new") return pn + " nueva unidad: " + drv(Number(m[2]));
      if (m[1] === "fix") return "Reacondiciona " + pn + ": " + drv(Number(m[2]));
      return "Monta repuesto de " + pn + ": " + drv(Number(m[2]));
    }
    if ((m = a.match(/^pu-auto-([01])$/))) return "Puesta a punto: " + drv(Number(m[1]));
    if ((m = a.match(/^puspec-(ice|tc|mgu|bat|ecu|gbx)$/))) {
      const p = FMRules.PART_INFO[FMRules.PARTS.indexOf(m[1])];
      return p && p.upName ? p.upName : "I+D Motor: " + m[1].toUpperCase();
    }
    if ((m = a.match(/^protest-([\w-]+)$/))) return "Protesta FIA contra " + teamName(m[1]);
    return a;
  }

  // One purchase control: price, disabled state and the reason under it.
  function buy(ctx, act, text, o) {
    o = o || {};
    const q = FMRules.quote(ctx.career, ctx.who, act);
    const busy = ctx.pend.has(act);
    const dis = !ctx.canBuy || !q.ok || busy;
    const price = o.noPrice ? undefined : busy ? undefined : q.costM ? money(q.costM) : "Gratis";
    const b = btn({
      cls: o.primary ? "mx-btn-primary" : "mx-btn-ghost",
      attrs: { "data-m": "buy", "data-act": act },
      fk: "buy-" + act,
      text: busy ? "Enviando…" : text,
      price,
      disabled: dis,
      pressed: o.pressed,
    });
    // quiet: keep rows short. Only "no_money" prints a tag; other reasons go to the title.
    const why = reasonText(q.reason, q.costM, ctx.acc);
    const quietTitle = o.quiet && !q.ok && !busy && why ? why : "";
    const tagged = !o.quiet || q.reason === "no_money";
    const reason = !q.ok && !busy && ctx.canBuy && tagged ? `<small class="mx-reason">${esc(why)}</small>` : "";
    const warn = o.warn ? `<small class="mx-warn">${esc(o.warn)}</small>` : "";
    const titled = quietTitle ? b.replace("<button ", `<button title="${esc(quietTitle)}" `) : b;
    return `<div class="mx-buy">${titled}${reason}${warn}</div>`;
  }

  function factoryTab(ctx) {
    const { career, acc } = ctx;
    const dev = (career.teamsDev || {})[acc.teamId] || {};
    const immediate = career.roundIdx === 0 && !career.gpDone;
    const cars = list(acc.cars);
    const rows = cars
      .map((idx) => {
        const d = driverOf(acc.teamId, idx);
        const eff = FMRules.effective(career, acc.teamId, idx);
        const before = eff ? eff.carPerf : nz(dev.carPerf, 0);
        const bonusNow = nz((acc.carBonus || [])[idx], 0) + pendingBonus(acc, idx);
        const step = Math.max(0, Math.min(DEV().carStep, DEV().carMax - bonusNow));
        const after = Math.min(104, before + step);
        const gain = step * 0.65 * 0.0024 * 100;
        const secs = (gain / 100) * 88;
        const pendTxt = pendingBonus(acc, idx) > 0 ? "Pendiente: llega después del próximo GP" : immediate ? "Efecto inmediato" : "Llega después del próximo GP";
        return `<div class="mx-car-row"><b>${esc(d.code)}</b><span class="mx-num">${before.toFixed(1)} → ${after.toFixed(1)}</span><small>+${step.toFixed(1)} Auto: +${gain.toFixed(2)}% de ritmo, cerca de ${secs.toFixed(2)} s por vuelta · ${esc(pendTxt)}</small></div>`;
      })
      .join("");
    let acts;
    if (cars.length === 2) {
      const d0 = driverOf(acc.teamId, 0).code;
      const d1 = driverOf(acc.teamId, 1).code;
      acts = `${buy(ctx, "car-both", "Mejora chasis (ambos)", { primary: true })}<div class="mx-ghosts">${buy(ctx, "car-0", "Solo " + d0, { warn: "El otro piloto pierde 8 de moral" })}${buy(ctx, "car-1", "Solo " + d1, { warn: "El otro piloto pierde 8 de moral" })}</div>`;
    } else {
      acts = buy(ctx, "car-" + cars[0], "Mejora de chasis", { primary: true });
    }
    const chassis = `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">🔧</span><div><h3 class="mx-h3">Chasis y motor</h3><small>1 proyecto por GP</small></div></header>${rows}<div class="mx-acts">${acts}</div></section>`;
    const up = (act, icon, title, now, after, txt, text) =>
      `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${icon}</span><div><h3 class="mx-h3">${esc(title)}</h3><small>${esc(txt)}</small></div></header><div class="mx-car-row"><span class="mx-num">${Math.round(now)} → ${Math.round(after)}</span></div><div class="mx-acts">${buy(ctx, act, text, { primary: true })}</div></section>`;
    const cards = [
      chassis,
      up("reliability", "🛡️", "Fiabilidad", nz(dev.reliability, 0), Math.min(98, nz(dev.reliability, 0) + 3), "Menos averías en carrera", "Mejorar fiabilidad"),
      up("pitSkill", "⏱️", "Boxes", nz(dev.pitSkill, 0), Math.min(98, nz(dev.pitSkill, 0) + 3), "Paradas más rápidas", "Mejorar boxes"),
      up("strategyIQ", "📡", "Radar", nz(dev.strategyIQ, 0), Math.min(98, nz(dev.strategyIQ, 0) + 4), "Mejor estrategia y datos", "Mejorar radar"),
    ];
    if (career.extras && career.extras.cannon && career.extras.cannon !== "off") {
      const ammo = nz(acc.t34Ammo, 0);
      cards.push(`<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">🪖</span><div><h3 class="mx-h3">Obuses 85 mm</h3><small>Munición ${ammo}/2</small></div></header><div class="mx-acts">${buy(ctx, "t34-buy", "Cargar obús", { primary: true })}</div></section>`);
    }
    if (FMRules.chaosExtras(career.extras)) {
      const lv = nz(acc.chaosLv, 0);
      cards.push(`<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">🃏</span><div><h3 class="mx-h3">Taller de trucos</h3><small>La barra de caos se llena 12% más rápido por nivel · Nivel ${lv}/2</small></div></header><div class="mx-acts">${buy(ctx, "chaos-lv", "Mejorar taller", { primary: true })}</div></section>`);
    }
    const puSpec = Array.isArray(dev.puSpec) ? dev.puSpec : [0, 0, 0, 0, 0, 0];
    const puCards = FMRules.PART_INFO.map((P, idx) => {
      const lvl = clamp(Math.round(nz(puSpec[idx], 0)), 0, 4);
      const pips = [1, 2, 3, 4].map((i) => `<i class="${i <= lvl ? "is-on" : ""}"></i>`).join("");
      const tip = `<span class="trait-pill" data-tip="${esc(P.upTip || P.desc)}">ℹ️ Circuito</span>`;
      return `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${esc(P.icon)}</span><div><h3 class="mx-h3">${esc(P.upName || P.name)}</h3><small>${esc(P.desc)}</small></div>${tip}</header><div class="mx-pips" aria-label="Nivel ${lvl} de 4">${pips}<span class="mx-muted">Nivel ${lvl}/4</span></div><div class="mx-acts">${buy(ctx, "puspec-" + P.id, "Mejorar " + P.short, { primary: lvl === 0 })}</div></section>`;
    }).join("");
    return `<div class="mx-scroll mx-factory-tab"><div class="mx-cards">${cards.join("")}</div><h3 class="mx-h3">🔬 Desarrollo Especializado de Unidad de Potencia (1 mejora de motor por GP)</h3><div class="mx-cards mx-pu-spec-grid">${puCards}</div></div>`;
  }

  /* ---------- power unit parts ---------- */
  // Lowest part of the own cars. pen = penalty places waiting for the next grid.
  function partWorst(career, acc) {
    let worst = null;
    let pen = 0;
    list(acc.cars).forEach((idx) => {
      const set = FMRules.puOf(career, acc.teamId, idx);
      if (!set) return;
      pen += nz(set.pen, 0);
      const w = FMRules.puWorst(set.h);
      if (!worst || set.h[w] < worst.h) worst = { idx, w, h: set.h[w] };
    });
    return { worst, pen };
  }

  function partBar(v) {
    const n = clamp(Math.round(nz(v, 0)), 0, 100);
    const tone = n >= 60 ? "ok" : n >= 35 ? "warn" : "bad";
    return `<span class="mx-hbar is-${tone}"><i style="width:${n}%"></i></span><b class="mx-hnum">${n}%</b>`;
  }

  function partRow(ctx, idx, set, i, quota) {
    const P = FMRules.PART_INFO[i];
    const name = FMRules.PARTS[i];
    const labels = { new: "Nueva", fix: "Reparar", swap: "Repuesto" };
    const b = (op) => {
      const act = "pu-" + op + "-" + idx + "-" + name;
      const q = FMRules.quote(ctx.career, ctx.who, act);
      return buy(ctx, act, labels[op], {
        quiet: true,
        warn: op === "new" && q.pen ? penText(set) : undefined,
      });
    };
    const spare = set.s[i] === null ? "Sin repuesto" : "Repuesto " + Math.round(set.s[i]) + "%";
    return `<div class="mx-part"><span class="mx-part-name" title="${esc(P.desc)}"><span class="mx-ico" aria-hidden="true">${esc(P.icon)}</span>${esc(P.name)}</span><span class="mx-hbar-box">${partBar(set.h[i])}</span><small class="mx-part-used">Usadas ${nz(set.u[i], 1)}/${quota}</small><small class="mx-part-spare">${esc(spare)}</small><span class="mx-part-acts">${b("new")}${b("fix")}${b("swap")}</span></div>`;
  }

  // Grid penalty if one more part goes over the quota
  function penText(set) {
    const places = FMRules.puPlaces(nz(set.pen, 0) + 1);
    return places >= FMRules.PU.back ? "sales último" : "+" + places + " puestos";
  }

  function planText(acts, set, quota) {
    return acts
      .map((a) => {
        const pn = FMRules.PART_INFO[a.part].name;
        if (a.op === "new") return "Cambiar " + pn + (set.u[a.part] >= quota ? " (" + penText(set) + ")" : "");
        if (a.op === "fix") return "Reacondicionar " + pn;
        return "Montar repuesto de " + pn;
      })
      .join(", ");
  }

  function partsTab(ctx) {
    const { career, acc } = ctx;
    const quota = FMRules.puQuota(career.seasonLen);
    const cal = list(career.calendarIds);
    const gp = Math.min(career.gpDone ? nz(career.roundIdx, 0) + 1 : nz(career.roundIdx, 0), Math.max(0, cal.length - 1));
    const nextCircuit = cal[gp];
    const cars = list(acc.cars)
      .map((idx) => {
        const d = driverOf(acc.teamId, idx);
        const set = FMRules.puOf(career, acc.teamId, idx);
        if (!set) return `<section class="mx-card"><p class="mx-muted">${esc(d.code)}: sin piezas.</p></section>`;
        const pen = nz(set.pen, 0);
        const places = FMRules.puPlaces(pen);
        const chip = pen > 0 ? `<span class="mx-chip is-warn">Sanción: ${places >= FMRules.PU.back ? "desde el fondo" : "+" + places + " puestos"}</span>` : "";
        const easy = !!(career.extras && career.extras.easy); // the engineer only advises in Easy
        const plan = FMRules.puAdvice(career, acc.teamId, idx, acc.budgetM).acts;
        const planTxt = plan.length ? planText(plan, set, quota) : "Todo en orden: no hace falta tocar nada.";
        const rows = FMRules.PARTS.map((_, i) => partRow(ctx, idx, set, i, quota)).join("");
        const rate = FMRules.puWearRate(0, nextCircuit, career.seasonLen);
        return `<section class="mx-card"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(d.code)}</h3><small>${esc(d.name)}</small></div>${chip}</header>${easy ? `<div class="mx-parts-head">${buy(ctx, "pu-auto-" + idx, "Lo que haría tu ingeniero", { primary: true })}<small class="mx-muted">${esc(planTxt)}</small></div>` : ""}<div class="mx-parts">${rows}</div><p class="mx-muted">Próximo GP: gasta cerca de ${Math.round(rate)}% del motor</p></section>`;
      })
      .join("");
    return `<div class="mx-scroll mx-parts-tab"><p class="mx-muted">Cada piloto tiene ${quota} unidades de cada pieza por temporada. Pasarse cuesta ${FMRules.PU.penStep} puestos por pieza en la siguiente parrilla; con ${FMRules.PU.penMax} o más sales último.</p><div class="mx-cards">${cars}</div></div>`;
  }

  function teamTab(ctx) {
    const { career, acc } = ctx;
    const drivers = list(acc.cars)
      .map((idx) => {
        const d = driverOf(acc.teamId, idx);
        const mo = Math.round(nz((acc.morale || [])[idx], 80));
        const tone = mo >= 70 ? "ok" : mo >= 45 ? "warn" : "bad";
        const txt = mo >= 70 ? "Motivado" : mo >= 45 ? "Estable" : mo >= 25 ? "Desmotivado" : "Al límite";
        return `<section class="mx-card"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(d.name)}</h3><small>${esc(d.code)}</small></div>${traitBadges(d.traits)}</header><div class="mx-meter-box"><div class="mx-meter-lbl"><span>Moral · ${esc(txt)}</span><b>${mo}</b></div><div class="mx-meter is-${tone}"><i style="width:${clamp(mo, 0, 100)}%"></i></div></div><div class="mx-acts">${buy(ctx, "morale-" + idx, "Prima a " + d.code, { primary: mo < 60 })}</div></section>`;
      })
      .join("");
    const staffTotal = list(FMRules.STAFF).reduce((s, x) => s + 0.25 * nz((acc.staff || {})[x.id], 0), 0);
    const staff = list(FMRules.STAFF)
      .map((s) => {
        const lvl = nz((acc.staff || {})[s.id], 0);
        const pips = [1, 2].map((i) => `<i class="${i <= lvl ? "is-on" : ""}"></i>`).join("");
        const hire = lvl < 2 ? buy(ctx, "staff-" + s.id, lvl ? "Subir nivel" : "Contratar", { primary: lvl === 0 }) : `<small class="mx-muted">Nivel máximo</small>`;
        const fire = lvl > 0 ? buy(ctx, "unstaff-" + s.id, "Despedir") : "";
        return `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${esc(s.icon)}</span><div><h3 class="mx-h3">${esc(s.name)}</h3><small>${esc(s.desc)}</small></div></header><div class="mx-pips" aria-label="Nivel ${lvl} de 2">${pips}<span class="mx-muted">Nivel ${lvl}/2 · sueldo $0.25M por nivel y GP</span></div><div class="mx-acts">${hire}${fire}</div></section>`;
      })
      .join("");
    return `<div class="mx-scroll mx-team-tab"><div class="mx-cards">${drivers}</div><h3 class="mx-h3">Personal</h3><div class="mx-cards">${staff}</div><p class="mx-muted">Sueldos por GP: $${nz(staffTotal, 0).toFixed(2)}M</p></div>`;
  }

  function shadyTab(ctx) {
    const { acc, career } = ctx;
    const grey = list(catalog("GREY_PARTS_CATALOG"))
      .map((p) => {
        const on = list(acc.greyParts).includes(p.id);
        return `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${esc(p.icon)}</span><div><h3 class="mx-h3">${esc(p.name)}</h3><small>${esc(p.desc)}</small></div></header><div class="mx-stats"><span>+${nz(p.perfBonus, 0)} Auto</span><span>Riesgo FIA ${pctOf(p.fiaRisk)}</span><span>${money(p.costM)}</span></div><div class="mx-acts">${on ? buy(ctx, "grey-rm-" + p.id, "Quitar") : buy(ctx, "grey-add-" + p.id, "Instalar", { primary: true })}</div></section>`;
      })
      .join("");
    const inspector = acc.inspector
      ? `<p class="mx-muted">Inspector comprado.</p>`
      : `<div class="mx-acts">${buy(ctx, "bribe-inspector", "Sobornar inspector")}</div>`;
    const tipTeams = teamsAll()
      .filter((t) => t.id !== acc.teamId && career.teamsDev && career.teamsDev[t.id])
      .map((t) => buy(ctx, "bribe-tip-" + t.id, t.name, { noPrice: false }))
      .join("");
    const offers = list(acc.offers)
      .map((o) => {
        const kind = { shell: "Obús de munición T-34", plans: "Planos de la competencia", radar: "Datos de radar rival", tires: "Compuesto de goma tratado" }[o.kind] || o.kind;
        return `<section class="mx-card mx-offer"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(kind)}</h3><small>Puede ser una estafa</small></div></header><div class="mx-acts">${buy(ctx, "market-" + o.id, "Comprar", { primary: true })}</div></section>`;
      })
      .join("");
    const chaosFia = FMRules.chaosExtras(career.extras)
      ? acc.chaosFia
        ? `<p class="mx-muted">Contacto en la FIA activo este GP.</p>`
        : `<div class="mx-acts">${buy(ctx, "chaos-fia", "Contacto en la FIA")}</div><p class="mx-muted">Baja 40% el riesgo de sanción por trucos en este GP.</p>`
      : "";
    return `<div class="mx-scroll mx-shady">${meter("Sospecha FIA", acc.suspicion)}<p class="mx-muted">Sube con cada trampa. A 100 la FIA investiga: multa de $5M y −15 puntos.</p><h3 class="mx-h3">Piezas grises</h3><div class="mx-cards">${grey}</div><h3 class="mx-h3">Sobornos</h3>${inspector}${chaosFia}<h4 class="mx-h4">Soplo a un rival${acc.tipTeamId ? " (ya usado)" : ""}</h4><div class="mx-chips">${tipTeams}</div><h3 class="mx-h3">Ofertas</h3>${offers ? `<div class="mx-cards">${offers}</div>` : `<p class="mx-muted">Sin ofertas este GP.</p>`}</div>`;
  }

  function fiaTab(ctx) {
    const { career, acc } = ctx;
    const left = nz(acc.protestsLeft, 2);
    const reps = nz(acc.reprimands, 0);
    const otherAcc = career.mp === "rivals" && career.accounts ? career.accounts[otherOf(ctx.who)] : null;
    const teamIds = Object.keys(career.teamsDev || {}).filter((id) => id !== acc.teamId);
    teamIds.sort((a, b) => posOf(career, a) - posOf(career, b));
    const banner = acc.protestTargetId
      ? `<p class="mx-banner">🎯 Protesta presentada contra: <b>${esc(teamName(acc.protestTargetId))}</b></p>`
      : "";
    const rows = teamIds
      .map((id) => {
        const isHumanRival = !!(otherAcc && otherAcc.teamId === id);
        const pts = nz((career.teamPts || {})[id], 0);
        const pos = posOf(career, id);
        const badge = isHumanRival ? `<span class="mx-chip is-warn">👤 Rival 2P</span>` : "";
        return `<article class="mx-card mx-fia-row"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(teamName(id))}</h3><small>P${pos} en Constructores · ${pts} pts</small></div>${badge}</header><div class="mx-acts">${buy(ctx, "protest-" + id, "Protestar a " + teamName(id), { primary: isHumanRival })}</div></article>`;
      })
      .join("");
    return `<div class="mx-scroll mx-fia-tab"><section class="mx-card"><div class="mx-kvs"><div class="mx-kv"><small>Protestas oficiales disponibles</small><b>${left}/2</b></div><div class="mx-kv"><small>Reprensiones FIA</small><b>${reps}/2</b></div></div><p class="mx-muted">Solicita escrutinio técnico contra una escudería sospechosa ($0.4M de fianza). Si lleva piezas ilegales o juego sucio: DSQ/+25s, −12 pts, multa y recuperas $1.2M. Si está limpia: recibes reprensión FIA (a la 2ª falsa acusación: −$1.8M y −8 pts).</p></section>${banner}<div class="mx-cards">${rows}</div></div>`;
  }

  function rivalTab(ctx) {
    const { career, who } = ctx;
    const other = otherOf(who);
    const oth = career.accounts ? career.accounts[other] : null;
    if (!oth) return `<p class="mx-muted">Sin datos del rival.</p>`;
    if (career.mp === "rivals") {
      const pos = posOf(career, oth.teamId);
      const pts = nz((career.teamPts || {})[oth.teamId], 0);
      return `<div class="mx-scroll mx-rival"><section class="mx-card"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(teamName(oth.teamId))}</h3><small>🔒 Información confidencial de escudería rival</small></div></header><div class="mx-kvs"><div class="mx-kv"><small>Posición WCC</small><b>P${pos}</b></div><div class="mx-kv"><small>Puntos</small><b>${pts} pts</b></div></div><p class="mx-muted">En modo Rivales no puedes ver el presupuesto, desarrollo, piezas ni acciones del rival.</p><div class="mx-acts">${buy(ctx, "protest-" + oth.teamId, "🕵️ Solicitar Inspección FIA a " + teamName(oth.teamId), { primary: true })}</div></section></div>`;
    }
    const dev = (career.teamsDev || {})[oth.teamId] || {};
    const cars = list(oth.cars);
    const avgBonus = cars.length ? cars.reduce((s, i) => s + nz((oth.carBonus || [])[i], 0), 0) / cars.length : 0;
    const sponsor = sponsorOf(oth.sponsorId);
    const feed = list(career.feed)
      .filter((f) => f.who === other)
      .slice(0, 6)
      .map((f) => `<li>${esc(actText(career, f.act, other))} <b>${f.costM ? money(f.costM) : ""}</b> <small>${nz(f.round, 0) > 0 ? "GP " + esc(f.round) : "Pretemporada"}</small></li>`)
      .join("");
    const rw = partWorst(career, oth).worst;
    const rivalPart = rw ? FMRules.PART_INFO[rw.w].name + " " + Math.round(rw.h) + "%" : "—";
    const row = (k, v) => `<div class="mx-kv"><small>${esc(k)}</small><b>${esc(v)}</b></div>`;
    return `<div class="mx-scroll mx-rival"><section class="mx-card"><header class="mx-card-h"><div><h3 class="mx-h3">${esc(teamName(oth.teamId))}</h3><small>Solo lectura</small></div></header><div class="mx-kvs">${row("Presupuesto", money(oth.budgetM))}${row("Mejora de chasis", "+" + avgBonus.toFixed(1))}${row("Fiabilidad", Math.round(nz(dev.reliability, 0)))}${row("Boxes", Math.round(nz(dev.pitSkill, 0)))}${row("Radar", Math.round(nz(dev.strategyIQ, 0)))}${row("Personal", Object.values(oth.staff || {}).filter((v) => nz(v, 0) > 0).length + " de 3")}${row("Piezas (peor)", rivalPart)}${row("Piezas grises", String(list(oth.greyParts).length))}${row("Obuses", String(nz(oth.t34Ammo, 0)))}${row("Patrocinador", sponsor ? sponsor.name : "—")}</div>${meter("Sospecha FIA", oth.suspicion)}</section><section class="mx-card"><h3 class="mx-h3">Últimas acciones del rival</h3><ul class="mx-feed">${feed || "<li class=\"mx-muted\">Sin acciones todavía.</li>"}</ul></section></div>`;
  }

  function historyTab(ctx) {
    const { career, who } = ctx;
    const other = otherOf(who);
    const isRivals = career.mp === "rivals";
    const feed = list(career.feed)
      .filter((f) => !isRivals || f.who === who)
      .slice(0, 20)
      .map((f) => `<li><span class="mx-who">${f.who === who ? "Tú" : career.mp === "coop" ? "Compañero" : "Rival"}</span> ${esc(actText(career, f.act, f.who))} <b>${f.costM ? money(f.costM) : ""}</b> <small>${nz(f.round, 0) > 0 ? "GP " + esc(f.round) : "Pretemporada"}</small></li>`)
      .join("");
    const gpLine = (w, label) => {
      const r = career.lastGp ? career.lastGp[w] : null;
      if (!r) return "";
      if (isRivals && w !== who) return `<p class="mx-muted">${label}: ${esc(r.points)} pts</p>`;
      return `<p class="mx-muted">${label}: ${esc(r.points)} pts · premio ${money(r.prizeM)} · patrocinio ${r.sponsorMet ? "✔" : "✘"} ${money(r.sponsorM)}</p>`;
    };
    return `<div class="mx-scroll mx-history"><section class="mx-card"><h3 class="mx-h3">Último GP</h3>${gpLine(who, "Tú")}${ctx.twoP ? gpLine(other, career.mp === "coop" ? "Compañero" : "Rival") : ""}</section><section class="mx-card"><h3 class="mx-h3">Acciones</h3><ul class="mx-feed">${feed || "<li class=\"mx-muted\">Todavía no hay acciones.</li>"}</ul></section></div>`;
  }

  function manage(el, m) {
    const career = m.career || {};
    const who = m.who === "guest" ? "guest" : "host";
    const acc = career.accounts ? career.accounts[who] : null;
    if (!acc) {
      put(el, `<p class="mx-muted">Sin escudería todavía.</p>`);
      return;
    }
    const pend = m.pending instanceof Set ? m.pending : new Set(list(m.pending));
    const ctx = {
      career,
      who,
      acc,
      twoP: !!m.twoP,
      canBuy: m.canBuy !== false,
      pend,
      teams: list(m.teams).length ? m.teams : teamsAll(),
    };
    const tabs = [["factory", "Fábrica"], ["parts", "Piezas"], ["team", "Equipo"], ["fia", "🕵️ FIA"]]
      .concat(career.shady ? [["shady", "Bajo la mesa"]] : [])
      .concat(ctx.twoP ? [["rival", m.otherLabel || (career.mp === "coop" ? "Compañero" : "Rival")]] : [])
      .concat([["history", "Historial"]]);
    const cur = tabs.some((t) => t[0] === m.tab) ? m.tab : "factory";
    const tabHtml = `<nav class="mx-tabs" role="group" aria-label="Secciones">${tabs
      .map(([id, label]) => btn({ cls: "mx-tab", attrs: { "data-m": "tab", "data-id": id }, fk: "tab-" + id, pressed: cur === id, text: label }))
      .join("")}</nav>`;
    const head = `<header class="mx-manage-head"><div><small>Escudería</small><b>${esc(teamName(acc.teamId))}</b></div><div class="mx-money"><small>Presupuesto</small><b>${money(acc.budgetM)}</b></div><div class="mx-income">Al final del GP: premio + patrocinio − gastos</div></header>`;
    const banner = ctx.canBuy ? "" : `<p class="mx-banner">Hay un GP en curso: solo puedes comprar antes o después de la carrera.</p>`;
    const body =
      cur === "factory" ? factoryTab(ctx)
      : cur === "parts" ? partsTab(ctx)
      : cur === "team" ? teamTab(ctx)
      : cur === "fia" ? fiaTab(ctx)
      : cur === "shady" ? shadyTab(ctx)
      : cur === "rival" ? rivalTab(ctx)
      : historyTab(ctx);
    put(el, `<div class="mx-manage">${head}${banner}${tabHtml}${body}</div>`);
  }

  /* ---------- 6. council ---------- */
  function council(el, m) {
    lastCouncilEl = el;
    lastCouncilModel = m;
    if (councilRolling) return;
    const career = m.career || {};
    const who = m.who === "guest" ? "guest" : "host";
    const other = otherOf(who);
    const twoP = !!m.twoP;
    const dp = Object.entries(career.driverPts || {}).sort((a, b) => b[1] - a[1]);
    const tp = Object.entries(career.teamPts || {}).sort((a, b) => b[1] - a[1]);
    const driverName = (code) => {
      for (const t of teamsAll()) {
        const d = list(t.drivers).find((x) => x.code === code);
        if (d) return d.name;
      }
      return code;
    };
    const champs = `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">🏆</span><div><h3 class="mx-h3">Campeones</h3><small>Temporada ${esc(career.season || 1)}</small></div></header><div class="mx-kvs"><div class="mx-kv"><small>Pilotos</small><b>${dp[0] ? esc(driverName(dp[0][0])) : "—"}</b><span>${dp[0] ? dp[0][1] + " pts" : ""}</span></div><div class="mx-kv"><small>Constructores</small><b>${tp[0] ? esc(teamName(tp[0][0])) : "—"}</b><span>${tp[0] ? tp[0][1] + " pts" : ""}</span></div></div></section>`;
    const c = career.council || null;
    const w = c && c.wcc ? c.wcc[who] : null;
    let result = "";
    if (career.mgmt && w) {
      result = `<section class="mx-card"><h3 class="mx-h3">Tu resultado</h3><div class="mx-kvs"><div class="mx-kv"><small>Posición</small><b>P${esc(w.pos)}</b></div><div class="mx-kv"><small>Premio</small><b>${money(w.prizeM)}</b></div><div class="mx-kv"><small>Bono</small><b>${money(w.bonusM)}</b></div></div><p class="${w.met ? "mx-ok" : "mx-bad"}">${w.met ? "Cumpliste el objetivo" : "No cumpliste el objetivo"}</p><p class="mx-muted">Avisos de la directiva: ${esc(w.strikes)} de 2</p></section>`;
    }
    let fired = "";
    if (w && w.fired) {
      const offers = list(m.offers)
        .map((o) => {
          const t = teamById(o.teamId);
          if (!t) return "";
          const sel = m.jobId === t.id;
          return `<button type="button" class="mx-team${sel ? " is-sel" : ""}" data-m="job" data-id="${esc(t.id)}" data-fk="job-${esc(t.id)}" aria-pressed="${sel ? "true" : "false"}"><span class="mx-swatch" style="background:${col(t.color)}"></span><span class="mx-team-txt"><b>${esc(t.name)}</b><span class="mx-drivers">${list(t.drivers).map((d) => `<em>${esc(d.code)}</em>`).join(" ")}</span></span></button>`;
        })
        .join("");
      fired = `<section class="mx-card"><p class="mx-banner is-bad">Te despidieron. Elige tu próximo equipo.</p><div class="mx-team-grid">${offers}</div></section>`;
    }
    let props = "";
    let scrutinyBar = "";
    if (career.mgmt && c && list(c.picks).length) {
      const ctx = { career, who, acc: career.accounts ? career.accounts[who] : null, canBuy: true, pend: m.pending instanceof Set ? m.pending : new Set() };
      const shady = !!career.shady;
      const myVotes = c.votes && c.votes[who] ? c.votes[who] : [];
      const allVoted = list(c.picks).every((_, i) => myVotes[i] === "yes" || myVotes[i] === "no");
      const curSeason = career.season || 1;
      if (!allVoted && councilRevealedSeason === curSeason) councilRevealedSeason = 0;
      const revealed = councilRevealedSeason === curSeason;
      props = list(c.picks)
        .map((pick, i) => {
          const p = list(catalog("FIA_RULE_PROPOSALS")).find((x) => x.id === pick.id) || { name: pick.id, icon: "📜", desc: "" };
          const title = (pick.repeal ? "🔄 Derogar: " : "") + p.name;
          const desc = (pick.repeal ? "Quitar regla activa de temporadas pasadas — " : "") + p.desc;
          const t = FMRules.tally(career, i);
          const my = myVotes[i];
          const oth = twoP && c.votes && c.votes[other] ? c.votes[other][i] : undefined;
          const vt = (v) => (v === "yes" ? "Sí" : v === "no" ? "No" : "Sin voto");
          const badge = pick.repeal ? (t.passed ? "DEROGADA" : "MANTENIDA") : (t.passed ? "APROBADA" : "RECHAZADA");
          const othPreTxt = career.mp === "coop" ? vt(oth) : (oth === "yes" || oth === "no" ? "Voto emitido (secreto)" : "Votando…");
          const tallyHtml = revealed
            ? `<div class="mx-tally"><span>Sí ${t.yes}</span><span>No ${t.no}</span><span class="mx-status ${t.passed ? "is-ok" : "is-bad"}">${badge}</span></div><small class="mx-muted">Votos IA a favor: ${esc(pick.aiYes)} de 10${twoP ? ` · ${career.mp === "coop" ? "Compañero" : "Rival"}: ${vt(oth)}` : ""}</small>`
            : `<div class="mx-tally is-secret"><span>🗳️ Urna FIA cerrada ( Sí: ? · No: ? )</span></div><small class="mx-muted">${twoP ? `${career.mp === "coop" ? "Compañero" : "Rival"}: ${othPreTxt}` : "Voto secreto hasta el escrutinio"}</small>`;
          return `<article class="mx-card mx-prop"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${esc(p.icon)}</span><div><h3 class="mx-h3">${esc(title)}</h3><small>${esc(desc)}</small></div></header>${tallyHtml}<div class="mx-votes mx-votes-2">${buy(ctx, "vote-" + i + "-yes", "Votar sí", { pressed: my === "yes", noPrice: true })}${buy(ctx, "vote-" + i + "-no", "Votar no", { pressed: my === "no", noPrice: true })}</div>${shady ? `<div class="mx-votes mx-votes-col">${buy(ctx, "bribe-yes-" + i, "Comprar voto a favor")}${buy(ctx, "bribe-no-" + i, "Comprar voto en contra")}</div>` : ""}</article>`;
        })
        .join("");
      if (!revealed && allVoted) {
        scrutinyBar = `<div class="mx-scrutiny-bar"><button type="button" class="mx-btn mx-btn-primary" id="btn-fia-scrutiny"${councilRolling ? " disabled" : ""}>🗳️ Ver Escrutinio FIA en Tiempo Real</button></div>`;
      }
    }
    const extras = `<section class="mx-card"><h3 class="mx-h3">Reglas base de la carrera (fijas tras iniciar campaña)</h3>${extrasHtml(m.extras || career.extras, { mgmt: !!career.mgmt, career: true, locked: true })}</section>`;
    put(el, `<div class="mx-council mx-scroll"><div class="mx-split">${champs}${result ? result : `<div></div>`}</div>${fired}${props ? `<h3 class="mx-h3">Propuestas FIA</h3><div class="mx-cards">${props}</div>${scrutinyBar}` : ""}${extras}</div>`);
  }

  /* ---------- 7. help ---------- */
  function help(el) {
    const D = typeof DRIVER_TRAITS !== "undefined" ? DRIVER_TRAITS : {};
    const card = (icon, title, body) => `<section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">${icon}</span><h3 class="mx-h3">${esc(title)}</h3></header><p>${esc(body)}</p></section>`;
    const keysHtml = (window.FMRace ? FMRace.KEYS : []).map((k) => `<li><b>${esc(k.keys)}</b> ${esc(k.text)}</li>`).join("");
    const traits = Object.values(D)
      .map((t) => `<li><span aria-hidden="true">${esc(t.icon)}</span> <b>${esc(t.label)}</b>: ${esc(t.desc)}</li>`)
      .join("");
    put(
      el,
      `<div class="mx-scroll mx-help"><div class="mx-cards">${[
        card("🌡️", "Ritmo y temperatura", "Empujar calienta la goma; desde 70° rinde cada vez menos y gasta más. Úsalo para atacar, defender o cerrar la carrera. Normal y Ahorrar enfrían."),
        card("🛞", "Paradas", "Usa 2 compuestos distintos en seco o te penalizan +15 s. En Fácil hay planes de un clic (Seguro, Equilibrado, Agresivo); en Normal eliges la salida y añades cada parada."),
        card("🎓", "Dificultad", "Fácil: planes sugeridos, goma recomendada y la radio te dice cuándo parar. Normal: ves los mismos datos, pero nadie te dice qué hacer. Los rivales son iguales en las dos. En 2 jugadores la elige el anfitrión."),
        card("📖", "Reglas", "El botón Reglas muestra en cualquier momento de la carrera qué extras y sanciones están activos."),
        card("📻", "Radio", "La radio te pide decidir con 1 y 2. Si no contestas, la carrera sigue igual o se elige lo prudente."),
        card("🛡️", "Defender", "Cierra la puerta una vuelta. Cuesta 0,5 s por vuelta y goma; luego hay 2 vueltas de espera."),
        card("🌧️", "Lluvia", "Cuando llueve, elige intermedios o lluvia según la pista. Revisa el pronóstico antes de la carrera."),
        card("⚡", "ERS", "Atacar gasta batería y da velocidad; Cosechar la recarga a cambio de ritmo. Guarda carga para adelantar o defender."),
        card("💰", "Dinero y fábrica", "Cada GP das premio y patrocinio. Gasta en chasis, fiabilidad, boxes, radar y personal. Solo 1 proyecto de fábrica por GP."),
        card("🔩", "Piezas del motor", "Motor, turbo, híbrido, batería, electrónica y caja se gastan en cada GP. Gastadas quitan ritmo y se rompen más. Cámbialas o repáralas en Gestión, usa Cuidar en carrera o retira el auto si ya no hay puntos."),
        card("🃏", "Barra de caos", "La barra de caos es de la escudería. Se llena adelantando, defendiendo bien y con buenas paradas, y más rápido si vas atrás. Está bloqueada las 3 primeras vueltas, las 2 últimas y con Safety Car. Costos: aceite 30, trucos 35-45, cañón 90. Cada uso sube el riesgo de sanción FIA. Si te apuntan tienes 2 s para Defender, Blindaje o humo."),
        card("🕶️", "Bajo la mesa", "Piezas grises, sobornos y ofertas dan ventaja pero suben la sospecha FIA. A 100 hay investigación: $5M de multa y −15 puntos."),
        card("👥", "2 jugadores", "Cada jugador tiene su presupuesto y sus compras. En la pestaña Rival/Compañero ves lo que hace el otro."),
      ].join("")}</div><section class="mx-card"><header class="mx-card-h"><span class="mx-ico" aria-hidden="true">⌨️</span><h3 class="mx-h3">Atajos</h3></header><ul class="mx-feed">${keysHtml}</ul></section><section class="mx-card"><h3 class="mx-h3">Rasgos de piloto</h3><ul class="mx-feed">${traits}</ul></section></div>`
    );
  }

  /* ---------- 8. settings ---------- */
  function settings(el, m) {
    // Range rows: 0-100 in steps of 5; live updates go through the input listener, no re-render
    const volRow = (id, label, value) => {
      const v = Math.min(100, Math.max(0, Math.round((Number(value) || 0) / 5) * 5));
      return `<label class="mx-vol-row"><span>${label}</span><input type="range" min="0" max="100" step="5" value="${v}" data-vol="${id}" aria-label="${label}"><output>${v}%</output></label>`;
    };
    const opt = (id, val, label, pressed) =>
      btn({ cls: "mx-seg-btn", attrs: { "data-m": "set", "data-id": id, "data-val": val }, fk: `set-${id}-${val}`, pressed: !!pressed, text: label });
    put(
      el,
      `<div class="mx-settings"><section class="mx-card mx-set"><div><h3 class="mx-h3">Sonido</h3><small>Motor, ambiente y efectos</small></div><div class="mx-seg" role="group" aria-label="Sonido">${opt("sound", "on", "Encendido", !!m.sound)}${opt("sound", "off", "Apagado", !m.sound)}</div></section><section class="mx-card mx-set mx-vol-set"><div><h3 class="mx-h3">Volumen</h3><small>Mezcla de sonido</small></div><div class="mx-vol-rows">${volRow("general", "Volumen general", m.volume)}${volRow("engine", "Motor y ambiente", m.engineVolume)}</div></section><section class="mx-card mx-set"><div><h3 class="mx-h3">Vista</h3><small>Cámara de la pista</small></div><div class="mx-seg" role="group" aria-label="Vista">${opt("view", "3d", "3D", m.view === "3d")}${opt("view", "2d", "2.5D", m.view !== "3d")}</div></section><section class="mx-card mx-set"><div><h3 class="mx-h3">Velocidad inicial</h3><small>Al empezar una carrera</small></div><div class="mx-seg" role="group" aria-label="Velocidad">${[1, 2, 4, 8].map((s) => opt("startSpeed", String(s), s + "x", Number(m.startSpeed) === s)).join("")}</div></section></div>`
    );
  }

  /* ---------- 9. report ---------- */
  function inspText(r) {
    const i = r.inspection || { kind: "none" };
    switch (i.kind) {
      case "clean":
        return "FIA: inspección limpia";
      case "fine":
        return "FIA: multa de " + money(i.amountM);
      case "confiscate":
        return "FIA confiscó una pieza y multa " + money(i.amountM);
      case "dsq":
        return "FIA: descalificación";
      default:
        return "Sin piezas grises: sin inspección";
    }
  }

  function report(el, m) {
    const career = m.career || {};
    const who = m.who === "guest" ? "guest" : "host";
    const other = otherOf(who);
    const r = m.report || (career.lastGp ? career.lastGp[who] : null);
    if (!r) {
      put(el, `<p class="mx-muted">Sin informe del GP.</p>`);
      return;
    }
    const acc = career.accounts ? career.accounts[who] : null;
    const res = list(m.entries)
      .map((e) => {
        const d = driverOf(acc ? acc.teamId : "", e.driverIdx);
        if (e.dnf) return `<span class="mx-res is-bad">${e.retired ? "Retirado" : "DNF"} ${esc(d.code)}</span>`;
        const gained = nz(e.gridPos, e.pos) - nz(e.pos, 0);
        const delta = gained === 0 ? "igual que en parrilla" : (gained > 0 ? "ganó " : "perdió ") + Math.abs(gained);
        return `<span class="mx-res">P${esc(e.pos)} ${esc(d.code)} <small>${delta}${e.points ? " · " + esc(e.points) + " pts" : ""}</small></span>`;
      })
      .join(" · ");
    const sp = sponsorOf(r.sponsorId);
    const puLines = list(r.pu)
      .map((p) => {
        const d = driverOf(acc ? acc.teamId : "", p.i);
        const part = FMRules.PART_INFO[clamp(Math.round(nz(p.part, 0)), 0, FMRules.PARTS.length - 1)];
        return `<p class="mx-muted">${esc(d.code)}: gastó ${Math.round(nz(p.loss, 0))}% de las piezas. Peor: ${esc(part.name)} ${Math.round(nz(p.h, 0))}%.${p.retired ? " Lo retiraste para guardar piezas." : ""}</p>`;
      })
      .join("");
    const retireLine = nz(r.retireM, 0) > 0 ? `<p class="mx-muted">Bono de distancia perdido: -${money(r.retireM)}</p>` : "";
    const probe = r.probe ?`<p class="mx-banner is-bad">La FIA abrió una investigación: multa de $5M y −15 puntos.</p>` : "";
    const delivered = nz(r.delivered, 0) > 0 ? `<span class="mx-chip is-ok">Mejora entregada +${nz(r.delivered, 0).toFixed(1)}</span>` : "";
    const rivalO = m.twoP && career.lastGp ? career.lastGp[other] : null;
    const rival = rivalO
      ? career.mp === "rivals"
        ? `<div class="mx-rival-line">Rival: ${esc(rivalO.points)} pts</div>`
        : `<div class="mx-rival-line">${career.mp === "coop" ? "Compañero" : "Rival"}: ${esc(rivalO.points)} pts · premio ${money(rivalO.prizeM)}</div>`
      : "";
    put(
      el,
      `<div class="mx-report"><div class="mx-report-main"><div class="mx-results">${res}</div><div class="mx-kvs"><div class="mx-kv"><small>Puntos</small><b>${esc(r.points)}</b></div><div class="mx-kv"><small>Premio</small><b>${money(r.prizeM)}</b></div><div class="mx-kv"><small>Patrocinio ${r.sponsorMet ? "✔" : "✘"}</small><b>${money(r.sponsorM)}</b><span>${esc(sp ? sp.name : "")}</span></div><div class="mx-kv"><small>Gastos</small><b>-${money(r.costsM)}</b></div></div><p class="mx-muted">${esc(inspText(r))}</p>${puLines}${retireLine}${probe}<div>${delivered}</div></div>${rival}</div>`
    );
  }

  window.FMMenus = {
    init,
    home,
    quick,
    newCareer,
    hub,
    manage,
    council,
    help,
    settings,
    report,
    teamCards,
    extrasHtml,
    difficultyHtml,
    PLAN_HINT,
    rulesOf,
    rulesHtml,
    rulesShort,
    openRules,
    closeRules,
    configHtml,
    money,
    actText,
    reasonText,
  };
})();
