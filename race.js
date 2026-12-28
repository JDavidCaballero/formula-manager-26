// Pure race helpers for Formula Manager 26 (no DOM, no Date.now, no localStorage).
(function () {
  "use strict";

  const ID_RE = /^[A-Za-z0-9_\-]{1,40}$/;
  const TIRE_KEYS = ["S", "M", "H", "I", "W"];
  const KINDS = ["box", "engine", "limits", "swap"];
  const WHYS = ["plan", "undercut", "sc", "vsc", "rainSoon", "rainNow", "dry", "worn"];
  const TIRE_NAME = { S: "Blando", M: "Medio", H: "Duro", I: "Intermedio", W: "Lluvia" };
  const WET_LIMIT = 0.25;
  const WHY_TEXT = {
    plan: "Es la vuelta de parada que planeaste.",
    undercut: "Llevas rato detrás de {other} y tu goma ya pide cambio. Parar antes puede darte aire.",
    sc: "Safety Car: parar ahora cuesta casi la mitad.",
    vsc: "Safety Car virtual: parar ahora cuesta menos.",
    rainSoon: "El radar ve lluvia en unas 2 vueltas. Anticiparte ahorra una parada si acierta.",
    rainNow: "Ya llueve y vas con goma de seco: pierdes agarre cada vuelta.",
    dry: "La pista se seca y la goma de mojado se destruye.",
    worn: "La goma está al límite: pierdes ritmo y puedes pinchar.",
  };

  const K = Object.freeze({
    DEFEND_LAPS: 1,
    DEFEND_CD: 2,
    DEFEND_SPEED: 0.995,
    DEFEND_EDGE: 1.12,
    DEFEND_WEAR: 1.12,
    DEFEND_BREAK: 0.2,
    DEFEND_AI_RATE: 0.006,
    EASE_SPEED: 0.988,
    LIMP_SPEED: 0.93,
    SLIP_SPEED: 0.5,
    ENG_P: 0.04,
    ENG_RISK: 0.15,
    ENG_EASE: 1,
    ENG_LIMP: 1.1,
    LIM_P: 0.06,
    LIM_RISK: 0.2,
    LIM_PEN: 5,
    LIM_EASE: 0.8,
    OIL_LIFE_LAPS: 0.9,
    OIL_SLIP_P: 0.35,
    OIL_MAX_SLIPS: 2,
    OIL_AI_RATE: 0.0025,
    OIL_SLIP_WET: 0.5,
    OIL_SEC: 6,
    OIL_WEAR: 6,
    OIL_FIA_P: 0.25,
    OIL_FIA_PEN: 5,
    OIL_GAP: 1.5,
    DEC_SEC: 12,
    DEC_GAP_LAPS: 0.35,
    TAIL_LAPS: 1.3,
  });

  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  const r1 = (x) => Math.round(x * 10) / 10;
  const numIn = (x, lo, hi, def) => (typeof x === "number" && isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def);
  const intIn = (x, lo, hi, def) => {
    const n = numIn(x, lo, hi, null);
    return n === null ? def : Math.trunc(n);
  };
  const idOk = (x) => typeof x === "string" && ID_RE.test(x);

  function wearPerLap(tires, t, wear, mult = 1) {
    return tires[t].wearBase * wear * mult;
  }

  // Laps until the tire falls to 22% (never negative).
  function lapsLeft(tires, t, life, wear, mult = 1) {
    const per = wearPerLap(tires, t, wear, mult);
    if (!(per > 0)) return 999;
    return r1(Math.max(0, (life - 22) / per));
  }

  function suggestTire({ tires, weather, wear, lapsRem, used = [], hadRain = false }) {
    if (weather >= 0.58) return "W";
    if (weather >= 0.25) return "I";
    const ok = (t) => lapsLeft(tires, t, 100, wear) >= lapsRem * 0.95 && (hadRain || used.length > 1 || !used.includes(t));
    for (const t of ["S", "M", "H"]) if (ok(t)) return t;
    return hadRain || used.length > 1 || !used.includes("H") ? "H" : "M";
  }

  const PRESETS = { safe: ["M", "H"], balanced: ["S", "H"], push: ["S", "M", "S"] };

  // Splits L laps between the stints of a preset and returns the start tire and stops.
  function presetPlan(kind, { tires, L, wear, startsWet = false, heavy = false, forecast = [] }) {
    const compounds = PRESETS[kind] || PRESETS.balanced;
    if (startsWet) {
      const startTire = heavy ? "W" : "I";
      const stopTire = kind === "push" ? "S" : "M";
      for (let k = 3; k <= L - 1; k++) {
        const dry = forecast[k] < WET_LIMIT && (k + 1 >= forecast.length || forecast[k + 1] < WET_LIMIT);
        if (dry) return { startTire, stops: [{ lap: k, tire: stopTire }] };
      }
      return { startTire, stops: [] };
    }
    const lives = compounds.map((t) => lapsLeft(tires, t, 100, wear));
    const total = lives.reduce((a, b) => a + b, 0) || 1;
    const stops = [];
    let acc = 0;
    let prev = 1;
    for (let i = 0; i < compounds.length - 1; i++) {
      acc += lives[i];
      const lap = Math.min(L - 1, Math.max(prev + 1, Math.max(2, Math.round((L * acc) / total))));
      stops.push({ lap, tire: compounds[i + 1] });
      prev = lap;
    }
    return { startTire: compounds[0], stops };
  }

  function decisionText(d, name) {
    const title = `${d.kind === "box" ? "Box" : d.kind === "engine" ? "Motor caliente" : d.kind === "limits" ? "Límites de pista" : "Orden de equipo"} · ${name}`;
    const tireName = TIRE_NAME[d.tire] || d.tire;
    const tail = ` Saldrías P${d.pos} (-${d.loss} s).`;
    if (d.kind === "box") {
      const why = (WHY_TEXT[d.why] || "").replace("{other}", d.other || "el rival");
      return { title, text: `${why}${tail}`, a: `Box: ${tireName}`, b: "Seguir fuera" };
    }
    if (d.kind === "engine") {
      return {
        title,
        text: "Aflojar una vuelta cuesta cerca de 1 s. Si sigues, 15% de quedarte sin potencia y perder unos 7 s.",
        a: "Aflojar",
        b: "Seguir a fondo",
      };
    }
    if (d.kind === "limits") {
      return {
        title,
        text: "Un aviso más y hay sanción. Aflojar cuesta cerca de 1 s. Si sigues, 20% de +5 s.",
        a: "Aflojar",
        b: "Arriesgar",
      };
    }
    return { title, text: `${d.other || "Tu compañero"} viene detrás con más ritmo.`, a: `Dejar pasar a ${d.other || "tu compañero"}`, b: "Que peleen" };
  }

  // Whitelists every decision field; returns a new object or null when unusable.
  function sanitizeDecision(d) {
    if (!isObj(d)) return null;
    const kind = KINDS.includes(d.kind) ? d.kind : null;
    const id = intIn(d.id, 1, 1e9, null);
    if (!kind || id === null || !idOk(d.carId)) return null;
    const why = kind === "box" ? (WHYS.includes(d.why) ? d.why : null) : null;
    if (kind === "box" && !why) return null;
    return {
      id,
      kind,
      carId: d.carId,
      why,
      tire: TIRE_KEYS.includes(d.tire) ? d.tire : "M",
      pos: intIn(d.pos, 1, 30, 1),
      loss: intIn(d.loss, 0, 90, 0),
      n: numIn(d.n, 0, 999, 0),
      other: typeof d.other === "string" ? d.other.replace(/[^\p{L}\p{N} _.-]/gu, "").slice(0, 12) : "",
      left: numIn(d.left, 0, 60, 0),
    };
  }

  // Keeps only well-formed oil slicks (max 14).
  function sanitizeOil(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const o of arr) {
      if (out.length >= 14) break;
      if (!isObj(o) || !idOk(o.id) || !idOk(o.teamId)) continue;
      const prog = numIn(o.prog, -5, 500, null);
      const until = numIn(o.until, 0, 36000, null);
      if (prog === null || until === null || !Array.isArray(o.hit)) continue;
      out.push({ id: o.id, teamId: o.teamId, prog, until, hit: o.hit.filter(idOk).slice(0, 30), slips: intIn(o.slips, 0, 9, 0) });
    }
    return out;
  }

  // "12-a" -> { id: 12, opt: "a" }, anything else -> null.
  function parseAnswer(val) {
    if (typeof val !== "string" || !/^\d{1,9}-[ab]$/.test(val)) return null;
    const [id, opt] = val.split("-");
    return { id: parseInt(id, 10), opt };
  }

  // True when the AI decides to take the risk (more likely in a fight).
  function aiRisk(kind, { gapAhead, gapBehind, risk }, rnd) {
    const fight = gapAhead < 1.2 || gapBehind < 1.2;
    const prob = (fight ? 0.65 : 0.15) + (numIn(risk, 0, 1, 0)) * 0.3;
    return rnd() < prob;
  }

  const KEYS = [
    { keys: "1 / 2", text: "Responder la radio" },
    { keys: "Espacio", text: "Pausar o seguir" },
    { keys: "+ / -", text: "Velocidad" },
    { keys: "Q W E", text: "Ritmo piloto 1: ahorrar, normal, empujar" },
    { keys: "A S D", text: "Ritmo piloto 2: ahorrar, normal, empujar" },
    { keys: "R / F", text: "Boxes piloto 1 / 2" },
    { keys: "T / G", text: "Defender piloto 1 / 2" },
    { keys: "P", text: "Paradas y radar" },
    { keys: "Esc", text: "Menú" },
  ];

  const API = {
    K,
    wearPerLap,
    lapsLeft,
    suggestTire,
    presetPlan,
    decisionText,
    sanitizeDecision,
    sanitizeOil,
    parseAnswer,
    aiRisk,
    KEYS,
  };

  if (typeof window !== "undefined") window.FMRace = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
