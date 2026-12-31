/*
 * FMLog: structured session logger (races and menu): events, anomalies, network and performance.
 * Vanilla JS, IIFE, no dependencies. Defines window.FMLog. A logger failure must never break the game.
 */
(function () {
  "use strict";

  const APP_VERSION = "v6";
  const KEY_PREFIX = "fm26_log_v2_";
  const LIM = {
    events: 4000,
    eventsBatch: 200,
    anomalies: 200,
    lapTimes: 2000,
    laps: 120,
    preRaceEvents: 500,
    str: 600,
    stack: 1500,
    depth: 8,
    maxRace: 14,
    maxMenu: 3,
    budgetTotal: 3000000,
    budgetSession: 350000,
    fullSnapshots: 40,
    sampleMs: 250,
    autosaveTicks: 5,
    stuckSec: 8,
    stuckDelta: 0.0005,
    jumpLaps: 0.3,
    snapGapMs: 3000,
    clockStallMs: 4000,
    loopStallMs: 4000
  };
  const HIGH_FREQ = { STATE_SNAP: true, RADIO_SYNC: true, LOBBY_SNAP: true, LOBBY_GUEST: true };
  const NET_FIELDS = ["carId", "cmd", "val", "phase", "syncEpoch", "ep", "circuitId", "gameMode", "mpMode", "hostTeamId", "guestTeamId"];
  const RESERVED_EV = { n: true, at: true, t: true, lap: true, phase: true, type: true, driver: true };
  const RESERVED_UPD = { session: true, events: true, anomalies: true, lapTimes: true, laps: true, preRaceEvents: true, stats: true, dropped: true, schema: true, schemaVersion: true, summary: true };
  const STATUS_LABEL = { running: "EN CURSO", finished: "TERMINADA", abandoned: "ABANDONADA", interrupted: "INTERRUMPIDA" };
  const SEV_LABEL = { error: "ERROR", warn: "AVISO", info: "INFO" };
  const SEV_RANK = { error: 0, warn: 1, info: 2 };
  const HELP_SHORT = "Lectura: summary = resumen; events = eventos (n, t = tiempo de carrera en s, lap, phase, type, driver); un dato propio del evento que choque con esos nombres va como data_<nombre>; anomalies = problemas detectados (severity error|warn|info, count = repeticiones, snapshot = estado de la pista en ese momento); lapTimes y laps = tiempos y clasificaciones; stats = red y rendimiento; dropped = registros descartados por límites.";
  const HELP_LINES = [
    "FMLog v6 - registro de sesiones de FM26",
    "  FMLog.list()                 sesiones guardadas (la más reciente primero)",
    "  FMLog.summary(id?)           resumen en texto",
    "  FMLog.get(id?|'all')         registro completo como objeto",
    "  FMLog.events(filtro?, id?)   eventos por tipo, conductor o RegExp",
    "  FMLog.anomalies(id?)         anomalías detectadas",
    "  FMLog.export(id?)            descarga el JSON de una sesión",
    "  FMLog.exportAll()            descarga todas las sesiones",
    "  FMLog.copySummary(id?)       copia el resumen al portapapeles",
    "  FMLog.openPanel()            panel visual de sesiones",
    "  FMLog.isRaceActive()         true si la sesión actual es una carrera",
    "  FMLog.clear()                borra los registros guardados",
    "Sin id se usa la carrera actual, o la última carrera guardada."
  ];

  const W = typeof window !== "undefined" ? window : globalThis;
  const DOC = typeof document !== "undefined" ? document : null;
  const PAGE_ID = rnd(8);
  const attachedNets = typeof WeakSet !== "undefined" ? new WeakSet() : null;

  let busy = false;
  let internalErrors = 0;
  let cur = null;
  let ctxFn = null;
  let dirty = false;
  let lastView = null;
  let lastSampleAt = -1e9;
  let lastTickAt = 0;
  let tickSeen = false;
  let loopIncident = false;
  let autosaveCount = 0;
  let idleQueued = false;
  let rebaseNext = false;
  let snapshotsTaken = 0;
  let anomalyIndex = new Map();
  let secretCodes = [];
  let secretRe = null;
  let frameAcc = freshFrame();
  let base = newBase();
  let netLast = { snapAt: 0, phase: null };
  let panelKeyHandler = null;
  let lastErrSave = 0;
  let closing = false;
  let storageIndex = null;

  /* ---------- utilities ---------- */

  function rnd(n) {
    let s = "";
    while (s.length < n) s += Math.random().toString(36).slice(2);
    return s.slice(0, n);
  }
  function nowMs() {
    return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  }
  function iso(ms) {
    return new Date(ms === undefined ? Date.now() : ms).toISOString();
  }
  function pad2(n) {
    return n < 10 ? "0" + n : "" + n;
  }
  function stamp(ms) {
    const d = new Date(ms);
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "-" + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function slug(s) {
    return String(s || "x").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "x";
  }
  function trunc(s, n) {
    s = String(s);
    return s.length > n ? s.slice(0, n) + "..." : s;
  }
  function round1(v) {
    return Math.round(v * 10) / 10;
  }
  function round3(v) {
    return Math.round(v * 1000) / 1000;
  }
  function numOrNull(v) {
    return typeof v === "number" && Number.isFinite(v) ? round3(v) : null;
  }
  function fmt(v) {
    return Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : String(v);
  }
  function freshFrame() {
    return { last: 0, frames: 0, slow: 0, worst: 0, sum: 0 };
  }
  function newBase() {
    return {
      ref: null, t: 0, phase: undefined, paused: false, speed: undefined, sc: false, vsc: false, red: false, rain: false,
      raceTime: NaN, fl: "", cars: {},
      leaderLap: null, dupPrev: new Set(), dupReported: new Set(), clockRt: NaN, clockT: 0, clockReported: false,
      neutReported: false, circReported: false, dupChecked: false, phaseT: 0, phaseReported: false, lostReported: false
    };
  }
  function withBusy(fn) {
    if (busy) return undefined;
    busy = true;
    try {
      return fn();
    } catch (_) {
      internalErrors++;
      return undefined;
    } finally {
      busy = false;
    }
  }
  function safe(fn) {
    return function () {
      const self = this;
      const args = arguments;
      return withBusy(function () {
        return fn.apply(self, args);
      });
    };
  }
  function errText(e) {
    try {
      if (e && typeof e === "object" && "message" in e) return (e.name ? e.name + ": " : "") + e.message;
      return String(e);
    } catch (_) {
      return "?";
    }
  }
  function stackOf(e) {
    try {
      return e && e.stack ? redact(trunc(e.stack, LIM.stack)) : undefined;
    } catch (_) {
      return undefined;
    }
  }
  function basenameOf(p) {
    const str = String(p);
    const m = /:(\d+)(?::(\d+))?$/.exec(str);
    const suffix = m ? m[0] : "";
    const body = (m ? str.slice(0, m.index) : str).split(/[?#]/)[0];
    const i = Math.max(body.lastIndexOf("/"), body.lastIndexOf("\\"));
    return (i >= 0 ? body.slice(i + 1) : body) + suffix;
  }
  function redact(s) {
    let out = String(s);
    out = out.replace(/\b(?:file|https?|wss?):\/\/[^\s"'<>)\]]*/gi, basenameOf);
    out = out.replace(/(?:\/(?:Users|home)\/|[A-Za-z]:\\+Users\\+)[^\s"'<>)\]]*/g, basenameOf);
    out = out.replace(/fm26-p2p-[A-Za-z0-9]{4}/gi, "fm26-p2p-****");
    out = out.replace(/fm26_[A-Za-z0-9]{4}_/gi, "fm26_****_");
    out = out.replace(/fm26\/v4\/[A-Za-z0-9]{4}\//gi, "fm26/v4/****/");
    out = out.replace(/fm26\/v5\/[0-9a-f]{32}/gi, "fm26/v5/****");
    out = out.replace(/fm26-[0-9a-f]{32}/gi, "fm26-****");
    // Room codes: FM-XXXXX-XXXXX (dash and FM- optional); old 4-char codes kept for old logs
    out = out.replace(/FM-?[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}(?![A-Za-z0-9])/gi, "FM-****");
    out = out.replace(/FM-[A-Za-z0-9]{4}(?![A-Za-z0-9])/gi, "FM-****");
    if (secretRe) out = out.replace(secretRe, function (m, pre) {
      return pre + "****";
    });
    return out;
  }
  function clone(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined) return v;
    switch (typeof v) {
      case "string":
        return redact(trunc(v, LIM.str));
      case "number":
        return Number.isFinite(v) ? v : Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity";
      case "boolean":
        return v;
      case "bigint":
        return String(v);
      case "object":
        break;
      default:
        return undefined;
    }
    if (depth >= LIM.depth) return "[profundidad]";
    if (v instanceof Set) v = Array.from(v);
    if (Array.isArray(v)) {
      const arr = [];
      for (let i = 0; i < v.length && i < 5000; i++) {
        const c = clone(v[i], depth + 1);
        if (c !== undefined) arr.push(c);
      }
      return arr;
    }
    const out = {};
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length && i < 200; i++) {
      const k = keys[i];
      const raw = v[k];
      const c = k === "stack" && typeof raw === "string" ? redact(trunc(raw, LIM.stack)) : clone(raw, depth + 1);
      if (c !== undefined) out[k] = c;
    }
    return out;
  }
  function copyOf(x) {
    if (x === undefined) return undefined;
    try {
      return JSON.parse(JSON.stringify(x));
    } catch (_) {
      return null;
    }
  }
  function stringifySafe(o) {
    try {
      return JSON.stringify(o);
    } catch (_) {
      internalErrors++;
      return null;
    }
  }
  function parseSafe(s) {
    try {
      return JSON.parse(s);
    } catch (_) {
      return null;
    }
  }
  function argText(a) {
    if (a instanceof Error) return errText(a);
    if (typeof a === "string") return a;
    if (a && typeof a === "object") {
      try {
        return trunc(JSON.stringify(a), 300);
      } catch (_) {
        return "[objeto]";
      }
    }
    return String(a);
  }
  function anomalyKey(code, msg, cars) {
    return code + "|" + String(msg).replace(/\d+/g, "#") + "|" + (cars || []).join(",");
  }
  function navText() {
    try {
      return W.navigator && W.navigator.userAgent ? redact(trunc(W.navigator.userAgent, 300)) : null;
    } catch (_) {
      return null;
    }
  }
  function viewText() {
    return (W.innerWidth || 0) + "x" + (W.innerHeight || 0);
  }
  function circuitIdOf(race) {
    if (!race || !race.circuit) return null;
    return typeof race.circuit === "string" ? race.circuit : race.circuit.id || null;
  }
  function modeOf(race) {
    return (race && (race.modeLabel || race.mode)) || null;
  }
  function totalLapsOf(race) {
    const c = race && race.circuit;
    if (c && typeof c === "object" && c.totalLaps != null) return c.totalLaps;
    return race && race.totalLaps != null ? race.totalLaps : null;
  }
  function circuitNameOf(race) {
    const c = race && race.circuit;
    if (!c) return null;
    if (typeof c === "string") return c;
    const n = c.name || c.id || null;
    return n ? (c.gpName ? n + " (" + c.gpName + ")" : n) : null;
  }
  function curStats() {
    return cur ? cur.stats : { net: { rx: {}, tx: {}, maxSnapGapMs: 0, reconnects: 0, lastTransport: null, lastPingMs: null }, perf: {}, drsActivations: {} };
  }
  function ctx() {
    if (!ctxFn) return null;
    try {
      const c = ctxFn();
      return c && typeof c === "object" ? c : null;
    } catch (_) {
      return null;
    }
  }
  function ctxT() {
    if (!cur || cur.session.kind !== "race") return null;
    const c = ctx();
    return c ? numOrNull(c.t) : null;
  }
  function pushCapped(rec, key, max, batch, item) {
    const arr = rec[key];
    if (arr.length >= max) {
      const n = Math.min(arr.length, batch);
      rec[key] = arr.slice(n);
      rec.dropped[key] = (rec.dropped[key] || 0) + n;
    }
    rec[key].push(item);
  }
  function markDirty() {
    dirty = true;
  }

  /* ---------- sessions and storage ---------- */

  function newRecord(kind, circuitId) {
    const ms = Date.now();
    const part = kind === "race" ? slug(circuitId || "circuito") : "menu";
    return {
      session: {
        id: stamp(ms) + "-" + part + "-" + rnd(4),
        kind: kind,
        status: "running",
        endReason: null,
        startedAt: iso(ms),
        endedAt: null,
        lastSavedAt: null,
        pageId: PAGE_ID,
        appVersion: APP_VERSION,
        userAgent: navText(),
        viewport: viewText(),
        nextN: 1
      },
      race: kind === "race" ? {} : null,
      entries: null,
      grid: null,
      weatherPlan: null,
      results: null,
      fastestLap: null,
      championship: null,
      economy: null,
      anomalies: [],
      preRaceEvents: [],
      events: [],
      laps: [],
      lapTimes: [],
      stats: {
        net: { rx: {}, tx: {}, maxSnapGapMs: 0, reconnects: 0, lastTransport: null, lastPingMs: null },
        perf: { frames: 0, slowFrames: 0, worstFrameMs: 0, avgFps: null },
        drsActivations: {}
      },
      dropped: { events: 0, anomalies: 0, lapTimes: 0, laps: 0, preRaceEvents: 0 }
    };
  }
  function resetObserver() {
    base = newBase();
    snapshotsTaken = 0;
    lastSampleAt = -1e9;
    frameAcc = freshFrame();
    rebaseNext = false;
  }
  function startMenu() {
    cur = newRecord("menu", null);
    anomalyIndex = new Map();
    resetObserver();
    dirty = false;
  }
  function rebuildAnomalyIndex() {
    anomalyIndex = new Map();
    for (const a of cur.anomalies) anomalyIndex.set(anomalyKey(a.code, a.message, a.cars), a);
  }
  function lsObj() {
    try {
      return W.localStorage || null;
    } catch (_) {
      return null;
    }
  }
  function storedKeys() {
    const out = [];
    const ls = lsObj();
    if (!ls) return out;
    try {
      const n = ls.length | 0;
      for (let i = 0; i < n; i++) {
        const k = ls.key(i);
        if (typeof k === "string" && k.indexOf(KEY_PREFIX) === 0) out.push(k);
      }
    } catch (_) {
      internalErrors++;
    }
    return out;
  }
  function readStored(key) {
    const ls = lsObj();
    if (!ls || key.indexOf(KEY_PREFIX) !== 0) return null;
    try {
      const raw = ls.getItem(key);
      return raw ? parseSafe(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function removeKey(key) {
    if (key.indexOf(KEY_PREFIX) !== 0) return;
    if (storageIndex) storageIndex.delete(key);
    const ls = lsObj();
    if (!ls) return;
    try {
      ls.removeItem(key);
    } catch (_) {
      internalErrors++;
    }
  }
  function keyTime(id) {
    const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(id);
    return m ? m[1] + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":" + m[6] : "";
  }
  function kindOfId(id) {
    return /-menu-[a-z0-9]+$/i.test(id) ? "menu" : "race";
  }
  // Index built once from the keys: kind and time come from the key, only sizes need getItem.
  function ensureIndex() {
    if (storageIndex) return storageIndex;
    storageIndex = new Map();
    const ls = lsObj();
    for (const key of storedKeys()) {
      let len = 0;
      try {
        const raw = ls ? ls.getItem(key) : null;
        len = raw ? raw.length : 0;
      } catch (_) {
        len = 0;
      }
      const id = key.slice(KEY_PREFIX.length);
      storageIndex.set(key, { kind: kindOfId(id), lastSavedAt: keyTime(id), size: len });
    }
    return storageIndex;
  }
  function scanStored() {
    const out = [];
    ensureIndex().forEach(function (m, key) {
      out.push({ key: key, kind: m.kind, lastSavedAt: m.lastSavedAt, size: m.size });
    });
    return out;
  }
  function byLastSaved(a, b) {
    return a.lastSavedAt < b.lastSavedAt ? -1 : a.lastSavedAt > b.lastSavedAt ? 1 : 0;
  }
  function isQuota(e) {
    return !!e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22 || e.code === 1014);
  }
  function noteStorage(reason) {
    if (cur && !cur.stats.storage) cur.stats.storage = { memoryOnly: true, reason: trunc(reason, 120), at: iso() };
  }
  function loggerStats() {
    return { internalErrors: internalErrors, memoryOnly: !!(cur && cur.stats.storage) };
  }
  function shrinkCopy(copy) {
    const d = Object.assign({}, copy.dropped);
    const kept = copy.events.filter(function (e) {
      return e.type !== "RADIO";
    });
    d.events = (d.events || 0) + (copy.events.length - kept.length);
    copy.events = kept;
    copy.dropped = d;
    let json = stringifySafe(copy);
    while (json && json.length > LIM.budgetSession && copy.lapTimes.length) {
      const k = Math.max(1, Math.ceil(copy.lapTimes.length / 10));
      copy.lapTimes = copy.lapTimes.slice(k);
      d.lapTimes = (d.lapTimes || 0) + k;
      json = stringifySafe(copy);
    }
    if (json && json.length > LIM.budgetSession) {
      d.laps = (d.laps || 0) + copy.laps.length;
      copy.laps = [];
      json = stringifySafe(copy);
    }
    if (json && json.length > LIM.budgetSession) {
      copy.anomalies = copy.anomalies.map(function (a) {
        return Object.assign({}, a, { snapshot: null });
      });
      json = stringifySafe(copy);
    }
    if (json && json.length > LIM.budgetSession) {
      d.events = (d.events || 0) + copy.events.length;
      copy.events = [];
      json = stringifySafe(copy);
    }
    return json;
  }
  function fitBudget(key, size) {
    const others = scanStored().filter(function (m) {
      return m.key !== key;
    });
    let total = size;
    for (const m of others) total += m.size;
    others.sort(byLastSaved);
    let i = 0;
    while (total > LIM.budgetTotal && i < others.length) {
      removeKey(others[i].key);
      total -= others[i].size;
      i++;
    }
  }
  function prune(keepKey) {
    const all = scanStored();
    const limits = { race: LIM.maxRace, menu: LIM.maxMenu };
    for (const kind of ["race", "menu"]) {
      const list = all.filter(function (m) {
        return m.kind === kind;
      }).sort(byLastSaved);
      while (list.length > limits[kind]) {
        const idx = list.findIndex(function (m) {
          return m.key !== keepKey;
        });
        if (idx < 0) break;
        removeKey(list[idx].key);
        list.splice(idx, 1);
      }
    }
  }
  function freeStorageImpl() {
    const keep = cur ? KEY_PREFIX + cur.session.id : "";
    const old = scanStored().filter(function (m) {
      return m.key !== keep;
    }).sort(byLastSaved);
    const victim = old.length ? old[0].key : storedKeys()[0];
    if (!victim) return false;
    removeKey(victim);
    return true;
  }
  function writeRecord(rec, override) {
    const ls = lsObj();
    if (!ls) {
      noteStorage("localStorage no disponible");
      return;
    }
    const session = Object.assign({}, rec.session, { lastSavedAt: iso(), pageId: PAGE_ID });
    delete session.nextN;
    if (override) {
      session.status = override.status;
      session.endReason = override.endReason;
    }
    rec.session.lastSavedAt = session.lastSavedAt;
    const copy = Object.assign({}, rec, { session: session, stats: Object.assign({}, rec.stats, { logger: loggerStats() }) });
    let json = stringifySafe(copy);
    if (json === null) return;
    if (json.length > LIM.budgetSession) json = shrinkCopy(copy);
    if (json === null) return;
    const key = KEY_PREFIX + session.id;
    const idx = ensureIndex();
    const isNew = !idx.has(key);
    fitBudget(key, json.length);
    for (let tries = 0; tries < 25; tries++) {
      try {
        ls.setItem(key, json);
        idx.set(key, { kind: session.kind, lastSavedAt: session.lastSavedAt, size: json.length });
        if (isNew) prune(key);
        return;
      } catch (e) {
        if (!isQuota(e)) {
          noteStorage(errText(e));
          return;
        }
        const victims = scanStored().filter(function (m) {
          return m.key !== key;
        }).sort(byLastSaved);
        if (!victims.length) break;
        removeKey(victims[0].key);
      }
    }
    noteStorage("cuota de localStorage agotada; registro solo en memoria");
  }
  function menuWorthy(rec) {
    return rec.anomalies.some(function (a) {
      return a.severity !== "info";
    }) || rec.events.some(function (e) {
      return e.type !== "APP_START";
    });
  }
  function saveNow(override) {
    if (!cur) return;
    dirty = false;
    if (!override && closing) {
      if (cur.session.kind === "race" && cur.session.status === "running") override = { status: "interrupted", endReason: "pagehide" };
      else if (cur.session.kind === "menu") override = { status: "finished", endReason: null };
    }
    if (cur.session.kind === "menu" && !menuWorthy(cur)) return;
    writeRecord(cur, override);
  }
  function normalizeRead(rec) {
    const s = rec.session;
    if (s && s.status === "running" && s.pageId !== PAGE_ID && Date.now() - Date.parse(s.lastSavedAt) > 30000) {
      rec.session = Object.assign({}, s, { status: "interrupted", endReason: "crash_or_kill" });
    }
    return rec;
  }
  function allRecords() {
    const out = [];
    const seen = Object.create(null);
    if (cur) {
      out.push(cur);
      seen[cur.session.id] = true;
    }
    for (const key of storedKeys()) {
      const rec = readStored(key);
      if (!rec || !rec.session || seen[rec.session.id]) continue;
      seen[rec.session.id] = true;
      out.push(normalizeRead(rec));
    }
    return out;
  }
  function resolve(id) {
    if (id === undefined || id === null || id === "") {
      if (cur && cur.session.kind === "race") return cur;
      const races = allRecords().filter(function (r) {
        return r.session.kind === "race";
      }).sort(function (a, b) {
        return a.session.startedAt < b.session.startedAt ? 1 : a.session.startedAt > b.session.startedAt ? -1 : 0;
      });
      return races.length ? races[0] : cur;
    }
    if (cur && cur.session.id === id) return cur;
    const rec = readStored(KEY_PREFIX + id);
    return rec && rec.session ? normalizeRead(rec) : null;
  }
  function durationOf(rec) {
    const a = Date.parse(rec.session.startedAt);
    let b;
    if (rec.session.endedAt) b = Date.parse(rec.session.endedAt);
    else if (rec === cur) b = Date.now();
    else b = Date.parse(rec.session.lastSavedAt || rec.session.startedAt);
    return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 1000) : null;
  }

  /* ---------- events, anomalies, laps ---------- */

  function trimEvents(s) {
    const arr = s.events;
    const n = LIM.eventsBatch;
    const mark = new Uint8Array(arr.length);
    let k = 0;
    for (let i = 0; i < arr.length && k < n; i++) {
      if (arr[i].type === "RADIO") {
        mark[i] = 1;
        k++;
      }
    }
    for (let i = 0; i < arr.length && k < n; i++) {
      if (!mark[i]) {
        mark[i] = 1;
        k++;
      }
    }
    const out = [];
    for (let i = 0; i < arr.length; i++) if (!mark[i]) out.push(arr[i]);
    s.dropped.events += k;
    s.events = out;
  }
  function addEvent(type, driver, data) {
    if (!cur) return;
    const s = cur.session;
    const ev = { n: s.nextN++, at: iso() };
    if (s.kind === "race") {
      const c = ctx();
      ev.t = c ? numOrNull(c.t) : null;
      ev.lap = c ? numOrNull(c.lap) : null;
      ev.phase = c && typeof c.phase === "string" ? trunc(c.phase, 20) : null;
    }
    ev.type = trunc(String(type), 60);
    ev.driver = driver === undefined || driver === null ? null : clone(String(driver));
    if (data && typeof data === "object") {
      const d = clone(data);
      if (d && typeof d === "object") {
        for (const k of Object.keys(d)) ev[RESERVED_EV[k] ? "data_" + k : k] = d[k];
      }
    }
    if (cur.events.length >= LIM.events) trimEvents(cur);
    cur.events.push(ev);
    markDirty();
  }
  function evictAnomaly() {
    const arr = cur.anomalies;
    let idx = arr.findIndex(function (a) {
      return a.severity === "info";
    });
    if (idx < 0) idx = arr.findIndex(function (a) {
      return a.severity === "warn";
    });
    if (idx < 0) idx = 0;
    const gone = arr.splice(idx, 1)[0];
    cur.dropped.anomalies++;
    anomalyIndex.delete(anomalyKey(gone.code, gone.message, gone.cars));
  }
  function carRow(c, pos) {
    return {
      pos: pos,
      code: c.code,
      progress: c.progress,
      lap: c.lap,
      tire: c.tire,
      tireLife: c.tireLife,
      pitState: c.pitState,
      dnf: !!c.dnf,
      finished: !!c.finished
    };
  }
  function snapshotOf(sev, codes) {
    const v = lastView;
    const st = v.state || {};
    const cars = Array.isArray(st.cars) ? st.cars : [];
    const sorted = Array.isArray(v.sorted) ? v.sorted : cars;
    const want = Object.create(null);
    codes.forEach(function (c) {
      want[c] = true;
    });
    const rows = [];
    for (let i = 0; i < sorted.length && rows.length < 40; i++) {
      const c = sorted[i];
      if (!c) continue;
      if (sev === "error" || i < 3 || want[c.code]) rows.push(carRow(c, i + 1));
    }
    return clone({
      phase: st.phase,
      raceTime: st.raceTime,
      weather: st.weather,
      safetyCar: !!st.safetyCar,
      vsc: !!st.vsc,
      redFlag: !!st.redFlag,
      paused: !!st.paused,
      speed: v.speed,
      circuitId: v.circuitId,
      cars: rows
    });
  }
  function addAnomaly(code, message, opts) {
    if (!cur) return;
    const o = opts || {};
    const sev = o.severity === "error" || o.severity === "info" ? o.severity : "warn";
    const cars = Array.isArray(o.cars) ? o.cars.slice(0, 12).map(function (x) {
      return trunc(String(x), 40);
    }) : [];
    const codeS = trunc(String(code), 60);
    const msg = clone(String(message));
    const key = anomalyKey(codeS, msg, cars);
    const at = iso();
    const hit = anomalyIndex.get(key);
    if (hit) {
      hit.count++;
      hit.lastAt = at;
      markDirty();
      return;
    }
    const s = cur.session;
    const inRace = s.kind === "race";
    if (cur.anomalies.length >= LIM.anomalies) evictAnomaly();
    const c = inRace ? ctx() : null;
    const entry = { n: s.nextN++, at: at };
    if (inRace) {
      entry.t = c ? numOrNull(c.t) : null;
      entry.lap = c ? numOrNull(c.lap) : null;
    }
    entry.code = codeS;
    entry.severity = sev;
    entry.message = msg;
    entry.cars = cars;
    if (o.data !== undefined) entry.data = clone(o.data);
    entry.count = 1;
    entry.lastAt = at;
    entry.snapshot = null;
    if (o.snapshot !== false && lastView && snapshotsTaken < LIM.fullSnapshots) {
      entry.snapshot = snapshotOf(sev, cars);
      snapshotsTaken++;
    }
    cur.anomalies.push(entry);
    anomalyIndex.set(key, entry);
    if (inRace) addEvent("ANOMALY", cars[0] || null, { code: codeS, message: msg });
    markDirty();
    if (sev === "error") {
      const nowS = Date.now();
      if (nowS - lastErrSave >= 1000) {
        lastErrSave = nowS;
        saveNow();
      }
    }
  }
  function addLapRecord(rec) {
    if (!cur) return;
    const r = clone(rec) || {};
    if (r.t === undefined) r.t = ctxT();
    pushCapped(cur, "lapTimes", LIM.lapTimes, 100, r);
    markDirty();
  }
  function addLap(snap) {
    if (!cur) return;
    const r = clone(snap) || {};
    if (r.t === undefined) r.t = ctxT();
    pushCapped(cur, "laps", LIM.laps, 20, r);
    markDirty();
  }

  /* ---------- tick: state observer ---------- */

  function stateEvents(st, view, guest) {
    if (base.phase !== st.phase) addEvent("PHASE_CHANGE", null, { from: base.phase, to: st.phase });
    if (!!st.paused !== base.paused) addEvent(st.paused ? "PAUSED" : "RESUMED", null, {});
    if (view.speed !== base.speed) addEvent("SPEED_CHANGE", null, { from: base.speed, to: view.speed });
    if (!guest) return;
    const sc = !!st.safetyCar;
    if (sc !== base.sc) addEvent(sc ? "SAFETY_CAR_DEPLOYED" : "SAFETY_CAR_IN", null, { derived: true });
    const vsc = !!st.vsc;
    if (vsc !== base.vsc) addEvent(vsc ? "VSC_DEPLOYED" : "VSC_ENDED", null, { derived: true });
    if (st.redFlag && !base.red) addEvent("RED_FLAG", null, { derived: true });
    const rain = st.weather >= 0.25;
    if (rain !== base.rain) addEvent(rain ? "WEATHER_RAIN_START" : "WEATHER_RAIN_END", null, { derived: true, weather: st.weather });
    const fl = st.fastestLap;
    const flKey = fl && fl.code ? fl.code + "|" + fl.time : "";
    if (flKey && flKey !== base.fl) addEvent("FASTEST_LAP", fl.code, { derived: true, timeSec: fl.time });
  }
  function clockCheck(st, view, t, visible, skip, rt) {
    if (rt !== base.clockRt || skip) {
      base.clockRt = rt;
      base.clockT = t;
      base.clockReported = false;
    } else if (st.phase === "RACING" && !st.paused && view.speed > 0 && !view.menuOpen && visible && !base.clockReported && t - base.clockT > LIM.clockStallMs) {
      base.clockReported = true;
      addAnomaly("RACE_CLOCK_STALLED", "El reloj de carrera no avanza desde hace " + Math.round((t - base.clockT) / 1000) + " s", { severity: "error" });
    }
    if (!skip && base.phase === "RACING" && st.phase === "RACING" && rt < base.raceTime - 0.001) {
      addAnomaly("RACE_CLOCK_BACKWARDS", "raceTime bajó de " + fmt(base.raceTime) + " a " + fmt(rt), { severity: "error" });
    }
  }
  function stallCheck(st, view, t, visible, skip) {
    const waiting = st.phase === "LIGHTS" || st.phase === "QUALY";
    if (skip || st.phase !== base.phase || !waiting || st.paused || !(view.speed > 0) || !visible) {
      base.phaseT = t;
      base.phaseReported = false;
    } else if (!base.phaseReported && t - base.phaseT > 20000) {
      base.phaseReported = true;
      addAnomaly("PHASE_STALLED", "La fase " + st.phase + " lleva " + Math.round((t - base.phaseT) / 1000) + " s sin avanzar", { severity: "error" });
    }
    const silent = view.isGuest && netLast.snapAt && st.phase === "RACING" && !st.paused && visible ? Date.now() - netLast.snapAt : 0;
    if (silent > 20000 && !base.lostReported) {
      base.lostReported = true;
      addAnomaly("NET_SNAP_LOST", "El invitado lleva " + Math.round(silent / 1000) + " s sin recibir STATE_SNAP", { severity: "error" });
    } else if (silent < 20000) {
      base.lostReported = false;
    }
  }
  function circuitCheck(st, view) {
    const expect = circuitIdOf(cur.race);
    const inSession = st.phase === "LIGHTS" || st.phase === "QUALY" || st.phase === "RACING";
    const bad = !!expect && inSession && String(view.circuitId) !== String(expect);
    if (bad && !base.circReported) {
      base.circReported = true;
      addAnomaly("CIRCUIT_MISMATCH", "Circuito del motor (" + view.circuitId + ") distinto del de la sesión (" + expect + ")", { severity: "error" });
    } else if (!bad) {
      base.circReported = false;
    }
  }
  function neutCheck(st) {
    const neut = (st.safetyCar || st.vsc) && typeof st.scTimer === "number" && st.scTimer < -5;
    if (neut && !base.neutReported) {
      base.neutReported = true;
      addAnomaly("NEUTRALIZATION_OVERDUE", "Neutralización más larga de lo previsto (scTimer=" + fmt(st.scTimer) + ")", { severity: "warn" });
    } else if (!neut) {
      base.neutReported = false;
    }
  }
  function dupCarsCheck(cars, sorted) {
    const ids = Object.create(null);
    const codes = Object.create(null);
    const dup = [];
    for (const c of cars) {
      if (!c) continue;
      if (ids[String(c.id)]) dup.push("id " + c.id);
      ids[String(c.id)] = true;
      if (codes[c.code]) dup.push("código " + c.code);
      codes[c.code] = true;
    }
    if (dup.length) addAnomaly("DUPLICATE_CAR", "Coches duplicados: " + dup.join(", "), { severity: "error", cars: dup.slice(0, 12) });
    if (sorted.length !== cars.length) addAnomaly("DUPLICATE_CAR", "sorted tiene " + sorted.length + " filas y cars " + cars.length, { severity: "error" });
  }
  function planText(plan) {
    return stringifySafe(plan === undefined ? null : plan) || "null";
  }
  function noStops(plan) {
    return !plan || !Array.isArray(plan.stops) || plan.stops.length === 0;
  }
  function carBaseOf(c, rt) {
    return {
      progress: c.progress, lap: c.lap, tire: c.tire, tireLife: c.tireLife, pitState: c.pitState, pitCount: c.pitCount,
      drs: !!c.drsActive, dnf: !!c.dnf, finished: !!c.finished, lapStart: rt, refProgress: c.progress, refTime: rt,
      stuckReported: false, pitSince: rt, pitReported: false, planStr: undefined
    };
  }
  function carStep(c, cx) {
    const id = String(c.id);
    const code = c.code == null ? "?" : String(c.code);
    const who = [code];
    let cb = base.cars[id];
    let isNew = false;
    if (!cb) {
      cb = base.cars[id] = carBaseOf(c, cx.rt);
      isNew = true;
    }
    const cmp = cx.cmp && !isNew;
    const inRace = !c.dnf && cx.racing;

    if (!Number.isFinite(c.progress) || !Number.isFinite(c.lap) || (typeof c.lateral === "number" && !Number.isFinite(c.lateral)) ||
        (typeof c.tireLife === "number" && !Number.isFinite(c.tireLife)) || (typeof c.ers === "number" && !Number.isFinite(c.ers))) {
      addAnomaly("NAN_VALUE", code + ": valor no numérico (progress=" + c.progress + ", lap=" + c.lap + ", lateral=" + c.lateral + ", tireLife=" + c.tireLife + ", ers=" + c.ers + ")", { severity: "error", cars: who });
    }
    if (!c.code) addAnomaly("VALUE_RANGE", "Coche sin código (id " + id + ")", { severity: "warn" });

    if (cmp && cx.guest) {
      if (c.dnf && !cb.dnf) addEvent("DNF", code, { derived: true, reason: c.dnfReason || null });
      if (cb.pitState === "TRACK" && c.pitState && c.pitState !== "TRACK") addEvent("PIT_ENTER", code, { derived: true });
      if (cb.pitState && cb.pitState !== "TRACK" && c.pitState === "TRACK") addEvent("PIT_EXIT", code, { derived: true });
      if (c.pitCount > cb.pitCount) addEvent("PIT_STOP", code, { derived: true, oldTire: cb.tire, newTire: c.tire, oldLife: cb.tireLife });
    }
    if (c.lap > cb.lap) {
      if (cmp && cx.guest && cx.racing) {
        const timeSec = Number.isFinite(cb.lapStart) && Number.isFinite(cx.rt) && c.lap === cb.lap + 1 ? round3(cx.rt - cb.lapStart) : null;
        addLapRecord({ driver: code, lap: cb.lap, timeSec: timeSec, tire: cb.tire, tireLife: cb.tireLife, pos: cx.idPos.get(id) || null, approx: true, t: numOrNull(cx.rt) });
      }
      cb.lapStart = cx.rt;
    }
    if (cmp && c.drsActive && !cb.drs) {
      const ds = curStats().drsActivations;
      ds[code] = (ds[code] || 0) + 1;
    }

    if (inRace && cmp) {
      const back = cb.progress - c.progress;
      if (back > (cx.guest ? 0.1 : 0.002)) {
        addAnomaly("PROGRESS_BACKWARDS", code + ": progreso bajó " + fmt(back) + " vueltas (de " + fmt(cb.progress) + " a " + fmt(c.progress) + ")", { severity: "error", cars: who });
      }
      if (c.lap < cb.lap) addAnomaly("LAP_BACKWARDS", code + ": vuelta bajó de " + cb.lap + " a " + c.lap, { severity: "error", cars: who });
      if (c.progress - cb.progress > LIM.jumpLaps && !(cx.guest && cx.st.safetyCar) && cb.pitState === "TRACK" && c.pitState === "TRACK" && cx.dtOk) {
        addAnomaly("PROGRESS_JUMP", code + ": salto de progreso +" + fmt(c.progress - cb.progress) + " vueltas en una muestra", { severity: "warn", cars: who });
      }
    }
    if (!cmp || !Number.isFinite(cb.refProgress) || c.progress - cb.refProgress >= LIM.stuckDelta) {
      cb.refProgress = c.progress;
      cb.refTime = cx.rt;
      cb.stuckReported = false;
    }

    if (inRace) {
      if (!cx.frozen && cx.totalLaps > 0 && Number.isFinite(c.progress) && Number.isFinite(c.lap)) {
        const exp = Math.min(cx.totalLaps, Math.max(1, Math.floor(c.progress) + 1));
        if (Math.abs(c.lap - exp) > 1) addAnomaly("LAP_MISMATCH", code + ": vuelta " + c.lap + " con progreso " + fmt(c.progress) + " (esperada " + exp + ")", { severity: "warn", cars: who });
      }
      if (cmp && c.pitState === "TRACK" && !c.finished && !(c.progress >= cx.totalLaps - 0.03) && !cx.paused && cx.rt - cb.refTime >= LIM.stuckSec && !cb.stuckReported) {
        cb.stuckReported = true;
        addAnomaly("CAR_STUCK", code + ": sin avanzar en pista durante " + Math.round(cx.rt - cb.refTime) + " s de carrera", { severity: "warn", cars: who });
      }
      const tl = c.tireLife;
      const ers = c.ers;
      if ((typeof tl === "number" && (tl < 0 || tl > 100)) || (typeof ers === "number" && (ers < 0 || ers > 100))) {
        addAnomaly("VALUE_RANGE", code + ": tireLife=" + tl + ", ers=" + ers + " fuera de 0..100", { severity: "warn", cars: who });
      }
      if (!/^[SMHIW]$/.test(String(c.tire))) addAnomaly("VALUE_RANGE", code + ': neumático desconocido "' + c.tire + '"', { severity: "warn", cars: who });
      if (cmp && !cx.guest && c.tire !== cb.tire && !(c.pitCount > cb.pitCount) && c.pitState === "TRACK") {
        addAnomaly("TIRE_CHANGE_WITHOUT_PIT", code + ": neumático " + cb.tire + " -> " + c.tire + " sin parada", { severity: "warn", cars: who });
      }
    }

    if (c.pitState !== cb.pitState) {
      cb.pitSince = cx.rt;
      cb.pitReported = false;
    }
    if (inRace && c.pitState && c.pitState !== "TRACK" && !cb.pitReported && cx.rt - cb.pitSince > cx.pitT + 45) {
      cb.pitReported = true;
      addAnomaly("PIT_STUCK", code + ": en " + c.pitState + " más tiempo del previsto (límite " + (cx.pitT + 45) + " s)", { severity: "warn", cars: who });
    }

    if (c.isPlayer) {
      const ps = planText(c.plan);
      if (cmp && cb.planStr !== undefined && ps !== cb.planStr) {
        const from = cb.planStr === "null" ? null : parseSafe(cb.planStr);
        if (!(noStops(from) && noStops(c.plan))) addEvent("PIT_PLAN_CHANGED", code, { from: clone(from), to: clone(c.plan) });
      }
      cb.planStr = ps;
    }

    if (inRace && c.pitState === "TRACK" && !c.finished && Number.isFinite(c.progress)) {
      let g = cx.groups.get(c.progress);
      if (!g) {
        g = [];
        cx.groups.set(c.progress, g);
      }
      g.push(code);
    }

    cb.progress = c.progress;
    cb.lap = c.lap;
    cb.tire = c.tire;
    cb.tireLife = c.tireLife;
    cb.pitState = c.pitState;
    cb.pitCount = c.pitCount;
    cb.drs = !!c.drsActive;
    cb.dnf = !!c.dnf;
    cb.finished = !!c.finished;
  }
  function dupGroups(cx) {
    const prev = base.dupPrev;
    const next = new Set();
    if (cx.racing) {
      cx.groups.forEach(function (codes, p) {
        if (codes.length < 2) return;
        const key = codes.slice().sort().join("|");
        next.add(key);
        if (cx.cmp && prev.has(key) && !base.dupReported.has(key)) {
          base.dupReported.add(key);
          addAnomaly("DUPLICATE_POSITION", codes.join(", ") + ": progreso idéntico " + fmt(p) + " en dos muestras", { severity: "error", cars: codes.slice(0, 12) });
        }
      });
    }
    base.dupPrev = next;
    base.dupReported.forEach(function (k) {
      if (!next.has(k)) base.dupReported.delete(k);
    });
  }
  // Pairwise overtake detection, run every frame in race only (typed arrays, max 32 cars).
  const PAIR_MAX = 32;
  const PASS_HOLD_SEC = 1.0;
  const PASS_HOLD_GUEST_SEC = 3.0; // the guest extrapolates between snapshots and positions flicker
  let pairGuest = false;
  const PIT_RECENT_SEC = 60;
  const PASS_BUF = 512;
  const pairAhead = new Uint8Array(PAIR_MAX * PAIR_MAX);   // [a*32+b] = 1 when a is confirmed ahead of b
  const pairSince = new Float64Array(PAIR_MAX * PAIR_MAX); // [lo*32+hi] raceTime when the current inversion was first seen
  const pairLead = new Int8Array(PAIR_MAX * PAIR_MAX);     // [lo*32+hi] index of the car seen leading in that inversion, -1 none
  const pairDrs = new Uint8Array(PAIR_MAX * PAIR_MAX);     // [lo*32+hi] drsActive of the leader when the inversion started
  const lastPitT = new Float64Array(PAIR_MAX).fill(-Infinity);
  const rankArr = new Int16Array(PAIR_MAX);
  const passLead = new Int16Array(PASS_BUF);
  const passTrail = new Int16Array(PASS_BUF);
  const passT = new Float64Array(PASS_BUF);
  const passDrs = new Uint8Array(PASS_BUF);
  let pairN = 0;
  let pairActive = false;
  let pairRef = null;
  let pairRebase = false;

  function pairRanks(cars, sorted) {
    const n = cars.length;
    for (let i = 0; i < n; i++) rankArr[i] = 999;
    for (let p = 0; p < sorted.length; p++) {
      const c = sorted[p];
      if (!c) continue;
      for (let i = 0; i < n; i++) {
        if (cars[i] === c) {
          rankArr[i] = p;
          break;
        }
      }
    }
    return n;
  }
  function pairReset(n) {
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        pairAhead[a * PAIR_MAX + b] = a !== b && rankArr[a] !== 999 && rankArr[a] < rankArr[b] ? 1 : 0;
      }
    }
    for (let lo = 0; lo < n; lo++) {
      for (let hi = lo + 1; hi < n; hi++) {
        const k = lo * PAIR_MAX + hi;
        pairSince[k] = NaN;
        pairLead[k] = -1;
        pairDrs[k] = 0;
      }
    }
  }
  function flipPair(leader, trail) {
    pairAhead[leader * PAIR_MAX + trail] = 1;
    pairAhead[trail * PAIR_MAX + leader] = 0;
  }
  function pairScan(cars, n, rt) {
    let np = 0;
    for (let lo = 0; lo < n; lo++) {
      for (let hi = lo + 1; hi < n; hi++) {
        const rl = rankArr[lo];
        const rh = rankArr[hi];
        if (rl === 999 || rh === 999) continue;
        const a = cars[lo];
        const b = cars[hi];
        if (a.finished || b.finished) continue;
        const k = lo * PAIR_MAX + hi;
        const leader = rl < rh ? lo : hi;
        const trail = leader === lo ? hi : lo;
        if (pairAhead[leader * PAIR_MAX + trail]) {
          pairSince[k] = NaN;
          pairLead[k] = -1;
          continue;
        }
        if (a.dnf || b.dnf) {
          flipPair(leader, trail);
          pairSince[k] = NaN;
          pairLead[k] = -1;
          continue;
        }
        if (pairLead[k] !== leader) {
          pairLead[k] = leader;
          pairSince[k] = rt;
          pairDrs[k] = cars[leader].drsActive ? 1 : 0;
        }
        if (rt - pairSince[k] >= (pairGuest ? PASS_HOLD_GUEST_SEC : PASS_HOLD_SEC) && np < PASS_BUF) {
          flipPair(leader, trail);
          passLead[np] = leader;
          passTrail[np] = trail;
          passT[np] = pairSince[k];
          passDrs[np] = pairDrs[k];
          np++;
          pairSince[k] = NaN;
          pairLead[k] = -1;
        }
      }
    }
    for (let p = 0; p < np; p++) {
      const passer = passLead[p];
      if (passer < 0) continue;
      const codes = [];
      let boxes = true;
      let first = passT[p];
      for (let q = p; q < np; q++) {
        if (passLead[q] !== passer) continue;
        passLead[q] = -1;
        const cj = cars[passTrail[q]];
        codes.push(cj ? String(cj.code) : "?");
        const inPit = !!cj && !!cj.pitState && cj.pitState !== "TRACK";
        const pitted = lastPitT[passTrail[q]] >= passT[q] || lastPitT[passTrail[q]] >= rt - PIT_RECENT_SEC;
        if (!(inPit || pitted)) boxes = false;
        if (passT[q] < first) first = passT[q];
      }
      const cp = cars[passer];
      const to = rankArr[passer] + 1;
      addEvent("POSITION_CHANGE", cp.code, {
        from: to + codes.length,
        to: to,
        passed: codes,
        how: boxes ? "boxes" : "pista",
        drs: !!passDrs[p],
        team: cp.teamName || cp.teamId || null,
        passT: numOrNull(first),
        approx: pairGuest || undefined
      });
    }
  }
  function pairFrame(view) {
    const st = view.state;
    const cars = st && Array.isArray(st.cars) ? st.cars : null;
    const inRace = !!cur && cur.session.kind === "race" && !!st && !!cars && cars.length <= PAIR_MAX;
    if (!inRace || st.phase !== "RACING") {
      pairActive = false;
      return;
    }
    if (st.paused) return;
    pairGuest = !!view.isGuest;
    const rt = st.raceTime;
    if (typeof rt !== "number" || !Number.isFinite(rt)) return;
    const n = pairRanks(cars, Array.isArray(view.sorted) ? view.sorted : cars);
    const newState = pairRef !== st;
    if (newState) lastPitT.fill(-Infinity);
    for (let i = 0; i < n; i++) {
      if (cars[i].pitState && cars[i].pitState !== "TRACK") lastPitT[i] = rt;
    }
    if (!pairActive || newState || pairRebase || pairN !== n) {
      pairReset(n);
      pairN = n;
      pairRef = st;
      pairActive = true;
      pairRebase = false;
      return;
    }
    pairScan(cars, n, rt);
  }

  function buildLapSnapshot(sorted, cx) {
    const st = cx.st;
    const v = cx.view;
    const lead = sorted.find(function (c) {
      return c && !c.dnf;
    });
    const standings = [];
    let pos = 0;
    for (const c of sorted) {
      if (!c) continue;
      pos++;
      const gap = Number.isFinite(v.baseLapSec) && lead && Number.isFinite(lead.progress) && Number.isFinite(c.progress) ? round1((lead.progress - c.progress) * v.baseLapSec) : null;
      standings.push({
        pos: pos,
        code: c.code,
        team: c.teamName || c.teamId || null,
        isPlayer: !!c.isPlayer,
        progress: c.progress,
        gapSec: gap,
        tire: c.tire,
        tireLife: c.tireLife,
        pitState: c.pitState,
        pitCount: c.pitCount,
        dnf: !!c.dnf
      });
    }
    return {
      lap: lead ? lead.lap : null,
      t: numOrNull(cx.rt),
      weather: st.weather,
      trackRubber: st.trackRubber,
      safetyCar: !!st.safetyCar,
      standings: standings
    };
  }
  function leaderStep(sorted, cx) {
    const lead = sorted.find(function (c) {
      return c && !c.dnf;
    });
    if (!lead || !Number.isFinite(lead.lap)) return;
    if (cur.race && cx.race && !(cur.race.leaderLap >= lead.lap)) cur.race.leaderLap = lead.lap;
    if (base.leaderLap === null || !cx.cmp) {
      base.leaderLap = lead.lap;
      return;
    }
    if (lead.lap > base.leaderLap) {
      base.leaderLap = lead.lap;
      if (cx.guest && cx.racing) addLap(buildLapSnapshot(sorted, cx));
    }
  }
  function updateBase(st, view, t, rt) {
    base.ref = st;
    base.t = t;
    base.phase = st.phase;
    base.paused = !!st.paused;
    base.speed = view.speed;
    base.sc = !!st.safetyCar;
    base.vsc = !!st.vsc;
    base.red = !!st.redFlag;
    base.rain = st.weather >= 0.25;
    base.raceTime = rt;
    const fl = st.fastestLap;
    base.fl = fl && fl.code ? fl.code + "|" + fl.time : "";
  }
  function updatePerf() {
    const s = curStats();
    const f = frameAcc;
    s.perf = {
      frames: f.frames,
      slowFrames: f.slow,
      worstFrameMs: round1(f.worst),
      avgFps: f.sum > 0 ? round1((f.frames * 1000) / f.sum) : null
    };
  }
  function observe(view, t) {
    const st = view.state;
    const cars = Array.isArray(st.cars) ? st.cars : [];
    const sorted = Array.isArray(view.sorted) ? view.sorted : cars;
    const guest = !!view.isGuest;
    const isRace = !!cur && cur.session.kind === "race";
    const first = !base.ref;
    const skip = first || rebaseNext || base.ref !== st;
    rebaseNext = false;
    const visible = !(DOC && DOC.hidden);
    const rt = typeof st.raceTime === "number" ? st.raceTime : NaN;

    if (!first) stateEvents(st, view, guest);
    if (base.ref !== st) base.dupChecked = false;
    if ((typeof st.raceTime === "number" && !Number.isFinite(st.raceTime)) || (typeof st.weather === "number" && !Number.isFinite(st.weather))) {
      addAnomaly("NAN_VALUE", "Estado no numérico: raceTime=" + st.raceTime + ", weather=" + st.weather, { severity: "error" });
    }
    if (isRace) circuitCheck(st, view);
    clockCheck(st, view, t, visible, skip, rt);
    stallCheck(st, view, t, visible, skip);
    neutCheck(st);
    if (!base.dupChecked) {
      base.dupChecked = true;
      dupCarsCheck(cars, sorted);
    }

    const cx = {
      cmp: !skip && !first,
      racing: st.phase === "RACING",
      guest: guest,
      rt: rt,
      dtOk: t - base.t <= 2000,
      frozen: guest && !skip && !(rt > base.raceTime),
      paused: !!st.paused,
      totalLaps: Number(view.totalLaps),
      pitT: Number(view.pitTransitSec) || 0,
      idPos: new Map(),
      groups: new Map(),
      race: isRace,
      t: t,
      st: st,
      view: view
    };
    if (isRace && cur.race && cx.totalLaps > 0 && cur.race.totalLaps == null) cur.race.totalLaps = cx.totalLaps;
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i];
      if (c) cx.idPos.set(String(c.id), i + 1);
    }
    for (const c of cars) if (c) carStep(c, cx);
    dupGroups(cx);
    leaderStep(sorted, cx);
    updateBase(st, view, t, rt);
    updatePerf();
  }
  function frameTiming(t) {
    const f = frameAcc;
    const hidden = !!(DOC && DOC.hidden);
    if (f.last && !hidden) {
      const dt = t - f.last;
      if (dt > 0) {
        f.frames++;
        f.sum += dt;
        if (dt > 100) f.slow++;
        if (dt > f.worst) f.worst = dt;
        if (dt >= 1500 && cur) {
          addAnomaly("FRAME_FREEZE", "Frame de " + Math.round(dt) + " ms con la pestaña visible", { severity: "warn", snapshot: false, data: { ms: Math.round(dt) } });
        }
      }
    }
    f.last = hidden ? 0 : t;
  }
  function tickImpl(view) {
    const t = nowMs();
    lastTickAt = t;
    tickSeen = true;
    loopIncident = false;
    frameTiming(t);
    if (!view || typeof view !== "object") return;
    lastView = view;
    pairFrame(view);
    if (t - lastSampleAt < LIM.sampleMs) return;
    lastSampleAt = t;
    if (!view.state || !cur || cur.session.kind !== "race") return;
    observe(view, t);
  }

  /* ---------- session start, end and close ---------- */

  function startRaceImpl(meta) {
    const m = meta && typeof meta === "object" ? meta : {};
    if (cur && cur.session.kind === "race") endSessionImpl("replaced");
    const menu = cur;
    const rec = newRecord("race", circuitIdOf(m.race));
    rec.race = clone(m.race && typeof m.race === "object" ? m.race : {}) || {};
    rec.entries = clone(m.entries) || null;
    rec.grid = clone(m.grid) || null;
    rec.weatherPlan = clone(m.weatherPlan) || null;
    rec.championship = clone(m.championship) || null;
    if (menu) {
      rec.stats.net.lastTransport = menu.stats.net.lastTransport;
      rec.stats.net.reconnects = menu.stats.net.reconnects;
      rec.stats.net.lastPingMs = menu.stats.net.lastPingMs;
      rec.session.nextN = menu.session.nextN;
      const evs = menu.events;
      const keep = evs.length > LIM.preRaceEvents ? evs.slice(evs.length - LIM.preRaceEvents) : evs.slice();
      rec.dropped.preRaceEvents = evs.length - keep.length;
      rec.preRaceEvents = keep;
      rec.anomalies = menu.anomalies.slice();
      removeKey(KEY_PREFIX + menu.session.id);
    }
    cur = rec;
    resetObserver();
    netLast = { snapAt: 0, phase: null };
    rebuildAnomalyIndex();
    dirty = false;
    saveNow();
  }
  function updateRaceImpl(patch) {
    if (!cur || cur.session.kind !== "race" || !patch || typeof patch !== "object") return;
    const d = clone(patch) || {};
    for (const k of Object.keys(d)) {
      if (RESERVED_UPD[k]) continue;
      if (k === "race" && d.race && typeof d.race === "object") cur.race = Object.assign({}, cur.race || {}, d.race);
      else cur[k] = d[k];
    }
    markDirty();
  }
  function runFinalChecks(rec) {
    const res = Array.isArray(rec.results) ? rec.results : null;
    const problems = [];
    if (!res || res.length === 0) {
      problems.push("sin filas de resultados");
    } else {
      const posSeen = new Set();
      const drvSeen = new Set();
      const dupPos = [];
      const dupDrv = [];
      for (const r of res) {
        if (!r) continue;
        if (posSeen.has(r.pos)) dupPos.push(r.pos);
        posSeen.add(r.pos);
        if (drvSeen.has(r.driver)) dupDrv.push(r.driver);
        drvSeen.add(r.driver);
      }
      if (dupPos.length) problems.push("posiciones duplicadas: " + dupPos.join(","));
      if (dupDrv.length) problems.push("pilotos duplicados: " + dupDrv.join(","));
      const fin = res.filter(function (r) { return r && r.status === "FIN"; });
      const noTime = fin.filter(function (r) { return !Number.isFinite(r.finishTimeSec); }).map(function (r) { return r.driver; });
      if (noTime.length) problems.push("sin tiempo de meta valido: " + noTime.join(","));
      const timed = fin.filter(function (r) { return Number.isFinite(r.finishTimeSec); }).sort(function (a, b) { return a.pos - b.pos; });
      for (let i = 1; i < timed.length; i++) {
        if (timed[i].finishTimeSec < timed[i - 1].finishTimeSec) {
          problems.push("tiempos de meta no crecientes por posición");
          break;
        }
      }
      const win = res.find(function (r) { return r && r.pos === 1; });
      if (win && win.status !== "FIN") problems.push("el ganador no figura como FIN (" + win.status + ")");
    }
    if (problems.length) addAnomaly("RESULT_INVALID", problems.join("; "), { severity: "error" });

    const guestRole = !!(rec.race && rec.race.multiplayer && rec.race.multiplayer.role === "guest");
    if (!guestRole && res) {
      const haveLap = new Set(rec.lapTimes.filter(function (l) {
        return Number.isFinite(l.timeSec);
      }).map(function (l) {
        return l.driver;
      }));
      const miss = res.filter(function (r) {
        return r && r.status === "FIN" && !haveLap.has(r.driver);
      }).map(function (r) {
        return r.driver;
      });
      if (miss.length) addAnomaly("LAP_TIMES_MISSING", "Sin tiempos de vuelta para: " + miss.join(", "), { severity: "warn", cars: miss.slice(0, 12) });
    }
  }
  function finishRaceImpl(p) {
    if (!cur || cur.session.kind !== "race" || cur.session.status !== "running") return;
    const o = p && typeof p === "object" ? p : {};
    cur.results = Array.isArray(o.results) ? clone(o.results) : [];
    cur.fastestLap = clone(o.fastestLap) || null;
    if (o.championship && typeof o.championship === "object") {
      cur.championship = Object.assign({}, cur.championship || {}, clone(o.championship) || {});
    }
    cur.economy = clone(o.economy) || null;
    cur.session.status = "finished";
    cur.session.endedAt = iso();
    if (!Array.isArray(o.results)) addAnomaly("RESULT_INVALID", "results no es una lista", { severity: "error" });
    runFinalChecks(cur);
    saveNow();
  }
  function endSessionImpl(reason) {
    if (!cur) return;
    // A menu session stays open: its events become the preRaceEvents of the next race
    if (cur.session.kind === "menu") {
      saveNow();
      return;
    }
    if (cur.session.status === "running") {
      cur.session.status = "abandoned";
      cur.session.endReason = clone(String(reason || "ended"));
      cur.session.endedAt = iso();
    }
    saveNow();
    startMenu();
  }
  function onPageHide() {
    closing = true;
    saveNow();
  }
  function onVisibility() {
    if (DOC && DOC.hidden) {
      frameAcc.last = 0;
      saveNow();
    } else {
      closing = false;
      loopIncident = false;
      lastTickAt = nowMs();
      frameAcc.last = 0;
    }
  }
  function watchdog() {
    if (!tickSeen || loopIncident) return;
    if (DOC && DOC.hidden) return;
    const gap = nowMs() - lastTickAt;
    if (gap > LIM.loopStallMs) {
      loopIncident = true;
      addAnomaly("GAME_LOOP_STOPPED", "Sin tick del bucle de juego desde hace " + Math.round(gap / 1000) + " s", { severity: "error" });
    }
  }
  function timerFn() {
    withBusy(function () {
      watchdog();
      autosaveCount++;
      if (autosaveCount >= LIM.autosaveTicks) {
        autosaveCount = 0;
        if (dirty) {
          if (W.requestIdleCallback && !idleQueued) {
            idleQueued = true;
            W.requestIdleCallback(function () {
              idleQueued = false;
              withBusy(function () {
                if (dirty) saveNow();
              });
            }, { timeout: 2000 });
          } else {
            saveNow();
          }
        }
      }
    });
  }

  /* ---------- reading, summary, export ---------- */

  function summarize(rec) {
    const s = rec.session || {};
    const race = rec.race || {};
    const isRace = s.kind === "race";
    const results = Array.isArray(rec.results) ? rec.results : [];
    const anoms = Array.isArray(rec.anomalies) ? rec.anomalies : [];
    const events = Array.isArray(rec.events) ? rec.events : [];
    const snaps = Array.isArray(rec.laps) ? rec.laps : [];
    const lastSnap = snaps.length ? snaps[snaps.length - 1] : null;
    const standings = lastSnap && Array.isArray(lastSnap.standings) ? lastSnap.standings : [];
    const errors = anoms.filter(function (a) {
      return a.severity === "error";
    }).length;
    const warnings = anoms.filter(function (a) {
      return a.severity === "warn";
    }).length;
    const verdict = errors > 0 ? "CON_ERRORES" : warnings > 0 ? "CON_AVISOS" : "SIN_ANOMALIAS";
    const circName = circuitNameOf(race);
    const lines = [];
    if (!isRace) {
      lines.push("Sesión de menú (sin carrera)");
    } else {
      const laps = totalLapsOf(race);
      lines.push("Carrera " + (STATUS_LABEL[s.status] || String(s.status || "?").toUpperCase()) + (circName ? " en " + circName : "") +
        (laps != null ? ", " + laps + " vueltas" : "") + (modeOf(race) ? (/^modo/i.test(modeOf(race)) ? ", " + modeOf(race) : ", modo " + modeOf(race)) : ""));
    }
    const winner = results.find(function (r) {
      return r && r.pos === 1;
    }) || null;
    const podium = results.filter(function (r) {
      return r && r.pos >= 1 && r.pos <= 3;
    }).sort(function (a, b) {
      return a.pos - b.pos;
    }).map(function (r) {
      return r.driver;
    });
    const playerRows = results.filter(function (r) {
      return r && r.isPlayer;
    }).sort(function (a, b) {
      return a.pos - b.pos;
    });
    if (isRace) {
      if (winner) lines.push("Ganador: " + winner.driver + " (" + (winner.team || "?") + "). Podio: " + podium.join(", "));
      else if (standings.length && s.status === "running") lines.push("Líder (en curso): " + standings[0].code + " (" + (standings[0].team || "?") + ")");
      else lines.push("Sin resultados");
      if (playerRows.length) {
        const parts = playerRows.map(function (r) {
          return r.status === "DNF" ? r.driver + " DNF (" + (r.dnfReason || "?") + ")" : r.status === "DSQ" ? r.driver + " DSQ (" + (r.dnfReason || "?") + ")" : r.driver + " P" + r.pos + (r.gridPos ? " (salió P" + r.gridPos + ")" : "");
        });
        lines.push("Jugador (" + (playerRows[0].team || "?") + "): " + parts.join(", "));
      } else {
        const ps = standings.filter(function (r) {
          return r && r.isPlayer;
        });
        if (ps.length) lines.push("Jugador en curso (" + (ps[0].team || "?") + "): " + ps.map(function (r) {
          return r.code + " P" + r.pos;
        }).join(", "));
      }
      const cnt = function (re) {
        return events.filter(function (e) {
          return re.test(e.type);
        }).length;
      };
      const sc = cnt(/^SAFETY_CAR_DEPLOYED$/);
      const vsc = cnt(/^VSC_DEPLOYED$/);
      const red = cnt(/^RED_FLAG$/);
      const dnfCount = results.length ? results.filter(function (r) { return r && r.status === "DNF"; }).length : uniqueDrivers(events, /^DNF/);
      const dsqCount = results.length ? results.filter(function (r) { return r && r.status === "DSQ"; }).length : uniqueDrivers(events, /^DSQ/);
      lines.push("Incidentes: " + sc + " SC, " + vsc + " VSC, " + red + (red === 1 ? " bandera roja, " : " banderas rojas, ") + dnfCount + (dnfCount === 1 ? " abandono" : " abandonos") + ", " + dsqCount + (dsqCount === 1 ? " descalificado" : " descalificados"));
    }
    lines.push("Anomalías: " + errors + (errors === 1 ? " error" : " errores") + ", " + warnings + (warnings === 1 ? " aviso" : " avisos"));
    anoms.filter(function (a) {
      return a.severity !== "info";
    }).slice().sort(function (a, b) {
      const ra = SEV_RANK[a.severity] == null ? 3 : SEV_RANK[a.severity];
      const rb = SEV_RANK[b.severity] == null ? 3 : SEV_RANK[b.severity];
      return ra - rb || (b.count || 1) - (a.count || 1);
    }).slice(0, 5).forEach(function (a) {
      lines.push("- " + (SEV_LABEL[a.severity] || "?") + " " + a.code + ((a.count || 1) > 1 ? " x" + a.count : "") + ": " + trunc(String(a.message), 140));
    });
    const d = rec.dropped || {};
    const dropped = Object.keys(d).filter(function (k) {
      return d[k] > 0;
    }).map(function (k) {
      return k + " " + d[k];
    });
    if (dropped.length) lines.push("Aviso: registros descartados por límites (" + dropped.join(", ") + ")");
    // Anomaly lines ("- ...") keep their literal text: "null"/"undefined" there is part of the error
    for (let i = 0; i < lines.length; i++) if (lines[i].indexOf("- ") !== 0) lines[i] = lines[i].replace(/\bnull\b|\bundefined\b/g, "?");
    const leaderLap = race.leaderLap != null ? race.leaderLap : lastSnap ? lastSnap.lap : null;
    return {
      text: lines,
      summary: {
        text: lines,
        status: s.status || null,
        circuit: circName,
        mode: modeOf(race),
        laps: { total: totalLapsOf(race), leaderReached: leaderLap },
        winner: winner ? winner.driver : null,
        podium: podium,
        player: playerRows.map(function (r) {
          return { driver: r.driver, pos: r.pos, gridPos: r.gridPos, status: r.status, dnfReason: r.dnfReason || null, team: r.team || null };
        }),
        counts: { events: events.length, anomalies: anoms.length, errors: errors, warnings: warnings, infos: anoms.length - errors - warnings },
        verdict: verdict
      }
    };
  }
  function uniqueDrivers(events, re) {
    return new Set(events.filter(function (e) {
      return re.test(e.type);
    }).map(function (e) {
      return e.driver;
    })).size;
  }
  function summaryText(id) {
    const r = resolve(id);
    return r ? summarize(r).text.join("\n") : "No hay registros.";
  }
  function toExport(rec) {
    const sum = summarize(rec).summary;
    const session = Object.assign({}, rec.session, { durationSec: durationOf(rec) });
    delete session.nextN;
    return {
      schema: "fm26-session-log",
      schemaVersion: 2,
      exportedAt: iso(),
      summary: sum,
      session: session,
      race: rec.race,
      entries: rec.entries,
      grid: rec.grid,
      weatherPlan: rec.weatherPlan,
      results: rec.results,
      fastestLap: rec.fastestLap,
      championship: rec.championship,
      economy: rec.economy,
      anomalies: rec.anomalies,
      preRaceEvents: rec.preRaceEvents,
      events: rec.events,
      laps: rec.laps,
      lapTimes: rec.lapTimes,
      stats: Object.assign({}, rec.stats, { logger: loggerStats() }),
      dropped: rec.dropped,
      help: HELP_SHORT
    };
  }
  function download(name, obj) {
    try {
      if (!DOC || !W.Blob || !W.URL || !W.URL.createObjectURL) return false;
      const blob = new W.Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
      const url = W.URL.createObjectURL(blob);
      const a = DOC.createElement("a");
      a.href = url;
      a.download = name;
      DOC.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try {
          W.URL.revokeObjectURL(url);
        } catch (_) {
          internalErrors++;
        }
        try {
          if (a.parentNode) a.parentNode.removeChild(a);
        } catch (_) {
          internalErrors++;
        }
      }, 2000);
      return true;
    } catch (_) {
      internalErrors++;
      return false;
    }
  }
  function exportImpl(id) {
    const rec = resolve(id);
    if (!rec) return null;
    const name = "fm26_" + slug(circuitIdOf(rec.race) || rec.session.kind) + "_" + rec.session.status + "_" + stamp(Date.now()) + ".json";
    return download(name, toExport(rec)) ? name : null;
  }
  function exportAllImpl() {
    const bundle = {
      schema: "fm26-session-log-bundle",
      schemaVersion: 2,
      exportedAt: iso(),
      sessions: allRecords().map(toExport)
    };
    const name = "fm26_sesiones_" + stamp(Date.now()) + ".json";
    return download(name, bundle) ? name : null;
  }
  function listImpl() {
    return allRecords().map(function (r) {
      const s = summarize(r).summary;
      return {
        id: r.session.id,
        kind: r.session.kind,
        status: r.session.status,
        circuit: s.circuit,
        mode: s.mode,
        startedAt: r.session.startedAt,
        events: s.counts.events,
        anomalies: s.counts.anomalies,
        errors: s.counts.errors,
        warnings: s.counts.warnings,
        verdict: s.verdict,
        current: !!cur && r === cur,
        worthy: r.session.kind === "menu" ? menuWorthy(r) : true
      };
    }).sort(function (a, b) {
      return a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0;
    });
  }
  function getImpl(id) {
    if (id === "all") return copyOf(allRecords().map(toExport));
    const rec = resolve(id);
    return rec ? copyOf(toExport(rec)) : null;
  }
  function eventsImpl(filter, id) {
    const rec = resolve(id);
    if (!rec) return [];
    const evs = rec.events || [];
    if (filter === undefined || filter === null) return copyOf(evs);
    if (filter instanceof RegExp) {
      return copyOf(evs.filter(function (e) {
        return filter.test(e.type) || (e.driver != null && filter.test(String(e.driver)));
      }));
    }
    const f = String(filter);
    return copyOf(evs.filter(function (e) {
      return e.type === f || e.driver === f;
    }));
  }
  function anomaliesImpl(id) {
    const rec = resolve(id);
    return rec ? copyOf(rec.anomalies) : [];
  }
  function copySummaryImpl(id) {
    const txt = summaryText(id);
    try {
      const nav = W.navigator;
      if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(txt).catch(function () {});
    } catch (_) {
      internalErrors++;
    }
    return txt;
  }
  function clearImpl() {
    for (const key of storedKeys()) removeKey(key);
    if (cur && cur.session.kind === "race" && cur.session.status === "running") markDirty();
    else startMenu();
  }
  function isRaceActiveImpl() {
    return !!cur && cur.session.kind === "race" && (cur.session.status === "running" || cur.session.status === "finished");
  }
  function helpImpl() {
    const text = HELP_LINES.join("\n");
    try {
      if (typeof console !== "undefined" && console.info) console.info(text);
    } catch (_) {
      internalErrors++;
    }
    return text;
  }

  /* ---------- panel ---------- */

  function mk(tag, cls, text) {
    const el = DOC.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function closePanelImpl() {
    if (panelKeyHandler && W.removeEventListener) {
      W.removeEventListener("keydown", panelKeyHandler, true);
      panelKeyHandler = null;
    }
    try {
      const el = DOC && DOC.getElementById ? DOC.getElementById("fmlog-panel") : null;
      if (el && el.parentNode) el.parentNode.removeChild(el);
    } catch (_) {
      internalErrors++;
    }
  }
  function fmtDate(iso0) {
    try {
      return new Date(iso0).toLocaleString();
    } catch (_) {
      return String(iso0);
    }
  }
  const STATUS_ES = { finished: "terminada", running: "en curso", abandoned: "abandonada", interrupted: "interrumpida" };
  function openPanelImpl() {
    if (!DOC || !DOC.body) return false;
    closePanelImpl();
    const backdrop = mk("div", "modal-backdrop");
    backdrop.id = "fmlog-panel";
    backdrop.style.zIndex = "500";
    const modal = mk("div", "modal");
    modal.style.width = "min(900px, 95vw)";
    const head = mk("div", "modal-header");
    head.appendChild(mk("h2", null, "Registros de sesiones"));
    const body = mk("div", "setup-section");
    const list = mk("div");
    list.style.cssText = "max-height:34vh;overflow:auto;font-size:13px";
    const detail = mk("pre");
    detail.style.cssText = "white-space:pre-wrap;font-size:12px;max-height:30vh;overflow:auto;background:#0b0e14;padding:10px;border-radius:8px;margin-top:10px";
    body.appendChild(list);
    body.appendChild(detail);
    const foot = mk("div", "modal-footer");
    foot.style.gap = "8px";
    const bAll = mk("button", "btn-ghost", "Descargar todo");
    const bClear = mk("button", "btn-ghost", "Borrar registros");
    const bClose = mk("button", "btn-primary", "Cerrar");
    bAll.type = "button";
    bClear.type = "button";
    bClose.type = "button";
    foot.appendChild(bAll);
    foot.appendChild(bClear);
    foot.appendChild(bClose);
    modal.appendChild(head);
    modal.appendChild(body);
    modal.appendChild(foot);
    backdrop.appendChild(modal);
    DOC.body.appendChild(backdrop);

    let selected = null;
    let armed = false;
    let armTimer = null;
    const guard = function (fn) {
      try {
        return fn();
      } catch (_) {
        internalErrors++;
        return undefined;
      }
    };
    const showDetail = function (id) {
      selected = id;
      detail.textContent = summaryText(id);
    };
    const render = function () {
      list.textContent = "";
      const rows = listImpl().filter(function (r) {
        return !(r.current && r.kind === "menu" && !r.worthy);
      });
      if (!rows.length) list.appendChild(mk("div", null, "Sin registros guardados."));
      rows.forEach(function (r) {
        const row = mk("div");
        row.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 4px;border-bottom:1px solid #222";
        const text = mk("span", null, fmtDate(r.startedAt) + " · " + (r.circuit || (r.kind === "menu" ? "menú" : "?")) + " · " + (r.mode || "-") + " · " +
          (STATUS_ES[r.status] || r.status));
        text.style.cssText = "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
        const counts = mk("span", null, r.events + " eventos · " + r.anomalies + " anomalías (" + r.errors + " errores)");
        counts.style.cssText = "flex-shrink:0;white-space:nowrap";
        if (r.errors > 0) counts.style.color = "#ff5d5d";
        const bj = mk("button", "btn-ghost", "\u2B07 JSON");
        bj.type = "button";
        bj.style.flexShrink = "0";
        bj.onclick = function () {
          guard(function () {
            exportImpl(r.id);
          });
        };
        const bs = mk("button", "btn-ghost", "\uD83D\uDCCB Resumen");
        bs.type = "button";
        bs.style.flexShrink = "0";
        bs.onclick = function () {
          guard(function () {
            showDetail(r.id);
          });
        };
        row.appendChild(text);
        row.appendChild(counts);
        row.appendChild(bj);
        row.appendChild(bs);
        list.appendChild(row);
      });
      if (rows.length) {
        const keep = selected && rows.some(function (r) {
          return r.id === selected;
        });
        const pick = rows.find(function (r) {
          return r.kind === "race";
        }) || rows[0];
        showDetail(keep ? selected : pick.id);
      } else {
        detail.textContent = "";
      }
    };
    bAll.onclick = function () {
      guard(exportAllImpl);
    };
    bClear.onclick = function () {
      guard(function () {
        if (!armed) {
          armed = true;
          bClear.textContent = "Pulsa de nuevo para borrar";
          armTimer = setTimeout(function () {
            armed = false;
            bClear.textContent = "Borrar registros";
          }, 4000);
          return;
        }
        clearTimeout(armTimer);
        armed = false;
        bClear.textContent = "Borrar registros";
        clearImpl();
        render();
      });
    };
    bClose.onclick = closePanelImpl;
    backdrop.onclick = function (e) {
      if (e && e.target === backdrop) closePanelImpl();
    };
    panelKeyHandler = function (e) {
      if (e && (e.key === "Escape" || e.key === "Esc")) {
        if (e.preventDefault) e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        closePanelImpl();
      }
    };
    if (W.addEventListener) W.addEventListener("keydown", panelKeyHandler, true);
    render();
    return true;
  }

  /* ---------- network ---------- */

  function netState(net) {
    try {
      return net && net.getState ? net.getState() || {} : {};
    } catch (_) {
      return {};
    }
  }
  function learnCodes(net) {
    const s = netState(net);
    // Learn only the raw 10-char code, as a pattern with an optional dash
    let rc = typeof s.roomCode === "string" ? s.roomCode.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (rc.length === 12 && rc.indexOf("FM") === 0) rc = rc.slice(2);
    if (/^[A-Z0-9]{10}$/.test(rc)) {
      const pat = rc.slice(0, 5) + "-?" + rc.slice(5);
      if (secretCodes.indexOf(pat) < 0) {
        secretCodes.push(pat);
        secretRe = new RegExp("(^|[^A-Za-z0-9])(" + secretCodes.join("|") + ")(?![A-Za-z0-9])", "gi");
      }
    }
  }
  function netFields(type, p) {
    const out = { msg: type };
    if (p && typeof p === "object") {
      for (const k of NET_FIELDS) {
        const v = p[k];
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
      }
    }
    return out;
  }
  function logNetEvent(net, evt) {
    if (!evt || typeof evt !== "object" || !cur) return;
    const ns = curStats().net;
    switch (evt.type) {
      case "code":
        learnCodes(net);
        addEvent("NET_ROOM_READY", null, {});
        break;
      case "connected": {
        const s = netState(net);
        netLast = { snapAt: 0, phase: null };
        const transport = evt.transport || s.transport || null;
        ns.lastTransport = transport;
        if (evt.reconnected) ns.reconnects++;
        addEvent("NET_CONNECTED", null, { role: evt.role || s.role || null, transport: transport, reconnected: !!evt.reconnected });
        break;
      }
      case "disconnected":
        netLast = { snapAt: 0, phase: null };
        addEvent("NET_DISCONNECTED", null, { role: evt.role || null });
        break;
      case "error":
        addEvent("NET_ERROR", null, { message: String(evt.message || "") });
        break;
      case "data": {
        const p = evt.payload && typeof evt.payload === "object" ? evt.payload : null;
        const type = p && p.type ? String(p.type) : "?";
        ns.rx[type] = (ns.rx[type] || 0) + 1;
        const s = netState(net);
        ns.lastPingMs = typeof s.pingMs === "number" ? s.pingMs : null;
        if (type === "STATE_SNAP" && s.role === "guest") {
          const now = Date.now();
          if (netLast.snapAt) {
            const gap = now - netLast.snapAt;
            if (gap > ns.maxSnapGapMs) ns.maxSnapGapMs = Math.round(gap);
            if (gap > LIM.snapGapMs && netLast.phase === "RACING") {
              addAnomaly("NET_SNAP_GAP", "Sin STATE_SNAP durante " + Math.round(gap) + " ms en carrera", { severity: "warn", data: { gapMs: Math.round(gap) } });
            }
          }
          netLast.snapAt = now;
          netLast.phase = (p && (p.phase || (p.state && p.state.phase))) || null;
        }
        if (!HIGH_FREQ[type]) addEvent("NET_RX", null, netFields(type, p));
        break;
      }
      default:
        break;
    }
  }
  function wrapNetCb(net, cb) {
    if (typeof cb !== "function") return cb;
    return function (evt) {
      withBusy(function () {
        logNetEvent(net, evt);
      });
      try {
        return cb.apply(this, arguments);
      } catch (err) {
        withBusy(function () {
          addAnomaly("NET_HANDLER_ERROR", errText(err), {
            severity: "error",
            data: { evt: evt && evt.type, msg: evt && evt.payload && evt.payload.type, stack: stackOf(err) }
          });
        });
        throw err;
      }
    };
  }
  function attachNetImpl(net) {
    if (!net || typeof net !== "object") return;
    if (attachedNets) {
      if (attachedNets.has(net)) return;
      attachedNets.add(net);
    }
    const origHost = net.hostRoom;
    const origJoin = net.joinRoom;
    const origSend = net.send;
    const origDisc = net.disconnect;
    if (typeof origHost === "function") {
      net.hostRoom = function (mpMode, cb) {
        withBusy(function () {
          addEvent("NET_HOST_CREATE", null, { mpMode: typeof mpMode === "string" ? mpMode : null });
        });
        const args = Array.prototype.slice.call(arguments);
        args[1] = wrapNetCb(net, cb);
        const r = origHost.apply(this, args);
        withBusy(function () {
          learnCodes(net);
        });
        return r;
      };
    }
    if (typeof origJoin === "function") {
      net.joinRoom = function (code, cb) {
        withBusy(function () {
          addEvent("NET_JOIN_ATTEMPT", null, {});
        });
        const args = Array.prototype.slice.call(arguments);
        args[1] = wrapNetCb(net, cb);
        const r = origJoin.apply(this, args);
        withBusy(function () {
          learnCodes(net);
        });
        return r;
      };
    }
    if (typeof origSend === "function") {
      net.send = function (payload) {
        const r = origSend.apply(this, arguments);
        withBusy(function () {
          const type = payload && payload.type ? String(payload.type) : "?";
          const ns = curStats().net;
          ns.tx[type] = (ns.tx[type] || 0) + 1;
          if (!HIGH_FREQ[type]) addEvent("NET_TX", null, netFields(type, payload));
          if (r === false) addAnomaly("NET_SEND_FAILED", "send() devolvió false para " + type, { severity: "warn" });
        });
        return r;
      };
    }
    if (typeof origDisc === "function") {
      net.disconnect = function () {
        withBusy(function () {
          addEvent("NET_DISCONNECT_BY_USER", null, {});
        });
        return origDisc.apply(this, arguments);
      };
    }
  }

  /* ---------- error capture and console ---------- */

  function consoleAnomaly(code, sev, args) {
    let firstErr = null;
    const parts = [];
    for (let i = 0; i < args.length && i < 8; i++) {
      const a = args[i];
      if (!firstErr && a instanceof Error) firstErr = a;
      parts.push(argText(a));
    }
    const text = parts.join(" ");
    const notice = code === "CONSOLE_WARN" && /deprecated/i.test(text) && /three/i.test(text);
    addAnomaly(code, text, { severity: notice ? "info" : sev, data: firstErr ? { stack: stackOf(firstErr) } : undefined });
  }
  function onWindowError(e) {
    if (!e) return;
    const tgt = e.target;
    if (tgt && tgt !== W && tgt.tagName) {
      const src = tgt.src || tgt.href || tgt.currentSrc || "";
      addAnomaly("RESOURCE_ERROR", "No se pudo cargar " + String(tgt.tagName).toLowerCase() + ": " + basenameOf(String(src)), { severity: "error" });
      return;
    }
    const where = basenameOf(String(e.filename || "")) + ":" + (e.lineno || 0) + ":" + (e.colno || 0);
    const msg = e.message || errText(e.error);
    addAnomaly("JS_ERROR", String(msg) + " @ " + where, { severity: "error", data: { where: where, stack: stackOf(e.error) } });
  }
  function installGlobals() {
    if (W && typeof W.addEventListener === "function") {
      W.addEventListener("error", function (e) {
        withBusy(function () {
          onWindowError(e);
        });
      }, true);
      W.addEventListener("unhandledrejection", function (e) {
        withBusy(function () {
          const r = e ? e.reason : undefined;
          addAnomaly("UNHANDLED_REJECTION", errText(r), { severity: "error", data: { stack: stackOf(r) } });
        });
      });
      W.addEventListener("pagehide", function () {
        withBusy(onPageHide);
      });
      W.addEventListener("pageshow", function () {
        withBusy(function () {
          closing = false;
        });
      });
    }
    if (DOC && typeof DOC.addEventListener === "function") {
      DOC.addEventListener("visibilitychange", function () {
        withBusy(onVisibility);
      });
    }
    if (typeof console !== "undefined") {
      const origErr = console.error;
      const origWarn = console.warn;
      if (typeof origErr === "function") {
        console.error = function () {
          const args = arguments;
          if (!busy) withBusy(function () {
            consoleAnomaly("CONSOLE_ERROR", "error", args);
          });
          return origErr.apply(this, arguments);
        };
      }
      if (typeof origWarn === "function") {
        console.warn = function () {
          const args = arguments;
          if (!busy) withBusy(function () {
            consoleAnomaly("CONSOLE_WARN", "warn", args);
          });
          return origWarn.apply(this, arguments);
        };
      }
    }
    if (typeof setInterval === "function") {
      const h = setInterval(timerFn, 1000);
      if (h && typeof h.unref === "function") h.unref();
    }
  }

  /* ---------- public API ---------- */

  const FMLog = {
    setContext: safe(function (fn) {
      ctxFn = typeof fn === "function" ? fn : null;
    }),
    startRace: safe(startRaceImpl),
    updateRace: safe(updateRaceImpl),
    event: safe(function (type, driver, data) {
      addEvent(type, driver, data);
    }),
    lapTime: safe(function (rec) {
      if (rec) addLapRecord(rec);
    }),
    lapSnapshot: safe(function (snap) {
      if (snap) addLap(snap);
    }),
    anomaly: safe(function (code, message, opts) {
      addAnomaly(code, message, opts);
    }),
    finishRace: safe(finishRaceImpl),
    endSession: safe(endSessionImpl),
    isRaceActive: safe(isRaceActiveImpl),
    tick: function (view, frameMs) {
      if (busy) return;
      busy = true;
      try {
        tickImpl(view, frameMs);
      } catch (_) {
        internalErrors++;
      } finally {
        busy = false;
      }
    },
    rebase: safe(function (reason) {
      rebaseNext = true;
      void reason;
      pairRebase = true;
    }),
    net: safe(function (kind, data) {
      addEvent("NET_" + String(kind), null, data);
    }),
    attachNet: safe(attachNetImpl),
    list: safe(listImpl),
    get: safe(getImpl),
    summary: safe(summaryText),
    anomalies: safe(anomaliesImpl),
    events: safe(eventsImpl),
    export: safe(exportImpl),
    freeStorage: safe(freeStorageImpl),
    exportAll: safe(exportAllImpl),
    copySummary: safe(copySummaryImpl),
    clear: safe(clearImpl),
    openPanel: safe(openPanelImpl),
    help: safe(helpImpl)
  };

  withBusy(function () {
    startMenu();
    addEvent("APP_START", null, { appVersion: APP_VERSION, protocol: W.location ? W.location.protocol : "" });
    ensureIndex();
    installGlobals();
  });
  if (W) W.FMLog = FMLog;
})();
