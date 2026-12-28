// Pure chaos-bar helpers for Formula Manager 26 (no DOM, no Date, no Math.random).
(function () {
  "use strict";

  const ID_RE = /^[A-Za-z0-9_\-]{1,40}$/;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  const numIn = (x, lo, hi, def) => (typeof x === "number" && isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def);
  const intIn = (x, lo, hi, def) => {
    const n = numIn(x, lo, hi, null);
    return n === null ? def : Math.trunc(n);
  };
  const idOk = (x) => typeof x === "string" && ID_RE.test(x);

  const K = Object.freeze({
    MAX: 100,
    LOCK_START: 3,
    GAIN_FROM: 3, // no bar from the shuffle of the first laps
    LOCK_END: 2,
    AIM_SEC: 2,
    AIM_RANGE: 1.25,
    AIM_SLACK: 2.5,
    HIT: 0.65,
    HIT_DEF: 0.35,
    GAIN: Object.freeze({ pass: 14, defend: 12, pit: 14 }),
    BACK_BONUS: 0.5,
    LVL_GAIN: 0.12,
    PIT_MAX: 2,
    DEF_MAX: 2,
    SMOKE_LAPS: 0.35,
    ARMOR_LAPS: 0.5,
    MAG_LAPS: 0.5,
    MAG_SPEED: 1.035,
    MAG_WEAR: 2.5,
    MAG_RANGE: 2.5,
    SAB_LAPS: 2.5,
    SAB_SEC: 4.5,
    PIR_CD: 4,
    TARGET_GAP: 10,
    CLOUD_WX: 0.3,
    CLOUD_LAPS: 0.9,
    CLOUD_CRASH: 1.5,
    FIA_STEP: 0.05,
    FIA_CAP: 0.6,
    FIA_FRIEND: 0.6,
    FIA_SEC: 5,
    FIA_CANNON_SEC: 10,
    AI_RATE: 0.02,
  });

  const COST = Object.freeze({ oil: 30, smoke: 35, armor: 35, magnet: 35, radio: 45, sabotage: 45, cloud: 45, cannon: 90 });
  const FIA = Object.freeze({ oil: 0.06, smoke: 0.03, armor: 0, magnet: 0.02, radio: 0.06, sabotage: 0.08, cloud: 0.08, cannon: 0.15 });

  const TRICKS = Object.freeze([
    Object.freeze({ id: "smoke", icon: "💨", name: "Cortina de humo", desc: "El de atrás se queda sin DRS y no puede apuntarte." }),
    Object.freeze({ id: "armor", icon: "🛡️", name: "Blindaje", desc: "Media vuelta: te salva de un cañonazo o del aceite." }),
    Object.freeze({ id: "magnet", icon: "🧲", name: "Imán", desc: "Te pega al de delante media vuelta. Gasta mucha goma." }),
    Object.freeze({ id: "radio", icon: "📻", name: "Radio pirata", desc: "Orden falsa de boxes al rival. Puede ignorarla." }),
    Object.freeze({ id: "sabotage", icon: "🔧", name: "Sabotaje en boxes", desc: "Parada lenta si el rival para en 2 vueltas y media." }),
    Object.freeze({ id: "cloud", icon: "☁️", name: "Nube artificial", desc: "Llueve en el sector de atrás casi una vuelta. A ti también." }),
  ]);

  // Chaos bar is on when any chaos extra is active.
  function on(extras) {
    if (!isObj(extras)) return false;
    const c = extras.cannon;
    return !!((c && c !== "off") || extras.oil === true || extras.tricks === true);
  }

  // Safety Car / early and late laps lock the bar. Priority: early, late, neutral.
  function lock(leaderLap, totalLaps, neutral) {
    if (leaderLap <= K.LOCK_START) return "early";
    if (leaderLap > totalLaps - K.LOCK_END) return "late";
    if (neutral) return "neutral";
    return null;
  }

  // Deterministic [0, 1) from a seed, a key and a counter (same hash as gpRng in engine.js).
  function roll(seed, key, n) {
    let h = 2166136261;
    for (const ch of `${seed}|${key}|${n}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // Bar gained by an action: worse position and higher level gain more.
  function gain(kind, pos, n, lvl) {
    const base = K.GAIN[kind] || 0;
    const back = 1 + (K.BACK_BONUS * (pos - 1)) / Math.max(1, n - 1);
    const lv = 1 + K.LVL_GAIN * (lvl || 0);
    return Math.round(base * back * lv * 10) / 10;
  }

  // Chance (0..1) that the FIA penalizes a trick after `uses` uses; friend = FIA contact this GP.
  function fiaRisk(kind, uses, friend) {
    if (!FIA[kind]) return 0;
    const r = Math.min(K.FIA_CAP, FIA[kind] + K.FIA_STEP * (uses || 0));
    return r * (friend ? K.FIA_FRIEND : 1);
  }

  // Race third: 0 (first), 1, 2 (last).
  function sectorOf(frac) {
    const f = Number(frac);
    if (!isFinite(f)) return 0;
    return Math.min(2, Math.max(0, Math.floor(f * 3)));
  }

  function fresh(seed) {
    return { seed, bar: {}, uses: {}, ctr: {}, got: {}, pitN: {}, defN: {}, defBy: {}, aims: [], cloud: null, t: 0 };
  }

  // Keeps only values for known ids; always returns null-prototype maps.
  function idMap(src, ids, lo, hi) {
    const out = Object.create(null);
    if (!isObj(src)) return out;
    for (const id of ids) if (idOk(id) && has(src, id)) out[id] = numIn(src[id], lo, hi, 0);
    return out;
  }

  function pairMap(src, carIds) {
    const out = Object.create(null);
    if (!isObj(src)) return out;
    for (const a of carIds) {
      for (const b of carIds) {
        const k = `${a}>${b}`;
        if (a !== b && has(src, k)) out[k] = numIn(src[k], 0, 999, 0);
      }
    }
    return out;
  }

  // Whitelists the saved chaos state; returns a new object or null when unusable.
  function sanitize(o, teamIds, carIds) {
    if (!isObj(o)) return null;
    const seed = intIn(o.seed, 0, 4294967295, null);
    if (seed === null) return null;
    const tIds = Array.isArray(teamIds) ? teamIds.filter(idOk) : [];
    const cIds = Array.isArray(carIds) ? carIds.filter(idOk) : [];
    const carSet = new Set(cIds);

    const defBy = Object.create(null);
    if (isObj(o.defBy)) for (const c of cIds) if (has(o.defBy, c) && idOk(o.defBy[c]) && carSet.has(o.defBy[c])) defBy[c] = o.defBy[c];

    const aims = [];
    if (Array.isArray(o.aims)) {
      for (const a of o.aims) {
        if (aims.length >= 6) break;
        if (!isObj(a) || !idOk(a.from) || !idOk(a.to) || a.from === a.to) continue;
        if (!carSet.has(a.from) || !carSet.has(a.to)) continue;
        aims.push({ from: a.from, to: a.to, left: numIn(a.left, 0, 5, 0), grace: numIn(a.grace, 0, 1, 0) });
      }
    }

    let cloud = null;
    if (isObj(o.cloud)) {
      const sec = intIn(o.cloud.sec, 0, 2, null);
      const until = numIn(o.cloud.until, 0, 36000, null);
      if (sec !== null && until !== null) cloud = { sec, until };
    }

    return {
      seed,
      bar: idMap(o.bar, tIds, 0, 100),
      uses: idMap(o.uses, tIds, 0, 999),
      ctr: idMap(o.ctr, tIds, 0, 999),
      got: pairMap(o.got, cIds),
      pitN: idMap(o.pitN, cIds, 0, 999),
      defN: pairMap(o.defN, cIds),
      defBy,
      aims,
      cloud,
      t: numIn(o.t, 0, 5, 0),
    };
  }

  // Compact snapshot for guests (see lobby-core): short keys, bounded sizes.
  function sanitizeNet(o) {
    if (!isObj(o)) return null;
    const aims = [];
    if (Array.isArray(o.a)) {
      for (const a of o.a) {
        if (aims.length >= 6) break;
        if (!Array.isArray(a) || !idOk(a[0]) || !idOk(a[1])) continue;
        aims.push([a[0], a[1], numIn(a[2], 0, 5, 0)]);
      }
    }
    let c = null;
    if (Array.isArray(o.c) && o.c.length === 2) c = [intIn(o.c[0], 0, 2, 0), numIn(o.c[1], 0, 300, 0)];
    const t = [];
    if (Array.isArray(o.t)) {
      for (const row of o.t) {
        if (t.length >= 4) break;
        if (!Array.isArray(row) || !idOk(row[0])) continue;
        t.push([row[0], numIn(row[1], 0, 5, 0), numIn(row[2], 0, 5, 0), numIn(row[3], 0, 5, 0), numIn(row[4], 0, 5, 0)]);
      }
    }
    return {
      b: numIn(o.b, 0, 100, 0),
      u: numIn(o.u, 0, 999, 0),
      f: o.f === 1 ? 1 : 0,
      a: aims,
      c,
      t,
    };
  }

  const API = { K, COST, FIA, TRICKS, on, lock, roll, gain, fiaRisk, sectorOf, fresh, sanitize, sanitizeNet };

  if (typeof window !== "undefined") window.FMCaos = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
