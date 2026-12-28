// Lobby 2J core: host and guest state machines plus message sanitizing. Pure logic, no DOM.
// Host is authoritative. Guest sends its whole desired state until the host acks it.

(() => {
  "use strict";

  const REACTIONS = Object.freeze(["👍", "🔥", "🌧️"]);
  const STAGES = ["room", "circuit", "teams", "strategy", "grid", "race", "results"];
  const TIRE_KEYS = ["S", "M", "H", "I", "W"];
  const DRY = ["S", "M", "H"];
  const WET = ["I", "W"];
  const MAX_STOPS = 3;
  const MAX_TEXT = 600;
  const MAX_ARR = 400;
  const MAX_DEPTH = 8;
  const MAX_LAP_LOOSE = 200;
  const BANNED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const GAME_MODES = ["single", "championship", "binotto"];
  const REJECT_REASONS = ["team_taken", "bad_team"];

  // ===== primitives =====
  function isObj(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function isInt(v) {
    return Number.isInteger(v) && v >= 0;
  }

  function isId(v) {
    return typeof v === "string" && /^[A-Za-z0-9_\-]{1,40}$/.test(v);
  }

  function isKey(v) {
    return typeof v === "string" && /^[a-z]{3,12}:\d{1,9}$/.test(v);
  }

  function numOrNull(v) {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  }

  function cleanColor(v, fallback) {
    return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
  }

  function stripCtl(s) {
    return String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/[<>]/g, "");
  }

  function escapeHtml(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cleanText(v, max) {
    return stripCtl(v == null ? "" : v).trim().slice(0, max);
  }

  // Deep copy for anything that comes from the network. Drops dangerous keys and
  // non-finite numbers, strips control chars and angle brackets, caps size and depth.
  function cleanDeep(v, depth = 0) {
    if (v === null || v === undefined) return null;
    const t = typeof v;
    if (t === "string") return stripCtl(v).slice(0, MAX_TEXT);
    if (t === "number") return Number.isFinite(v) ? v : null;
    if (t === "boolean") return v;
    if (t !== "object" || depth >= MAX_DEPTH) return null;
    if (Array.isArray(v)) {
      const out = [];
      const n = Math.min(v.length, MAX_ARR);
      for (let i = 0; i < n; i++) out.push(cleanDeep(v[i], depth + 1));
      return out;
    }
    const out = {};
    for (const k of Object.keys(v)) {
      if (BANNED_KEYS.has(k) || /[\u0000-\u001f<>]/.test(k)) continue;
      out[k] = cleanDeep(v[k], depth + 1);
    }
    return out;
  }

  function clone(v) {
    return v === undefined || v === null ? null : JSON.parse(JSON.stringify(v));
  }

  function newId(len) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    let s = "";
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function nowOf(o) {
    try {
      const t = typeof o.now === "function" ? o.now() : Date.now();
      return Number.isFinite(t) ? t : Date.now();
    } catch (_) {
      return Date.now();
    }
  }

  function makeIO(o) {
    return {
      send(msg) {
        if (typeof o.send !== "function") return;
        try {
          o.send(msg);
        } catch (_) {}
      },
      change(why) {
        if (typeof o.change !== "function") return;
        try {
          o.change(why);
        } catch (err) {
          this.log("LOBBY_HANDLER_ERROR", { why, message: String((err && err.message) || err) });
        }
      },
      log(type, data) {
        if (typeof o.log !== "function") return;
        try {
          o.log(type, data);
        } catch (_) {}
      },
    };
  }

  function validReact(i) {
    return Number.isInteger(i) && i >= 0 && i < REACTIONS.length;
  }

  function circuitExists(id) {
    if (!isId(id)) return false;
    if (typeof CIRCUITS === "undefined" || !Array.isArray(CIRCUITS)) return true;
    return CIRCUITS.some((c) => c && c.id === id);
  }

  // ===== My Team =====
  function engineList() {
    return typeof MYTEAM_ENGINES !== "undefined" && Array.isArray(MYTEAM_ENGINES) ? MYTEAM_ENGINES : [];
  }

  function freeAgentCodes() {
    return typeof MYTEAM_FREE_AGENTS !== "undefined" && Array.isArray(MYTEAM_FREE_AGENTS)
      ? MYTEAM_FREE_AGENTS.map((a) => a.code)
      : [];
  }

  function sanitizeMyTeam(cfg, slotId) {
    const c = cleanDeep(cfg);
    if (!isObj(c) || !c.enabled) return null;
    const engines = engineList();
    const engineId = engines.some((e) => e.id === c.engineId)
      ? c.engineId
      : engines[0]
        ? engines[0].id
        : null;
    const codes = freeAgentCodes();
    const picked = [];
    const src = Array.isArray(c.driverCodes) ? c.driverCodes : [];
    for (const code of src) {
      if (picked.length < 2 && typeof code === "string" && codes.includes(code) && !picked.includes(code)) {
        picked.push(code);
      }
    }
    for (const code of codes) {
      if (picked.length < 2 && !picked.includes(code)) picked.push(code);
    }
    return {
      enabled: true,
      id: slotId,
      name: cleanText(c.name, 22) || "My Team GP",
      color: cleanColor(c.color, "#e10600"),
      secondaryColor: cleanColor(c.secondaryColor, "#ffffff"),
      engineId,
      driverCodes: picked,
    };
  }

  // ===== Plans =====
  function allowedStarts(wet) {
    if (wet === true) return WET;
    if (wet === false) return DRY;
    return TIRE_KEYS;
  }

  function maxLapFor(totalLaps) {
    const t = Number(totalLaps);
    return Number.isFinite(t) ? Math.max(2, Math.trunc(t) - 1) : MAX_LAP_LOOSE;
  }

  function sanitizeOnePlan(p, maxLap, wet) {
    const src = isObj(p) ? p : {};
    const startTire = allowedStarts(wet).includes(src.startTire)
      ? src.startTire
      : wet === true
        ? "I"
        : "S";
    const raw = Array.isArray(src.stops) ? src.stops.slice(0, 50) : [];
    const stops = [];
    for (const s of raw) {
      if (!isObj(s) || !TIRE_KEYS.includes(s.tire)) continue;
      if (typeof s.lap !== "number" || !Number.isFinite(s.lap)) continue;
      const lap = Math.min(maxLap, Math.max(2, Math.trunc(s.lap)));
      stops.push({ lap, tire: s.tire });
    }
    stops.sort((a, b) => a.lap - b.lap);
    const uniq = [];
    for (const s of stops) {
      if (!uniq.length || uniq[uniq.length - 1].lap !== s.lap) uniq.push(s);
    }
    return { startTire, stops: uniq.slice(0, MAX_STOPS) };
  }

  function sanitizePlansWith(plans, maxLap, wet) {
    const arr = Array.isArray(plans) ? plans : [];
    return [0, 1].map((i) => sanitizeOnePlan(arr[i], maxLap, wet));
  }

  function sanitizePlans(plans, totalLaps, startsWet) {
    return sanitizePlansWith(plans, maxLapFor(totalLaps), !!startsWet);
  }

  function defaultPlans(forecast) {
    const f = isObj(forecast) ? forecast : {};
    const wet = !!f.startsWet;
    const arr = Array.isArray(f.forecast) ? f.forecast : [];
    const start = wet ? (arr[1] >= 0.58 ? "W" : "I") : "S";
    return [0, 1].map(() => ({ startTire: start, stops: [] }));
  }

  function publicForecast(wp) {
    if (!isObj(wp)) return null;
    return {
      startsWet: !!wp.startsWet,
      startWeather: typeof wp.startWeather === "string" ? cleanDeep(wp.startWeather) : null,
      forecast: Array.isArray(wp.forecast) ? cleanDeep(wp.forecast) : [],
      errSpread: numOrNull(wp.errSpread),
      accuracyPct: numOrNull(wp.accuracyPct),
      forecastPct: numOrNull(wp.forecastPct),
      summary: typeof wp.summary === "string" ? cleanDeep(wp.summary) : null,
    };
  }

  // ===== Message sanitizing =====
  function normAck(a) {
    const x = isObj(a) ? a : {};
    const r = isObj(x.reject) && isInt(x.reject.rev) && REJECT_REASONS.includes(x.reject.reason)
      ? { rev: x.reject.rev, reason: x.reject.reason }
      : null;
    return { gsid: isId(x.gsid) ? x.gsid : null, rev: isInt(x.rev) ? x.rev : 0, reject: r };
  }

  function normRound(r) {
    if (!isObj(r)) return null;
    return { n: numOrNull(r.n), total: numOrNull(r.total), season: numOrNull(r.season) };
  }

  function normSnap(m) {
    const stage = STAGES.includes(m.stage) ? m.stage : "room";
    const wet = !!(m.forecast && m.forecast.startsWet);
    const host = isObj(m.host) ? m.host : {};
    const guest = isObj(m.guest) ? m.guest : {};
    const forecast = publicForecast(m.forecast);
    const hostWet = !!(forecast && forecast.startsWet);
    const cd = Number.isInteger(m.cd) ? Math.min(3, Math.max(0, m.cd)) : 0;
    return {
      type: "LOBBY_SNAP",
      lid: m.lid,
      ver: m.ver,
      stage,
      key: isKey(m.key) ? m.key : stage + ":0",
      mpMode: m.mpMode === "coop" ? "coop" : "rivals",
      gameMode: GAME_MODES.includes(m.gameMode) ? m.gameMode : "single",
      seasonLen: Number.isInteger(m.seasonLen) && m.seasonLen > 0 ? m.seasonLen : null,
      t34: !!m.t34,
      circuitId: isId(m.circuitId) ? m.circuitId : null,
      round: normRound(m.round),
      teamsLocked: !!m.teamsLocked,
      ep: numOrNull(m.ep),
      cd,
      host: {
        teamId: isId(host.teamId) ? host.teamId : null,
        myTeam: sanitizeMyTeam(host.myTeam, "myteam_p1"),
        ready: !!host.ready,
        editing: !!host.editing,
        plans: Array.isArray(host.plans) ? sanitizePlansWith(host.plans, MAX_LAP_LOOSE, hostWet) : null,
      },
      guest: {
        teamId: isId(guest.teamId) ? guest.teamId : null,
        myTeam: sanitizeMyTeam(guest.myTeam, "myteam_p2"),
        ready: !!guest.ready,
        editing: !!guest.editing,
        away: !!guest.away,
        plans: Array.isArray(guest.plans) ? sanitizePlansWith(guest.plans, MAX_LAP_LOOSE, hostWet) : null,
        planKey: isKey(guest.planKey) ? guest.planKey : null,
        again: numOrNull(guest.again),
      },
      forecast,
      ack: normAck(m.ack),
    };
  }

  function normGuestMsg(m) {
    return {
      type: "LOBBY_GUEST",
      gsid: m.gsid,
      rev: m.rev,
      lid: isId(m.lid) ? m.lid : null,
      teamId: isId(m.teamId) ? m.teamId : null,
      myTeam: sanitizeMyTeam(m.myTeam, "myteam_p2"),
      readyFor: isKey(m.readyFor) ? m.readyFor : null,
      editing: !!m.editing,
      plans: Array.isArray(m.plans) ? sanitizePlansWith(m.plans, MAX_LAP_LOOSE, null) : null,
      planKey: isKey(m.planKey) ? m.planKey : null,
      again: numOrNull(m.again),
    };
  }

  function sanitizeRaceStart(m) {
    m.myTeamConfig = sanitizeMyTeam(m.myTeamConfig, "myteam_p1");
    m.guestMyTeamConfig = sanitizeMyTeam(m.guestMyTeamConfig, "myteam_p2");
    for (const k of ["hostTeamId", "guestTeamId", "circuitId"]) {
      if (!isId(m[k])) delete m[k];
    }
    if (Array.isArray(m.carsInit)) {
      m.carsInit = m.carsInit
        .filter((c) => isObj(c) && isId(c.id))
        .map((c) => {
          const out = Object.assign({}, c);
          out.color = cleanColor(c.color, "#888888");
          out.secondaryColor = cleanColor(c.secondaryColor, null);
          out.tire = TIRE_KEYS.includes(c.tire) ? c.tire : "M";
          out.nextTire = TIRE_KEYS.includes(c.nextTire) ? c.nextTire : "M";
          out.teamId = isId(c.teamId) ? c.teamId : null;
          out.code = cleanText(c.code, 8);
          out.name = cleanText(c.name, 40);
          out.teamName = cleanText(c.teamName, 40);
          for (const k of ["_qCls1", "_qCls2", "_qCls3"]) {
            out[k] = ["s-purple", "s-green", "s-yellow"].includes(c[k]) ? c[k] : "s-yellow";
          }
          out.traits = Array.isArray(c.traits) ? c.traits.filter((t) => isId(t)) : [];
          out.plan = isObj(c.plan) ? sanitizeOnePlan(c.plan, MAX_LAP_LOOSE, null) : null;
          return out;
        });
    }
    return m;
  }

  function sanitizeMessage(msg) {
    if (!isObj(msg) || typeof msg.type !== "string") return null;
    const m = cleanDeep(msg);
    if (!isObj(m)) return null;
    switch (m.type) {
      case "RACE_START_SYNC":
        return sanitizeRaceStart(m);
      case "STATE_SNAP":
        if (Array.isArray(m.cars)) {
          m.cars = m.cars.map((c) => {
            if (!Array.isArray(c)) return c;
            const t = c.slice();
            if (!TIRE_KEYS.includes(t[4])) t[4] = "M";
            if (t.length > 15 && !TIRE_KEYS.includes(t[15])) t[15] = "M";
            return t;
          });
        }
        return m;
      case "REDFLAG_RESUME_SYNC":
        if (Array.isArray(m.cars)) {
          m.cars = m.cars.map((c) => (isObj(c) ? Object.assign({}, c, { tire: TIRE_KEYS.includes(c.tire) ? c.tire : "M" }) : c));
        }
        return m;
      case "LOBBY_SNAP":
        return isId(m.lid) && isInt(m.ver) ? normSnap(m) : null;
      case "LOBBY_GUEST":
        return isId(m.gsid) && isInt(m.rev) ? normGuestMsg(m) : null;
      default:
        return m;
    }
  }

  // ===== Host =====
  function createHost(o) {
    o = o || {};
    const io = makeIO(o);
    const RETIRE_MAX = 64;
    let connected = false;
    let launched = false;
    let cdAt = 0;
    let lastSendAt = -Infinity;
    let lastResendAt = -Infinity;
    let lastReactAt = -Infinity;
    let hostEditAt = -Infinity;
    let guestEditAt = -Infinity;
    let guestEditingRaw = false;
    let lastGuestAt = 0;
    const retired = [];
    const seenReact = [];

    function emptyGuest() {
      return { teamId: null, myTeam: null, ready: false, editing: false, away: false, plans: null, planKey: null, again: null };
    }

    function freshState() {
      return {
        lid: newId(12),
        ver: 0,
        stage: "room",
        key: "room:0",
        n: 0,
        mpMode: "rivals",
        gameMode: "single",
        seasonLen: null,
        t34: false,
        circuitId: null,
        round: null,
        teamsLocked: false,
        ep: null,
        cd: 0,
        host: { teamId: null, myTeam: null, ready: false, editing: false, plans: null },
        guest: emptyGuest(),
        forecast: null,
        ack: { gsid: null, rev: 0, reject: null },
      };
    }

    let S = freshState();

    function teamExists(id) {
      if (typeof o.teamExists === "function") {
        try {
          return !!o.teamExists(id);
        } catch (_) {
          return false;
        }
      }
      return typeof TEAMS !== "undefined" && Array.isArray(TEAMS) && TEAMS.some((t) => t.id === id);
    }

    function totalLaps() {
      try {
        return typeof o.totalLaps === "function" ? o.totalLaps() : NaN;
      } catch (_) {
        return NaN;
      }
    }

    function build(full) {
      const showPlans = full || S.mpMode === "coop";
      return clone({
        type: "LOBBY_SNAP",
        lid: S.lid,
        ver: S.ver,
        stage: S.stage,
        key: S.key,
        mpMode: S.mpMode,
        gameMode: S.gameMode,
        seasonLen: S.seasonLen,
        t34: S.t34,
        circuitId: S.circuitId,
        round: S.round,
        teamsLocked: S.teamsLocked,
        ep: S.ep,
        cd: S.cd,
        host: {
          teamId: S.host.teamId,
          myTeam: S.host.myTeam,
          ready: S.host.ready,
          editing: S.host.editing,
          plans: showPlans ? S.host.plans : null,
        },
        guest: Object.assign({}, S.guest, { plans: S.guest.plans }),
        forecast: S.forecast,
        ack: S.ack,
      });
    }

    function snap() {
      return build(false);
    }

    function full() {
      return build(true);
    }

    function sig() {
      const c = build(true);
      delete c.ver;
      return JSON.stringify(c);
    }

    function sendSnap() {
      if (!connected) return;
      lastSendAt = nowOf(o);
      io.send(snap());
    }

    function retire(gsid) {
      retired.push(gsid);
      if (retired.length > RETIRE_MAX) retired.shift();
    }

    function enterStage(stage) {
      S.stage = stage;
      S.n += 1;
      S.key = stage + ":" + S.n;
      S.cd = 0;
      launched = false;
      S.host.ready = false;
      S.guest.ready = false;
      S.host.editing = false;
      S.guest.editing = false;
      io.log("LOBBY_STAGE", { stage, mpMode: S.mpMode, gameMode: S.gameMode, circuitId: S.circuitId });
    }

    function enterStrategy() {
      enterStage("strategy");
      S.forecast = publicForecast(typeof o.makeForecast === "function" ? o.makeForecast() : null);
      S.host.plans = defaultPlans(S.forecast);
      S.guest.plans = defaultPlans(S.forecast);
      S.guest.planKey = S.key;
      hostEditAt = -Infinity;
      guestEditAt = -Infinity;
      guestEditingRaw = false;
    }

    function enterGrid() {
      // Grid keeps the strategy key so that "ready" stays valid.
      S.stage = "grid";
      S.cd = 3;
      cdAt = nowOf(o);
      launched = false;
      io.log("LOBBY_STAGE", { stage: "grid", mpMode: S.mpMode, gameMode: S.gameMode, circuitId: S.circuitId });
    }

    function evaluate() {
      if (S.stage === "teams" && S.host.ready && S.guest.ready) enterStrategy();
      const both = S.host.ready && S.guest.ready;
      if (S.stage === "strategy" && both && connected) enterGrid();
      if (S.stage === "grid" && !launched && !(both && connected)) {
        S.stage = "strategy";
        S.cd = 0;
        io.log("LOBBY_STAGE", { stage: "strategy", mpMode: S.mpMode, gameMode: S.gameMode, circuitId: S.circuitId });
      }
    }

    function commit(why) {
      evaluate();
      S.ver += 1;
      sendSnap();
      io.change(why);
    }

    function canEditRoom() {
      return S.stage === "room" || S.stage === "circuit";
    }

    function clearTeams() {
      S.host.teamId = null;
      S.host.ready = false;
      S.guest.teamId = null;
      S.guest.ready = false;
    }

    function setMpMode(m) {
      if (!canEditRoom()) return false;
      S.mpMode = m === "coop" ? "coop" : "rivals";
      clearTeams();
      commit("mpMode");
      return true;
    }

    function setFormat(p) {
      if (!canEditRoom() || !isObj(p)) return false;
      if (GAME_MODES.includes(p.gameMode)) S.gameMode = p.gameMode;
      if (Number.isInteger(p.seasonLen) && p.seasonLen >= 1 && p.seasonLen <= 50) S.seasonLen = p.seasonLen;
      if (typeof p.t34 === "boolean") S.t34 = p.t34;
      if (p.circuitId === null || (p.circuitId !== undefined && circuitExists(p.circuitId))) S.circuitId = p.circuitId;
      commit("format");
      return true;
    }

    function setCircuit(id) {
      if (S.stage !== "circuit" || !circuitExists(id)) return false;
      S.circuitId = id;
      commit("circuit");
      return true;
    }

    function confirmCircuit() {
      if (S.stage !== "circuit" || !connected) return false;
      enterStage("teams");
      commit("confirmCircuit");
      return true;
    }

    function back() {
      if (S.teamsLocked) return false;
      if (S.stage === "teams") enterStage("circuit");
      else if (S.stage === "strategy" || S.stage === "grid") enterStage("teams");
      else return false;
      commit("back");
      return true;
    }

    function pickTeam(id, myTeam) {
      if (S.stage !== "teams" || S.teamsLocked || S.host.ready) return false;
      let next = null;
      let cfg = null;
      if (id === null || id === undefined) {
        next = null;
      } else if (id === "myteam_p1") {
        cfg = sanitizeMyTeam(myTeam, "myteam_p1");
        if (!cfg) return false;
        next = id;
      } else if (isId(id) && teamExists(id)) {
        next = id;
      } else {
        return false;
      }
      if (S.mpMode === "rivals" && next !== null && next === S.guest.teamId) return false;
      S.host.teamId = next;
      if (cfg) S.host.myTeam = cfg;
      io.log("LOBBY_TEAM", { who: "host", teamId: next });
      commit("hostTeam");
      return true;
    }

    function setMyTeam(cfg) {
      const editableStage = canEditRoom() || S.stage === "teams";
      if (!editableStage || S.teamsLocked || S.host.ready) return false;
      S.host.myTeam = sanitizeMyTeam(cfg, "myteam_p1");
      if (!S.host.myTeam && S.host.teamId === "myteam_p1") S.host.teamId = null;
      commit("hostMyTeam");
      return true;
    }

    function setReady(b) {
      const can = (S.stage === "teams" && !!S.host.teamId) || S.stage === "strategy" || S.stage === "grid";
      if (!can) return false;
      const want = !!b;
      if (S.host.ready === want) return true;
      S.host.ready = want;
      io.log("LOBBY_READY", { who: "host", ready: want, stage: S.stage });
      if (want && S.stage === "strategy") io.log("LOBBY_PLANS", { who: "host", plans: clone(S.host.plans) });
      commit("hostReady");
      return true;
    }

    function setPlans(plans) {
      if (S.stage !== "strategy" || S.host.ready) return false;
      S.host.plans = sanitizePlans(plans, totalLaps(), !!(S.forecast && S.forecast.startsWet));
      S.host.editing = true;
      hostEditAt = nowOf(o);
      commit("hostPlans");
      return true;
    }

    function react(i) {
      if (!validReact(i)) return false;
      if (connected) io.send({ type: "LOBBY_REACT", id: newId(10), i });
      io.log("LOBBY_REACTION", { from: "host", i });
      return connected;
    }

    function raceStarted(ep) {
      if (S.stage !== "grid") return false;
      enterStage("race");
      S.ep = numOrNull(ep);
      commit("raceStarted");
      return true;
    }

    function raceFinished() {
      if (S.stage !== "race") return false;
      enterStage("results");
      commit("raceFinished");
      return true;
    }

    function returnTo(stage, opt) {
      const target = stage === "strategy" && S.mpMode === "rivals" && !S.guest.teamId ? "teams" : stage;
      if (!["strategy", "circuit", "teams"].includes(target)) return false;
      const p = isObj(opt) ? opt : {};
      if (typeof p.teamsLocked === "boolean") S.teamsLocked = p.teamsLocked;
      if (p.round !== undefined) S.round = normRound(p.round);
      if (p.circuitId === null || (p.circuitId !== undefined && circuitExists(p.circuitId))) S.circuitId = p.circuitId;
      if (GAME_MODES.includes(p.gameMode)) S.gameMode = p.gameMode;
      if (Number.isInteger(p.seasonLen) && p.seasonLen >= 1 && p.seasonLen <= 50) S.seasonLen = p.seasonLen;
      if (p.hostTeamId !== undefined) S.host.teamId = isId(p.hostTeamId) ? p.hostTeamId : null;
      if (target === "strategy") {
        enterStrategy();
      } else {
        enterStage(target);
        if (target === "teams" && S.teamsLocked && S.host.teamId) S.host.ready = true;
      }
      commit("returnTo");
      return true;
    }

    function guestLeft() {
      if (S.ack.gsid) retire(S.ack.gsid);
      S.ack = { gsid: null, rev: S.ack.rev, reject: null };
      const midRace = S.stage === "race" || S.stage === "results";
      S.guest = Object.assign(emptyGuest(), { away: true }, midRace ? { teamId: S.guest.teamId, myTeam: S.guest.myTeam } : null);
      guestEditingRaw = false;
      connected = false;
      if (S.stage === "race" || S.stage === "results") {
        // keep stage
      } else if (S.teamsLocked) {
        if (S.stage === "strategy" || S.stage === "grid") enterStage("teams");
      } else if (S.stage !== "room") {
        enterStage("room");
      }
      io.log("LOBBY_GUEST_LEFT", {});
      commit("guestLeft");
    }

    function onGuest(m) {
      if (retired.includes(m.gsid)) return;
      if (S.lid && m.lid && m.lid !== S.lid) return;
      const now = nowOf(o);
      // The seated guest sends a heartbeat: while it is heard, nobody else gets the seat
      if (S.ack.gsid && m.gsid !== S.ack.gsid && connected && now - lastGuestAt < 7000) {
        io.send({ type: "LOBBY_FULL", gsid: m.gsid });
        return;
      }
      lastGuestAt = now;
      if (m.gsid !== S.ack.gsid) {
        if (S.ack.gsid) retire(S.ack.gsid);
        guestEditingRaw = false;
      } else {
        if (m.rev < S.ack.rev) return;
        if (m.rev === S.ack.rev) {
          if (connected && now - lastResendAt >= 300) {
            lastResendAt = now;
            sendSnap();
          }
          return;
        }
      }

      // Team: only in teams, rivals, while the guest is not ready and the team is not locked.
      let reject = null;
      const prevTeam = S.guest.teamId;
      if (S.stage === "circuit" && S.mpMode === "rivals") S.guest.myTeam = m.myTeam;
      const editable = S.stage === "teams" && S.mpMode === "rivals" && !S.guest.ready && !(S.teamsLocked && S.guest.teamId);
      if (editable) {
        const want = m.teamId;
        if (want && want === S.host.teamId) reject = "team_taken";
        else if (want && want !== "myteam_p2" && !teamExists(want)) reject = "bad_team";
        if (reject) {
          io.log("LOBBY_TEAM_REJECTED", { teamId: want, reason: reject });
        } else {
          S.guest.myTeam = m.myTeam;
          S.guest.teamId = want === "myteam_p2" && !m.myTeam ? null : want;
        }
      }

      // Plans first, so that readiness is evaluated with them.
      const prevPlans = S.guest.plans;
      if ((S.stage === "strategy" || S.stage === "grid") && m.planKey === S.key && m.plans && !S.guest.ready) {
        S.guest.plans = sanitizePlans(m.plans, totalLaps(), !!(S.forecast && S.forecast.startsWet));
        S.guest.planKey = S.key;
        if (JSON.stringify(prevPlans) !== JSON.stringify(S.guest.plans)) guestEditAt = now;
      }

      if (m.editing && !guestEditingRaw) guestEditAt = now;
      guestEditingRaw = m.editing;
      S.guest.editing = guestEditingRaw && now - guestEditAt <= 4000;

      const wasReady = S.guest.ready;
      const stageOk = S.stage === "teams" || S.stage === "strategy" || S.stage === "grid";
      const readyNow =
        stageOk && m.readyFor === S.key && !reject && (S.mpMode === "rivals" ? !!S.guest.teamId : true);
      S.guest.ready = readyNow;
      if (readyNow !== wasReady) {
        io.log("LOBBY_READY", { who: "guest", ready: readyNow, stage: S.stage });
        if (readyNow && S.stage === "strategy") io.log("LOBBY_PLANS", { who: "guest", plans: clone(S.guest.plans) });
      }

      S.guest.again = m.again;
      if (S.guest.teamId !== prevTeam) io.log("LOBBY_TEAM", { who: "guest", teamId: S.guest.teamId });
      S.ack = { gsid: m.gsid, rev: m.rev, reject: reject ? { rev: m.rev, reason: reject } : null };
      commit("guest");
    }

    function onReact(m) {
      if (!isId(m.id) || !validReact(m.i)) return;
      if (seenReact.includes(m.id)) return;
      const now = nowOf(o);
      if (now - lastReactAt < 400) return;
      seenReact.push(m.id);
      if (seenReact.length > 200) seenReact.shift();
      lastReactAt = now;
      io.log("LOBBY_REACTION", { from: "guest", i: m.i });
      io.change("react:" + m.i);
    }

    function receive(raw) {
      const m = sanitizeMessage(raw);
      if (!m) return;
      if (m.type === "LOBBY_GUEST") onGuest(m);
      else if (m.type === "LOBBY_REQ") {
        if (connected) sendSnap();
      } else if (m.type === "LOBBY_REACT") onReact(m);
      else if (m.type === "LOBBY_LEAVE") {
        if (!m.gsid || !S.ack.gsid || m.gsid === S.ack.gsid) guestLeft();
      }
    }

    // The link is still "connected" but nothing arrives: stop the countdown.
    function guestSilent() {
      if (S.stage !== "grid" || launched || !S.guest.ready) return false;
      S.guest.ready = false;
      commit("guestSilent");
      return true;
    }

    function setConnected(b) {
      if (b) {
        if (connected) {
          sendSnap();
          return;
        }
        const wasAway = S.guest.away;
        connected = true;
        S.guest.away = false;
        if (wasAway) io.log("LOBBY_GUEST_BACK", {});
        if (S.stage === "room") enterStage("circuit");
        commit("connected");
        return;
      }
      if (!connected) return;
      connected = false;
      S.guest.away = true;
      S.guest.ready = false;
      io.log("LOBBY_GUEST_AWAY", {});
      commit("away");
    }

    function tick() {
      const now = nowOf(o);
      const before = sig();
      if (S.host.editing && now - hostEditAt > 4000) S.host.editing = false;
      if (S.guest.editing && now - guestEditAt > 4000) S.guest.editing = false;
      if (S.stage === "grid" && !launched) {
        while (S.cd > 0 && now - cdAt >= 1000) {
          S.cd -= 1;
          cdAt += 1000;
        }
      }
      evaluate();
      if (sig() !== before) commit("tick");
      else if (connected && now - lastSendAt >= 2000) sendSnap();
      if (S.stage === "grid" && S.cd === 0 && !launched && connected) {
        launched = true;
        if (typeof o.launch === "function") {
          try {
            o.launch();
          } catch (err) {
            io.log("LOBBY_LAUNCH_FAILED", { message: String((err && err.message) || err) });
            enterStrategy();
            commit("launchFailed");
          }
        }
      }
    }

    function close() {
      if (connected) io.send({ type: "LOBBY_CLOSE" });
      return true;
    }

    function restoreFrom(raw) {
      const m = sanitizeMessage(Object.assign({}, cleanDeep(raw) || {}, { type: "LOBBY_SNAP" }));
      if (!m || !isObj(raw)) return false;
      const n = parseInt(String(m.key).split(":")[1], 10);
      let stage = m.stage;
      if (stage === "grid") stage = "strategy";
      if (stage === "race") stage = "results";
      S = {
        lid: m.lid,
        ver: m.ver + 1000,
        stage,
        key: stage === m.stage ? m.key : stage + ":" + (Number.isFinite(n) ? n : 0),
        n: Number.isFinite(n) ? n : 0,
        mpMode: m.mpMode,
        gameMode: m.gameMode,
        seasonLen: m.seasonLen,
        t34: m.t34,
        circuitId: m.circuitId,
        round: m.round,
        teamsLocked: m.teamsLocked,
        ep: m.ep,
        cd: 0,
        host: { teamId: m.host.teamId, myTeam: m.host.myTeam, ready: false, editing: false, plans: m.host.plans },
        guest: Object.assign(emptyGuest(), {
          teamId: m.guest.teamId,
          myTeam: m.guest.myTeam,
          away: true,
          plans: m.guest.plans,
          planKey: m.guest.planKey,
          again: m.guest.again,
        }),
        forecast: m.forecast,
        ack: m.ack,
      };
      launched = false;
      connected = false;
      io.change("restored");
      return true;
    }

    if (o.restore) restoreFrom(o.restore);

    return {
      snap,
      full,
      serialize: full,
      setConnected,
      receive,
      tick,
      setMpMode,
      setFormat,
      setCircuit,
      confirmCircuit,
      back,
      pickTeam,
      setMyTeam,
      setReady,
      setPlans,
      react,
      raceStarted,
      raceFinished,
      returnTo,
      guestLeft,
      guestSilent,
      close,
    };
  }

  // ===== Guest =====
  function createGuest(o) {
    o = o || {};
    const io = makeIO(o);
    const gsid = newId(12);
    const own = {
      teamId: null,
      myTeam: null,
      plans: null,
      planKey: null,
      readyFor: null,
      editing: false,
      again: null,
      favTeamId: null,
    };
    let rev = 0;
    let fullSince = 0;
    let localEdits = 0;
    let snapState = null;
    let connected = false;
    let left = false;
    let connectedAt = -Infinity;
    let lastSnapAt = -Infinity;
    let lastGuestSendAt = -Infinity;
    let lastReqAt = -Infinity;
    let lastReactAt = -Infinity;
    let editAt = -Infinity;
    let rejectSeenRev = -1;
    const seenReact = [];

    function acked() {
      return !!(snapState && snapState.ack.gsid === gsid && snapState.ack.rev >= rev);
    }

    function guestMsg() {
      return {
        type: "LOBBY_GUEST",
        gsid,
        rev,
        lid: snapState ? snapState.lid : null,
        teamId: own.teamId,
        myTeam: clone(own.myTeam),
        readyFor: own.readyFor,
        editing: own.editing,
        plans: clone(own.plans),
        planKey: own.planKey,
        again: own.again,
      };
    }

    // Guest state is only sent once a snapshot exists, so a reloaded page cannot
    // overwrite the host's record of its team before it has recovered it.
    function sendGuest() {
      if (!connected || left || !snapState) return;
      lastGuestSendAt = nowOf(o);
      io.send(guestMsg());
    }

    function mutate() {
      rev += 1;
      sendGuest();
      io.change("own"); // repaint now: waiting for the snapshot would make quick edits overwrite each other
    }

    function canEditTeam() {
      return (
        !!snapState &&
        !left &&
        snapState.stage === "teams" &&
        !(snapState.teamsLocked && snapState.guest.teamId) &&
        snapState.mpMode === "rivals" &&
        own.readyFor !== snapState.key
      );
    }

    function onSnap(m) {
      if (snapState && snapState.lid === m.lid && m.ver <= snapState.ver) return;
      const t = nowOf(o);
      const newRoom = !!snapState && snapState.lid !== m.lid;
      if (newRoom) {
        own.teamId = null;
        own.readyFor = null;
        own.again = null;
        rev += 1;
      }
      if (localEdits === 0) {
        own.teamId = m.guest.teamId;
        own.myTeam = clone(m.guest.myTeam);
        own.plans = clone(m.guest.plans);
        own.planKey = m.guest.planKey;
      }
      if (own.readyFor !== m.key) own.readyFor = null;
      if (m.stage === "strategy" && own.planKey !== m.key) {
        own.plans = m.guest.planKey === m.key && m.guest.plans ? clone(m.guest.plans) : defaultPlans(m.forecast);
        own.planKey = m.key;
      }

      snapState = m;
      lastSnapAt = t;

      const a = m.ack;
      if (a.gsid === gsid && a.reject && a.reject.rev === rev && rejectSeenRev !== rev) {
        rejectSeenRev = rev;
        own.teamId = m.guest.teamId;
        own.readyFor = null;
        io.change("reject:" + a.reject.reason);
      }
      const teamsOrLater = STAGES.indexOf(m.stage) >= STAGES.indexOf("teams");
      if (a.gsid === gsid && a.rev >= rev && teamsOrLater && own.teamId !== m.guest.teamId) {
        own.teamId = m.guest.teamId;
      }
      // The host dropped our "ready" (link hiccup) while we still want it: ask again.
      if (a.gsid === gsid && a.rev === rev && own.readyFor === m.key && !m.guest.ready && ["teams", "strategy", "grid"].includes(m.stage)) {
        rev += 1;
      }
      if (connected && !acked() && t - lastGuestSendAt >= 300) sendGuest();
      io.change("snap");
    }

    function onReact(m) {
      if (!isId(m.id) || !validReact(m.i)) return;
      if (seenReact.includes(m.id)) return;
      const t = nowOf(o);
      if (t - lastReactAt < 400) return;
      seenReact.push(m.id);
      if (seenReact.length > 200) seenReact.shift();
      lastReactAt = t;
      io.change("react:" + m.i);
    }

    function receive(raw) {
      const m = sanitizeMessage(raw);
      if (!m || left) return;
      if (m.type === "LOBBY_SNAP") onSnap(m);
      else if (m.type === "LOBBY_CLOSE") io.change("closed");
      else if (m.type === "LOBBY_FULL" && m.gsid === gsid) {
        // A reload of the real guest is let in after a few seconds, so only give up later
        fullSince = fullSince || nowOf(o);
        if (nowOf(o) - fullSince > 12000) io.change("full");
      }
      else if (m.type === "LOBBY_REACT") onReact(m);
    }

    function setConnected(b) {
      if (left) return;
      if (b) {
        if (connected) return;
        connected = true;
        connectedAt = nowOf(o);
        rev += 1;
        sendGuest();
        lastReqAt = connectedAt;
        io.send({ type: "LOBBY_REQ" });
        return;
      }
      connected = false;
    }

    function tick() {
      if (!connected || left) return;
      const t = nowOf(o);
      if (own.editing && t - editAt > 4000) {
        own.editing = false;
        mutate();
      }
      if (snapState && t - lastGuestSendAt >= (acked() ? 2500 : 1200)) sendGuest();
      const ref = Math.max(lastSnapAt, connectedAt);
      if (t - ref >= 5000 && t - lastReqAt >= 2000) {
        lastReqAt = t;
        io.send({ type: "LOBBY_REQ" });
      }
    }

    function pickTeam(id) {
      if (!canEditTeam()) return false;
      if (id !== null && !isId(id)) return false;
      own.teamId = id;
      localEdits += 1;
      mutate();
      return true;
    }

    function setMyTeam(cfg) {
      const early = !!snapState && !left && snapState.stage === "circuit" && snapState.mpMode === "rivals";
      if (!early && !canEditTeam()) return false;
      own.myTeam = sanitizeMyTeam(cfg, "myteam_p2");
      if (!own.myTeam && own.teamId === "myteam_p2") own.teamId = null;
      localEdits += 1;
      mutate();
      return true;
    }

    function setFav(id) {
      own.favTeamId = isId(id) ? id : null;
    }

    function setReady(b) {
      if (!snapState || left) return false;
      const st = snapState.stage;
      const ok =
        (st === "teams" && (snapState.mpMode === "coop" || !!own.teamId)) || st === "strategy" || st === "grid";
      if (!ok) return false;
      own.readyFor = b ? snapState.key : null;
      localEdits += 1;
      mutate();
      return true;
    }

    function setPlans(plans) {
      if (!snapState || left || snapState.stage !== "strategy" || own.readyFor === snapState.key) return false;
      own.plans = sanitizePlansWith(plans, MAX_LAP_LOOSE, !!(snapState.forecast && snapState.forecast.startsWet));
      own.planKey = snapState.key;
      own.editing = true;
      editAt = nowOf(o);
      localEdits += 1;
      mutate();
      return true;
    }

    function setAgain(ep) {
      if (!snapState || left) return false;
      own.again = numOrNull(ep);
      localEdits += 1;
      mutate();
      return true;
    }

    function react(i) {
      if (!validReact(i) || !connected || left) return false;
      io.send({ type: "LOBBY_REACT", id: newId(10), i });
      return true;
    }

    function leave() {
      if (connected && !left) io.send({ type: "LOBBY_LEAVE", gsid });
      left = true;
      connected = false;
      snapState = null;
      return true;
    }

    function snap() {
      return clone(snapState);
    }

    function ownView() {
      return {
        teamId: own.teamId,
        myTeam: clone(own.myTeam),
        plans: clone(own.plans),
        planKey: own.planKey,
        readyFor: own.readyFor,
        editing: own.editing,
        again: own.again,
        favTeamId: own.favTeamId,
        pending: !acked(),
      };
    }

    return {
      snap,
      own: ownView,
      receive,
      tick,
      setConnected,
      pickTeam,
      setMyTeam,
      setFav,
      setReady,
      setPlans,
      setAgain,
      react,
      leave,
    };
  }

  const API = {
    REACTIONS,
    escapeHtml,
    cleanText,
    cleanDeep,
    isId,
    cleanColor,
    sanitizeMyTeam,
    sanitizePlans,
    defaultPlans,
    publicForecast,
    sanitizeMessage,
    createHost,
    createGuest,
  };

  if (typeof window !== "undefined") window.FMLobbyCore = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
