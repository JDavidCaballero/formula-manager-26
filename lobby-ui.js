/* Lobby 2J view (DOM only). Host and guest share the same screens; the model decides what each side sees.
 * Dynamic values go through FMLobbyCore.escapeHtml / cleanColor or textContent.
 * A section rebuilds its innerHTML only when its own signature changes; selection, ready and lock
 * state are toggled in place, so focus, scroll and the weather canvas survive. */
(function () {
  "use strict";

  const STEP_OF = { room: 1, circuit: 2, teams: 3, strategy: 4, grid: 5, race: 5, results: 5 };
  const modeName = (S) => {
    if (S.gameMode !== "career") return "Carrera rápida";
    const p = FMRules.PRESETS.find((x) => x.id === (S.cfg && S.cfg.preset));
    return "Carrera " + (p ? p.name : "");
  };
  const TIRE_KEYS = ["S", "M", "H", "I", "W"];
  const FALLBACK_REACTIONS = ["👍", "🔥", "🌧️"];

  let A = {};
  let root = null;
  let model = null;
  let lastS = null;
  let lastStage = null;
  let everConnected = false;
  let liveCircuitId;
  let liveTimer = null;
  let lastWeatherSig = "";
  let confirmKey = null; // strategy step whose "ready" confirmation is on screen
  let seenRules = null; // rules the guest saw in the last render of the circuit step
  let hotRules = new Set();
  let discArmed = false;
  let discTimer = null;
  let toastTimer = null;
  const sigs = new WeakMap();
  const $ = (id) => document.getElementById(id);

  const esc = (v) => FMLobbyCore.escapeHtml(v);
  const col = (c) => FMLobbyCore.cleanColor(c, "#8a95ad");
  const num = (v, d) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d || 0);
  const pct = (v) => Math.round(num(v, 0) * 100);
  const sigOf = (v) => JSON.stringify(v);
  const reactions = () => (Array.isArray(FMLobbyCore.REACTIONS) ? FMLobbyCore.REACTIONS : FALLBACK_REACTIONS);
  const tireKey = (k) => (TIRE_KEYS.includes(k) ? k : "S");
  const tireCol = (k) => (typeof TIRES !== "undefined" && TIRES[k] ? col(TIRES[k].color) : "#8a95ad");
  const clampLap = (l, L) => Math.max(2, Math.min(L - 1, l));

  /* ---------- DOM helpers ---------- */
  function setText(el, s) {
    if (!el) return;
    const t = s === null || s === undefined ? "" : String(s);
    if (el.textContent !== t) el.textContent = t;
  }
  function setHidden(el, on) {
    if (el && el.hidden !== !!on) el.hidden = !!on;
  }
  function setOn(el, cls, on) {
    if (el) el.classList.toggle(cls, !!on);
  }
  function setDisabled(el, on) {
    if (el && el.disabled !== !!on) el.disabled = !!on;
  }
  function setAttr(el, k, v) {
    if (el && el.getAttribute(k) !== String(v)) el.setAttribute(k, String(v));
  }
  // Rebuild a section only when its signature changes; keep keyboard focus on the same control.
  function setSec(el, sig, html) {
    if (!el || sigs.get(el) === sig) return;
    sigs.set(el, sig);
    const a = document.activeElement;
    const key = a && el.contains(a) ? a.getAttribute("data-fk") : null;
    el.innerHTML = html;
    if (key) {
      const n = Array.from(el.querySelectorAll("[data-fk]")).find((x) => x.getAttribute("data-fk") === key);
      if (n && !n.disabled) n.focus({ preventScroll: true });
    }
  }
  function renderLog(el, lines) {
    const arr = (Array.isArray(lines) ? lines : []).slice(-60).map(String);
    const sig = arr.join("\u0001");
    if (!el || sigs.get(el) === sig) return;
    sigs.set(el, sig);
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 8;
    el.replaceChildren(
      ...arr.map((l) => {
        const d = document.createElement("div");
        d.className = "lb-log-line";
        d.textContent = l;
        return d;
      })
    );
    if (atBottom) el.scrollTop = el.scrollHeight;
  }

  /* ---------- trusted HTML helpers (only internal constants or sanitized numbers) ---------- */
  function miniSvg(points, cls) {
    const pts = (Array.isArray(points) ? points : [])
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map(([x, y]) => `${(x * 100).toFixed(1)},${(y * 55).toFixed(1)}`)
      .join(" ");
    return `<svg class="${cls || "c-svg"}" viewBox="0 0 100 58" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><polygon points="${pts}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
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

  /* ---------- data helpers ---------- */
  function circuitOf(id) {
    return id && A.circuit ? A.circuit(id) || null : null;
  }
  function lapsOf(S) {
    const c = circuitOf(S.circuitId);
    return c ? num(c.totalLaps, 15) : 15;
  }
  function findTeam(id, teams, S, own) {
    if (!id) return null;
    const t = teams.find((x) => x && x.id === id);
    if (t) return t;
    // My Team slot not in the list: fall back to the config we already know
    const cfg = id === "myteam_p1" ? S.host.myTeam : id === "myteam_p2" ? S.guest.myTeam : null;
    const cfgOwn = own && own.myTeam && own.myTeam.id === id ? own.myTeam : null;
    const src = cfg || cfgOwn;
    return src ? { id, name: src.name, color: src.color, secondaryColor: src.secondaryColor, drivers: [] } : null;
  }
  function stintsOf(plan, L) {
    const stops = (plan.stops || []).slice().sort((a, b) => a.lap - b.lap);
    const out = [];
    let from = 1;
    let tire = tireKey(plan.startTire);
    stops.forEach((s) => {
      out.push({ tire, from, to: s.lap - 1, len: Math.max(1, s.lap - from) });
      from = s.lap;
      tire = tireKey(s.tire);
    });
    out.push({ tire, from, to: L, len: Math.max(1, L - from + 1) });
    return out;
  }
  function stintBarHtml(plan, L) {
    const segs = stintsOf(plan, L)
      .map((s) => `<div class="stint-seg" style="flex:${s.len};background:${tireCol(s.tire)}">${esc(s.tire)} (V${num(s.from)}-${num(s.to)})</div>`)
      .join("");
    return `<div class="stint-bar" role="img" aria-label="Estrategia de neumáticos">${segs}</div>`;
  }
  function teamCardHtml(t, mini) {
    const sw = t.secondaryColor ? `linear-gradient(135deg, ${col(t.color)} 55%, ${col(t.secondaryColor)} 55%)` : col(t.color);
    const id = esc(t.id);
    if (mini) {
      return `<div class="team-card lb-mini" role="button" tabindex="0" aria-pressed="false" data-team="${id}" data-fk="mt-${id}"><div class="tc-head"><span class="tc-swatch" style="background:${sw}"></span><span class="tc-name">${esc(t.name)}</span></div><div class="tc-drivers">${(t.drivers || []).slice(0, 2).map((d) => esc(d.code)).join(" · ")} · Auto ${num(t.carPerf)}</div><span class="tc-state"></span></div>`;
    }
    const drivers = (t.drivers || []).slice(0, 2).map((d) => `<div>#${num(d.num)} ${esc(d.code)} ${traitBadges(d.traits)}</div>`).join("");
    const bar = (label, v, c) =>
      `<div class="tc-b"><span>${label} ${num(v)}</span><div class="tc-b-track"><div class="tc-b-fill" style="width:${Math.max(0, Math.min(100, num(v)))}%;background:${c}"></div></div></div>`;
    const tag = t.isMyTeam ? ' <span class="mt-tag">MY TEAM</span>' : "";
    return `<div class="team-card" role="button" tabindex="0" aria-pressed="false" data-team="${id}" data-fk="t-${id}"><div class="tc-head"><span class="tc-swatch" style="background:${sw}"></span><span class="tc-name">${esc(t.name)}</span>${tag}</div><div class="tc-drivers">${drivers}</div><div class="tc-bars">${bar("Auto", t.carPerf, col(t.color))}${bar("Pit", t.pitSkill, "#00e5a0")}${bar("Est", t.strategyIQ, "#38bdf8")}</div><span class="tc-state"></span></div>`;
  }
  function liveDriversHtml(team, highlightIdx) {
    return (team.drivers || [])
      .slice(0, 2)
      .map((d, i) => `<div class="lb-live-driver${i === highlightIdx ? " is-mine" : ""}"><strong>#${num(d.num)} ${esc(d.name || d.code)}</strong><span>${esc(d.code)} ${traitBadges(d.traits)}</span></div>`)
      .join("");
  }

  /* ---------- static skeleton ---------- */
  const SCREENS = `
<section class="lb-screen" id="lb-scr-room" data-screen="room">
  <div class="wiz-heading">
    <span class="wiz-eyebrow">SALA · MULTIJUGADOR 2J</span>
    <h2 id="lb-room-title">Crea o únete a una sala</h2>
  </div>
  <div class="lb-modebar wiz-card-surface">
    <span class="sec-title">Modo de sala</span>
    <div class="lb-modes" role="group" aria-label="Modo de sala">
      <button type="button" class="lb-mode" data-mpmode="rivals" aria-pressed="false">
        <span class="lb-mode-ico" aria-hidden="true">⚔️</span>
        <span class="lb-mode-copy"><strong>Escuderías rivales</strong><small>Cada uno con su escudería. Plan secreto hasta la carrera.</small></span>
      </button>
      <button type="button" class="lb-mode" data-mpmode="coop" aria-pressed="false">
        <span class="lb-mode-ico" aria-hidden="true">🤝</span>
        <span class="lb-mode-copy"><strong>Muro cooperativo</strong><small>Un equipo, dos pilotos. El Invitado conduce el Piloto #2.</small></span>
      </button>
    </div>
  </div>
  <div class="lb-sala-grid">
    <section class="wiz-card-surface lb-card" id="lb-card-create" aria-labelledby="lb-create-h">
      <span class="wiz-eyebrow">ANFITRIÓN</span>
      <h3 id="lb-create-h">Crear sala</h3>
      <p class="lb-sub" id="lb-create-sub"></p>
      <button type="button" class="btn-primary lb-big-btn" id="btn-mp-host">📡 Crear sala</button>
      <div class="lb-host-wait" id="lb-host-wait" hidden>
        <div class="mp-code-box" id="mp-host-code" aria-label="Código de la sala">------</div>
        <button type="button" class="btn-ghost" id="btn-mp-copy">📋 Copiar código</button>
        <p class="lb-waiting"><span>Esperando a tu amigo</span><i class="lb-dots" aria-hidden="true"><b></b><b></b><b></b></i></p>
      </div>
    </section>
    <section class="wiz-card-surface lb-card" id="lb-card-join" aria-labelledby="lb-join-h">
      <span class="wiz-eyebrow">INVITADO</span>
      <h3 id="lb-join-h">Unirse</h3>
      <p class="lb-sub">Escribe el código de la sala del anfitrión (FM-XXXXX-XXXXX).</p>
      <div class="lb-join-row">
        <input type="text" id="mp-join-input" class="mt-input mp-code-input" maxlength="20" placeholder="FM-XXXXX-XXXXX" autocomplete="off" spellcheck="false" aria-label="Código de la sala" />
        <button type="button" class="btn-primary" id="btn-mp-join">🔗 Conectar</button>
      </div>
      <p class="lb-sub lb-join-msg" id="lb-join-msg" aria-live="polite" hidden></p>
    </section>
  </div>
  <div class="lb-log" id="lb-log-room" aria-label="Registro de la sala"></div>
</section>
<section class="lb-screen" id="lb-scr-circuit" data-screen="circuit" hidden>
  <div class="lb-circ-top">
    <div class="wiz-heading">
      <span class="wiz-eyebrow">PASO 02 · CIRCUITO</span>
      <h2 id="lb-circ-title">Formato y circuito</h2>
    </div>
    <div class="lb-fmt-row" role="group" aria-label="Formato de carrera">
      <button type="button" class="lb-fmt" data-lbmode="single" aria-pressed="false"><span class="lb-fmt-ico" aria-hidden="true">⚡</span><span class="lb-fmt-copy"><strong>Carrera rápida</strong><small>Un circuito y a la pista</small></span></button>
      <button type="button" class="lb-fmt" data-lbmode="career" aria-pressed="false"><span class="lb-fmt-ico" aria-hidden="true">🏆</span><span class="lb-fmt-copy"><strong>Modo Carrera</strong><small>Temporada con presupuesto propio para cada uno</small></span></button>
    </div>
    <div class="lb-continue" id="lb-continue" hidden></div>
  </div>
  <div class="lb-circ-body">
    <section class="wiz-card-surface lb-config" id="lb-config" aria-label="Reglas de la partida"></section>
    <div class="wiz-sec-head" id="lb-cal-head"><span class="sec-title" id="lb-cal-title"></span><span class="wiz-sec-hint" id="lb-cal-hint"></span></div>
    <div class="circuit-grid" id="lb-circuit-grid"></div>
    <div class="lb-live" id="lb-live" hidden></div>
    <aside class="lb-side wiz-card-surface" id="lb-side" hidden>
      <span class="wiz-eyebrow">TU ESCUDERÍA</span>
      <h3 id="lb-side-title"></h3>
      <p class="lb-sub" id="lb-side-sub"></p>
      <div class="lb-mini-grid" id="lb-mini-grid"></div>
      <button type="button" class="btn-myteam-open" data-act="myteam">✨ Crear Mi Escudería</button>
    </aside>
  </div>
</section>
<section class="lb-screen" id="lb-scr-teams" data-screen="teams" hidden>
  <div class="wiz-heading wiz-heading-split">
    <div>
      <span class="wiz-eyebrow">PASO 03 · ESCUDERÍA</span>
      <h2 id="lb-teams-title">Elige tu escudería</h2>
    </div>
    <button type="button" class="btn-myteam-open" id="lb-teams-myteam" data-act="myteam">✨ Mi Escudería (My Team)</button>
  </div>
  <p class="lb-note" id="lb-locked-note" hidden>🔒 Escuderías fijadas para la temporada</p>
  <div id="lb-locked-diff" hidden></div>
  <div class="team-grid lb-team-grid" id="lb-team-grid"></div>
  <div class="lb-team-live" id="lb-team-live" hidden></div>
</section>
<section class="lb-screen" id="lb-scr-strategy" data-screen="strategy" hidden>
  <div class="wiz-heading wiz-heading-split">
    <div>
      <span class="wiz-eyebrow">PASO 04 · ESTRATEGIA</span>
      <h2 id="lb-strat-title">Plan de carrera</h2>
    </div>
    <div class="wiz-context-chips" id="lb-chips"></div>
  </div>
  <div class="mx-hub-slot hidden" id="lb-hub"></div>
  <div class="wiz-strategy-grid lb-strat-grid">
    <div class="wiz-card-surface wiz-planner-col">
      <div class="wiz-card-head"><label class="sec-title">Planificador de paradas</label><span class="wiz-sec-hint" id="lb-plan-hint"></span></div>
      <div class="planner-list" id="lb-planner"></div>
      <div class="lb-partner" id="lb-partner" hidden></div>
    </div>
    <div class="wiz-card-surface wiz-radar-col">
      <div class="wiz-card-head"><label class="sec-title">Radar meteorológico</label><span class="wiz-radar-badge" id="lb-radar-acc">RADAR ACTIVO</span></div>
      <div class="forecast-card" id="lb-forecast"></div>
      <div class="setup-weather-wrap"><canvas id="lb-weather"></canvas></div>
      <div class="wiz-radar-legend">
        <span><i class="rl-dry"></i> Seco (S / M / H)</span>
        <span><i class="rl-inter"></i> INT ≥ 25%</span>
        <span><i class="rl-wet"></i> WET ≥ 58%</span>
      </div>
      <p class="lb-sub lb-center" id="lb-radar-note"></p>
      <div class="lb-rival" id="lb-rival"></div>
    </div>
  </div>
</section>
<section class="lb-screen" id="lb-scr-grid" data-screen="grid" hidden>
  <div class="lb-grid">
    <span class="wiz-eyebrow">PASO 05 · LARGADA</span>
    <div class="lb-lights" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
    <div class="lb-cd" id="lb-cd" aria-live="polite">3</div>
    <div class="lb-versus" id="lb-versus"></div>
    <p class="lb-grid-circuit" id="lb-grid-circuit"></p>
  </div>
</section>
<section class="lb-screen" id="lb-scr-wait" data-screen="wait" hidden>
  <div class="lb-wait">
    <span class="wiz-eyebrow" id="lb-wait-eyebrow">CARRERA</span>
    <h2 id="lb-wait-title">Esperando al anfitrión…</h2>
    <p class="lb-sub" id="lb-wait-sub"></p>
    <div class="lb-log" id="lb-log-wait"></div>
  </div>
</section>`;

  const DUEL = `
<div class="lb-duel-in">
  <div class="lb-chip" id="lb-chip-host" data-side="host"><span class="lb-chip-sw" aria-hidden="true"></span><span class="lb-chip-txt"><strong class="lb-chip-who"></strong><small class="lb-chip-team"></small></span><span class="lb-chip-st"></span></div>
  <div class="lb-react-bar" id="lb-react-bar" role="group" aria-label="Reacciones"></div>
  <div class="lb-chip" id="lb-chip-guest" data-side="guest"><span class="lb-chip-sw" aria-hidden="true"></span><span class="lb-chip-txt"><strong class="lb-chip-who"></strong><small class="lb-chip-team"></small></span><span class="lb-chip-st"></span></div>
</div>
<button type="button" class="lb-rules" id="lb-rules" data-m="rules" hidden><b>📖 Reglas</b><span id="lb-rules-txt"></span></button>`;

  /* ---------- lifecycle ---------- */
  function init(actions) {
    A = actions || {};
    root = $("lobby-modal");
    if (!root || root.dataset.lbInit) return;
    root.dataset.lbInit = "1";
    $("lb-stage").innerHTML = SCREENS;
    $("lb-duel").innerHTML = DUEL;
    const bar = $("lb-react-bar");
    reactions().forEach((emoji, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lb-react";
      b.dataset.i = String(i);
      b.setAttribute("aria-label", "Enviar reacción " + (i + 1));
      b.textContent = emoji;
      bar.appendChild(b);
    });
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onKey);
  }
  function open() {
    if (!root) return;
    root.classList.remove("hidden");
    const h = root.querySelector(".lb-screen:not([hidden]) h2");
    if (h) {
      h.setAttribute("tabindex", "-1");
      h.focus({ preventScroll: true });
    }
  }
  function close() {
    if (root) root.classList.add("hidden");
  }
  function isOpen() {
    return !!root && !root.classList.contains("hidden");
  }

  /* ---------- connection pill (only this) ---------- */
  function renderConn(net) {
    const el = $("lb-conn");
    if (!el) return;
    net = net || {};
    if (net.active && net.connected) everConnected = true;
    if (!net.active) everConnected = false;
    let text;
    let kind;
    if (!net.active) {
      text = "⚪ Sin conexión";
      kind = "off";
    } else if (!net.connected) {
      text = everConnected ? "🟡 Reconectando…" : "⚪ Esperando conexión";
      kind = everConnected ? "warn" : "off";
    } else {
      const weak = (Number.isFinite(net.pingMs) && net.pingMs > 250) || (Number.isFinite(net.lastRxAgoMs) && net.lastRxAgoMs > 3500);
      const ms = Number.isFinite(net.pingMs) ? ` · ${Math.round(net.pingMs)} ms` : "";
      const via = String(net.transport).toLowerCase() === "relay" ? "Relay" : "P2P";
      text = weak ? `🟡 Señal débil${ms}` : `🟢 ${via}${ms}`;
      kind = weak ? "warn" : "ok";
    }
    setText(el, text);
    el.className = "lb-conn is-" + kind;
  }

  /* ---------- render ---------- */
  function normSnap(m) {
    if (m.snap) return m.snap;
    return {
      stage: "room",
      key: "room:0",
      mpMode: A.getMpMode ? A.getMpMode() : "rivals",
      gameMode: "single",
      cfg: null,
      circuitId: null,
      round: null,
      teamsLocked: false,
      ep: null,
      cd: 0,
      host: { teamId: null, myTeam: null, ready: false, editing: false, plans: null },
      guest: { teamId: null, myTeam: null, ready: false, editing: false, away: true, plans: null },
      forecast: null,
    };
  }
  function showScreen(name) {
    root.querySelectorAll("[data-screen]").forEach((sc) => setHidden(sc, sc.dataset.screen !== name));
  }
  function render(m) {
    if (!root) return;
    model = m;
    const own = m.own || {};
    const S = normSnap(m);
    lastS = S;
    const role = m.role || "none";
    const stage = S.stage && STEP_OF[S.stage] ? S.stage : "room";
    const teams = A.teams ? A.teams() || [] : [];
    renderConn(m.net);
    if (confirmKey && (S.key !== confirmKey || own.ready)) FMMenus.closeRules();
    if (stage !== lastStage) {
      lastStage = stage;
      if (stage === "room") { seenRules = null; hotRules = new Set(); }
      FMMenus.closeRules();
      const st = $("lb-stage");
      if (st) st.scrollTop = 0;
    }
    root.dataset.stage = stage;
    root.dataset.role = role;
    root.setAttribute("aria-busy", m.busy ? "true" : "false");
    showScreen(stage === "race" || stage === "results" ? "wait" : stage);
    renderHeader(stage, m);
    if (stage === "room") renderRoom(m, S, own);
    else if (stage === "circuit") renderCircuit(m, S, own, teams);
    else if (stage === "teams") renderTeams(m, S, own, teams);
    else if (stage === "strategy") renderStrategy(m, S, own, teams);
    else if (stage === "grid") renderGrid(m, S, own, teams);
    else renderWait(m, S, stage);
    renderDuel(m, S, own, teams, stage);
    renderFooter(m, S, own, teams, stage);
  }

  function renderHeader(stage, m) {
    const step = STEP_OF[stage];
    root.querySelectorAll("[data-lbstep]").forEach((el) => {
      const n = Number(el.dataset.lbstep);
      setOn(el, "active", n === step);
      setOn(el, "done", n < step);
      if (n === step) el.setAttribute("aria-current", "step");
      else el.removeAttribute("aria-current");
    });
    const code = m.net && m.net.roomCode ? m.net.roomCode : "";
    setText($("lb-code"), code);
    setHidden($("lb-code"), !code);
  }

  function renderRoom(m, S, own) {
    const role = m.role || "none";
    const isHost = role === "host";
    const isGuest = role === "guest";
    const net = m.net || {};
    const mp = S.mpMode;
    setText($("lb-room-title"), role === "none" ? "Crea o únete a una sala" : isHost ? "Tu sala está abierta" : "Conectando con el anfitrión");
    const scr = $("lb-scr-room");
    scr.querySelectorAll("[data-mpmode]").forEach((b) => {
      const on = b.dataset.mpmode === mp;
      setOn(b, "is-on", on);
      setAttr(b, "aria-pressed", on);
      setDisabled(b, isGuest || !!m.busy);
    });
    setHidden($("btn-mp-host"), role !== "none");
    setHidden($("lb-host-wait"), !isHost);
    setText(
      $("lb-create-sub"),
      isHost
        ? "Pásale este código a tu amigo. Puedes cambiar el modo mientras esperas."
        : isGuest
          ? "Ya estás dentro de una sala como Invitado."
          : "Crea una sala y pásale el código a tu amigo en Mac o Windows."
    );
    setText($("mp-host-code"), isHost && net.roomCode ? net.roomCode : "------");
    setDisabled($("btn-mp-copy"), !net.roomCode);
    const locked = role !== "none" || !!m.busy;
    setDisabled($("mp-join-input"), locked);
    setDisabled($("btn-mp-join"), locked);
    const jm = $("lb-join-msg");
    setHidden(jm, !isGuest);
    if (isGuest) setText(jm, net.connected ? "Conectado. Esperando al anfitrión…" : `Conectando con ${net.roomCode || "la sala"}…`);
    renderLog($("lb-log-room"), m.lines);
  }

  function renderCircuit(m, S, own, teams) {
    const isHost = m.role === "host";
    const gm = S.gameMode;
    const busy = !!m.busy;
    setText($("lb-circ-title"), isHost ? "Elige formato y circuito" : "El anfitrión elige el circuito");
    const scr = $("lb-scr-circuit");
    scr.querySelectorAll("[data-lbmode]").forEach((b) => {
      const on = b.dataset.lbmode === gm;
      setOn(b, "is-on", on);
      setAttr(b, "aria-pressed", on);
      setDisabled(b, !isHost || busy);
    });
    const cfg = FMRules.sanitizeConfig(S.cfg);
    const career = gm === "career";
    const locked = !isHost || busy || !!S.teamsLocked;
    if (!isHost) trackRules(S);
    setSec(
      $("lb-config"),
      sigOf(isHost ? [gm, cfg, locked] : [gm, cfg, S.circuitId, [...hotRules]]),
      !isHost
        ? `<h3>Reglas que elige el anfitrión <span class="lb-livetag">EN VIVO</span></h3>` + FMMenus.rulesHtml(rulesM(S), { hot: hotRules })
        : `<h3>Reglas de la partida</h3>` +
        (career ? FMMenus.configHtml(cfg, { locked }) : FMMenus.extrasHtml(cfg.extras, { mgmt: false, career: false, locked }))
    );

    // Continue saved runs (host only)
    const saves = isHost && A.saves ? A.saves().filter(Boolean) : [];
    setHidden($("lb-continue"), !saves.length);
    setSec(
      $("lb-continue"),
      sigOf(saves),
      saves
        .map((v) => `<button type="button" class="lb-resume" data-m="continue" data-slot="${num(v.slot)}" data-fk="rs-${num(v.slot)}"><span class="wiz-eyebrow">▶ CONTINUAR</span><strong>${esc(v.teamName)}</strong><small>Temporada ${num(v.season)} · ${v.seasonOver ? "Fin de temporada" : `GP ${num(v.round)}/${num(v.total)} ${esc(v.gpName)}`}</small></button>`)
        .join("")
    );

    // Calendar / circuit grid (host only)
    const cal = A.circuits ? A.circuits() || [] : [];
    const grid = $("lb-circuit-grid");
    const calendar = gm !== "single";
    setHidden(grid, !isHost || calendar);
    setOn(grid, "is-calendar", calendar);
    setSec(
      grid,
      sigOf([isHost, gm, cal.map((c) => c.id)]),
      isHost
        ? cal
            .map((c, idx) => {
              const id = esc(c.id);
              return `<div class="c-card" role="button" tabindex="0" data-circuit="${id}" data-cidx="${idx}" data-fk="c-${idx}" aria-label="${esc(c.gpName + " · " + c.name)}"><div class="c-top"><span class="c-title">${esc(c.flag)} ${esc(c.gpName)}</span></div><div class="c-sub">${esc(c.name)} · ${esc(c.lengthKm)}</div>${miniSvg(c.points)}<div class="c-sub">${num(c.totalLaps)}v · 🌧️ ${pct(c.rainChance)}% · 🚨 SC ${pct(c.scChance)}%</div></div>`;
            })
            .join("")
        : ""
    );
    setHidden($("lb-cal-head"), !isHost || calendar);
    setText($("lb-cal-title"), calTitle(gm, cal.length));
    setText($("lb-cal-hint"), calHint(gm, S, isHost));
    markCircuits(grid, cal, S, isHost && gm === "single" && !busy);

    // Guest: live card of the circuit and side panel
    const live = $("lb-live");
    setHidden(live, isHost && !calendar);
    if (!isHost || calendar) renderLive(live, S, own);
    const side = $("lb-side");
    setHidden(side, isHost);
    if (!isHost) renderSide(S, own, teams);
  }
  function rulesM(S) {
    return { ...A.rulesModel(), circuit: circuitOf(S.circuitId) };
  }
  // Guest: say and highlight what the host just changed
  function trackRules(S) {
    const r = FMMenus.rulesOf(rulesM(S));
    const now = new Map([["mode", r.mode], ["easy", `Dificultad ${r.easy ? "Fácil" : "Normal"}`], ...r.on.map((x) => [x.id, x.name])]);
    const old = seenRules;
    seenRules = now;
    if (!old) return;
    const added = [...now].filter(([id, name]) => old.get(id) !== name);
    const gone = [...old].filter(([id]) => !now.has(id));
    if (!added.length && !gone.length) return;
    hotRules = new Set(added.map(([id]) => id));
    const names = (l) => l.map(([, name]) => name).join(", ");
    if (added.length + gone.length > 3) toast(`El anfitrión cambió las reglas: ${r.mode}`, "info");
    else toast(["El anfitrión", added.length ? `puso ${names(added)}` : "", added.length && gone.length ? "y" : "", gone.length ? `quitó ${names(gone)}` : ""].filter(Boolean).join(" "), "info");
  }
  function calTitle(gm, n) {
    return `Elige el circuito (${n} disponibles)`;
  }
  function calHint(gm, S, isHost) {
    return isHost && gm === "single" ? "Toca el circuito que quieras correr" : "";
  }
  function markCircuits(grid, cal, S, clickable) {
    grid.querySelectorAll(".c-card").forEach((card) => {
      const idx = Number(card.dataset.cidx);
      const c = cal[idx];
      if (!c) return;
      setOn(card, "selected", c.id === S.circuitId);
      setOn(card, "is-next", S.round && idx === S.round.n - 1 && S.gameMode !== "single");
      setAttr(card, "aria-disabled", !clickable);
      setAttr(card, "tabindex", clickable ? "0" : "-1");
    });
  }
  function renderLive(live, S, own) {
    const c = circuitOf(S.circuitId);
    if (S.circuitId !== liveCircuitId) {
      if (liveCircuitId !== undefined && liveCircuitId !== null && S.circuitId) flashLive(live);
      liveCircuitId = S.circuitId;
    }
    const gm = S.gameMode;
    const round = S.round ? `<span class="lb-fmt-chip">R${num(S.round.n)}/${num(S.round.total)}</span>` : "";
    const body = c
      ? `<div class="lb-live-top"><span class="wiz-eyebrow">CIRCUITO EN VIVO</span><span class="lb-fmt-chip">${esc(modeName(S))}</span>${round}</div>
         <h3 class="lb-live-gp">${esc(c.flag)} ${esc(c.gpName)}</h3>
         <p class="lb-sub">${esc(c.name)} · ${esc(c.country)}</p>
         <div class="lb-live-svg">${miniSvg(c.points, "c-svg lb-svg-big")}</div>
         <dl class="lb-live-stats">
           <div><dt>Vueltas</dt><dd>${num(c.totalLaps)}</dd></div>
           <div><dt>Longitud</dt><dd>${esc(c.lengthKm)}</dd></div>
           <div><dt>🌧️ Lluvia</dt><dd>${pct(c.rainChance)}%</dd></div>
           <div><dt>🚨 SC</dt><dd>${pct(c.scChance)}%</dd></div>
         </dl>`
      : `<div class="lb-live-top"><span class="wiz-eyebrow">CIRCUITO EN VIVO</span></div>
         <h3 class="lb-live-gp">🕐 El anfitrión está eligiendo…</h3>
         <div class="lb-skel" aria-hidden="true"></div>`;
    setSec(live, sigOf([S.circuitId, gm, S.round, S.cfg && S.cfg.preset]), body);
  }
  function flashLive(live) {
    live.classList.remove("lb-flash");
    void live.offsetWidth;
    live.classList.add("lb-flash");
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => live.classList.remove("lb-flash"), 1200);
  }
  function renderSide(S, own, teams) {
    const coop = S.mpMode === "coop";
    setText($("lb-side-title"), coop ? "Conducirás el Piloto #2" : "Ve pensando tu escudería");
    setText(
      $("lb-side-sub"),
      coop
        ? "Eres el Invitado: correrás como Piloto #2 de la escudería del anfitrión. El anfitrión elige el equipo."
        : "Marca una favorita (⭐) mientras esperas. Es solo orientativa: el anfitrión decide el circuito y la escudería final se elige después."
    );
    const mini = $("lb-mini-grid");
    setHidden(mini, coop);
    setSec(mini, sigOf(teams.map((t) => [t.id, t.name, t.color])), coop ? "" : teams.map((t) => teamCardHtml(t, true)).join(""));
    markTeams(mini, S, own, "circuit");
  }

  function renderTeams(m, S, own, teams) {
    const isGuest = m.role === "guest";
    const coop = S.mpMode === "coop";
    const guestLive = isGuest && coop;
    setText($("lb-teams-title"), coop ? (isGuest ? "Tu muro cooperativo" : "Elige la escudería del equipo") : "Elige tu escudería");
    setHidden($("lb-locked-note"), !S.teamsLocked);
    const diffOn = !!S.teamsLocked && !isGuest;
    setHidden($("lb-locked-diff"), !diffOn);
    if (diffOn) setSec($("lb-locked-diff"), sigOf([easyOf(S)]), FMMenus.difficultyHtml(easyOf(S), { locked: !!S.host.ready && !S.teamsLocked }));
    const grid = $("lb-team-grid");
    const live = $("lb-team-live");
    setHidden(grid, guestLive);
    setHidden(live, !guestLive);
    setHidden($("lb-teams-myteam"), guestLive);
    if (guestLive) {
      const t = findTeam(S.host.teamId, teams, S, own);
      setSec(
        live,
        sigOf([S.host.teamId, t && t.drivers]),
        t
          ? `<div class="lb-team-live-card" style="--chip-color:${col(t.color)}"><span class="wiz-eyebrow">ESCUDERÍA DEL ANFITRIÓN</span><h3>${esc(t.name)}</h3><div class="lb-live-drivers">${liveDriversHtml(t, 1)}</div><p class="lb-sub">Tú conduces el Piloto #2. Pulsa «De acuerdo» para confirmar.</p></div>`
          : `<div class="lb-team-live-card"><h3>🕐 El anfitrión está eligiendo la escudería…</h3></div>`
      );
    } else {
      setSec(grid, sigOf(teams.map((t) => [t.id, t.name, t.color, t.secondaryColor, t.isMyTeam, t.carPerf, t.pitSkill, t.strategyIQ, (t.drivers || []).map((d) => [d.code, d.num, d.name, d.traits])])), teams.map((t) => teamCardHtml(t, false)).join(""));
      markTeams(grid, S, own, "teams");
    }
  }

  function renderStrategy(m, S, own, teams) {
    const isHost = m.role === "host";
    const coop = S.mpMode === "coop";
    const teamId = coop ? S.host.teamId : own.teamId || null;
    const team = findTeam(teamId, teams, S, own);
    const circ = circuitOf(S.circuitId);
    const L = lapsOf(S);
    const wet = !!(S.forecast && S.forecast.startsWet);
    const myReady = !!own.ready;
    const busy = !!m.busy;
    const dis = myReady || busy;
    const plans = Array.isArray(own.plans) ? own.plans : [];
    const editable = coop ? [isHost ? 0 : 1] : [0, 1];
    const pl = $("lb-planner");
    setSec(
      pl,
      sigOf({ role: m.role, coop, L, easy: easyOf(S), wet, dis, team: team && team.id, drivers: team ? (team.drivers || []).map((d) => [d.code, d.num, d.name, d.traits]) : null, plans: editable.map((i) => plans[i] || null) }),
      team
        ? editable.map((i) => planCardHtml(i, team, plans[i], L, wet, dis)).join("")
        : `<p class="lb-sub">Elige una escudería para planear las paradas.</p>`
    );
    setText($("lb-plan-hint"), myReady ? "Plan bloqueado · pulsa Editar para cambiarlo" : wet ? "Lluvia prevista: solo neumáticos de mojado al inicio" : easyOf(S) ? "Bosquejo inicial · tú decides en vivo" : FMMenus.PLAN_HINT);
    const partner = $("lb-partner");
    setHidden(partner, !coop);
    if (coop && team) {
      const pIdx = isHost ? 1 : 0;
      const pRole = isHost ? "guest" : "host";
      const pPlan = S[pRole].plans ? S[pRole].plans[pIdx] : null;
      const d = (team.drivers || [])[pIdx];
      setSec(
        partner,
        sigOf([pRole, pIdx, pPlan, d && d.num, L]),
        `<span class="wiz-eyebrow">COMPAÑERO · SOLO LECTURA</span><strong class="lb-partner-name">${d ? `#${num(d.num)} ${esc(d.name || d.code)}` : "Piloto #" + (pIdx + 1)}</strong>` +
          (pPlan ? stintBarHtml(pPlan, L) : `<p class="lb-sub">Aún sin plan.</p>`)
      );
    }
    setSec(
      $("lb-chips"),
      sigOf([S.circuitId, L, team && team.name, team && team.color, wet, S.gameMode]),
      `${circ ? `<span class="w-chip">${esc(circ.flag)} ${esc(circ.name)} (${L}v)</span>` : ""}${team ? `<span class="w-chip w-team">${esc(team.name)}</span>` : ""}`
    );
    const fc = S.forecast;
    setSec(
      $("lb-forecast"),
      sigOf([fc, circ && circ.country]),
      fc
        ? `<div class="f-main">${esc(fc.summary)}</div><div class="f-meta">${circ ? esc(circ.flag) + " " + esc(circ.country) + " · " : ""}Prob. lluvia: <strong>${num(fc.forecastPct)}%</strong> · Precisión ~${num(fc.accuracyPct)}%</div>`
        : `<div class="f-main">Pronóstico pendiente…</div>`
    );
    setText($("lb-radar-acc"), fc ? `PRECISIÓN ~${num(fc.accuracyPct)}%` : "RADAR ACTIVO");
    const wSig = sigOf([S.key, fc, L]);
    if (fc && wSig !== lastWeatherSig && A.drawWeather) {
      lastWeatherSig = wSig;
      const canvas = $("lb-weather");
      requestAnimationFrame(() => A.drawWeather(canvas, fc, L));
    }
    const other = m.role === "host" ? "guest" : "host";
    const rival = $("lb-rival");
    setHidden(rival, coop);
    if (!coop) {
      const oTeam = findTeam(S[other].teamId, teams, S, null);
      const st = statusOf(other, m, S, "strategy");
      setSec(rival, sigOf([oTeam && oTeam.name, st.text]), `<span class="wiz-eyebrow">RIVAL</span><strong>${esc(oTeam ? oTeam.name : "Sin escudería")}</strong><small class="lb-st is-${st.kind}">${esc(st.text)}</small><small>Plan secreto hasta la carrera</small>`);
    }
    setText($("lb-radar-note"), coop ? "Mismo pronóstico para los dos" : "Mismo clima real; cada uno lo lee con su propio radar");
  }
  // One-click plan from the race forecast (same rules as the host's game screen)
  const easyOf = (S) => !!(S && S.cfg && S.cfg.extras && S.cfg.extras.easy);
  const PRESET_LABEL = { safe: "Seguro", balanced: "Equilibrado", push: "Agresivo" };
  function presetPlanFor(kind) {
    const S = lastS;
    if (!S || !window.FMRace || !S.forecast) return null;
    const fc = S.forecast;
    const c = circuitOf(S.circuitId);
    return FMRace.presetPlan(kind, {
      tires: TIRES,
      L: lapsOf(S),
      wear: (c && c.wearFactor) || 1,
      startsWet: !!fc.startsWet,
      heavy: !!fc.startsWet && Array.isArray(fc.forecast) && fc.forecast[1] >= 0.58,
      forecast: Array.isArray(fc.forecast) ? fc.forecast : [],
    });
  }
  function samePlanLobby(a, b) {
    if (!a || !b) return false;
    const norm = (p) => JSON.stringify({ s: p.startTire, t: (p.stops || []).map((x) => [x.lap, x.tire]) });
    return norm(a) === norm(b);
  }

  function planCardHtml(i, team, plan, L, wet, dis) {
    const d = (team.drivers || [])[i];
    const p = plan || { startTire: wet ? "I" : "S", stops: [] };
    const start = tireKey(p.startTire);
    const opts = wet ? ["I", "W"] : ["S", "M", "H"];
    const stops = (p.stops || []).slice().sort((a, b) => a.lap - b.lap);
    const dd = dis ? "disabled" : "";
    const presetHtml = Object.keys(PRESET_LABEL).map((k) => {
      const pp = presetPlanFor(k);
      return `<button type="button" class="${samePlanLobby(p, pp) ? "is-on" : ""}" data-pact="preset" data-kind="${k}" data-idx="${i}" data-fk="pre${i}${k}" aria-pressed="${samePlanLobby(p, pp)}" ${dd}>${PRESET_LABEL[k]}</button>`;
    }).join("");
    const stopsHtml = stops.length
      ? stops
          .map((st, s) => {
            const tk = tireKey(st.tire);
            return `<div class="stop-chip"><span>P${s + 1}:</span>
              <button type="button" data-pact="minus" data-idx="${i}" data-s="${s}" data-fk="m${i}-${s}" aria-label="Parada ${s + 1} una vuelta antes" ${dd}>-</button>
              <span>V${num(st.lap)}</span>
              <button type="button" data-pact="plus" data-idx="${i}" data-s="${s}" data-fk="p${i}-${s}" aria-label="Parada ${s + 1} una vuelta después" ${dd}>+</button>
              <button type="button" data-pact="tire" data-idx="${i}" data-s="${s}" data-fk="t${i}-${s}" aria-label="Cambiar neumático de la parada ${s + 1}" style="color:${tireCol(tk)};border:1px solid ${tireCol(tk)};background:#0b0e15" ${dd}>${esc(tk)}</button>
              <button type="button" class="del-stop" data-pact="del" data-idx="${i}" data-s="${s}" data-fk="d${i}-${s}" aria-label="Quitar parada ${s + 1}" ${dd}>×</button></div>`;
          })
          .join("")
      : `<span class="lb-mini-lbl">Sin paradas planeadas (0 paradas)</span>`;
    return `<div class="plan-card" data-pl="${i}">
      <div class="plan-head">
        <span>${d ? `#${num(d.num)} ${esc(d.name || d.code)}` : "Piloto " + (i + 1)}</span>
        <div class="lb-plan-tools">
          <span class="lb-mini-lbl">Salida:</span>
          <div class="tire-pick" role="group" aria-label="Neumático de salida">${opts
            .map((c) => `<button type="button" class="${c === start ? "sel-" + c : ""}" data-pact="start" data-idx="${i}" data-tire="${c}" data-fk="st${i}${c}" aria-pressed="${c === start}" aria-label="Salida con ${c}" ${dd}>${c}</button>`)
            .join("")}</div>
          ${stops.length < 3 ? `<button type="button" class="plan-add-btn" data-pact="add" data-idx="${i}" data-fk="add${i}" ${dd}>+ Parada</button>` : ""}
        </div>
      </div>
      ${easyOf(lastS) ? `<div class="plan-presets" role="group" aria-label="Planes de un clic">${presetHtml}</div>` : ""}
      ${stintBarHtml(p, L)}
      <p class="plan-warn">${esc(FMRace.planWarning(TIRES, stintsOf(p, L), (circuitOf(lastS && lastS.circuitId) || {}).wearFactor || 1))}</p>
      <div class="plan-stops">${stopsHtml}</div>
    </div>`;
  }

  function renderGrid(m, S, own, teams) {
    const cd = num(S.cd, 0);
    const lit = cd > 0 ? 6 - cd : 0;
    const scr = $("lb-scr-grid");
    scr.querySelectorAll(".lb-lights i").forEach((el, i) => setOn(el, "on", i < lit));
    setOn(scr, "is-go", cd === 0);
    setText($("lb-cd"), cd > 0 ? String(cd) : "¡YA!");
    const coop = S.mpMode === "coop";
    const a = findTeam(S.host.teamId, teams, S, own);
    const b = coop ? null : findTeam(S.guest.teamId, teams, S, own);
    const drivers = (t) => (t && t.drivers ? t.drivers.slice(0, 2).map((d) => esc(d.code)).join(" · ") : "");
    const box = (t, role) =>
      `<div class="lb-vs-team" style="--vs-color:${col(t ? t.color : null)}"><span class="lb-vs-role">${esc(role)}</span><strong>${esc(t ? t.name : "Sin escudería")}</strong><span>${drivers(t)}</span></div>`;
    setSec(
      $("lb-versus"),
      sigOf([coop, a && a.id, a && a.name, a && a.color, b && b.id, b && b.name, b && b.color]),
      coop ? box(a, "Muro cooperativo") : box(a, "Anfitrión") + `<span class="lb-vs-x">VS</span>` + box(b, "Invitado")
    );
    const c = circuitOf(S.circuitId);
    setText($("lb-grid-circuit"), c ? `${c.flag} ${c.gpName} · ${c.name}` : "");
  }

  function renderWait(m, S, stage) {
    const isHost = m.role === "host";
    const c = circuitOf(S.circuitId);
    setText($("lb-wait-eyebrow"), stage === "results" ? "RESULTADOS" : "CARRERA");
    setText($("lb-wait-title"), isHost ? (stage === "results" ? "Carrera terminada" : "Carrera en curso") : "Esperando al anfitrión…");
    const rnd = S.round ? `Ronda ${num(S.round.n)}/${num(S.round.total)} · ` : "";
    setText($("lb-wait-sub"), c ? rnd + `${c.flag} ${c.gpName}` : "Últimos eventos de la sala");
    renderLog($("lb-log-wait"), m.lines);
  }

  /* ---------- team cards (classes and labels only) ---------- */
  function markTeams(container, S, own, stage) {
    if (!container) return;
    const role = model.role;
    const coop = S.mpMode === "coop";
    const myId = own.teamId || null;
    const otherId = coop ? null : role === "host" ? S.guest.teamId : S.host.teamId;
    const favId = own.favTeamId || null;
    const lockedHere = stage === "teams" && ((!!S.teamsLocked && !!own.teamId) || !!own.ready);
    container.querySelectorAll("[data-team]").forEach((card) => {
      const id = card.dataset.team;
      const owner = id === "myteam_p1" ? "host" : id === "myteam_p2" ? "guest" : null;
      const foreign = owner !== null && owner !== role;
      const isMine = stage === "teams" && id === myId;
      const isTaken = stage === "teams" && !isMine && otherId !== null && id === otherId;
      const isFav = stage === "circuit" ? id === favId : !isMine && id === favId;
      const pending = !!own.pending && isMine;
      const locked = foreign || isTaken || lockedHere;
      setOn(card, "is-mine", isMine);
      setOn(card, "is-taken", foreign || isTaken);
      setOn(card, "is-fav", isFav);
      setOn(card, "is-locked", locked);
      setOn(card, "is-pending", pending);
      setAttr(card, "aria-pressed", isMine || (stage === "circuit" && isFav));
      setAttr(card, "aria-disabled", locked);
      let badge = "";
      if (foreign) badge = "🔒 Mi Escudería del " + (owner === "host" ? "Anfitrión" : "Invitado");
      else if (isTaken) badge = "🔒 Tomada por el " + (role === "host" ? "Invitado" : "Anfitrión");
      else if (isMine) badge = pending ? "⏳ Enviando…" : "✔ Tu escudería";
      else if (isFav) badge = "⭐ Favorita";
      setText(card.querySelector(".tc-state"), badge);
    });
  }

  /* ---------- planner actions ---------- */
  function clonePlan(p, wet) {
    if (p && Array.isArray(p.stops)) {
      return {
        startTire: TIRE_KEYS.includes(p.startTire) ? p.startTire : wet ? "I" : "S",
        stops: p.stops.map((s) => ({ lap: num(s.lap, 2), tire: TIRE_KEYS.includes(s.tire) ? s.tire : "M" })),
      };
    }
    return { startTire: wet ? "I" : "S", stops: [] };
  }
  function planAct(d) {
    const S = lastS;
    const L = lapsOf(S);
    const wet = !!(S.forecast && S.forecast.startsWet);
    const idx = Number(d.idx);
    const s = Number(d.s);
    const cur = Array.isArray(model.own && model.own.plans) ? model.own.plans : [];
    const plans = [0, 1].map((k) => clonePlan(cur[k], wet));
    const p = plans[idx];
    if (!p) return;
    switch (d.pact) {
      case "preset": {
        const np = presetPlanFor(d.kind);
        if (!np) return;
        plans[idx] = np;
        break;
      }
      case "start":
        if ((wet ? ["I", "W"] : ["S", "M", "H"]).includes(d.tire)) p.startTire = d.tire;
        break;
      case "add": {
        if (p.stops.length >= 3) return;
        const sorted = p.stops.slice().sort((a, b) => a.lap - b.lap);
        const last = sorted.length ? sorted[sorted.length - 1].lap : 2;
        p.stops.push({ lap: Math.min(L - 1, Math.max(3, last + 3)), tire: p.startTire === "S" ? "M" : "S" });
        break;
      }
      case "minus":
        if (p.stops[s]) p.stops[s].lap = clampLap(p.stops[s].lap - 1, L);
        break;
      case "plus":
        if (p.stops[s]) p.stops[s].lap = clampLap(p.stops[s].lap + 1, L);
        break;
      case "tire":
        if (p.stops[s]) p.stops[s].tire = TIRE_KEYS[(TIRE_KEYS.indexOf(p.stops[s].tire) + 1) % TIRE_KEYS.length];
        break;
      case "del":
        p.stops.splice(s, 1);
        break;
      default:
        return;
    }
    plans.forEach((x) => x.stops.sort((a, b) => a.lap - b.lap));
    A.setPlans(plans);
  }

  /* ---------- duel bar ---------- */
  function statusOf(side, m, S, stage) {
    const me = m.role === side;
    const s = S[side];
    if (!me && s.away) return { text: "🔌 Reconectando…", kind: "warn" };
    const ready = me ? !!(m.own && m.own.ready) : !!s.ready;
    if (ready) return { text: "✅ Listo", kind: "ok" };
    if (stage === "race" || stage === "results") {
      return side === "guest" && s.again !== null && s.again === S.ep ? { text: "🔁 Quiere seguir", kind: "ok" } : { text: "🏁 En pista", kind: "wait" };
    }
    if (s.editing && stage === "strategy") return { text: "✏️ Editando", kind: "ed" };
    return { text: "💭 Eligiendo", kind: "wait" };
  }
  function renderDuel(m, S, own, teams, stage) {
    const duel = $("lb-duel");
    const off = stage === "room";
    setOn(duel, "is-off", off);
    // The circuit step already shows the rules in full
    const rulesOff = off || stage === "circuit";
    setHidden($("lb-rules"), rulesOff);
    if (!rulesOff) setText($("lb-rules-txt"), FMMenus.rulesShort(rulesM(S)));
    if (off) return;
    const coop = S.mpMode === "coop";
    ["host", "guest"].forEach((side) => {
      const chip = $("lb-chip-" + side);
      const me = m.role === side;
      const teamId = side === "host" || coop ? S.host.teamId : S.guest.teamId;
      const team = findTeam(teamId, teams, S, own);
      const st = statusOf(side, m, S, stage);
      setOn(chip, "is-me", me);
      setText(chip.querySelector(".lb-chip-who"), (me ? "Tú · " : "") + (side === "host" ? "Anfitrión" : "Invitado"));
      setText(chip.querySelector(".lb-chip-team"), (coop && side === "guest" ? "Piloto #2 · " : "") + (team ? team.name : "Sin escudería"));
      chip.style.setProperty("--chip-color", col(team ? team.color : null));
      const stEl = chip.querySelector(".lb-chip-st");
      setText(stEl, st.text);
      stEl.className = "lb-chip-st is-" + st.kind;
    });
  }

  /* ---------- footer ---------- */
  function hintText(m, S, own, stage) {
    const role = m.role;
    const other = role === "host" ? "al Invitado" : "al Anfitrión";
    const oth = role === "host" ? S.guest : S.host;
    const coop = S.mpMode === "coop";
    if (stage === "room") {
      if (role === "none") return "Elige el modo y crea una sala o únete con su código";
      if (role === "host") return "Esperando a que tu amigo se conecte";
      return `Conectando con ${(m.net && m.net.roomCode) || "la sala"}…`;
    }
    if (stage === "circuit") {
      if (role === "host") return S.guest.away ? "Esperando a que tu amigo se conecte" : "Confirma las reglas para pasar a las escuderías";
      return "El anfitrión está eligiendo el formato y el circuito";
    }
    if (stage === "teams") {
      if (own.ready) return coop && role === "guest" ? "Esperando al anfitrión…" : `Esperando ${other}…`;
      if (coop && role === "guest") return "Pulsa «De acuerdo» cuando veas el equipo";
      if (!own.teamId) return "Elige tu escudería para continuar";
      return "Confirma tu escudería cuando estés listo";
    }
    if (stage === "strategy") {
      if (oth.away) return "Tu amigo se está reconectando…";
      if (own.ready) return oth.ready ? "Ambos listos: arranca la cuenta atrás…" : `Esperando ${other}…`;
      return "Ajusta tu plan y pulsa Listo para correr";
    }
    if (stage === "grid") return S.cd > 0 ? `Luces en ${S.cd}…` : "¡Luces fuera!";
    if (stage === "race") return "Carrera en curso";
    return "Carrera terminada";
  }
  function renderFooter(m, S, own, teams, stage) {
    const role = m.role || "none";
    const isHost = role === "host";
    const isGuest = role === "guest";
    const coop = S.mpMode === "coop";
    const busy = !!m.busy;
    const disc = $("btn-mp-disconnect");
    const discText = role === "none" ? "← Volver al menú" : discArmed ? "¿Seguro? Salir" : "🚪 Salir de la sala";
    setText(disc, discText);
    setOn(disc, "is-armed", discArmed && role !== "none");
    setHidden($("lb-race-return"), !m.inRace);
    const backOn = isHost && (stage === "teams" || stage === "strategy") && !S.teamsLocked;
    setHidden($("lb-back"), !backOn);
    setDisabled($("lb-back"), busy);
    const cf = $("lb-confirm-circuit");
    const rd = $("lb-ready");
    setHidden(cf, !(stage === "circuit" && isHost));
    setDisabled(cf, busy || S.guest.away);
    const showReady = stage === "teams" || stage === "strategy" || stage === "grid";
    setHidden(rd, !showReady);
    let label = "";
    let danger = false;
    let dis = busy;
    if (stage === "teams") {
      const needsTeam = !(isGuest && coop);
      label = own.ready ? "↩️ Cambiar" : isGuest && coop ? "👍 De acuerdo" : "✅ Confirmar escudería";
      dis = busy || (needsTeam && !own.teamId);
    } else if (stage === "strategy") {
      label = own.ready ? "↩️ Editar" : "✅ Listo para correr";
    } else if (stage === "grid") {
      label = "✖ Cancelar";
      danger = true;
    }
    setText(rd, label);
    setOn(rd, "btn-danger", danger);
    setOn(rd, "btn-primary", !danger);
    setDisabled(rd, dis);
    setText($("lb-hint"), hintText(m, S, own, stage));
  }

  /* ---------- toast, reactions, results note ---------- */
  function toast(text, kind) {
    const t = $("lb-toast");
    if (!t) return;
    setText(t, text);
    t.className = "lb-toast is-" + (kind || "info") + " is-on";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("is-on"), 3000);
  }
  function showReaction(i, fromMe) {
    const layer = $("lb-float");
    if (!layer || !model) return;
    let side;
    if (fromMe) side = model.role;
    else side = model.role === "guest" ? "host" : "guest";
    if (side !== "host" && side !== "guest") return;
    const chip = $("lb-chip-" + side);
    if (!chip) return;
    const r = chip.getBoundingClientRect();
    const f = document.createElement("span");
    f.className = "lb-float";
    f.textContent = reactions()[i] || "👍";
    f.style.left = r.left + r.width / 2 + "px";
    f.style.top = r.top + "px";
    f.setAttribute("aria-hidden", "true");
    layer.appendChild(f);
    setTimeout(() => f.remove(), 1600);
  }
  function resultsNote(text) {
    const n = $("results-mp-note");
    const on = !!text;
    if (n) {
      n.textContent = on ? String(text) : "";
      n.classList.toggle("hidden", !on);
    }
  }

  /* ---------- events (delegation) ---------- */
  function pickCircuit(id) {
    const S = lastS;
    if (model.role === "host" && S.gameMode === "single") A.setCircuit(id);
  }
  function join() {
    const input = $("mp-join-input");
    const code = input ? input.value.trim() : "";
    if (!code) {
      toast("Escribe el código de la sala", "warn");
      return;
    }
    A.join(code);
  }
  function copyCode() {
    const code = model && model.net ? model.net.roomCode : null;
    if (!code) return;
    const done = () => toast("Código copiado: " + code, "ok");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done, () => toast("No se pudo copiar. Cópialo a mano: " + code, "warn"));
    } else {
      toast("Cópialo a mano: " + code, "info");
    }
  }
  function disconnectClick() {
    if (!model) return;
    if (model.role === "none") {
      A.closeToGame();
      return;
    }
    if (!discArmed) {
      discArmed = true;
      clearTimeout(discTimer);
      discTimer = setTimeout(() => {
        discArmed = false;
        if (model) render(model);
      }, 3000);
      render(model);
      return;
    }
    discArmed = false;
    clearTimeout(discTimer);
    A.leave();
  }
  function readyClick() {
    if (!model) return;
    if (model.snap && model.snap.stage === "grid") {
      A.setReady(false);
      return;
    }
    const ready = !!(model.own && model.own.ready);
    if (!ready && model.snap && model.snap.stage === "strategy") {
      confirmRace();
      return;
    }
    A.setReady(!ready);
  }
  // Last look at what is about to be raced; each player confirms it on their side
  function confirmRace() {
    const S = lastS;
    const teams = A.teams ? A.teams() || [] : [];
    const name = (id) => (findTeam(id, teams, S, model.own) || {}).name || "Sin escudería";
    const facts = S.mpMode === "coop" ? [["Equipo", `${name(S.host.teamId)} (cooperativo)`]] : [["Anfitrión", name(S.host.teamId)], ["Invitado", name(S.guest.teamId)]];
    if (S.round) facts.unshift(["Ronda", `${num(S.round.n)}/${num(S.round.total)}`]);
    FMMenus.openRules({
      model: rulesM(S),
      title: "Esto es lo que van a correr",
      facts,
      okText: "✅ Confirmar y correr",
      onOk: () => A.setReady(true),
      onClose: () => { confirmKey = null; },
    });
    confirmKey = S.key;
  }
  function onClick(e) {
    const t = e.target.closest("button, [role='button']");
    if (!t || !root.contains(t) || !model) return;
    if (t.disabled || t.getAttribute("aria-disabled") === "true") return;
    const d = t.dataset;
    if (d.mpmode !== undefined) return A.setMpMode(d.mpmode);
    if (d.lbmode !== undefined) return A.setFormat({ gameMode: d.lbmode });
    if (d.circuit !== undefined) return pickCircuit(d.circuit);
    if (d.team !== undefined) return A.pickTeam(d.team);
    if (t.classList.contains("lb-react")) return A.react(Number(d.i));
    if (d.act === "myteam") return A.openMyTeam();
    if (d.pact !== undefined) return planAct(d);
    switch (t.id) {
      case "btn-mp-host":
        return A.create();
      case "btn-mp-join":
        return join();
      case "btn-mp-copy":
        return copyCode();
      case "lb-confirm-circuit":
        return A.confirmCircuit();
      case "lb-ready":
        return readyClick();
      case "lb-back":
        return A.back();
      case "btn-mp-disconnect":
        return disconnectClick();
      case "lb-race-return":
        return A.closeToGame();
      default:
        return undefined;
    }
  }
  function onKey(e) {
    if (e.target && e.target.id === "mp-join-input" && e.key === "Enter") {
      e.preventDefault();
      join();
      return;
    }
    const t = e.target;
    if ((e.key === "Enter" || e.key === " ") && t && t.getAttribute && t.getAttribute("role") === "button" && t.tagName !== "BUTTON") {
      e.preventDefault();
      t.click();
    }
  }
  window.FMLobbyUI = {
    init,
    open,
    close,
    isOpen,
    render,
    renderConn,
    toast,
    showReaction,
    resultsNote,
    miniSvg,
    traitBadges,
  };
})();
