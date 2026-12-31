// Pure career rules for Formula Manager 26 (no DOM, no Date.now, no localStorage).
(function () {
  "use strict";

  const ID_RE = /^[A-Za-z0-9_\-]{1,40}$/;
  const ACT_RE = /^[A-Za-z0-9_\-]{1,60}$/;

  const r2 = (x) => Math.round(x * 100) / 100;
  const r1 = (x) => Math.round(x * 10) / 10;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
  const num = (x, lo, hi, def) => (typeof x === "number" && isFinite(x) ? clamp(x, lo, hi) : def);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const safeKey = (k) => ID_RE.test(k) && k !== "__proto__";

  // Catalog access through typeof guards (data.js may not be loaded).
  const circuits = () => (typeof CIRCUITS !== "undefined" ? CIRCUITS : []);
  const teamsList = () => (typeof TEAMS !== "undefined" ? TEAMS : []);
  const sponsors = () => (typeof SPONSOR_POOL !== "undefined" ? SPONSOR_POOL : []);
  const greyCat = () => (typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : []);
  const fiaCat = () => (typeof FIA_RULE_PROPOSALS !== "undefined" ? FIA_RULE_PROPOSALS : []);
  const binottoCal = () => (typeof BINOTTO_CALENDARS !== "undefined" ? BINOTTO_CALENDARS : {});

  const greyPart = (id) => greyCat().find((g) => g.id === id) || null;
  const greyOk = (id) => typeof id === "string" && greyPart(id) !== null;
  const sponsorOk = (id) => typeof id === "string" && sponsors().some((s) => s.id === id);
  const fiaIds = () => fiaCat().map((p) => p.id);
  const RULE_IDS = [
    "doubleFinale",
    "reverseTop8",
    "twoStopsDry",
    "noDRS",
    "underdogSub",
    "strictLimits",
    "coldTires",
    "leaderBallast",
    "sprintBonus",
    "costCapFlex",
  ];
  const OFFER_KINDS = ["shell", "plans", "radar", "tires"];
  const OFFER_PRICE = { shell: 0.9, plans: 1.8, radar: 0.6, tires: 1.2 };
  const INSPECT_KINDS = ["clean", "fine", "confiscate", "dsq", "none"];

  const PRESETS = [
    { id: "casual", icon: "🏁", name: "Casual", desc: "Correr y sumar puntos, sin papeleo.", mgmt: false, shady: false, extras: {}, len: 5 },
    { id: "manager", icon: "🏭", name: "Manager", desc: "Presupuesto, fábrica, ingenieros y una meta por temporada.", mgmt: true, shady: false, extras: { qualy: true }, len: 12 },
    { id: "binotto", icon: "👓", name: "Mattia Binotto", desc: "Todo lo de Manager, más piezas grises, sobornos, cañón y trucos.", mgmt: true, shady: true, extras: { qualy: true, cannon: "normal", tricks: true }, len: 12 },
  ];

  const EXTRAS = [
    { id: "cannon", icon: "🪖", name: "Cañón T-34", desc: "Cuesta casi toda la barra de caos. El rival tiene 2 s para reaccionar y la FIA puede sancionarte.", options: ["off", "normal", "total"] },
    { id: "tricks", icon: "🃏", name: "Trucos sucios", desc: "Humo, blindaje, imán, radio pirata, sabotaje y nube. Se pagan con la barra de caos." },
    { id: "oil", icon: "🛢️", name: "Mancha de aceite", desc: "Se paga con la barra de caos. Quien pise la mancha puede patinar, tú también." },
    { id: "reverseTop8", icon: "🔄", name: "Parrilla invertida", desc: "Los 8 primeros invierten su parrilla tras la Q3." },
    { id: "noDRS", icon: "🚫", name: "Sin DRS", desc: "Adelantar cuesta más." },
    { id: "twoStopsDry", icon: "🔧", name: "2 paradas obligatorias", desc: "En seco hay que parar al menos dos veces o recibes +20 s." },
    { id: "qualy", icon: "⏱️", name: "Clasificación Q3", desc: "La parrilla se decide en clasificación." },
    { id: "crazyRain", icon: "🌧️", name: "Lluvia loca", desc: "Lloverá seguro, pero nadie sabe cuándo." },
    { id: "equalCars", icon: "⚖️", name: "Autos iguales", desc: "Todos los equipos tienen el mismo coche base." },
    { id: "mechChaos", icon: "💥", name: "Caos mecánico", desc: "Las averías son cuatro veces más frecuentes." },
    { id: "doubleFinale", icon: "✨", name: "Final con puntos dobles", desc: "El último GP puntúa doble.", careerOnly: true },
  ];

  const DEV = { carStep: 1.2, carMax: 9.6, carBase: 2.6, carGrowth: 1.33, soloFactor: 0.55 };
  const SEASON_LENS = [5, 12, 24];

  const STAFF = [
    { id: "tech", icon: "👷", name: "Jefe técnico", desc: "8% menos en cada mejora, por nivel." },
    { id: "strat", icon: "🧠", name: "Estratega", desc: "+4 de radar por nivel: pronósticos más precisos." },
    { id: "pit", icon: "🔧", name: "Jefe de boxes", desc: "+3 en boxes por nivel: paradas más rápidas." },
  ];

  const STAT_SPEC = {
    reliability: { field: "reliability", add: 3, max: 98, base: 1.6, exp: (v) => (v - 80) / 3 },
    pitSkill: { field: "pitSkill", add: 3, max: 98, base: 1.4, exp: (v) => (v - 80) / 3 },
    strategyIQ: { field: "strategyIQ", add: 4, max: 98, base: 1.4, exp: (v) => (v - 76) / 4 },
  };

  // ---------- Config ----------

  // `easy` is the difficulty: true = the engineer suggests plans and stops, false (default, old saves too) = Normal.
  function sanitizeExtras(x) {
    const src = isObj(x) ? x : {};
    const out = { easy: src.easy === true };
    for (const e of EXTRAS) {
      if (e.id === "cannon") out.cannon = e.options.includes(src.cannon) ? src.cannon : "off";
      else out[e.id] = src[e.id] === true;
    }
    return out;
  }

  function sanitizeConfig(c) {
    const src = isObj(c) ? c : {};
    const mgmt = src.mgmt === true;
    const shady = mgmt && src.shady === true;
    let preset = PRESETS.some((p) => p.id === src.preset) ? src.preset : "casual";
    if (preset === "binotto" && !shady) preset = "manager";
    if (preset === "manager" && !mgmt) preset = "casual";
    const extras = sanitizeExtras(src.extras);
    if (mgmt) extras.equalCars = false;
    const len = SEASON_LENS.includes(src.len) ? src.len : 12;
    return { preset, mgmt, shady, extras, len };
  }

  // Same test as FMCaos.on (caos.js is not imported here).
  function chaosExtras(extras) {
    if (!isObj(extras)) return false;
    return !!((extras.cannon && extras.cannon !== "off") || extras.oil === true || extras.tricks === true);
  }

  const lenScale = (len) => (len <= 5 ? 1.35 : len <= 15 ? 1 : 0.7);

  // ---------- Career and accounts ----------

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  function newCareer(o = {}) {
    const cfg = sanitizeConfig(o.config);
    const teams = Array.isArray(o.teams) ? o.teams : teamsList();
    const seasonLen = SEASON_LENS.includes(o.seasonLen) ? o.seasonLen : cfg.len;
    const teamPts = {};
    const driverPts = {};
    const teamsDev = {};
    for (const t of teams) {
      teamPts[t.id] = 0;
      teamsDev[t.id] = {
        carPerf: t.carPerf,
        reliability: t.reliability ?? 85,
        pitSkill: t.pitSkill,
        strategyIQ: t.strategyIQ,
        greyPartId: null,
        puSpec: [0, 0, 0, 0, 0, 0],
        ...(cfg.mgmt ? { pu: [newPu(), newPu()], puFund: 1 } : {}),
      };
      for (const d of t.drivers || []) driverPts[d.code] = 0;
    }
    const calendarIds = Array.isArray(o.calendarIds)
      ? o.calendarIds.slice()
      : (binottoCal()[seasonLen] || []).slice();
    const activeRules = {};
    for (const r of RULE_IDS) activeRules[r] = false;
    return {
      v: 2,
      seed: 1 + Math.floor(Math.random() * 1e9),
      active: true,
      preset: cfg.preset,
      mgmt: cfg.mgmt,
      shady: cfg.shady,
      extras: cfg.extras,
      season: 1,
      seasonLen,
      calendarIds,
      roundIdx: 0,
      driverPts,
      teamPts,
      teamsDev,
      activeRules,
      mp: null,
      accounts: { host: null, guest: null },
      council: null,
      feed: [],
      lastGp: { host: null, guest: null },
      gpDone: false,
      seasonOver: false,
      wx: null,
    };
  }

  function availableSponsors(perf) {
    const all = sponsors();
    let list = all.filter((s) => perf >= s.minPerf);
    if (list.length < 3) list = all.slice();
    const n = list.length;
    if (n > 3) return [list[0], list[Math.floor((n - 1) / 2)], list[n - 1]];
    return list;
  }

  function goalFor(career, teamId) {
    const entries = Object.keys(career.teamsDev)
      .map((id) => [id, career.teamsDev[id].carPerf])
      .sort((a, b) => b[1] - a[1]);
    const n = entries.length;
    const idx = entries.findIndex((e) => e[0] === teamId);
    const rank = idx < 0 ? n : idx + 1;
    return Math.min(n - 1, rank + 1);
  }

  function rollOffers(career, rng = Math.random) {
    const kinds = OFFER_KINDS.filter((k) => k !== "shell" || (career.extras && career.extras.cannon !== "off"));
    const n = Math.min(kinds.length, 2 + Math.floor(rng() * 2));
    return shuffle(kinds, rng)
      .slice(0, n)
      .map((kind, i) => ({ id: "o" + i + kind, kind, costM: OFFER_PRICE[kind] }));
  }

  function rollGpSponsors(career, teamId, rng = Math.random) {
    const dev = career && career.teamsDev ? career.teamsDev[teamId] : null;
    const perf = dev ? dev.carPerf : 85;
    const all = sponsors();
    if (!all.length) return [];
    let eligible = all.filter((s) => perf >= (s.minPerf || 0) && perf <= (s.maxPerf || 999));
    if (eligible.length < 3) {
      const rest = all.filter((s) => !eligible.includes(s) && perf >= (s.minPerf || 0));
      eligible = eligible.concat(rest);
    }
    if (eligible.length < 3) {
      const rest = all.filter((s) => !eligible.includes(s));
      eligible = eligible.concat(rest);
    }
    const picks = shuffle(eligible, rng).slice(0, 3);
    const statusMult = clamp(1.16 - (perf - 82) * 0.018, 0.78, 1.22);
    return picks.map((s) => {
      const jitter = 0.85 + rng() * 0.34;
      return { id: s.id, rewardM: r2(s.rewardM * statusMult * jitter) };
    });
  }

  function newAccount(team, career, cars, rng = Math.random) {
    const dev = career.teamsDev[team.id];
    const perf = dev ? dev.carPerf : team.carPerf;
    const gpSponsors = rollGpSponsors(career, team.id, rng);
    const list = availableSponsors(perf);
    const pick = list.length > 1 ? list[1] : list[0];
    const acc = {
      teamId: team.id,
      cars: cars.slice(),
      budgetM: r2((team.baseBudget || 9) * (cars.length === 1 ? 0.5 : 1)),
      morale: [82, 82],
      carBonus: [0, 0],
      pending: [],
      carDone: false,
      puSpecDone: false,
      greyParts: [],
      t34Ammo: 0,
      sponsorId: gpSponsors[0] ? gpSponsors[0].id : (pick ? pick.id : null),
      gpSponsors,
      protestsLeft: 2,
      reprimands: 0,
      protestTargetId: null,
      suspicion: 0,
      staff: { tech: 0, strat: 0, pit: 0 },
      inspector: false,
      tipped: false,
      tipTeamId: null,
      intel: false,
      softWear: false,
      chaosLv: 0,
      chaosFia: false,
      offers: [],
      strikes: 0,
      goalPos: goalFor(career, team.id),
      spentM: 0,
    };
    if (career.shady) acc.offers = rollOffers(career, rng);
    return acc;
  }

  function bakeAccount(career, acc) {
    const dev = career.teamsDev[acc.teamId];
    if (!dev) return;
    const avg = (acc.carBonus[0] + acc.carBonus[1]) / 2;
    dev.carPerf = r2(Math.min(99.5, dev.carPerf + avg));
  }

  function mergeGuest(host, guest) {
    const i = guest.cars[0];
    host.budgetM = r2(host.budgetM + guest.budgetM);
    host.carBonus[i] = guest.carBonus[i];
    host.morale[i] = guest.morale[i];
    host.cars = [0, 1];
    host.t34Ammo = Math.min(2, host.t34Ammo + guest.t34Ammo);
    host.greyParts = [...new Set([...host.greyParts, ...guest.greyParts])].slice(0, 2);
    host.pending = host.pending.concat(guest.pending);
    host.carDone = host.carDone || guest.carDone;
    host.puSpecDone = host.puSpecDone || guest.puSpecDone;
    host.protestsLeft = Math.max(host.protestsLeft ?? 2, guest.protestsLeft ?? 2);
    host.protestTargetId = host.protestTargetId || guest.protestTargetId || null;
    host.suspicion = Math.max(host.suspicion, guest.suspicion);
    for (const k of ["inspector", "tipped", "intel", "softWear", "chaosFia"]) host[k] = host[k] || guest[k];
    host.chaosLv = Math.max(host.chaosLv || 0, guest.chaosLv || 0);
    host.tipTeamId = host.tipTeamId || guest.tipTeamId;
    for (const k of ["tech", "strat", "pit"]) host.staff[k] = Math.max(host.staff[k], guest.staff[k]);
  }

  function splitHost(host) {
    const g = JSON.parse(JSON.stringify(host));
    const total = host.budgetM;
    const half = r2(total / 2);
    const b1 = host.carBonus[1];
    host.budgetM = half;
    g.budgetM = r2(total - half);
    host.cars = [0];
    g.cars = [1];
    g.t34Ammo = 0;
    g.greyParts = host.greyParts.slice(1, 2);
    host.greyParts = host.greyParts.slice(0, 1);
    host.carBonus = [host.carBonus[0], 0];
    g.carBonus = [0, b1];
    g.carDone = host.carDone;
    g.puSpecDone = host.puSpecDone;
    g.protestsLeft = 2;
    g.reprimands = 0;
    g.protestTargetId = null;
    g.staff = { tech: 0, strat: 0, pit: 0 };
    g.chaosLv = 0;
    g.chaosFia = false;
    host.pending = host.pending.filter((p) => p.cars.includes(0)).map((p) => ({ cars: [0], bonus: p.bonus }));
    g.pending = g.pending.filter((p) => p.cars.includes(1)).map((p) => ({ cars: [1], bonus: p.bonus }));
    return g;
  }

  function ensureAccounts(career, o = {}, rng = Math.random) {
    const mp = o.mp === "rivals" || o.mp === "coop" ? o.mp : null;
    const prevMp = career.mp;
    if (!career.mgmt) {
      career.mp = mp;
      return career;
    }
    ensurePu(career);
    const teams = Array.isArray(o.teams) ? o.teams : teamsList();
    const teamOf = (id) => teams.find((t) => t.id === id) || null;
    const hostTeamId = o.hostTeamId;
    const guestTeamId = o.guestTeamId || null;
    const acc = career.accounts;

    // a) leaving coop: merge guest into host
    if (acc.guest && prevMp === "coop" && mp !== "coop") {
      if (acc.host) mergeGuest(acc.host, acc.guest);
      else {
        acc.host = acc.guest;
        acc.host.cars = [0, 1];
      }
      acc.guest = null;
    }
    // b) bake guest into team development
    if (acc.guest && ((mp === "coop" && prevMp !== "coop") || (mp === "rivals" && guestTeamId && acc.guest.teamId !== guestTeamId))) {
      bakeAccount(career, acc.guest);
      acc.guest = null;
    }
    // c) host missing or different team
    if (!acc.host || acc.host.teamId !== hostTeamId) {
      const t = teamOf(hostTeamId);
      if (t) acc.host = newAccount(t, career, [0, 1], rng);
    }
    // d) entering coop: split host into two accounts
    if (mp === "coop" && !acc.guest && acc.host) {
      acc.guest = splitHost(acc.host);
    }
    // e) rivals: new guest account for its own team
    if (mp === "rivals" && !acc.guest && guestTeamId && guestTeamId !== hostTeamId) {
      const t = teamOf(guestTeamId);
      if (t) acc.guest = newAccount(t, career, [0, 1], rng);
    }

    const dormant = prevMp === "rivals" && mp === null && !!acc.guest;
    if (!dormant) career.mp = mp;
    return career;
  }

  function greyBonus(acc) {
    return acc.greyParts.reduce((s, id) => s + (greyPart(id) ? greyPart(id).perfBonus : 0), 0);
  }

  function effective(career, teamId, idx) {
    const dev = career.teamsDev && career.teamsDev[teamId];
    if (!dev) return null;
    const accs = career.accounts || {};
    const acc = [accs.host, accs.guest].find((a) => a && a.teamId === teamId && a.cars.includes(idx)) || null;
    if (!acc || !career.mgmt) {
      const g = dev.greyPartId ? greyPart(dev.greyPartId) : null;
      const bonus = acc ? 0 : g ? g.perfBonus : 0;
      return {
        carPerf: Math.min(104, dev.carPerf + bonus),
        reliability: dev.reliability,
        pitSkill: dev.pitSkill,
        strategyIQ: dev.strategyIQ,
        morale: 80,
        wearMult: 1,
        managed: false,
      };
    }
    const st = acc.staff;
    return {
      carPerf: Math.min(104, dev.carPerf + acc.carBonus[idx] + greyBonus(acc)),
      reliability: dev.reliability,
      pitSkill: Math.min(99, dev.pitSkill + 3 * st.pit),
      strategyIQ: Math.min(99, dev.strategyIQ + 4 * st.strat + (acc.intel ? 15 : 0)),
      morale: acc.morale[idx],
      wearMult: acc.softWear ? 0.85 : 1,
      managed: true,
    };
  }

  // ---------- Components ----------

  const PARTS = ["ice", "tc", "mgu", "bat", "ecu", "gbx"];
  const PU = {
    cost: [0.6, 0.35, 0.35, 0.3, 0.2, 0.4],
    wear: [17, 16, 14, 13, 10, 18],
    perf: [2.2, 1.4, 0, 0, 0, 1.0],
    share: [0.3, 0.2, 0.12, 0.1, 0.12, 0.16],
    fixShare: 0.45,
    fixAdd: 30,
    fixMax: 80,
    penStep: 5,
    penMax: 4,
    back: 99,
    distM: 0.35,
  };
  const PART_INFO = [
    {
      id: "ice",
      icon: "🔥",
      name: "Motor de combustión",
      short: "ICE",
      desc: "Potencia. Gastado, el auto pierde ritmo.",
      upName: "I+D Combustión (ICE)",
      upTip: "Más caballos en rectas largas. Brilla en Monza, Spa, Bakú, Jeddah y Las Vegas; poco efecto en Mónaco.",
    },
    {
      id: "tc",
      icon: "🌀",
      name: "Turbo",
      short: "TC",
      desc: "Potencia en rectas y altura.",
      upName: "I+D Turbocompresor (TC)",
      upTip: "Empuje en curvas rápidas y circuitos en altitud (México, Austria, Silverstone, Suzuka, Spa).",
    },
    {
      id: "mgu",
      icon: "⚡",
      name: "Híbrido (MGU)",
      short: "MGU",
      desc: "Recarga la batería al frenar.",
      upName: "I+D Híbrido (MGU-K)",
      upTip: "Tracción eléctrica saliendo de curvas lentas y +10% recarga de batería ERS por nivel (clave en Mónaco, Singapur, Montreal).",
    },
    {
      id: "bat",
      icon: "🔋",
      name: "Batería",
      short: "BAT",
      desc: "Cuánta energía cabe.",
      upName: "I+D Batería (ES)",
      upTip: "+6% potencia extra y menor gasto al usar ERS en Atacar, ideal para adelantar con o sin DRS.",
    },
    {
      id: "ecu",
      icon: "🧠",
      name: "Electrónica",
      short: "ECU",
      desc: "Avisos y fallos de motor.",
      upName: "I+D Electrónica (ECU)",
      upTip: "Mapas de par suaves: -4% desgaste de neumáticos y -10% probabilidad de avería eléctrica por nivel.",
    },
    {
      id: "gbx",
      icon: "⚙️",
      name: "Caja de cambios",
      short: "CAJA",
      desc: "Aceleración y abandonos.",
      upName: "I+D Caja de Cambios",
      upTip: "Cambios ultra-rápidos y agilidad en sectores lentos/callejeros (Mónaco, Hungría, Singapur, Zandvoort).",
    },
  ];
  // Per circuit: [engine load, gearbox load]
  const PU_LOAD = {
    monza: [1.25, 1],
    baku: [1.2, 1.1],
    spa: [1.2, 1],
    lasvegas: [1.2, 1],
    jeddah: [1.2, 1],
    mexico: [1.15, 1],
    bahrain: [1.1, 1],
    montreal: [1.1, 1.15],
    shanghai: [1.05, 1],
    austria: [1.05, 1],
    silverstone: [1.05, 1],
    interlagos: [1.05, 1],
    austin: [1, 1.05],
    barcelona: [0.95, 1],
    zandvoort: [0.85, 1],
    hungary: [0.8, 1.1],
    singapore: [0.8, 1.2],
    monaco: [0.7, 1.25],
  };

  const puLoad = (circuitId) => (own(PU_LOAD, circuitId) ? PU_LOAD[circuitId] : [1, 1]);
  const puQuota = (len) => (len <= 5 ? 2 : len <= 15 ? 3 : 5);
  const puWearScale = (len) => (len <= 5 ? 1.3 : len <= 15 ? 1 : 0.85);
  const carFactor = (perf) => clamp(1 + (perf - 86) * 0.04, 0.7, 1.5);

  // One set = one power unit per car: fitted (h) and spare (s) health per part.
  function newPu() {
    const six = (v) => PARTS.map(() => v);
    return { h: six(100), s: six(null), hf: six(0), sf: six(0), u: six(1), pen: 0 };
  }

  function sanitizePu(raw) {
    if (!Array.isArray(raw) || raw.length !== 2 || !raw.every(isObj)) return [newPu(), newPu()];
    const arr = (v, f) => PARTS.map((_, i) => f(Array.isArray(v) ? v[i] : undefined));
    const flag = (v) => (v === 1 ? 1 : 0);
    return raw.map((x) => ({
      h: arr(x.h, (v) => num(v, 0, 100, 100)),
      s: arr(x.s, (v) => num(v, 0, 100, null)),
      hf: arr(x.hf, flag),
      sf: arr(x.sf, flag),
      u: arr(x.u, (v) => Math.round(num(v, 1, 20, 1))),
      pen: Math.round(num(x.pen, 0, 12, 0)),
    }));
  }

  function ensurePu(career) {
    if (!career || !career.teamsDev) return career;
    for (const id of Object.keys(career.teamsDev)) {
      const d = career.teamsDev[id];
      if (!Array.isArray(d.puSpec) || d.puSpec.length !== PARTS.length) {
        d.puSpec = PARTS.map(() => 0);
      }
      if (career.mgmt && (!Array.isArray(d.pu) || d.pu.length !== 2)) {
        d.pu = [newPu(), newPu()];
        d.puFund = 1;
      }
    }
    return career;
  }

  function circuitPuProfile(circuit) {
    const c = typeof circuit === "string" ? circuits().find((x) => x.id === circuit) : circuit;
    const cid = c && c.id ? c.id : "";
    const load = puLoad(cid);
    const drsLen =
      c && Array.isArray(c.drsZones)
        ? c.drsZones.reduce((s, z) => s + (Array.isArray(z) && z.length >= 2 ? Math.max(0, z[1] - z[0]) : 0), 0)
        : 0.22;
    const slowSharp =
      c && Array.isArray(c.slowZones)
        ? c.slowZones.reduce((s, z) => s + Math.max(0, 0.75 - (z && typeof z.mult === "number" ? z.mult : 0.6)), 0)
        : 1.0;
    const straightWeight = clamp(1.0 + (load[0] - 1) * 1.5 + (drsLen - 0.22) * 0.5, 0.4, 1.5);
    const techWeight = clamp(0.8 + (1 - load[0]) * 0.95 + (load[1] - 1) * 0.8 + (slowSharp - 1.0) * 0.2, 0.4, 1.5);
    const altFastWeight = clamp(0.7 + 0.45 * load[0], 0.4, 1.5);
    return { straightWeight: r2(straightWeight), techWeight: r2(techWeight), altFastWeight: r2(altFastWeight) };
  }

  function circuitPuBonus(career, teamId, circuit) {
    const prof = circuitPuProfile(circuit);
    const dev = career && career.teamsDev ? career.teamsDev[teamId] : null;
    const spec = dev && Array.isArray(dev.puSpec) ? dev.puSpec : [0, 0, 0, 0, 0, 0];
    let perfDelta =
      (spec[0] || 0) * 0.48 * prof.straightWeight +
      (spec[1] || 0) * 0.38 * prof.altFastWeight +
      (spec[2] || 0) * 0.32 * prof.techWeight +
      (spec[5] || 0) * 0.44 * prof.techWeight;
    if (career && career.activeRules && career.activeRules.leaderBallast && career.roundIdx > 0 && career.teamPts) {
      const mine = career.teamPts[teamId] || 0;
      if (mine > 0) {
        const sortedIds = Object.keys(career.teamPts)
          .filter((id) => (career.teamPts[id] || 0) > 0)
          .sort(
            (a, b) =>
              (career.teamPts[b] || 0) - (career.teamPts[a] || 0) ||
              ((career.teamsDev && career.teamsDev[b] ? career.teamsDev[b].carPerf : 0) -
                (career.teamsDev && career.teamsDev[a] ? career.teamsDev[a].carPerf : 0))
          );
        if (sortedIds.slice(0, 2).includes(teamId)) perfDelta -= 1.2;
      }
    }
    return {
      perfDelta: r2(perfDelta),
      ersRegenMult: r2(1 + (spec[2] || 0) * 0.1),
      ersAttackMult: r2(1 + (spec[3] || 0) * 0.06),
      tireWearMult: r2(1 - (spec[4] || 0) * 0.035),
      mechRiskMult: r2(1 - (spec[4] || 0) * 0.09),
      profile: { straightWeight: prof.straightWeight, techWeight: prof.techWeight },
    };
  }

  function puOf(career, teamId, idx) {
    if (!career || !career.mgmt || !career.teamsDev) return null;
    const d = career.teamsDev[teamId];
    if (!d || !Array.isArray(d.pu) || d.pu.length !== 2) return null;
    return d.pu[idx] || null;
  }

  // ---- Physics (pure) ----

  function puLoss(h) {
    return PARTS.reduce((t, _, i) => t + PU.perf[i] * clamp((75 - h[i]) / 75, 0, 1), 0);
  }
  const puPartRisk = (x) => 0.7 + 22 * Math.pow(1 - x / 100, 4);
  function puRisk(h) {
    return PARTS.reduce((t, _, i) => t + PU.share[i] * puPartRisk(h[i]), 0);
  }
  function puWorst(h) {
    let w = 0;
    for (let i = 1; i < h.length; i++) if (h[i] < h[w]) w = i;
    return w;
  }
  function puFailPart(h, rnd = Math.random) {
    const w = PARTS.map((_, i) => PU.share[i] * puPartRisk(h[i]));
    let r = rnd() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < w.length; i++) {
      r -= w[i];
      if (r <= 0) return i;
    }
    return w.length - 1;
  }
  // Health lost over a full race at normal pace.
  function puWearRate(i, circuitId, len) {
    const load = puLoad(circuitId);
    const f = i === 4 ? 1 : i === 5 ? load[1] : load[0];
    return PU.wear[i] * puWearScale(len) * f;
  }
  const puPlaces = (pen) => (pen <= 0 ? 0 : pen >= PU.penMax ? PU.back : pen * PU.penStep);

  // ---- Costs and actions ----

  function puPartCost(career, teamId, op, part) {
    if (op === "swap") return 0;
    const dev = career.teamsDev && career.teamsDev[teamId];
    const base = PU.cost[part] * carFactor(dev ? dev.carPerf : 86);
    return r2(op === "fix" ? base * PU.fixShare : base);
  }

  // Applies one part action to a set. Payment is done by the caller; returns the act cost.
  function puDo(career, teamId, idx, op, part) {
    const set = puOf(career, teamId, idx);
    if (!set) return 0;
    const i = part;
    if (op === "swap") {
      [set.h[i], set.s[i]] = [set.s[i], set.h[i]];
      [set.hf[i], set.sf[i]] = [set.sf[i], set.hf[i]];
    } else if (op === "fix") {
      set.h[i] = Math.min(PU.fixMax, set.h[i] + PU.fixAdd);
      set.hf[i] = 1;
    } else {
      if (set.s[i] === null || set.h[i] > set.s[i]) {
        set.s[i] = set.h[i];
        set.sf[i] = set.hf[i];
      }
      set.h[i] = 100;
      set.hf[i] = 0;
      if (set.u[i] >= puQuota(career.seasonLen)) set.pen += 1;
      set.u[i] += 1;
    }
    return puPartCost(career, teamId, op, i);
  }

  // Plan for one car. Does not mutate.
  function puAdvice(career, teamId, idx, money) {
    const set = puOf(career, teamId, idx);
    if (!set) return { acts: [], costM: 0 };
    const round = career.gpDone ? career.roundIdx + 1 : career.roundIdx;
    const cal = career.calendarIds || [];
    const len = cal.length;
    const left = Math.max(1, len - round);
    const circuit = cal[Math.min(round, len - 1)];
    const seasonLen = career.seasonLen;
    const quota = puQuota(seasonLen);
    const planU = set.u.slice();
    const acts = [];
    let total = 0;
    let planPen = 0;
    const order = PARTS.map((_, i) => i).sort((a, b) => set.h[a] - set.h[b]);
    for (const i of order) {
      const h = set.h[i];
      const rate = puWearRate(i, circuit, seasonLen);
      const next = h - rate;
      const avg = PU.wear[i] * puWearScale(seasonLen);
      if (!(h < 38 || next < 14)) continue;
      if (h - avg * left > 6 && next >= 14) continue;
      const fits = (c) => total + c <= money + 1e-9;
      const newCost = puPartCost(career, teamId, "new", i);
      let op = null;
      if (set.s[i] !== null && set.s[i] >= h + 18 && set.s[i] - rate >= 14) op = "swap";
      else if (planU[i] < quota && fits(newCost)) op = "new";
      else if (!set.hf[i] && h < PU.fixMax && fits(puPartCost(career, teamId, "fix", i))) op = "fix";
      else if (next < 4 && fits(newCost) && set.pen + planPen < 2) op = "new";
      if (!op) continue;
      if (op === "new") {
        if (planU[i] >= quota) planPen += 1;
        planU[i] += 1;
      }
      total = r2(total + puPartCost(career, teamId, op, i));
      acts.push({ op, part: i });
    }
    return { acts, costM: r2(total) };
  }

  // AI teams: add this GP's maintenance money and buy what the advice says. activeIds: teams run by a human
  // right now (default: every team with an account); a human team left to the AI is maintained too.
  function maintainAI(career, activeIds = null) {
    const out = [];
    if (!career || !career.mgmt) return out;
    ensurePu(career);
    const owned = new Set(activeIds || Object.values(career.accounts || {}).filter(Boolean).map((a) => a.teamId));
    for (const id of Object.keys(career.teamsDev)) {
      if (owned.has(id)) continue;
      const dev = career.teamsDev[id];
      dev.puFund = r2(Math.min(4, (dev.puFund ?? 1) + 0.8 * carFactor(dev.carPerf)));
      for (const idx of [0, 1]) {
        const plan = puAdvice(career, id, idx, dev.puFund);
        for (const a of plan.acts) dev.puFund = r2(dev.puFund - puDo(career, id, idx, a.op, a.part));
        if (plan.acts.length) out.push({ teamId: id, idx, acts: plan.acts });
      }
    }
    return out;
  }

  // Writes the end-of-race health of a set and clears its penalties.
  function puFinish(career, teamId, idx, h) {
    const set = puOf(career, teamId, idx);
    if (!set) return;
    if (Array.isArray(h) && h.length === PARTS.length) {
      set.h = PARTS.map((_, i) => r1(num(h[i], 0, 100, set.h[i])));
    }
    set.pen = 0;
  }

  // ---------- Purchases ----------

  function parseAct(act) {
    let m;
    if ((m = /^car-(0|1|both)$/.exec(act))) return { t: "car", idx: m[1] === "both" ? [0, 1] : [Number(m[1])] };
    if ((m = /^morale-([01])$/.exec(act))) return { t: "morale", idx: Number(m[1]) };
    if (act === "reliability" || act === "pitSkill" || act === "strategyIQ") return { t: "stat", key: act };
    if ((m = /^(staff|unstaff)-(tech|strat|pit)$/.exec(act))) return { t: "staff", up: m[1] === "staff", id: m[2] };
    if (act === "t34-buy") return { t: "t34" };
    if ((m = /^sponsor-([A-Za-z0-9_\-]+)$/.exec(act))) return { t: "sponsor", id: m[1] };
    if ((m = /^grey-(add|rm)-([A-Za-z0-9_\-]+)$/.exec(act))) return { t: "grey", add: m[1] === "add", id: m[2] };
    if (act === "bribe-inspector") return { t: "inspector" };
    if (act === "chaos-lv") return { t: "chaosLv" };
    if (act === "chaos-fia") return { t: "chaosFia" };
    if ((m = /^bribe-tip-([A-Za-z0-9_\-]+)$/.exec(act))) return { t: "tip", id: m[1] };
    if ((m = /^bribe-(yes|no)-([0-2])$/.exec(act))) return { t: "council", yes: m[1] === "yes", i: Number(m[2]) };
    if ((m = /^market-([A-Za-z0-9_\-]+)$/.exec(act))) return { t: "market", id: m[1] };
    if ((m = /^vote-([0-2])-(yes|no)$/.exec(act))) return { t: "vote", i: Number(m[1]), choice: m[2] };
    if ((m = /^pu-(new|fix|swap)-([01])-(ice|tc|mgu|bat|ecu|gbx)$/.exec(act))) {
      return { t: "pu", op: m[1], idx: Number(m[2]), part: PARTS.indexOf(m[3]) };
    }
    if ((m = /^pu-auto-([01])$/.exec(act))) return { t: "puauto", idx: Number(m[1]) };
    if ((m = /^puspec-(ice|tc|mgu|bat|ecu|gbx)$/.exec(act))) return { t: "puspec", part: PARTS.indexOf(m[1]) };
    if ((m = /^protest-([A-Za-z0-9_\-]+)$/.exec(act))) return { t: "protest", id: m[1] };
    return null;
  }

  // Bonus of a car including its pending deliveries.
  function curBonus(acc, i) {
    return acc.carBonus[i] + acc.pending.reduce((s, p) => s + (p.cars.includes(i) ? p.bonus : 0), 0);
  }

  function carCost(acc, dev, idxs, career) {
    const level = Math.max(...idxs.map((i) => curBonus(acc, i))) / DEV.carStep;
    const f = clamp(1 + (dev.carPerf - 86) * 0.04, 0.7, 1.5);
    const tech = 1 - 0.08 * acc.staff.tech;
    const cap = career && career.activeRules && career.activeRules.costCapFlex ? 0.85 : 1;
    return DEV.carBase * Math.pow(DEV.carGrowth, level) * f * tech * cap * (idxs.length === 1 ? DEV.soloFactor : 1);
  }

  function quote(career, who, act) {
    const out = (reason, cost) => ({ ok: reason === null, reason, costM: r2(cost || 0) });
    const p = typeof act === "string" && ACT_RE.test(act) ? parseAct(act) : null;
    if (!p || (who !== "host" && who !== "guest")) return out("unknown", 0);
    const acc = career && career.mgmt && career.accounts ? career.accounts[who] : null;
    if (!acc) return out("not_allowed", 0);
    const shadyOnly = p.t === "grey" || p.t === "inspector" || p.t === "tip" || p.t === "council" || p.t === "market" || p.t === "chaosFia";
    if (shadyOnly && !career.shady) return out("not_allowed", 0);
    const dev = career.teamsDev[acc.teamId];
    const tech = 1 - 0.08 * acc.staff.tech;
    // Money check last. Zero-cost acts are never blocked by money.
    const fin = (pre, cost) => {
      const c = r2(cost);
      if (pre) return out(pre, c);
      if (c > 0 && acc.budgetM < c) return out("no_money", c);
      return out(null, c);
    };

    if (p.t === "car") {
      if (!dev || !p.idx.every((i) => acc.cars.includes(i))) return out("not_allowed", 0);
      const cost = carCost(acc, dev, p.idx, career);
      if (acc.carDone) return fin("already", cost);
      if (p.idx.every((i) => curBonus(acc, i) >= DEV.carMax - 0.001)) return fin("maxed", cost);
      return fin(null, cost);
    }
    if (p.t === "morale") {
      if (!acc.cars.includes(p.idx)) return out("not_allowed", 0);
      return fin(acc.morale[p.idx] >= 100 ? "maxed" : null, 0.5);
    }
    if (p.t === "stat") {
      if (!dev) return out("not_allowed", 0);
      const s = STAT_SPEC[p.key];
      const v = dev[s.field];
      const cap = career.activeRules && career.activeRules.costCapFlex ? 0.85 : 1;
      const cost = s.base * Math.pow(1.25, Math.max(0, s.exp(v))) * tech * cap;
      return fin(v >= s.max ? "maxed" : null, cost);
    }
    if (p.t === "staff") {
      const L = acc.staff[p.id];
      if (p.up) return fin(L >= 2 ? "maxed" : null, 1.5 * (L + 1));
      return fin(L === 0 ? "already" : null, 0);
    }
    if (p.t === "t34") {
      if (!career.extras || career.extras.cannon === "off") return out("not_allowed", 0);
      return fin(acc.t34Ammo >= 2 ? "full" : null, 1.5);
    }
    if (p.t === "sponsor") {
      if (!sponsorOk(p.id)) return out("unknown", 0);
      const pool =
        Array.isArray(acc.gpSponsors) && acc.gpSponsors.length
          ? acc.gpSponsors
          : dev
            ? availableSponsors(dev.carPerf)
            : [];
      if (!dev || !pool.some((s) => s.id === p.id)) return out("not_allowed", 0);
      return fin(null, 0);
    }
    if (p.t === "puspec") {
      if (!dev || p.part < 0 || p.part >= PARTS.length) return out("not_allowed", 0);
      const curLvl = Array.isArray(dev.puSpec) ? Math.round(num(dev.puSpec[p.part], 0, 4, 0)) : 0;
      const cap = career.activeRules && career.activeRules.costCapFlex ? 0.85 : 1;
      const cost = r2(1.45 * Math.pow(1.32, curLvl) * tech * cap);
      if (acc.puSpecDone) return fin("already", cost);
      if (curLvl >= 4) return fin("maxed", cost);
      return fin(null, cost);
    }
    if (p.t === "protest") {
      if (!own(career.teamsDev, p.id)) return out("unknown", 0);
      if (p.id === acc.teamId) return out("not_allowed", 0);
      if ((acc.protestsLeft ?? 2) <= 0) return fin("no_protests", 0.4);
      if (acc.protestTargetId) return fin("already", 0.4);
      return fin(null, 0.4);
    }
    if (p.t === "grey") {
      const g = greyPart(p.id);
      if (!g) return out("unknown", 0);
      if (p.add) {
        if (acc.greyParts.includes(p.id)) return fin("already", g.costM);
        return fin(acc.greyParts.length >= acc.cars.length ? "full" : null, g.costM);
      }
      if (!acc.greyParts.includes(p.id)) return out("not_allowed", 0);
      return fin(null, 0);
    }
    if (p.t === "chaosLv") {
      if (!chaosExtras(career.extras)) return out("not_allowed", 0);
      const L = acc.chaosLv || 0;
      return fin(L >= 2 ? "maxed" : null, 1.6 * (L + 1));
    }
    if (p.t === "chaosFia") {
      if (!chaosExtras(career.extras)) return out("not_allowed", 0);
      return fin(acc.chaosFia ? "already" : null, 1.2);
    }
    if (p.t === "inspector") return fin(acc.inspector ? "already" : null, 1.5);
    if (p.t === "tip") {
      if (!own(career.teamsDev, p.id)) return out("unknown", 0);
      if (p.id === acc.teamId) return out("not_allowed", 0);
      return fin(acc.tipTeamId ? "already" : null, 1.0);
    }
    if (p.t === "council") {
      if (!career.council) return out("not_allowed", 0);
      const pick = career.council.picks[p.i];
      if (!pick) return out("unknown", 0);
      const pre = p.yes ? (pick.aiYes >= 10 ? "maxed" : null) : pick.aiYes <= 0 ? "maxed" : null;
      return fin(pre, 2.0);
    }
    if (p.t === "market") {
      const offer = acc.offers.find((o) => o.id === p.id);
      if (!offer) return out("unknown", 0);
      return fin(offer.kind === "shell" && acc.t34Ammo >= 2 ? "full" : null, offer.costM);
    }
    if (p.t === "vote") {
      if (!career.council) return out("not_allowed", 0);
      if (!career.council.picks[p.i]) return out("unknown", 0);
      return fin(null, 0);
    }
    if (p.t === "pu") {
      if (!acc.cars.includes(p.idx)) return out("not_allowed", 0);
      const set = puOf(career, acc.teamId, p.idx);
      if (!set) return out("not_allowed", 0);
      const i = p.part;
      let pre = null;
      if (p.op === "new" && set.h[i] >= 95) pre = "maxed";
      if (p.op === "fix") pre = set.hf[i] ? "already_fixed" : set.h[i] >= PU.fixMax ? "maxed" : null;
      if (p.op === "swap" && set.s[i] === null) pre = "no_spare";
      const q = fin(pre, puPartCost(career, acc.teamId, p.op, i));
      return { ...q, pen: p.op === "new" && set.u[i] >= puQuota(career.seasonLen) };
    }
    if (p.t === "puauto") {
      if (!acc.cars.includes(p.idx) || !puOf(career, acc.teamId, p.idx)) return out("not_allowed", 0);
      const plan = puAdvice(career, acc.teamId, p.idx, acc.budgetM);
      if (plan.acts.length === 0) return out("nothing", 0);
      return fin(null, plan.costM);
    }
    return out("unknown", 0);
  }

  function apply(career, who, act, rng = Math.random) {
    const q = quote(career, who, act);
    if (!q.ok) return { ok: false, reason: q.reason, costM: q.costM, note: null };
    const acc = career.accounts[who];
    const p = parseAct(act);
    const dev = career.teamsDev[acc.teamId];
    let note = null;
    acc.budgetM = r2(acc.budgetM - q.costM);
    acc.spentM = r2(acc.spentM + q.costM);

    switch (p.t) {
      case "car": {
        const immediate = career.roundIdx === 0 && !career.gpDone;
        const steps = p.idx.map((i) => ({
          i,
          step: r2(Math.max(0, Math.min(DEV.carStep, DEV.carMax - curBonus(acc, i)))),
        }));
        for (const s of steps) {
          if (immediate) acc.carBonus[s.i] = r2(acc.carBonus[s.i] + s.step);
          else acc.pending.push({ cars: [s.i], bonus: s.step });
        }
        acc.carDone = true;
        if (p.idx.length === 2) {
          acc.morale = acc.morale.map((m) => Math.min(100, m + 4));
        } else if (acc.cars.length === 2) {
          const i = p.idx[0];
          const o = 1 - i;
          if (curBonus(acc, o) < curBonus(acc, i)) acc.morale[o] = Math.max(5, acc.morale[o] - 8);
        }
        note = immediate ? "now" : "next";
        break;
      }
      case "morale":
        acc.morale[p.idx] = Math.min(100, acc.morale[p.idx] + 12);
        break;
      case "stat": {
        const s = STAT_SPEC[p.key];
        dev[s.field] = Math.min(s.max, dev[s.field] + s.add);
        break;
      }
      case "staff":
        acc.staff[p.id] += p.up ? 1 : -1;
        break;
      case "t34":
        acc.t34Ammo += 1;
        break;
      case "sponsor":
        acc.sponsorId = p.id;
        break;
      case "grey":
        if (p.add) {
          acc.greyParts.push(p.id);
          acc.suspicion += 6;
        } else {
          acc.greyParts = acc.greyParts.filter((g) => g !== p.id);
        }
        break;
      case "chaosLv":
        acc.chaosLv = (acc.chaosLv || 0) + 1;
        break;
      case "chaosFia":
        acc.chaosFia = true;
        acc.suspicion += 8;
        break;
      case "inspector":
        acc.inspector = true;
        acc.suspicion += 15;
        break;
      case "tip":
        acc.tipTeamId = p.id;
        acc.suspicion += 10;
        break;
      case "council":
        career.council.picks[p.i].aiYes += p.yes ? 1 : -1;
        acc.suspicion += 20;
        break;
      case "market": {
        const offer = acc.offers.find((o) => o.id === p.id);
        acc.offers = acc.offers.filter((o) => o.id !== p.id);
        acc.suspicion += 8;
        if (rng() < 0.25) {
          note = "scam";
        } else {
          note = offer.kind;
          if (offer.kind === "shell") acc.t34Ammo = Math.min(2, acc.t34Ammo + 1);
          if (offer.kind === "plans") {
            for (const i of acc.cars) acc.carBonus[i] = r2(Math.min(DEV.carMax, acc.carBonus[i] + 1.2));
          }
          if (offer.kind === "radar") acc.intel = true;
          if (offer.kind === "tires") acc.softWear = true;
        }
        break;
      }
      case "pu":
        puDo(career, acc.teamId, p.idx, p.op, p.part);
        break;
      case "puauto": {
        // Budget is already debited; plan with the money available before the purchase.
        const plan = puAdvice(career, acc.teamId, p.idx, r2(acc.budgetM + q.costM));
        for (const a of plan.acts) puDo(career, acc.teamId, p.idx, a.op, a.part);
        break;
      }
      case "vote":
        career.council.votes[who][p.i] = p.choice;
        break;
      case "puspec": {
        if (!Array.isArray(dev.puSpec) || dev.puSpec.length !== PARTS.length) dev.puSpec = PARTS.map(() => 0);
        dev.puSpec[p.part] = clamp(Math.round(dev.puSpec[p.part] || 0) + 1, 0, 4);
        acc.puSpecDone = true;
        break;
      }
      case "protest":
        acc.protestsLeft = Math.max(0, (acc.protestsLeft ?? 2) - 1);
        acc.protestTargetId = p.id;
        break;
      default:
        break;
    }

    acc.suspicion = clamp(acc.suspicion, 0, 100);
    const secretAct =
      p.t === "protest" ||
      p.t === "grey" ||
      p.t === "inspector" ||
      p.t === "tip" ||
      p.t === "council" ||
      p.t === "market" ||
      p.t === "t34" ||
      p.t === "chaosLv" ||
      p.t === "chaosFia";
    if (p.t !== "vote" && !(career.mp === "rivals" && secretAct)) {
      career.feed.unshift({ who, act, costM: q.costM, round: career.roundIdx, season: career.season });
      career.feed = career.feed.slice(0, 20);
    }
    return { ok: true, reason: null, costM: q.costM, note };
  }

  // ---------- After a GP ----------

  function inspect(career, who, rng = Math.random) {
    const acc = career.accounts[who];
    const none = { kind: "none", amountM: 0, partId: null, dsqCars: null };
    if (!acc || acc.greyParts.length === 0) return none;

    let safe = 1;
    for (const id of acc.greyParts) safe *= 1 - greyPart(id).fiaRisk;
    let risk = 1 - safe;
    risk *= 0.7 + (0.9 * acc.suspicion) / 100;
    if (acc.inspector) risk *= 0.5;
    if (acc.tipped) risk *= 1.6;
    risk = Math.min(0.9, risk);

    if (rng() >= risk) return { kind: "clean", amountM: 0, partId: null, dsqCars: null };

    const roll = rng();
    const last = acc.greyParts[acc.greyParts.length - 1];
    let res;
    if (roll < 0.4) {
      acc.greyParts = acc.greyParts.slice(0, -1);
      res = { kind: "fine", amountM: 2.2, partId: last, dsqCars: null };
    } else if (roll < 0.75) {
      acc.greyParts = acc.greyParts.slice(0, -1);
      res = { kind: "confiscate", amountM: 1.0, partId: last, dsqCars: null };
    } else {
      const partId = acc.greyParts.includes("fuel_2019") ? "fuel_2019" : last;
      acc.greyParts = acc.greyParts.filter((g) => g !== partId);
      res = { kind: "dsq", amountM: 0, partId, dsqCars: partId === "fuel_2019" ? "all" : "best" };
    }
    if (res.amountM > 0) acc.budgetM = Math.max(-5, r2(acc.budgetM - res.amountM));
    acc.suspicion = clamp(acc.suspicion + 10, 0, 100);
    return res;
  }

  function applyTips(career) {
    const keys = ["host", "guest"];
    for (const k of keys) {
      const a = career.accounts[k];
      if (!a || !a.tipTeamId) continue;
      for (const j of keys) {
        const b = career.accounts[j];
        if (b && b !== a && b.teamId === a.tipTeamId) b.tipped = true;
      }
    }
    return career;
  }

  function inspectAI(career, rng = Math.random) {
    const accs = [career.accounts.host, career.accounts.guest].filter(Boolean);
    const owned = new Set(accs.map((a) => a.teamId));
    const tipped = new Set(accs.map((a) => a.tipTeamId).filter(Boolean));
    const out = [];
    for (const id of Object.keys(career.teamsDev)) {
      const dev = career.teamsDev[id];
      if (owned.has(id) || !dev.greyPartId) continue;
      const chance = tipped.has(id) ? 0.6 : 0.25;
      if (rng() < chance) {
        dev.greyPartId = null;
        out.push(id);
      }
    }
    return out;
  }

  // Delivers pending bonuses into carBonus; returns the largest delta.
  function deliver(acc) {
    let best = 0;
    for (const i of acc.cars) {
      const add = acc.pending.reduce((s, p) => s + (p.cars.includes(i) ? p.bonus : 0), 0);
      if (!add) continue;
      const old = acc.carBonus[i];
      const next = old > DEV.carMax ? old + add : Math.min(DEV.carMax, old + add);
      acc.carBonus[i] = r2(next);
      best = Math.max(best, r2(next - old));
    }
    acc.pending = [];
    acc.carDone = false;
    acc.puSpecDone = false;
    return r2(best);
  }

  function settle(career, who, gp, inspection, rng = Math.random) {
    const acc = career.accounts[who];
    if (!acc) return null;
    const s = lenScale(career.seasonLen);
    const share = acc.cars.length === 1 ? 0.5 : 1;
    const entries = gp && Array.isArray(gp.entries) ? gp.entries : [];
    const fin = entries.filter((e) => !e.dnf);
    const points = entries.reduce((sum, e) => sum + e.points, 0);

    const met = {
      finish_both: entries.length === 2 && fin.length === 2,
      gain_5: fin.reduce((sum, e) => sum + (e.gridPos - e.pos), 0) >= 5,
      top10_one: fin.some((e) => e.pos <= 10),
      top8_one: fin.some((e) => e.pos <= 8),
      double_pts: entries.length === 2 && fin.length === 2 && entries.every((e) => e.pos <= 10),
      podium_one: fin.some((e) => e.pos <= 3),
      top14_both: entries.length === 2 && fin.length === 2 && fin.every((e) => e.pos <= 14),
      gain_8: fin.reduce((sum, e) => sum + (e.gridPos - e.pos), 0) >= 8,
      clean_gp: entries.length === 2 && fin.length === 2 && entries.every((e) => !e.dnf && !(e.penSec > 0)),
      top5_one: fin.some((e) => e.pos <= 5),
      double_top6: entries.length === 2 && fin.length === 2 && fin.every((e) => e.pos <= 6),
      win_gp: fin.some((e) => e.pos === 1),
    };
    const sp = sponsors().find((x) => x.id === acc.sponsorId) || null;
    const gpSp = Array.isArray(acc.gpSponsors) ? acc.gpSponsors.find((x) => x.id === acc.sponsorId) : null;
    const sponsorMet = !!sp && met[sp.id] === true;
    let prizeM = r2((2.4 + 0.07 * points) * s * share);
    const retirees = entries.filter((e) => e.retired && !e.half).length;
    const prizeBefore = prizeM;
    prizeM = Math.max(0, r2(prizeM - PU.distM * s * retirees));
    const retireM = r2(prizeBefore - prizeM);
    const sponsorReward = gpSp ? gpSp.rewardM : (sp ? sp.rewardM : 0);
    const sponsorM = sponsorMet ? r2(sponsorReward * s * share) : 0;
    const salaries = 0.25 * (acc.staff.tech + acc.staff.strat + acc.staff.pit);
    const baseCost = career.activeRules && career.activeRules.costCapFlex ? 0.35 : 0.5;
    const costsM = r2(baseCost * share + salaries);
    acc.budgetM = Math.max(-5, r2(acc.budgetM + prizeM + sponsorM - costsM));

    for (const idx of acc.cars) {
      const e = entries.find((x) => x.driverIdx === idx);
      if (!e) continue;
      let d = e.retired ? -3 : e.dnf ? -5 : e.pos <= 3 ? 10 : e.pos <= 10 ? 4 : 0;
      if (acc.cars.length === 2 && acc.carBonus[idx] < acc.carBonus[1 - idx]) d += e.jealous ? -14 : -7;
      acc.morale[idx] = clamp(Math.round(acc.morale[idx] + d), 5, 100);
    }

    const delivered = deliver(acc);

    const clean = acc.greyParts.length === 0 && !acc.inspector && !acc.tipTeamId && !acc.chaosFia;
    const before = acc.suspicion;
    const fitted = acc.greyParts.length;
    acc.suspicion = clamp(before + (fitted ? 8 * fitted : clean ? -10 : -3), 0, 100);
    let probe = false;
    if (before >= 100) {
      acc.budgetM = Math.max(-5, r2(acc.budgetM - 5));
      career.teamPts[acc.teamId] = Math.max(0, (career.teamPts[acc.teamId] || 0) - 15);
      acc.suspicion = 40;
      probe = true;
    }

    const ins = inspection || { kind: "none", amountM: 0, partId: null };
    acc.inspector = false;
    acc.chaosFia = false;
    acc.tipped = false;
    acc.tipTeamId = null;
    acc.intel = false;
    acc.softWear = false;
    acc.offers = career.shady ? rollOffers(career, rng) : [];

    const pu = [];
    for (const idx of acc.cars) {
      const e = entries.find((x) => x.driverIdx === idx);
      if (!e || !e.pu) continue;
      const st = e.pu.start;
      const en = e.pu.end;
      const loss = r1(st.reduce((t, v, k) => t + (v - en[k]), 0) / PARTS.length);
      const part = puWorst(en);
      pu.push({ i: idx, loss, part, h: Math.round(en[part]), retired: !!e.retired });
      puFinish(career, acc.teamId, idx, en);
    }

    const prevSponsorId = acc.sponsorId;
    acc.gpSponsors = rollGpSponsors(career, acc.teamId, rng);
    if (acc.gpSponsors.length && !acc.gpSponsors.some((x) => x.id === acc.sponsorId)) {
      acc.sponsorId = acc.gpSponsors[0].id;
    }

    const report = {
      points: r2(points),
      prizeM,
      sponsorId: prevSponsorId,
      sponsorMet,
      sponsorM,
      costsM,
      delivered,
      inspection: { kind: ins.kind, amountM: ins.amountM, partId: ins.partId },
      probe,
      suspicion: acc.suspicion,
      pu,
      retireM,
    };
    career.lastGp[who] = report;
    return report;
  }

  function resolveProtests(career, dirtyTeamsSet, rng = Math.random) {
    if (!career || !career.mgmt || !career.accounts) return [];
    const dirty =
      dirtyTeamsSet instanceof Set
        ? dirtyTeamsSet
        : new Set(Array.isArray(dirtyTeamsSet) ? dirtyTeamsSet : []);
    const protests = [];
    for (const side of ["host", "guest"]) {
      const acc = career.accounts[side];
      if (acc && acc.protestTargetId) {
        protests.push({ bySide: side, byTeamId: acc.teamId, targetTeamId: acc.protestTargetId });
      }
    }
    const owned = new Set(["host", "guest"].map((k) => career.accounts[k]).filter(Boolean).map((a) => a.teamId));
    const aiIds = Object.keys(career.teamsDev || {}).filter((id) => !owned.has(id));
    if (aiIds.length) {
      for (const side of ["host", "guest"]) {
        const acc = career.accounts[side];
        if (acc && acc.suspicion >= 48 && rng() < 0.35) {
          const aiTeamId = aiIds[Math.floor(rng() * aiIds.length)];
          protests.push({ bySide: null, byTeamId: aiTeamId, targetTeamId: acc.teamId });
          break;
        }
      }
    }

    const outcomes = [];
    const accList = [career.accounts.host, career.accounts.guest].filter(Boolean);
    for (const pr of protests) {
      const tAcc = accList.find((a) => a.teamId === pr.targetTeamId) || null;
      const tDev = career.teamsDev ? career.teamsDev[pr.targetTeamId] : null;
      const byAcc = pr.bySide ? career.accounts[pr.bySide] : null;
      const guilty =
        (tAcc && tAcc.greyParts.length > 0) ||
        (tDev && !!tDev.greyPartId) ||
        dirty.has(pr.targetTeamId);
      const caught = guilty && rng() < (tAcc && tAcc.inspector ? 0.62 : 0.9);
      if (caught) {
        if (tAcc && tAcc.greyParts.length) tAcc.greyParts.pop();
        if (tDev) tDev.greyPartId = null;
        if (tAcc) tAcc.budgetM = Math.max(-5, r2(tAcc.budgetM - 2.0));
        career.teamPts[pr.targetTeamId] = Math.max(0, (career.teamPts[pr.targetTeamId] || 0) - 12);
        if (byAcc) byAcc.budgetM = r2(byAcc.budgetM + 1.2);
        outcomes.push({
          byTeamId: pr.byTeamId,
          targetTeamId: pr.targetTeamId,
          upheld: true,
          penaltySec: 25,
          pointsLost: 12,
          fineM: 2.0,
        });
      } else {
        if (byAcc) {
          byAcc.reprimands = (byAcc.reprimands || 0) + 1;
          byAcc.morale = byAcc.morale.map((m) => Math.max(5, m - 4));
          if (byAcc.reprimands >= 2) {
            byAcc.budgetM = Math.max(-5, r2(byAcc.budgetM - 1.8));
            career.teamPts[pr.byTeamId] = Math.max(0, (career.teamPts[pr.byTeamId] || 0) - 8);
            byAcc.protestsLeft = 0;
          }
        }
        outcomes.push({
          byTeamId: pr.byTeamId,
          targetTeamId: pr.targetTeamId,
          upheld: false,
          reprimands: byAcc ? byAcc.reprimands : 1,
          abusivePenalty: !!(byAcc && byAcc.reprimands >= 2),
        });
      }
    }

    for (const acc of accList) acc.protestTargetId = null;
    return outcomes;
  }

  function aiPuOrder(team) {
    let h = 0;
    const id = String((team && team.id) || "");
    for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    const mode = h % 4;
    if (mode === 0) return [0, 1, 3, 2, 5, 4]; // top_speed: ice, tc
    if (mode === 1) return [5, 2, 4, 3, 0, 1]; // technical: gbx, mgu
    if (mode === 2) return [2, 3, 4, 5, 1, 0]; // hybrid: mgu, bat, ecu
    return null; // balanced: lowest level first
  }

  function developAI(career, catalog, teams, rng = Math.random) {
    const list = Array.isArray(teams) ? teams : teamsList();
    const owned = new Set([career.accounts.host, career.accounts.guest].filter(Boolean).map((a) => a.teamId));
    const ai = list.filter((t) => !owned.has(t.id) && career.teamsDev[t.id]);
    const count = Math.min(ai.length, 4 + Math.floor(rng() * 3));
    const picks = shuffle(ai, rng).slice(0, count);
    const mult = clamp(12 / career.seasonLen, 0.5, 1.6);
    for (const t of picks) {
      const dev = career.teamsDev[t.id];
      if (!Array.isArray(dev.puSpec) || dev.puSpec.length !== PARTS.length) dev.puSpec = PARTS.map(() => 0);
      if (rng() < 0.5) {
        dev.carPerf = Math.max(dev.carPerf, Math.min(99.5, dev.carPerf + 1.0 * mult));
      } else {
        const k = ["reliability", "pitSkill", "strategyIQ"][Math.floor(rng() * 3)];
        dev[k] = Math.max(dev[k], Math.min(98, dev[k] + 2));
      }
      const order = aiPuOrder(t) || PARTS.map((_, i) => i).sort((a, b) => (dev.puSpec[a] || 0) - (dev.puSpec[b] || 0));
      const slot = order.find((i) => (dev.puSpec[i] || 0) < 4);
      if (slot !== undefined) dev.puSpec[slot] = Math.min(4, (dev.puSpec[slot] || 0) + 1);
      if (career.shady && t.riskAppetite >= 0.48 && !dev.greyPartId && rng() < 0.16 && catalog.length) {
        dev.greyPartId = catalog[Math.floor(rng() * catalog.length)].id;
      }
    }
    return picks.length;
  }

  // ---------- Season end ----------

  function openCouncil(career, teams, rng = Math.random, opts = {}) {
    if (!career.mgmt) return null;
    if (career.council && career.council.season === career.season) return career.council;

    const ids = Array.isArray(teams) && teams.length
      ? teams.map((t) => t.id).filter((id) => career.teamsDev[id])
      : Object.keys(career.teamsDev);
    const order = ids
      .slice()
      .sort(
        (a, b) =>
          (career.teamPts[b] || 0) - (career.teamPts[a] || 0) || career.teamsDev[b].carPerf - career.teamsDev[a].carPerf
      );
    const posOf = (id) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length + 1 : i + 1;
    };

    const wcc = { host: null, guest: null };
    for (const who of ["host", "guest"]) {
      const acc = career.accounts[who];
      if (!acc) continue;
      const pos = posOf(acc.teamId);
      const share = acc.cars.length === 1 ? 0.5 : 1;
      const prizeM = r2((14 - (pos - 1) * 0.85) * 0.7 * share);
      const met = pos <= acc.goalPos;
      const bonusM = met ? 3 * share : 0;
      const strikes = opts.noPay ? acc.strikes : met ? Math.max(0, acc.strikes - 1) : acc.strikes + 1;
      if (!opts.noPay) {
        acc.strikes = strikes;
        acc.budgetM = r2(acc.budgetM + prizeM + bonusM);
      }
      const solo = opts.session !== undefined ? opts.session === null : career.mp === null;
      const fired = strikes >= 2 && solo && (who === "host" || career.mp !== "rivals");
      wcc[who] = { pos, prizeM, met, bonusM, strikes, fired };
    }

    const wantCount = career.seasonLen <= 5 ? 2 : 3;
    const active = career.activeRules || {};
    const candidates = fiaCat()
      .filter((p) => career.extras[p.id] !== true)
      .map((p) =>
        active[p.id] === true
          ? { id: p.id, repeal: true, aiYes: 3 + Math.floor(rng() * 4) }
          : { id: p.id, repeal: false, aiYes: 4 + Math.floor(rng() * 4) }
      );
    const repeals = shuffle(candidates.filter((c) => c.repeal), rng);
    const fresh = shuffle(candidates.filter((c) => !c.repeal), rng);
    let picks;
    if (repeals.length > 0 && fresh.length >= wantCount - 1) {
      picks = shuffle([repeals[0], ...shuffle([...repeals.slice(1), ...fresh], rng).slice(0, wantCount - 1)], rng);
    } else {
      picks = shuffle(candidates, rng).slice(0, wantCount);
    }
    const council = {
      season: career.season,
      picks,
      votes: { host: [null, null, null], guest: [null, null, null] },
      wcc,
    };
    career.council = council;
    return council;
  }

  function tally(career, i) {
    const c = career.council;
    if (!c || !c.picks[i]) return { yes: 0, no: 0, passed: false };
    let yes = c.picks[i].aiYes;
    let no = 10 - c.picks[i].aiYes;
    for (const who of ["host", "guest"]) {
      const v = c.votes[who][i];
      if (v === "yes") yes++;
      else if (v === "no") no++;
    }
    return { yes, no, passed: yes > no };
  }

  function nextSeason(career, baseTeams, rng = Math.random, extras) {
    if (!isObj(career.activeRules)) career.activeRules = {};
    for (const r of RULE_IDS) career.activeRules[r] = career.activeRules[r] === true;
    if (career.council) {
      career.council.picks.forEach((pick, i) => {
        if (!RULE_IDS.includes(pick.id)) return;
        if (tally(career, i).passed) {
          career.activeRules[pick.id] = !pick.repeal;
        }
      });
    }
    const accs = [career.accounts.host, career.accounts.guest].filter(Boolean);
    if (career.activeRules.underdogSub) {
      for (const a of accs) a.budgetM = r2(a.budgetM + 3.5 * (a.cars.length === 1 ? 0.5 : 1));
    }
    if (extras && typeof extras === "object") {
      career.extras = sanitizeExtras(extras);
      if (career.mgmt) career.extras.equalCars = false;
    }

    const base = Array.isArray(baseTeams) ? baseTeams : teamsList();
    for (const id of Object.keys(career.teamsDev)) {
      const b = base.find((t) => t.id === id);
      if (!b) continue;
      const d = career.teamsDev[id];
      d.carPerf = r1(b.carPerf + (d.carPerf - b.carPerf) * 0.5);
      for (const k of ["reliability", "pitSkill", "strategyIQ"]) {
        if (typeof b[k] === "number") d[k] = Math.round(b[k] + (d[k] - b[k]) * 0.6);
      }
    }

    for (const a of accs) {
      deliver(a);
      a.carBonus = a.carBonus.map((x) => r1(x * 0.5));
      a.suspicion = Math.round(a.suspicion * 0.5);
      a.goalPos = goalFor(career, a.teamId);
      a.offers = career.shady ? rollOffers(career, rng) : [];
      a.gpSponsors = rollGpSponsors(career, a.teamId, rng);
      if (a.gpSponsors.length && !a.gpSponsors.some((x) => x.id === a.sponsorId)) {
        a.sponsorId = a.gpSponsors[0].id;
      }
      a.protestsLeft = 2;
      a.reprimands = 0;
      a.protestTargetId = null;
      a.softWear = false;
      a.intel = false;
      a.inspector = false;
      a.chaosFia = false;
      a.tipped = false;
      a.tipTeamId = null;
    }

    if (career.mgmt) {
      for (const id of Object.keys(career.teamsDev)) {
        career.teamsDev[id].pu = [newPu(), newPu()];
        career.teamsDev[id].puFund = 1;
      }
    }

    career.season += 1;
    career.roundIdx = 0;
    for (const k of Object.keys(career.teamPts)) career.teamPts[k] = 0;
    for (const k of Object.keys(career.driverPts)) career.driverPts[k] = 0;
    career.council = null;
    career.gpDone = false;
    career.seasonOver = false;
    career.lastGp = { host: null, guest: null };
    career.wx = null;
    return career;
  }

  function jobOffers(career, teams, rng = Math.random) {
    const host = career.accounts.host;
    if (!host) return [];
    const own = career.teamsDev[host.teamId].carPerf;
    const list = Array.isArray(teams) ? teams : teamsList();
    const others = list.map((t) => t.id).filter((id) => id !== host.teamId && career.teamsDev[id] && !(career.accounts.guest && career.accounts.guest.teamId === id));
    const worse = others.filter((id) => career.teamsDev[id].carPerf < own);
    const picks = shuffle(worse, rng).slice(0, 3);
    if (picks.length < 3) {
      const rest = others
        .filter((id) => !picks.includes(id))
        .sort((a, b) => career.teamsDev[a].carPerf - career.teamsDev[b].carPerf);
      picks.push(...rest.slice(0, 3 - picks.length));
    }
    return picks.map((id) => ({ teamId: id }));
  }

  function switchTeam(career, teamId, teams, rng = Math.random) {
    const list = Array.isArray(teams) ? teams : teamsList();
    const t = list.find((x) => x.id === teamId);
    if (!t || !career.teamsDev[teamId]) return career;
    if (career.accounts.host) bakeAccount(career, career.accounts.host);
    career.accounts.host = newAccount(t, career, [0, 1], rng);
    if (career.council && career.council.wcc) {
      for (const w of ["host", "guest"]) {
        if (career.council.wcc[w]) career.council.wcc[w].fired = false;
      }
    }
    return career;
  }

  function rule(career, extras, id) {
    if (extras && extras[id] === true) return true;
    return !!(career && career.activeRules && career.activeRules[id] === true);
  }

  function redactForRival(career, viewerSide) {
    if (!career || career.mp !== "rivals") return career;
    const otherSide = viewerSide === "guest" ? "host" : "guest";
    const out = { ...career };
    if (career.accounts) {
      const oth = career.accounts[otherSide];
      out.accounts = {
        ...career.accounts,
        [otherSide]: oth
          ? {
              ...oth,
              greyParts: [],
              t34Ammo: 0,
              offers: [],
              inspector: false,
              chaosFia: false,
              tipTeamId: null,
              protestTargetId: null,
              intel: false,
              softWear: false,
              suspicion: 0,
              pending: [],
              carDone: false,
            }
          : null,
      };
    }
    if (Array.isArray(career.feed)) {
      out.feed = career.feed.filter((f) => f && f.who === viewerSide);
    }
    return out;
  }

  // ---------- Persistence ----------

  function sanitizeAccount(a, teamsDev) {
    if (!isObj(a) || typeof a.teamId !== "string" || !safeKey(a.teamId) || !own(teamsDev, a.teamId)) return null;
    const cars = Array.isArray(a.cars) ? [...new Set(a.cars.filter((c) => c === 0 || c === 1))].sort() : [];
    if (cars.length < 1 || cars.length > 2) return null;
    const pair = (v, lo, hi, d) => [0, 1].map((i) => num(Array.isArray(v) ? v[i] : undefined, lo, hi, d));
    const staffIn = isObj(a.staff) ? a.staff : {};
    const lvl = (v) => Math.round(num(v, 0, 2, 0));
    const pending = Array.isArray(a.pending)
      ? a.pending
          .slice(0, 4)
          .filter(isObj)
          .map((p) => ({
            cars: Array.isArray(p.cars) ? [...new Set(p.cars.filter((c) => c === 0 || c === 1))] : [],
            bonus: num(p.bonus, 0, 12, 0),
          }))
          .filter((p) => p.cars.length > 0)
      : [];
    const greyParts = Array.isArray(a.greyParts) ? [...new Set(a.greyParts.filter(greyOk))].slice(0, 2) : [];
    const offers = Array.isArray(a.offers)
      ? a.offers
          .slice(0, 4)
          .filter((o) => isObj(o) && typeof o.id === "string" && ID_RE.test(o.id) && OFFER_KINDS.includes(o.kind))
          .map((o) => ({ id: o.id, kind: o.kind, costM: num(o.costM, 0, 50, 0) }))
      : [];
    const tipTeamId = typeof a.tipTeamId === "string" && safeKey(a.tipTeamId) && own(teamsDev, a.tipTeamId) ? a.tipTeamId : null;
    const protestTargetId = typeof a.protestTargetId === "string" && safeKey(a.protestTargetId) && own(teamsDev, a.protestTargetId) ? a.protestTargetId : null;
    const gpSponsors = Array.isArray(a.gpSponsors)
      ? a.gpSponsors
          .slice(0, 3)
          .filter((s) => isObj(s) && sponsorOk(s.id))
          .map((s) => ({ id: s.id, rewardM: num(s.rewardM, 0, 50, 1.5) }))
      : [];
    return {
      teamId: a.teamId,
      cars,
      budgetM: num(a.budgetM, -1000, 100000, 0),
      morale: pair(a.morale, 5, 100, 82),
      carBonus: pair(a.carBonus, 0, 12, 0),
      pending,
      carDone: a.carDone === true,
      puSpecDone: a.puSpecDone === true,
      greyParts,
      t34Ammo: Math.round(num(a.t34Ammo, 0, 2, 0)),
      sponsorId: sponsorOk(a.sponsorId) ? a.sponsorId : null,
      gpSponsors,
      protestsLeft: Math.round(num(a.protestsLeft, 0, 2, 2)),
      reprimands: Math.round(num(a.reprimands, 0, 9, 0)),
      protestTargetId,
      suspicion: num(a.suspicion, 0, 100, 0),
      staff: { tech: lvl(staffIn.tech), strat: lvl(staffIn.strat), pit: lvl(staffIn.pit) },
      inspector: a.inspector === true,
      tipped: a.tipped === true,
      tipTeamId,
      intel: a.intel === true,
      softWear: a.softWear === true,
      chaosLv: Math.round(num(a.chaosLv, 0, 2, 0)),
      chaosFia: a.chaosFia === true,
      offers,
      strikes: Math.round(num(a.strikes, 0, 9, 0)),
      goalPos: Math.round(num(a.goalPos, 1, 30, 1)),
      spentM: num(a.spentM, 0, 1000000, 0),
    };
  }

  function sanitizeReport(r) {
    if (!isObj(r)) return null;
    const ins = isObj(r.inspection) ? r.inspection : {};
    return {
      points: num(r.points, -100000, 100000, 0),
      prizeM: num(r.prizeM, -100000, 100000, 0),
      sponsorId: sponsorOk(r.sponsorId) ? r.sponsorId : null,
      sponsorMet: r.sponsorMet === true,
      sponsorM: num(r.sponsorM, -100000, 100000, 0),
      costsM: num(r.costsM, -100000, 100000, 0),
      delivered: num(r.delivered, 0, 12, 0),
      inspection: {
        kind: INSPECT_KINDS.includes(ins.kind) ? ins.kind : "none",
        amountM: num(ins.amountM, -100000, 100000, 0),
        partId: greyOk(ins.partId) ? ins.partId : null,
      },
      probe: r.probe === true,
      suspicion: num(r.suspicion, 0, 100, 0),
      pu: Array.isArray(r.pu)
        ? r.pu
            .slice(0, 2)
            .filter(isObj)
            .map((p) => ({
              i: p.i === 1 ? 1 : 0,
              loss: num(p.loss, 0, 100, 0),
              part: Math.round(num(p.part, 0, 5, 0)),
              h: Math.round(num(p.h, 0, 100, 0)),
              retired: p.retired === true,
            }))
        : [],
      retireM: num(r.retireM, 0, 100, 0),
    };
  }

  function sanitizeWcc(w) {
    if (!isObj(w)) return null;
    return {
      pos: Math.round(num(w.pos, 1, 99, 1)),
      prizeM: num(w.prizeM, -1000, 1000, 0),
      met: w.met === true,
      bonusM: num(w.bonusM, -1000, 1000, 0),
      strikes: Math.round(num(w.strikes, 0, 9, 0)),
      fired: w.fired === true,
    };
  }

  function sanitizeCouncil(c) {
    if (!isObj(c) || !Number.isInteger(c.season)) return null;
    const ids = fiaIds();
    const picks = Array.isArray(c.picks)
      ? c.picks
          .slice(0, 3)
          .filter((p) => isObj(p) && ids.includes(p.id))
          .map((p) => ({ id: p.id, repeal: p.repeal === true, aiYes: Math.round(num(p.aiYes, 0, 10, 5)) }))
      : [];
    const votesIn = isObj(c.votes) ? c.votes : {};
    const wccIn = isObj(c.wcc) ? c.wcc : {};
    const votes = {};
    const wcc = {};
    for (const who of ["host", "guest"]) {
      const v = Array.isArray(votesIn[who]) ? votesIn[who] : [];
      votes[who] = [0, 1, 2].map((i) => (v[i] === "yes" || v[i] === "no" ? v[i] : null));
      wcc[who] = sanitizeWcc(wccIn[who]);
    }
    return { season: c.season, picks, votes, wcc };
  }

  function sanitizeCareer(raw) {
    if (!isObj(raw)) return null;
    const cfg = sanitizeConfig({ preset: raw.preset, mgmt: raw.mgmt, shady: raw.shady, extras: raw.extras, len: raw.seasonLen });

    const circIds = circuits().map((c) => c.id);
    const calendarIds = Array.isArray(raw.calendarIds)
      ? [...new Set(raw.calendarIds.filter((id) => typeof id === "string" && circIds.includes(id)))].slice(0, 24)
      : [];
    if (calendarIds.length === 0) return null;
    const roundIdx = raw.roundIdx;
    if (!Number.isInteger(roundIdx) || roundIdx < 0 || roundIdx >= calendarIds.length) return null;

    const pts = (m) => {
      if (!isObj(m)) return null;
      const out = {};
      let n = 0;
      for (const k of Object.keys(m)) {
        if (!safeKey(k)) continue;
        if (++n > 60) break;
        out[k] = num(m[k], 0, 9999, 0);
      }
      return out;
    };
    const driverPts = pts(raw.driverPts);
    const teamPts = pts(raw.teamPts);
    if (!driverPts || !teamPts) return null;

    const teamsDev = {};
    if (isObj(raw.teamsDev)) {
      let n = 0;
      for (const id of Object.keys(raw.teamsDev)) {
        if (!safeKey(id)) continue;
        if (++n > 60) break;
        const d = raw.teamsDev[id];
        if (!isObj(d)) continue;
        teamsDev[id] = {
          carPerf: num(d.carPerf, 0, 104, 80),
          reliability: num(d.reliability, 0, 99, 80),
          pitSkill: num(d.pitSkill, 0, 99, 80),
          strategyIQ: num(d.strategyIQ, 0, 99, 80),
          greyPartId: greyOk(d.greyPartId) ? d.greyPartId : null,
          puSpec: Array.isArray(d.puSpec) ? PARTS.map((_, i) => Math.round(num(d.puSpec[i], 0, 4, 0))) : [0, 0, 0, 0, 0, 0],
        };
        if (cfg.mgmt) {
          teamsDev[id].pu = sanitizePu(d.pu);
          teamsDev[id].puFund = num(d.puFund, 0, 4, 1);
        }
      }
    }
    if (cfg.mgmt && Object.keys(teamsDev).length === 0) return null;

    const rulesIn = isObj(raw.activeRules) ? raw.activeRules : {};
    const activeRules = {};
    for (const r of RULE_IDS) activeRules[r] = rulesIn[r] === true;

    const accounts = { host: null, guest: null };
    const council = cfg.mgmt ? sanitizeCouncil(raw.council) : null;
    if (cfg.mgmt && isObj(raw.accounts)) {
      accounts.host = sanitizeAccount(raw.accounts.host, teamsDev);
      accounts.guest = sanitizeAccount(raw.accounts.guest, teamsDev);
    }

    const feed = Array.isArray(raw.feed)
      ? raw.feed
          .slice(0, 20)
          .filter((f) => isObj(f) && (f.who === "host" || f.who === "guest") && typeof f.act === "string" && ACT_RE.test(f.act))
          .map((f) => ({
            who: f.who,
            act: f.act,
            costM: num(f.costM, 0, 100000, 0),
            round: Math.round(num(f.round, 0, 999, 0)),
            season: Math.round(num(f.season, 1, 999, 1)),
          }))
      : [];

    const lg = isObj(raw.lastGp) ? raw.lastGp : {};

    return {
      v: 2,
      seed: Math.round(num(raw.seed, 0, 1e10, 0)),
      active: true,
      preset: cfg.preset,
      mgmt: cfg.mgmt,
      shady: cfg.shady,
      extras: cfg.extras,
      season: Math.round(num(raw.season, 1, 999, 1)),
      seasonLen: cfg.len,
      calendarIds,
      roundIdx,
      driverPts,
      teamPts,
      teamsDev,
      activeRules,
      mp: raw.mp === "rivals" || raw.mp === "coop" ? raw.mp : null,
      accounts,
      council,
      feed,
      lastGp: { host: sanitizeReport(lg.host), guest: sanitizeReport(lg.guest) },
      gpDone: raw.gpDone === true,
      seasonOver: raw.seasonOver === true,
      wx: raw.wx && typeof raw.wx === "object" ? raw.wx : null,
    };
  }

  function migrateChampionship(raw) {
    if (!isObj(raw)) return null;
    const career = newCareer({
      config: { preset: "casual", mgmt: false, shady: false, extras: {}, len: 24 },
      teams: teamsList(),
      seasonLen: 24,
      calendarIds: circuits().map((c) => c.id),
    });
    career.roundIdx = raw.roundIdx;
    if (isObj(raw.driverPts)) career.driverPts = raw.driverPts;
    if (isObj(raw.teamPts)) career.teamPts = raw.teamPts;
    if (Number.isInteger(raw.season)) career.season = raw.season;
    career.seasonOver = raw.seasonOver === true;
    if (raw.wx && typeof raw.wx === "object") career.wx = raw.wx;
    return sanitizeCareer(career);
  }

  function migrateBinotto(raw, hostTeamId, rng = Math.random) {
    if (!isObj(raw)) return null;
    const seasonLen = SEASON_LENS.includes(raw.seasonLen) ? raw.seasonLen : 12;
    const cal = Array.isArray(raw.calendarIds) ? raw.calendarIds : binottoCal()[seasonLen] || [];
    const career = newCareer({
      config: {
        preset: "binotto",
        mgmt: true,
        shady: true,
        extras: { qualy: true, cannon: raw.t34Enabled ? "normal" : "off" },
        len: seasonLen,
      },
      teams: teamsList(),
      seasonLen,
      calendarIds: cal,
    });
    if (Number.isInteger(raw.season)) career.season = raw.season;
    career.roundIdx = raw.roundIdx;
    if (isObj(raw.driverPts)) career.driverPts = raw.driverPts;
    if (isObj(raw.teamPts)) career.teamPts = raw.teamPts;
    if (isObj(raw.teamsDev)) career.teamsDev = raw.teamsDev;
    if (isObj(raw.activeRules)) career.activeRules = raw.activeRules;
    if (raw.wx && typeof raw.wx === "object") career.wx = raw.wx;
    career.seasonOver = raw.seasonOver === true;

    // A custom team may not be on the grid yet: its saved entry is enough
    const team = teamsList().find((t) => t.id === hostTeamId) || { id: hostTeamId };
    if (career.teamsDev[team.id]) {
      const acc = newAccount(team, career, [0, 1], rng);
      acc.budgetM = num(raw.budgetM, -1000, 100000, acc.budgetM);
      if (Array.isArray(raw.morale)) acc.morale = raw.morale.slice(0, 2);
      const cb = raw.carBonus;
      acc.carBonus = [0, 1].map((i) => Math.min(12, num(Array.isArray(cb) ? cb[i] : cb, 0, 12, 0)));
      acc.greyParts = Array.isArray(raw.greyParts) ? raw.greyParts.slice(0, 2) : [];
      acc.t34Ammo = raw.t34Ammo;
      acc.sponsorId = raw.selectedSponsorId ?? null;
      acc.cars = [0, 1];
      career.accounts.host = acc;
    }

    if (raw.seasonOver === true && raw._wccPaidSeason === raw.season) {
      const council = openCouncil(career, teamsList(), rng, { noPay: true });
      const old = isObj(raw.fiaPicks) && Array.isArray(raw.fiaPicks.picks) ? raw.fiaPicks.picks.slice(0, 3).filter(isObj) : [];
      const ids = fiaIds();
      if (council && old.length === 3 && old.every((p) => ids.includes(p.id)) && new Set(old.map((p) => p.id)).size === 3) {
        council.picks = old.map((p) => ({ id: p.id, aiYes: num(p.aiYes, 0, 10, 5) }));
      }
    }
    return sanitizeCareer(career);
  }

  const API = {
    PRESETS,
    EXTRAS,
    DEV,
    SEASON_LENS,
    STAFF,
    r2,
    lenScale,
    sanitizeExtras,
    sanitizeConfig,
    chaosExtras,
    newCareer,
    newAccount,
    availableSponsors,
    rollGpSponsors,
    goalFor,
    ensureAccounts,
    greyBonus,
    effective,
    quote,
    apply,
    rollOffers,
    inspect,
    applyTips,
    inspectAI,
    settle,
    resolveProtests,
    developAI,
    openCouncil,
    tally,
    nextSeason,
    jobOffers,
    switchTeam,
    rule,
    redactForRival,
    sanitizeCareer,
    migrateChampionship,
    migrateBinotto,
    PARTS,
    PART_INFO,
    PU,
    puLoad,
    puQuota,
    puWearScale,
    newPu,
    ensurePu,
    circuitPuProfile,
    circuitPuBonus,
    puOf,
    puLoss,
    puRisk,
    puPartRisk,
    puWorst,
    puFailPart,
    puWearRate,
    puPlaces,
    puAdvice,
    maintainAI,
    puFinish,
    puPartCost,
  };

  if (typeof window !== "undefined") window.FMRules = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();
