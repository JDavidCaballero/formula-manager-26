// Pure race helpers for Formula Manager 26 (no DOM, no Date.now, no localStorage).
(function () {
  "use strict";

  const ID_RE = /^[A-Za-z0-9_\-]{1,40}$/;
  const TIRE_KEYS = ["S", "M", "H", "I", "W"];
  const KINDS = ["box", "engine", "limits", "swap", "retire", "pirate"];
  const PART_NAME = ["Motor", "Turbo", "Híbrido", "Batería", "Electrónica", "Caja"];
  const PU_MODES = ["save", "std", "max"];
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
    PU_MODE: Object.freeze({
      save: Object.freeze({ spd: 0.995, wear: 0.6, risk: 0.5 }),
      std: Object.freeze({ spd: 1, wear: 1, risk: 1 }),
      max: Object.freeze({ spd: 1.003, wear: 1.5, risk: 1.8 }),
    }),
    PU_PACE: Object.freeze({ push: 1.25, normal: 1, save: 0.8 }),
    PU_SC: 0.4,
    PU_ATTACK: 1.35,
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

  // Warning for the first stint of a plan that is longer than its dry tire can last
  function planWarning(tires, stints, wear) {
    for (const s of stints) {
      if (s.tire === "I" || s.tire === "W") continue;
      const max = Math.floor(lapsLeft(tires, s.tire, 100, wear)) + 1;
      if (s.len > max) return `⚠ ${tires[s.tire].name}: tramo de ${s.len} vueltas y aguanta unas ${max}. Riesgo de pinchazo.`;
    }
    return "";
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
    // add stops while the stints cannot cover the race distance
    const plan = [...compounds];
    const reach = () => plan.reduce((a, t) => a + lapsLeft(tires, t, 100, wear), 0);
    while (plan.length < 4 && reach() < L + 1) plan.push("M");
    const lives = plan.map((t) => lapsLeft(tires, t, 100, wear));
    const total = lives.reduce((a, b) => a + b, 0) || 1;
    const stops = [];
    let acc = 0;
    let prev = 1;
    for (let i = 0; i < plan.length - 1; i++) {
      acc += lives[i];
      const lap = Math.min(L - 1, Math.max(prev + 1, Math.max(2, Math.round((L * acc) / total))));
      stops.push({ lap, tire: plan[i + 1] });
      prev = lap;
    }
    return { startTire: plan[0], stops };
  }

  // Normal difficulty: same decisions, asked as open questions. States what is happening, never what pays off.
  const OPEN_TEXT = {
    sc: "Safety Car en pista. ¿Deberíamos considerar parar?",
    vsc: "Safety Car virtual. ¿Deberíamos considerar parar?",
    rainNow: "Está lloviendo y vamos con goma de seco. ¿Qué hacemos?",
    dry: "La pista se está secando y vamos con goma de mojado. ¿Qué hacemos?",
    worn: "La goma está muy gastada y puede pincharse. ¿Qué hacemos?",
  };
  function openDecisionText(d, name) {
    const tire = TIRE_NAME[d.tire] || d.tire;
    if (d.kind === "retire") {
      return { title: name, text: `Vamos P${d.pos} y ${PART_NAME[d.part] || "una pieza"} está al ${Math.round(d.n)}%. ¿Seguimos en carrera o paramos el auto?`, a: "Retirar el auto", b: "Seguir" };
    }
    if (d.kind === "box" || d.kind === "pirate") {
      // The fake order copies the planned-stop call; the missing lap number is its only hint
      if (d.kind === "pirate") return { title: `Box · ${name}`, text: `Toca la parada que anotaste, ${tire}. ¿La hacemos?`, a: `Parar: ${tire}`, b: "Seguir fuera" };
      if (d.why === "plan") return { title: `Box · ${name}`, text: `Vuelta ${Math.round(d.n)}: toca la parada que anotaste, ${tire}. ¿La hacemos?`, a: `Parar: ${tire}`, b: "Seguir fuera" };
      return { title: name, text: OPEN_TEXT[d.why] || "¿Deberíamos considerar parar?", a: `Parar: ${tire} (goma marcada en tu tarjeta)`, b: "Seguir fuera" };
    }
    if (d.kind === "engine") {
      const what = d.part >= 0 ? `${PART_NAME[d.part]} al ${Math.round(d.n)}% y calentándose.` : "El motor se está calentando.";
      return { title: name, text: `${what} Aflojar cuesta tiempo; seguir puede dañarlo. ¿Qué hago?`, a: "Aflojar", b: "Seguir a fondo" };
    }
    if (d.kind === "limits") {
      return { title: name, text: "Otro aviso por límites de pista y hay sanción. Aflojar cuesta tiempo. ¿Qué hago?", a: "Aflojar", b: "Seguir igual" };
    }
    return { title: name, text: `${d.other || "Tu compañero"} está pegado detrás. ¿Qué hacemos?`, a: `Dejar pasar a ${d.other || "tu compañero"}`, b: "Que peleen" };
  }

  function decisionText(d, name, open = false) {
    if (open) return openDecisionText(d, name);
    if (d.kind === "retire") {
      return {
        title: `Retirada · ${name}`,
        text: `Vas P${d.pos}, lejos de los puntos, y ${PART_NAME[d.part] || "una pieza"} está al ${Math.round(d.n)}%. Retirarte guarda piezas para el próximo GP.`,
        a: "Retirar el auto",
        b: "Seguir",
      };
    }
    const title = `${d.kind === "box" ? "Box" : d.kind === "engine" ? "Motor caliente" : d.kind === "limits" ? "Límites de pista" : "Orden de equipo"} · ${name}`;
    const tireName = TIRE_NAME[d.tire] || d.tire;
    if (d.kind === "pirate") {
      // No "Saldrías P…" tail on purpose: its absence is the hint that the call is fake.
      return {
        title: `Box · ${name}`,
        text: `¡Box, box, box! Entra esta vuelta. Ponemos ${tireName}.`,
        a: `Box: ${tireName}`,
        b: "Seguir fuera",
      };
    }
    const tail = ` Saldrías P${d.pos} (-${d.loss} s).`;
    if (d.kind === "box") {
      const why = (WHY_TEXT[d.why] || "").replace("{other}", d.other || "el rival");
      return { title, text: `${why}${tail}`, a: `Box: ${tireName}`, b: "Seguir fuera" };
    }
    if (d.kind === "engine" && d.part >= 0) {
      return {
        title: `${PART_NAME[d.part]} al límite · ${name}`,
        text: `${PART_NAME[d.part]} al ${Math.round(d.n)}%. Aflojar una vuelta cuesta cerca de 1 s. Si sigues, puede perder potencia y dañarse más.`,
        a: "Aflojar",
        b: "Seguir a fondo",
      };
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
      part: intIn(d.part, -1, 5, -1),
    };
  }

  // Live power-unit state: six health values, six spare values and the engine mode.
  function sanitizePuLive(o) {
    if (!isObj(o) || !Array.isArray(o.h) || o.h.length !== 6 || !o.h.every((x) => typeof x === "number" && isFinite(x))) return null;
    const h = o.h.map((x) => numIn(x, 0, 100, 0));
    const s = Array.isArray(o.s) && o.s.length === 6 && o.s.every((x) => typeof x === "number" && isFinite(x)) ? o.s.map((x) => numIn(x, 0, 100, 0)) : h.slice();
    const mode = PU_MODES.includes(o.mode) ? o.mode : "std";
    return { h, s, mode };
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
      out.push({ id: o.id, teamId: o.teamId, prog, lat: numIn(o.lat, -12, 12, 0), until, hit: o.hit.filter(idOk).slice(0, 30), slips: intIn(o.slips, 0, 9, 0) });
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
    { keys: "C / V", text: "Trucos piloto 1 / 2" },
    { keys: "B", text: "Blindaje cuando te apuntan" },
    { keys: "P", text: "Paradas y radar" },
    { keys: "Esc", text: "Menú" },
  ];

  // ERS: skill of the driver to manage the battery (0..1).
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  function ersSkill(c) {
    return clamp01((c.racecraft * 0.5 + c.experience * 0.3 + c.paceStat * 0.2 - 60) / 38);
  }
  // Battery cap and regen from the battery (h[3]) and electronics (h[2]) health.
  function ersCap(h) {
    return h ? 100 - Math.max(0, 60 - h[3]) * 0.6 : 100;
  }
  function ersRegen(h) {
    return h ? 1 - Math.max(0, 60 - h[2]) * 0.008 : 1;
  }
  // Automatic ERS: recharges in corners, spends on straights; keeps a target charge.
  function ersAuto({ ers, corner, skill, fight, lapsRem, regen }) {
    if (corner < 0.9) return { rate: (1.0 + 0.35 * skill) * regen * (ers > 75 ? 0.5 : 1), mult: 1 };
    const target = lapsRem <= 0 ? 3 : fight ? 22 : 55;
    const burn = ers <= 1 ? 0 : Math.min(2.4, Math.max(0, 0.35 + (ers - target) * 0.05));
    return { rate: -burn, mult: 1 + Math.min(1.3, burn) * 0.011 * (0.8 + 0.25 * skill) };
  }

  // Qualifying: risk levels (time, error chance and tyre/part wear per lap).
  const QRISK = Object.freeze({
    safe: Object.freeze({ sec: 0.12, err: 0.01, wear: 0.03 }),
    normal: Object.freeze({ sec: 0, err: 0.05, wear: 0.05 }),
    limit: Object.freeze({ sec: -0.16, err: 0.15, wear: 0.08 }),
  });
  function qualyErr(c, risk, wet) {
    const inexp = (100 - c.experience) / 100 * 0.25 * (risk === "limit" ? 1 : 0.3);
    const moraleLow = c.managed ? Math.max(0, 60 - c.morale) / 100 * 0.3 : 0;
    return Math.min(0.6, Math.max(0, QRISK[risk].err + inexp + moraleLow + (wet ? 0.04 : 0)));
  }
  // AI picks a risk from its appetite and a random draw u (0..1).
  function aiQualyRisk(riskAppetite, u) {
    if (u < 0.2) return "safe";
    if (u > 0.85 - riskAppetite * 0.5) return "limit";
    return "normal";
  }

  const API = {
    K,
    wearPerLap,
    lapsLeft,
    suggestTire,
    presetPlan,
    planWarning,
    decisionText,
    sanitizeDecision,
    sanitizeOil,
    parseAnswer,
    aiRisk,
    sanitizePuLive,
    ersSkill,
    ersCap,
    ersRegen,
    ersAuto,
    QRISK,
    qualyErr,
    aiQualyRisk,
    PART_NAME,
    KEYS,
  };

  if (typeof window !== "undefined") window.FMRace = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
