// Lobby 2J core: host and guest state machines plus message sanitizing. Pure logic, no DOM.
// Host is authoritative. Guest sends its whole desired state until the host acks it.

(() => {
  "use strict";

  const REACTIONS = Object.freeze(["👍", "🔥", "🌧️"]);
  const STAGES = ["room", "circuit", "teams", "strategy", "grid", "race", "results"];
  const TIRE_KEYS = ["S", "M", "H", "I", "W"];
  const DRY = ["S", "M", "H"];
  const WET = ["I", "W"];
  const MAX_STOPS = 4;
  const MAX_TEXT = 600;
  const MAX_ARR = 400;
  const MAX_DEPTH = 8;
  const MAX_LAP_LOOSE = 200;
  const BANNED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const GAME_MODES = ["single", "career"];
  const PV = 6; // protocol version: snapshots and guest messages with another pv are ignored
  const REJECT_REASONS = ["team_taken", "bad_team"];
  const PHASES = ["LIGHTS", "QUALY", "RACING", "RED_FLAG", "FINISHED", "ABANDONED"];
  const PIT_STATES = ["TRACK", "PIT_IN", "PIT_BOX", "PIT_OUT", "PIT", "BOX"];
  const PACE_MODES = ["save", "normal", "push"];
  const ERS_MODES = ["harvest", "neutral", "attack"];
  const MP_MODES = ["rivals", "coop"];
  const RADIO_TYPES = ["", "warn", "fl", "pit", "rain"];
  const MAX_CARS = 30;
  const MAX_WEATHER = 200;
  const NET_LIMITS = Object.freeze({ depth: MAX_DEPTH, arr: MAX_ARR, text: MAX_TEXT });
  const SAVED_LIMITS = Object.freeze({ depth: 14, arr: 5000, text: 2000 });

  // rules.js (FMRules): resolved on every call, so load order does not matter.
  const rules = () => (typeof window !== "undefined" && window.FMRules) || (typeof FMRules !== "undefined" ? FMRules : null) || (typeof require === "function" ? require("./rules.js") : null);

  // Calls FMRules[name](arg); falls back when rules.js is not loaded.
  function rulesCall(name, arg, fallback) {
    const R = rules();
    return R && typeof R[name] === "function" ? R[name](arg) : fallback;
  }

  // race.js (FMRace): same lookup as rules(), null when it is not loaded.
  const race = () => (typeof window !== "undefined" && window.FMRace) || (typeof FMRace !== "undefined" ? FMRace : null) || (typeof require === "function" ? require("./race.js") : null);

  // caos.js (FMCaos): same lookup as race(), null when it is not loaded.
  const caos = () => (typeof window !== "undefined" && window.FMCaos) || (typeof FMCaos !== "undefined" ? FMCaos : null) || (typeof require === "function" ? require("./caos.js") : null);
  function sanitizeChaosNet(c) {
    const C = caos();
    return C && typeof C.sanitizeNet === "function" ? C.sanitizeNet(c) : null;
  }

  function sanitizeDecisionField(d) {
    const R = race();
    return R && typeof R.sanitizeDecision === "function" ? R.sanitizeDecision(d) : null;
  }

  // Power-unit live state via race.js; null when invalid or race.js is missing.
  function sanitizePuField(p) {
    const R = race();
    return R && typeof R.sanitizePuLive === "function" ? R.sanitizePuLive(p) : null;
  }

  function defaultCfg() {
    return { preset: "casual", mgmt: false, shady: false, extras: {}, len: 12 };
  }

  // Room config (preset, layers, extras, season length), always sanitized by FMRules.
  function cfgOf(x) {
    return rulesCall("sanitizeConfig", isObj(x) ? x : {}, defaultCfg());
  }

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

  // Finite number clamped to [min, max], else def.
  function num(v, min, max, def) {
    return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  }

  // Same as num, truncated to an integer.
  function int(v, min, max, def) {
    const n = num(v, min, max, null);
    return n === null ? def : Math.trunc(n);
  }

  function oneOf(v, list, def) {
    return list.includes(v) ? v : def;
  }

  // Set o[k] to v, or delete the key when v is undefined.
  function put(o, k, v) {
    if (v === undefined) delete o[k];
    else o[k] = v;
    return o;
  }

  function boolOr(v) {
    return typeof v === "boolean" ? v : undefined;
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
  function cleanTree(v, depth, lim) {
    if (v === null || v === undefined) return null;
    const t = typeof v;
    if (t === "string") return stripCtl(v).slice(0, lim.text);
    if (t === "number") return Number.isFinite(v) ? v : null;
    if (t === "boolean") return v;
    if (t !== "object" || depth >= lim.depth) return null;
    if (Array.isArray(v)) {
      const out = [];
      const n = Math.min(v.length, lim.arr);
      for (let i = 0; i < n; i++) out.push(cleanTree(v[i], depth + 1, lim));
      return out;
    }
    const out = {};
    for (const k of Object.keys(v)) {
      if (BANNED_KEYS.has(k) || /[\u0000-\u001f<>]/.test(k)) continue;
      out[k] = cleanTree(v[k], depth + 1, lim);
    }
    return out;
  }

  function cleanDeep(v, depth = 0) {
    return cleanTree(v, depth, NET_LIMITS);
  }

  // Deep copy for data read back from localStorage / sessionStorage.
  function cleanSaved(v) {
    return cleanTree(v, 0, SAVED_LIMITS);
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

  // Saved My Team config: always sanitized as a slot, keeps the saved enabled flag.
  function sanitizeSavedMyTeam(cfg) {
    if (!isObj(cfg)) return null;
    const out = sanitizeMyTeam(Object.assign({}, cleanSaved(cfg), { enabled: true }), "myteam_p1");
    if (!out) return null;
    out.enabled = !!cfg.enabled;
    return out;
  }

  // ===== Saved career (championship / binotto) =====
  function cleanPoints(src) {
    const out = {};
    for (const k of Object.keys(src)) {
      if (isId(k)) out[k] = typeof src[k] === "number" && Number.isFinite(src[k]) ? src[k] : 0;
    }
    return out;
  }

  function pair(a, lo, hi, def) {
    return Array.isArray(a) && a.length === 2 ? [num(a[0], lo, hi, def), num(a[1], lo, hi, def)] : [def, def];
  }

  // Returns a cleaned copy of a saved career, or null when it is not usable.
  function sanitizeCareer(c, kind) {
    const out = cleanSaved(c);
    if (!isObj(out) || !isInt(out.roundIdx) || !isObj(out.driverPts) || !isObj(out.teamPts)) return null;
    out.driverPts = cleanPoints(out.driverPts);
    out.teamPts = cleanPoints(out.teamPts);
    if (kind === "championship") return out;
    if (kind !== "binotto") return null;

    const cal = Array.isArray(out.calendarIds) ? out.calendarIds.filter((id) => circuitExists(id)) : [];
    if (!cal.length || out.roundIdx >= cal.length) return null;
    out.calendarIds = cal;

    if (!isObj(out.teamsDev)) return null;
    const dev = {};
    for (const k of Object.keys(out.teamsDev)) {
      const e = out.teamsDev[k];
      if (!isId(k) || !isObj(e)) continue;
      const d = Object.assign({}, e);
      for (const s of ["carPerf", "reliability", "pitSkill", "strategyIQ"]) {
        if (s in d) d[s] = num(d[s], 0, 150, 0);
      }
      if ("greyPartId" in d) d.greyPartId = isId(d.greyPartId) ? d.greyPartId : null;
      dev[k] = d;
    }
    out.teamsDev = dev;

    // Defaults instead of rejecting: saves from older versions may lack these
    out.season = int(out.season, 1, 1000, 1);
    out.seasonLen = int(out.seasonLen, 1, 50, cal.length);
    out.budgetM = num(out.budgetM, -1e4, 1e5, 0);
    out.t34Ammo = int(out.t34Ammo, 0, 99, 0);

    out.morale = pair(out.morale, 0, 100, 82);
    out.carBonus = pair(out.carBonus, -150, 150, 0);
    out.greyParts = Array.isArray(out.greyParts) ? out.greyParts.filter((id) => isId(id)).slice(0, 2) : [];

    const rules = {};
    if (!isObj(out.activeRules)) out.activeRules = {};
    for (const k of Object.keys(out.activeRules)) {
      if (typeof out.activeRules[k] === "boolean") rules[k] = out.activeRules[k];
    }
    out.activeRules = rules;
    out.selectedSponsorId = isId(out.selectedSponsorId) ? out.selectedSponsorId : null;
    return out;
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
      pv: int(m.pv, 0, 1e9, 0),
      stage,
      key: isKey(m.key) ? m.key : stage + ":0",
      mpMode: m.mpMode === "coop" ? "coop" : "rivals",
      gameMode: GAME_MODES.includes(m.gameMode) ? m.gameMode : "single",
      cfg: cfgOf(m.cfg),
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
      pv: int(m.pv, 0, 1e9, 0),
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

  // Plain text from the network: cleanDeep already stripped control chars and angle brackets.
  function plain(v, max) {
    return typeof v === "string" ? v.slice(0, max) : "";
  }

  function flag01(v) {
    return v === 1 || v === true ? 1 : 0;
  }

  // null stays null (the engine sends null for "no team"), invalid ids are dropped.
  function idOrNull(v) {
    return v === null ? null : isId(v) ? v : undefined;
  }

  function sanitizeFastestLap(fl) {
    if (!isObj(fl)) return null;
    const code = cleanText(fl.code, 8);
    const time = num(fl.time, 0, 3600, null);
    return code && time !== null ? { code, time } : null;
  }

  // One car tuple from STATE_SNAP, normalised positionally (see sendStateSnap).
  function sanitizeSnapCar(t) {
    if (!Array.isArray(t) || !isId(t[0])) return null;
    const progress = num(t[1], -5, 500, null);
    if (progress === null) return null;
    return [
      t[0],
      progress,
      num(t[2], -200, 200, 0),
      int(t[3], 0, 200, 1),
      oneOf(t[4], TIRE_KEYS, "M"),
      num(t[5], 0, 100, 0),
      num(t[6], 0, 100, 0),
      oneOf(t[7], PIT_STATES, "TRACK"),
      num(t[8], 0, 600, 0),
      int(t[9], 0, 99, 0),
      flag01(t[10]),
      flag01(t[11]),
      cleanText(t[12], 60),
      oneOf(t[13], PACE_MODES, "normal"),
      oneOf(t[14], ERS_MODES, "neutral"),
      oneOf(t[15], TIRE_KEYS, "M"),
      flag01(t[16]),
      flag01(t[17]),
      num(t[18], 0, 600, 0),
      num(t[19], 0, 10, 0),
      num(t[20], 0, 100, 35), // tireHeat
      // Extra fields only when the sender includes them (keeps 21-item tuples unchanged).
      ...(t.length > 21
        ? [
            num(t[21], 0, 5, 0), // defendLeft
            num(t[22], 0, 10, 0), // defendCd
            int(t[23], 0, 3, 0), // 0 none, 1 easing, 2 limp, 3 slipping
            num(t[24], 0, 3600, 0), // fiaTimePenalty
            int(t[25], -1, 1, 0), // ersFlow
            int(t[26], 0, 63, 0), // chaos trick bits: 1 smoke, 2 armor, 4 magnet, 8 sabotage, 16 radio cooldown, 32 slick
          ]
        : []),
    ];
  }

  function sanitizeStateSnap(m) {
    put(m, "ep", int(m.ep, 1, 1e15, undefined));
    put(m, "n", int(m.n, 0, 1e15, undefined));
    put(m, "raceTime", num(m.raceTime, 0, 36000, undefined));
    put(m, "phase", oneOf(m.phase, PHASES, undefined));
    put(m, "lightsStep", int(m.lightsStep, 0, 5, undefined));
    put(m, "speedMult", num(m.speedMult, 0, 8, undefined));
    put(m, "weather", num(m.weather, 0, 1, undefined));
    put(m, "trackRubber", num(m.trackRubber, 0, 100, undefined));
    put(m, "scTimer", num(m.scTimer, 0, 3600, undefined));
    put(m, "guestT34Ammo", int(m.guestT34Ammo, 0, 99, undefined));
    if (m.gdec !== undefined) m.gdec = sanitizeDecisionField(m.gdec);
    if (m.ch !== undefined) m.ch = sanitizeChaosNet(m.ch);
    if (m.pu !== undefined) m.pu = (Array.isArray(m.pu) ? m.pu : [])
      .filter((p) => Array.isArray(p) && isId(p[0]))
      .slice(0, 4)
      .map((p) => [p[0], oneOf(p[1], ["save", "std", "max"], "std"), p[2] === 1 ? 1 : 0, ...[0, 1, 2, 3, 4, 5].map((i) => num(p[3 + i], 0, 100, 0))]);
    if (m.rq !== undefined) m.rq = (Array.isArray(m.rq) ? m.rq : []).filter(isId).slice(0, 4);
    put(m, "gOil", int(m.gOil, 0, 1, undefined));
    put(m, "oilN", int(m.oilN, 0, 14, undefined));
    if (m.oilP !== undefined) m.oilP = (Array.isArray(m.oilP) ? m.oilP : [])
      .filter((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === "number" && typeof p[1] === "number" &&
        isFinite(p[0]) && isFinite(p[1]) && p[0] >= 0 && p[0] <= 1 && p[1] >= -12 && p[1] <= 12)
      .slice(0, 14)
      .map((p) => [p[0], p[1]]);
    put(m, "tail", boolOr(m.tail));
    put(m, "hadRain", boolOr(m.hadRain));
    if (m.used !== undefined) m.used = (Array.isArray(m.used) ? m.used : [])
      .filter((u) => Array.isArray(u) && isId(u[0]) && Array.isArray(u[1]))
      .slice(0, 4)
      .map((u) => [u[0], u[1].filter((t) => ["S", "M", "H", "I", "W"].includes(t)).slice(0, 5)]);
    for (const k of ["paused", "safetyCar", "vsc", "redFlag"]) put(m, k, boolOr(m[k]));
    put(m, "fastestLap", sanitizeFastestLap(m.fastestLap));
    if (Array.isArray(m.cars)) m.cars = m.cars.map((t) => sanitizeSnapCar(t)).filter(Boolean).slice(0, MAX_CARS);
    else put(m, "cars", undefined);
    return m;
  }

  function sanitizeInitCar(c) {
    const out = Object.assign({}, c);
    out.color = cleanColor(c.color, "#888888");
    out.secondaryColor = cleanColor(c.secondaryColor, null);
    out.tire = oneOf(c.tire, TIRE_KEYS, "M");
    out.nextTire = oneOf(c.nextTire, TIRE_KEYS, "M");
    out.teamId = isId(c.teamId) ? c.teamId : null;
    out.code = cleanText(c.code, 8);
    out.name = cleanText(c.name, 40);
    out.teamName = cleanText(c.teamName, 40);
    for (const k of ["carPerf", "reliability", "pitSkill", "strategyIQ", "riskAppetite"]) out[k] = num(c[k], 0, 150, 0);
    for (const k of ["paceStat", "racecraft", "tireMgmt", "ego", "experience", "morale"]) out[k] = num(c[k], 0, 150, 50);
    out.driverIdx = int(c.driverIdx, 0, 1, 0);
    out.num = int(c.num, 0, 999, 0);
    out.gridPos = int(c.gridPos, 1, MAX_CARS, 1);
    if (c.wearMult !== undefined) out.wearMult = num(c.wearMult, 0.3, 2, 1);
    out.progress = num(c.progress, -5, 500, 0);
    out.lateral = num(c.lateral, -200, 200, 0);
    out.targetLateral = num(c.targetLateral, -200, 200, 0);
    out.lap = int(c.lap, 0, 200, 1);
    out.tireLife = num(c.tireLife, 0, 100, 100);
    out.ers = num(c.ers, 0, 100, 0);
    out.pitState = oneOf(c.pitState, PIT_STATES, "TRACK");
    out.pitCount = int(c.pitCount, 0, 99, 0);
    out.dnf = c.dnf === true;
    out.dnfReason = cleanText(c.dnfReason, 60);
    out._lastLapSpeed = num(c._lastLapSpeed, 0, 10, 0);
    for (const k of ["_qualyTime", "_qS1", "_qS2", "_qS3"]) out[k] = num(c[k], 0, 36000, null);
    out._qRevealTick = num(c._qRevealTick, 0, 1e6, 3);
    for (const k of ["_qCls1", "_qCls2", "_qCls3"]) out[k] = oneOf(c[k], ["s-purple", "s-green", "s-yellow"], "s-yellow");
    out.traits = Array.isArray(c.traits) ? c.traits.filter((t) => isId(t)) : [];
    out.plan = isObj(c.plan) ? sanitizeOnePlan(c.plan, MAX_LAP_LOOSE, null) : null;
    out.gpen = int(c.gpen, 0, 99, 0);
    out.retired = c.retired === true;
    out.pu = sanitizePuField(c.pu);
    out.qRisk = oneOf(c.qRisk, ["safe", "normal", "limit"], "normal");
    out._qErr = c._qErr === true;
    return out;
  }

  function sanitizeInitCars(arr) {
    const seen = new Set();
    const out = [];
    for (const c of arr) {
      if (out.length >= MAX_CARS) break;
      if (!isObj(c) || !isId(c.id) || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(sanitizeInitCar(c));
    }
    return out;
  }

  function numArr(a) {
    if (!Array.isArray(a) || a.length === 0) return null;
    return a.slice(0, MAX_WEATHER).map((v) => num(v, 0, 1, 0));
  }

  // rebuilt from the fields buildWeatherCurve returns; null means the engine builds its own
  function sanitizeWeatherPlan(wp) {
    if (!isObj(wp)) return null;
    const forecast = numArr(wp.forecast);
    const actual = numArr(wp.actual);
    if (!forecast || !actual) return null;
    return {
      willRain: wp.willRain === true,
      startsWet: wp.startsWet === true,
      startWeather: num(wp.startWeather, 0, 1, 0),
      rainStartLap: num(wp.rainStartLap, -1, 1000, -1),
      rainEndLap: num(wp.rainEndLap, -1, 1000, -1),
      peakRain: num(wp.peakRain, 0, 1, 0),
      actual,
      forecast,
      errSpread: num(wp.errSpread, 0, 1, 0),
      accuracyPct: num(wp.accuracyPct, 0, 100, 0),
      forecastPct: num(wp.forecastPct, 0, 100, 0),
      summary: plain(wp.summary, 200),
    };
  }

  function sanitizeRaceStart(m) {
    put(m, "n", int(m.n, 0, 1e15, undefined));
    put(m, "syncEpoch", int(m.syncEpoch, 1, 1e15, undefined));
    put(m, "raceTime", num(m.raceTime, 0, 36000, undefined));
    put(m, "phase", oneOf(m.phase, PHASES, undefined));
    put(m, "reverseTop8", boolOr(m.reverseTop8));
    put(m, "qPick", int(m.qPick, 0, 30, 0));
    put(m, "t34Enabled", boolOr(m.t34Enabled));
    put(m, "gameMode", oneOf(m.gameMode, GAME_MODES, "single"));
    m.extras = rulesCall("sanitizeExtras", m.extras, {});
    put(m, "mpMode", oneOf(m.mpMode, MP_MODES, "rivals"));
    put(m, "guestT34Ammo", int(m.guestT34Ammo, 0, 99, 0));
    put(m, "circuitId", idOrNull(m.circuitId));
    put(m, "hostTeamId", idOrNull(m.hostTeamId));
    put(m, "guestTeamId", idOrNull(m.guestTeamId));
    m.myTeamConfig = sanitizeMyTeam(m.myTeamConfig, "myteam_p1");
    m.guestMyTeamConfig = sanitizeMyTeam(m.guestMyTeamConfig, "myteam_p2");
    put(m, "weatherPlan", sanitizeWeatherPlan(m.weatherPlan));
    put(m, "fastestLap", sanitizeFastestLap(m.fastestLap));
    if (Array.isArray(m.carsInit)) m.carsInit = sanitizeInitCars(m.carsInit);
    else put(m, "carsInit", undefined);
    return m;
  }

  function sanitizeRedFlagResume(m) {
    put(m, "n", int(m.n, 0, 1e15, undefined));
    if (!Array.isArray(m.cars)) return put(m, "cars", undefined);
    m.cars = m.cars
      .filter((c) => isObj(c) && isId(c.id))
      .slice(0, MAX_CARS)
      .map((c) => ({
        id: c.id,
        tire: oneOf(c.tire, TIRE_KEYS, "M"),
        tireLife: num(c.tireLife, 0, 100, 100),
        progress: num(c.progress, -5, 500, 0),
        lateral: num(c.lateral, -200, 200, 0),
        targetLateral: num(c.targetLateral, -200, 200, 0),
        lap: int(c.lap, 0, 200, 1),
      }));
    return m;
  }

  function sanitizeFinishRow(r) {
    if (!isObj(r) || !isId(r.id)) return null;
    return {
      id: r.id,
      dnf: r.dnf === true,
      dsq: r.dsq === true,
      dnfReason: cleanText(r.dnfReason, 60),
      retired: r.retired === true,
      finishTime: num(r.finishTime, 0, 36000, 0),
      finished: r.finished === true,
      pitCount: int(r.pitCount, 0, 99, 0),
      dryCompoundPenalty: r.dryCompoundPenalty === true,
      twoStopPenalty: r.twoStopPenalty === true,
      fiaTimePenalty: num(r.fiaTimePenalty, 0, 3600, 0),
    };
  }

  function sanitizeRaceFinish(m) {
    put(m, "ep", int(m.ep, 1, 1e15, undefined));
    put(m, "n", int(m.n, 0, 1e15, undefined));
    put(m, "ptsMult", num(m.ptsMult, 1, 4, undefined));
    put(m, "fastestLap", sanitizeFastestLap(m.fastestLap));
    if (Array.isArray(m.results)) m.results = m.results.map((r) => sanitizeFinishRow(r)).filter(Boolean).slice(0, MAX_CARS);
    else put(m, "results", undefined);
    return m;
  }

  // Action ids such as "car-both" or "bribe-yes-1".
  function actOk(v) {
    return typeof v === "string" && /^[A-Za-z0-9_\-]{1,60}$/.test(v);
  }

  function matchOr(v, re) {
    return typeof v === "string" && re.test(v) ? v : null;
  }

  function normCareerSync(m) {
    const n = Number.isInteger(m.n) && m.n >= 0 && m.n <= 1e15 ? m.n : null;
    if (n === null) return null;
    const a = isObj(m.ack) ? m.ack : null;
    const ack =
      a && isId(a.id)
        ? {
            id: a.id,
            ok: a.ok === true,
            reason: matchOr(a.reason, /^[a-z0-9_]{1,30}$/),
            note: matchOr(a.note, /^[a-z0-9_]{1,30}$/),
            act: matchOr(a.act, /^[A-Za-z0-9_\-]{1,60}$/),
            costM: num(a.costM, 0, 1e5, 0),
          }
        : null;
    const career = m.career ? rulesCall("sanitizeCareer", m.career, null) : null;
    if (career) career.wx = null; // weather is never synced in the career
    return { type: "CAREER_SYNC", n, canBuy: m.canBuy === true, seasonEnd: m.seasonEnd === true, career, ack };
  }

  function sanitizeMessage(msg) {
    if (!isObj(msg) || typeof msg.type !== "string") return null;
    const m = cleanDeep(msg);
    if (!isObj(m)) return null;
    switch (m.type) {
      case "RACE_START_SYNC":
        return sanitizeRaceStart(m);
      case "STATE_SNAP":
        return sanitizeStateSnap(m);
      case "REDFLAG_RESUME_SYNC":
        return sanitizeRedFlagResume(m);
      case "RACE_FINISH_SYNC":
        return sanitizeRaceFinish(m);
      case "PLAN_SYNC":
        return isId(m.carId) && isObj(m.plan)
          ? { type: "PLAN_SYNC", carId: m.carId, plan: sanitizeOnePlan(m.plan, MAX_LAP_LOOSE, null) }
          : null;
      case "RADIO_SYNC":
        return {
          type: "RADIO_SYNC",
          tag: plain(m.tag, 60),
          text: plain(m.text, 400),
          msgType: oneOf(m.msgType, RADIO_TYPES, ""),
        };
      case "EXPLOSION_SYNC":
        return {
          type: "EXPLOSION_SYNC",
          carId: isId(m.carId) ? m.carId : null,
          progress: num(m.progress, -5, 500, 0),
          lateral: num(m.lateral, -200, 200, 0),
        };
      case "PLAYER_CMD": {
        const val = m.val === null || typeof m.val === "boolean" || (typeof m.val === "string" && isId(m.val)) ? m.val : null;
        return {
          type: "PLAYER_CMD",
          carId: isId(m.carId) ? m.carId : "",
          cmd: isId(m.cmd) ? m.cmd : "",
          val,
        };
      }
      case "NEED_FULL_SYNC":
      case "LOBBY_REQ":
      case "LOBBY_CLOSE":
        return { type: m.type };
      case "LOBBY_REACT":
        return isId(m.id) && validReact(m.i) ? { type: m.type, id: m.id, i: m.i } : null;
      case "LOBBY_FULL":
      case "LOBBY_LEAVE": {
        // gsid is optional, but a present value that is not an id is rejected
        if (m.gsid !== null && m.gsid !== undefined && !isId(m.gsid)) return null;
        const out = { type: m.type };
        if (isId(m.gsid)) out.gsid = m.gsid;
        return out;
      }
      case "LOBBY_SNAP":
        return isId(m.lid) && isInt(m.ver) ? normSnap(m) : null;
      case "LOBBY_GUEST":
        return isId(m.gsid) && isInt(m.rev) ? normGuestMsg(m) : null;
      case "CAREER_SYNC":
        return normCareerSync(m);
      case "FAC_CMD":
        return isId(m.id) && actOk(m.act) ? { type: "FAC_CMD", id: m.id, act: m.act } : null;
      default:
        return null;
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
    let lastVersionAt = -Infinity;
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
        cfg: defaultCfg(),
        circuitId: null,
        round: null,
        teamsLocked: false,
        ep: null,
        cd: 0,
        host: { teamId: null, myTeam: null, ready: false, editing: false, plans: null },
        guest: emptyGuest(),
        forecast: null, // host's own view
        gForecast: null, // guest's view, sent to the guest instead of forecast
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
      const c = clone({
        type: "LOBBY_SNAP",
        lid: S.lid,
        ver: S.ver,
        pv: PV,
        stage: S.stage,
        key: S.key,
        mpMode: S.mpMode,
        gameMode: S.gameMode,
        cfg: S.cfg,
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
      // full() carries the guest's forecast too, so a restore keeps both views
      if (full) c.gForecast = clone(S.gForecast);
      return c;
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
      const m = snap();
      if (S.gForecast !== null) m.forecast = clone(S.gForecast); // the guest sees its own forecast
      io.send(m);
    }

    // Both players get the same weather facts; only the guest view may differ in what is shown.
    function applyForecasts() {
      const f = typeof o.makeForecast === "function" ? o.makeForecast() : null;
      S.forecast = publicForecast(f);
      const g = f && f.guestView ? publicForecast(f.guestView) : null;
      if (g) g.startsWet = !!(S.forecast && S.forecast.startsWet);
      S.gForecast = g;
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

    function startPlans() {
      const fc = S.forecast;
      const race = typeof window !== "undefined" ? window.FMRace : null;
      const easy = !!(S.cfg && S.cfg.extras && S.cfg.extras.easy);
      if (!easy || !race || !fc || fc.startsWet || typeof TIRES === "undefined") return defaultPlans(fc);
      const cir = typeof CIRCUITS === "undefined" ? null : CIRCUITS.find((c) => c.id === S.circuitId);
      const laps = totalLaps() || (cir && cir.totalLaps);
      if (!laps) return defaultPlans(fc);
      const plan = race.presetPlan("balanced", { tires: TIRES, L: laps, wear: (cir && cir.wearFactor) || 1, forecast: fc.forecast || [] });
      return [0, 1].map(() => clone(plan));
    }

    function enterStrategy() {
      enterStage("strategy");
      applyForecasts();
      S.host.plans = startPlans();
      S.guest.plans = startPlans();
      S.guest.planKey = S.key;
      hostEditAt = -Infinity;
      guestEditAt = -Infinity;
      guestEditingRaw = false;
    }

    // Recomputes both forecasts during strategy; plans, ready and key stay as they are.
    function refreshForecast() {
      if (S.stage !== "strategy") return false;
      applyForecasts();
      commit("forecast");
      return true;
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
      if (isObj(p.cfg)) S.cfg = cfgOf(p.cfg);
      if (p.circuitId === null || (p.circuitId !== undefined && circuitExists(p.circuitId))) S.circuitId = p.circuitId;
      commit("format");
      return true;
    }

    function setEasy(on) {
      if (!S.teamsLocked || S.stage !== "teams" || !S.cfg || !S.cfg.extras) return false;
      S.cfg = cfgOf({ ...S.cfg, extras: { ...S.cfg.extras, easy: !!on } });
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
      if (!["strategy", "circuit", "teams"].includes(stage)) return false;
      const p = isObj(opt) ? opt : {};
      if (p.hostTeamId !== undefined) S.host.teamId = isId(p.hostTeamId) ? p.hostTeamId : null;
      // Guest team and car are restored before the target stage is decided.
      const hostTeam = S.host.teamId;
      if (isObj(p.guestMyTeam)) S.guest.myTeam = sanitizeMyTeam(p.guestMyTeam, "myteam_p2");
      if (isId(p.guestTeamId) && S.mpMode === "rivals" && p.guestTeamId !== hostTeam) {
        const ok = p.guestTeamId === "myteam_p2" ? !!S.guest.myTeam : teamExists(p.guestTeamId);
        if (ok) S.guest.teamId = p.guestTeamId;
      }
      const target = stage === "strategy" && S.mpMode === "rivals" && !S.guest.teamId ? "teams" : stage;
      if (typeof p.teamsLocked === "boolean") S.teamsLocked = p.teamsLocked;
      if (p.round !== undefined) S.round = normRound(p.round);
      if (p.circuitId === null || (p.circuitId !== undefined && circuitExists(p.circuitId))) S.circuitId = p.circuitId;
      if (GAME_MODES.includes(p.gameMode)) S.gameMode = p.gameMode;
      if (isObj(p.cfg)) S.cfg = cfgOf(p.cfg);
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

    // Another protocol version: tell the UI (at most every 5 s) and ignore the message.
    function versionOk(m) {
      if (m.pv === PV) return true;
      const t = nowOf(o);
      if (t - lastVersionAt >= 5000) {
        lastVersionAt = t;
        io.change("version");
      }
      return false;
    }

    function onGuest(m) {
      if (!versionOk(m)) return;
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
        cfg: m.cfg,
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
        gForecast: publicForecast(raw.gForecast),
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
      setEasy,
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
      refreshForecast,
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
    let lastVersionAt = -Infinity;
    const seenReact = [];

    function acked() {
      return !!(snapState && snapState.ack.gsid === gsid && snapState.ack.rev >= rev);
    }

    function guestMsg() {
      return {
        type: "LOBBY_GUEST",
        gsid,
        rev,
        pv: PV,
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

    function versionOk(m) {
      if (m.pv === PV) return true;
      const t = nowOf(o);
      if (t - lastVersionAt >= 5000) {
        lastVersionAt = t;
        io.change("version");
      }
      return false;
    }

    function onSnap(m) {
      if (!versionOk(m)) return;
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
    PV,
    REACTIONS,
    escapeHtml,
    cleanText,
    cleanDeep,
    isId,
    cleanColor,
    sanitizeMyTeam,
    sanitizePlans,
    sanitizeWeatherPlan,
    defaultPlans,
    publicForecast,
    sanitizeMessage,
    sanitizeSavedMyTeam,
    sanitizeCareer,
    cleanSaved,
    createHost,
    createGuest,
  };

  if (typeof window !== "undefined") window.FMLobbyCore = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
