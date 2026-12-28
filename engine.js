// Formula Manager 26 — Multi-Circuit Engine, Championship Mode, Dynamic Country Weather & Telemetry Logger

(() => {
  // Session logger bridge: logging must never break the game
  function fmLog(method, ...args) {
    try { if (window.FMLog && typeof FMLog[method] === "function") return FMLog[method](...args); } catch (_) {}
    return undefined;
  }

  // HTML escaping for every interpolated name, code, colour or network text
  const esc = (v) => (window.FMLobbyCore ? FMLobbyCore.escapeHtml(v) : String(v ?? "").replace(/[&<>"']/g, (ch) => "&#" + ch.charCodeAt(0) + ";"));

  // ===== SPLINE UTILS =====
  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
    ];
  }

  function buildTrackLUT(points, samplesPerSeg = 28) {
    const n = points.length;
    const raw = [];
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n];
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      const p3 = points[(i + 2) % n];
      for (let s = 0; s < samplesPerSeg; s++) {
        raw.push(catmullRom(p0, p1, p2, p3, s / samplesPerSeg));
      }
    }
    const cum = [0];
    let total = 0;
    for (let i = 1; i <= raw.length; i++) {
      const a = raw[i - 1], b = raw[i % raw.length];
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
      cum.push(total);
    }
    return { raw, cum, total };
  }

  let currentCircuit = CIRCUITS[0];
  let trackLUT = buildTrackLUT(currentCircuit.points, 30);
  let staticTrackCanvas = document.createElement("canvas");
  let staticCacheKey = "";

  function setCircuit(circuit) {
    currentCircuit = circuit;
    trackLUT = buildTrackLUT(circuit.points, 30);
    staticCacheKey = "";
    const fracSpan = ((circuit.pitExitFrac - circuit.pitEntryFrac) + 1) % 1;
    circuit.pitTransitSec = fracSpan * circuit.baseLapSec + circuit.pitNetLossEst - 2.6;
  }

  function buildMiniCircuitSVG(points) {
    const pts = points.map(([x, y]) => `${(x * 100).toFixed(1)},${(y * 55).toFixed(1)}`).join(" ");
    return `<svg class="c-svg" viewBox="0 0 100 58" preserveAspectRatio="xMidYMid meet"><polygon points="${pts}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }
  CIRCUITS.forEach((c) => {
    const fracSpan = ((c.pitExitFrac - c.pitEntryFrac) + 1) % 1;
    c.pitTransitSec = fracSpan * c.baseLapSec + c.pitNetLossEst - 2.6;
  });

  function sampleTrack(u) {
    u = ((u % 1) + 1) % 1;
    const target = u * trackLUT.total;
    const { raw, cum } = trackLUT;
    let lo = 0, hi = raw.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid + 1] < target) lo = mid + 1;
      else hi = mid;
    }
    const segLen = cum[lo + 1] - cum[lo] || 1e-6;
    const frac = (target - cum[lo]) / segLen;
    const a = raw[lo], b = raw[(lo + 1) % raw.length];
    const x = a[0] + (b[0] - a[0]) * frac;
    const y = a[1] + (b[1] - a[1]) * frac;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return { x, y, nx: -dy / len, ny: dx / len, angle: Math.atan2(dy, dx) };
  }

  function samplePitLane(p) {
    const pts = currentCircuit.pitPoints;
    const clamped = Math.max(0, Math.min(1, p));
    const idxFloat = clamped * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(idxFloat));
    const f = idxFloat - i;
    const a = pts[i], b = pts[i + 1];
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f };
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec <= 0) return "—";
    const m = Math.floor(sec / 60);
    const s = (sec % 60).toFixed(3).padStart(6, "0");
    return `${m}:${s}`;
  }

  // ===== UNIFIED WEATHER THRESHOLDS, TEAM SNAPSHOT & CHAMPIONSHIP/BINOTTO/MYTEAM PERSISTENCE =====
  const WET_LIGHT = 0.25;
  const WET_HEAVY = 0.58;
  const CHAMP_STORAGE_KEY = "fm26_championship_v1";
  const BINOTTO_STORAGE_KEY = "fm26_binotto_v1";
  const MYTEAM_STORAGE_KEY = "fm26_myteam_v1";
  const BASE_TEAMS = JSON.parse(JSON.stringify(TEAMS));

  function loadMyTeamConfig() {
    try {
      const raw = localStorage.getItem(MYTEAM_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return window.FMLobbyCore ? FMLobbyCore.sanitizeSavedMyTeam(parsed) : parsed;
    } catch (_) {
      return null;
    }
  }

  // Keeps only known fields of a saved game (guards against edited localStorage)
  function sanitizeSavedGame(parsed, kind) {
    if (!parsed || typeof parsed !== "object") return null;
    const core = window.FMLobbyCore;
    const raw = kind === "binotto" ? parsed.binotto : parsed.champ;
    const teamId = typeof parsed.selectedTeamId === "string" && /^[A-Za-z0-9_\-]{1,40}$/.test(parsed.selectedTeamId)
      ? parsed.selectedTeamId
      : null;
    const out = {
      selectedTeamId: teamId,
      myTeamConfig: core ? core.sanitizeSavedMyTeam(parsed.myTeamConfig) : parsed.myTeamConfig,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
    out[kind === "binotto" ? "binotto" : "champ"] = core ? core.sanitizeCareer(raw, kind) : raw;
    // Race checkpoint: validated again by validSavedRace before it is used
    out.race = parsed.race && typeof parsed.race === "object" && core ? core.cleanSaved(parsed.race) : null;
    return out;
  }

  // Logs a My Team save/disable from the wizard (host or guest side)
  function logMyTeamEvent(type, cfg) {
    fmLog("event", type, null, {
      forGuest: !!editingGuestMyTeam,
      engineId: cfg ? cfg.engineId ?? null : null,
      driverCodes: cfg && Array.isArray(cfg.driverCodes) ? [...cfg.driverCodes] : null,
    });
  }

  function saveMyTeamConfig() {
    try {
      localStorage.setItem(MYTEAM_STORAGE_KEY, JSON.stringify(myTeamConfig));
    } catch (e) {
      fmLog("anomaly", "SAVE_FAILED", "saveMyTeamConfig: " + (e && e.name), { severity: "error" });
    }
  }

  let myTeamConfig = loadMyTeamConfig() || {
    enabled: false,
    id: "myteam_p1",
    name: "Andes Motorsport",
    color: "#00e5a0",
    secondaryColor: "#ffd166",
    engineId: "ferrari",
    driverCodes: ["PAL", "MON"],
  };
  let remoteHostMyTeamConfig = null;
  let guestMyTeamConfig = null;
  let guestPlansNet = [null, null]; // guest's pre-race plans (host side), by driverIdx
  let editingGuestMyTeam = false;

  let snapSeq = 0; // host snapshot counter, lets the guest drop out-of-order snaps
  const mpSession = {
    role: "none", // "none" | "host" | "guest"
    mpMode: "rivals", // "rivals" | "coop"
    guestTeamId: "mclaren",
    guestT34Ammo: 0,
    t34EnabledNet: false,
    netAccum: 0,
  };

  function isLocalControlledCar(c) {
    if (!c) return false;
    if (mpSession.role === "none") return c.teamId === selectedTeamId;
    if (mpSession.mpMode === "coop") {
      if (mpSession.role === "host") return c.teamId === selectedTeamId && c.driverIdx === 0;
      if (mpSession.role === "guest") return c.teamId === selectedTeamId && c.driverIdx === 1;
    } else {
      if (mpSession.role === "host") return c.teamId === selectedTeamId;
      if (mpSession.role === "guest") return c.teamId === mpSession.guestTeamId;
    }
    return false;
  }

  function isRemoteHumanCar(c) {
    if (!c || mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected) return false;
    if (mpSession.mpMode === "coop") return c.teamId === selectedTeamId && c.driverIdx === 1;
    return c.teamId === mpSession.guestTeamId;
  }

  // Rival guest team is human-driven on the host, so never treat it as AI
  function isGuestRivalTeam(teamId) {
    return mpSession.role === "host" && mpSession.mpMode !== "coop" && !!teamId && teamId === mpSession.guestTeamId;
  }

  function getLocalTeam() {
    const tid = (mpSession.role === "guest" && mpSession.mpMode === "rivals")
      ? mpSession.guestTeamId
      : selectedTeamId;
    return TEAMS.find((t) => t.id === tid) || TEAMS[0];
  }

  // Game saves win over logs: on a full storage, drop old logs one at a time and retry
  // savedAt of the save this page last wrote or resumed, per storage key
  const saveStamps = {};
  let staleWarned = false;

  function isStaleTab(key) {
    if (!(key in saveStamps)) return false;
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
    return !stored || stored.savedAt !== saveStamps[key];
  }

  function saveGameData(key, value) {
    if (isStaleTab(key)) {
      if (!staleWarned) {
        staleWarned = true;
        fmLog("event", "SAVE_SKIPPED_STALE_TAB", null, {});
        window.alert("Esta partida cambió o se borró en otra pestaña. Desde esta no se guarda: recarga la página.");
      }
      return;
    }
    for (;;) {
      try {
        localStorage.setItem(key, value);
        saveStamps[key] = JSON.parse(value).savedAt;
        return;
      } catch (e) {
        if (!fmLog("freeStorage")) throw e;
      }
    }
  }

  // Saved snapshot of a career: a finished GP is stored as the next round (or as season over)
  function careerForSave(c) {
    const copy = { ...c };
    if (copy.gpDone) {
      delete copy.gpDone;
      const calendar = c.calendarIds || CIRCUITS;
      if (copy.roundIdx >= calendar.length - 1) copy.seasonOver = true;
      else copy.roundIdx++;
    }
    return copy;
  }

  function saveBinottoState() {
    if (!binotto || !binotto.active) return;
    try {
      const copy = careerForSave(binotto);
      saveGameData(BINOTTO_STORAGE_KEY, JSON.stringify({
        binotto: copy,
        race: raceCheckpoint(),
        selectedTeamId,
        myTeamConfig: JSON.parse(JSON.stringify(myTeamConfig)),
        savedAt: Date.now(),
      }));
    } catch (e) {
      fmLog("anomaly", "SAVE_FAILED", "saveBinottoState: " + (e && e.name), { severity: "error" });
    }
  }

  function loadBinottoState() {
    try {
      const raw = localStorage.getItem(BINOTTO_STORAGE_KEY);
      if (!raw) return null;
      const data = sanitizeSavedGame(JSON.parse(raw), "binotto");
      if (!data || !data.binotto || !Number.isInteger(data.binotto.roundIdx)) return null;
      if (!Array.isArray(data.binotto.calendarIds) || data.binotto.calendarIds.length === 0) return null;
      if (data.binotto.roundIdx < 0 || data.binotto.roundIdx >= data.binotto.calendarIds.length) return null;
      if (!data.binotto.driverPts || !data.binotto.teamPts || !data.binotto.teamsDev) return null;
      return data;
    } catch (_) {
      return null;
    }
  }

  function clearBinottoState() {
    delete saveStamps[BINOTTO_STORAGE_KEY];
    try { localStorage.removeItem(BINOTTO_STORAGE_KEY); } catch (_) {}
  }

  function saveChampionshipState() {
    if (gameMode === "binotto") {
      saveBinottoState();
      return;
    }
    if (!champ || !champ.active) return;
    try {
      const champCopy = careerForSave(champ);
      saveGameData(CHAMP_STORAGE_KEY, JSON.stringify({
        champ: champCopy,
        race: raceCheckpoint(),
        selectedTeamId,
        myTeamConfig: JSON.parse(JSON.stringify(myTeamConfig)),
        savedAt: Date.now(),
      }));
    } catch (e) {
      fmLog("anomaly", "SAVE_FAILED", "saveChampionshipState: " + (e && e.name), { severity: "error" });
    }
  }

  function loadChampionshipState() {
    try {
      const raw = localStorage.getItem(CHAMP_STORAGE_KEY);
      if (!raw) return null;
      const data = sanitizeSavedGame(JSON.parse(raw), "championship");
      if (!data || !data.champ || !Number.isInteger(data.champ.roundIdx)) return null;
      if (data.champ.roundIdx < 0 || data.champ.roundIdx >= CIRCUITS.length) return null;
      if (!data.champ.driverPts || !data.champ.teamPts) return null;
      return data;
    } catch (_) {
      return null;
    }
  }

  function clearChampionshipState() {
    delete saveStamps[CHAMP_STORAGE_KEY];
    try { localStorage.removeItem(CHAMP_STORAGE_KEY); } catch (_) {}
  }

  // ===== GLOBAL, CHAMPIONSHIP & BINOTTO STATE =====
  let gameMode = "championship"; // championship | single | binotto
  let binottoSeasonLen = 12;
  let binotto = null;
  let binottoInitMeta = null;
  let lastBinottoPostRace = null;
  let selectedCircuitIdx = 0;
  let selectedTeamId = "ferrari";
  let driverPlans = [null, null]; // [{ startTire, stops: [{ lap, tire }] }, ...]
  let pendingForecast = null;
  let cachedCircuitWeather = { circuitId: null, actual: null };
  let lightsInterval = null;
  let lightsTimeout = null;
  let qualyInterval = null;
  let qualyAutoLaunchTimeout = null;
  let redFlagChoice = ["S", "S"];
  let wizStep = 1;
  let wizContinueChamp = false;

  let champ = null; // { roundIdx, driverPts: {}, teamPts: {}, active: bool }
  let state = null;
  let _frameSorted = null;
  let timingRowRefs = [];
  let speedMult = 1;
  let gapMode = "interval"; // "interval" (vs car ahead) | "leader" (vs P1)
  let viewMode = "3d"; // 3D primary, 2.5D secondary fallback
  let lastTs = 0;
  let uiTickAccum = 0;
  let rainDrops = Array.from({ length: 75 }, () => ({
    x: Math.random(), y: Math.random(), len: 8 + Math.random() * 10, spd: 0.4 + Math.random() * 0.5,
  }));

  // ===== DOM REFS =====
  const canvas = document.getElementById("track-canvas");
  const ctx = canvas.getContext("2d");
  const elGpTitle = document.getElementById("hud-gp-title");
  const elGpSub = document.getElementById("hud-gp-sub");
  const elLap = document.getElementById("hud-lap");
  const elFlag = document.getElementById("hud-flag");
  const elFlagText = document.getElementById("hud-flag-text");
  const elWeatherIcon = document.getElementById("hud-weather-icon");
  const elWeatherText = document.getElementById("hud-weather-text");
  const elRubberVal = document.getElementById("hud-rubber-val");
  const elRainRadar = document.getElementById("rain-radar");
  const elTiming = document.getElementById("timing-list");
  const elDriverCards = document.getElementById("driver-cards");
  const elRadio = document.getElementById("radio-feed");
  const elTeamTitle = document.getElementById("player-team-name");
  const elFL = document.getElementById("hud-fl");
  const setupModal = document.getElementById("setup-modal");
  const resultsModal = document.getElementById("results-modal");
  const standingsModal = document.getElementById("standings-modal");
  const redflagModal = document.getElementById("redflag-modal");
  const liveStrategyModal = document.getElementById("live-strategy-modal");
  const pauseModal = document.getElementById("pause-modal");
  const factoryModal = document.getElementById("factory-modal");
  const qualyModal = document.getElementById("qualy-modal");
  const fiaVoteModal = document.getElementById("fia-vote-modal");
  const lightsOverlay = document.getElementById("lights-overlay");
  const lightsText = document.getElementById("lights-text");
  const btnStandings = document.getElementById("btn-standings");
  const btnAudioToggle = document.getElementById("btn-audio-toggle");
  const btnFactoryTop = document.getElementById("btn-factory-top");
  const hudBudgetPill = document.getElementById("hud-budget-pill");

  // PWA Service Worker & Desktop App Install prompt
  let deferredInstallPrompt = null;
  const btnInstallPwa = document.getElementById("btn-install-pwa");
  const btnInstallWiz = document.getElementById("btn-install-wiz");
  function syncInstallButtons(visible) {
    if (btnInstallPwa) btnInstallPwa.classList.toggle("hidden", !visible);
    if (btnInstallWiz) btnInstallWiz.classList.toggle("hidden", !visible);
  }
  async function triggerPwaInstall() {
    if (!deferredInstallPrompt) return;
    try {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
    } catch (_) {}
    deferredInstallPrompt = null;
    syncInstallButtons(false);
  }
  if (btnInstallPwa) btnInstallPwa.onclick = triggerPwaInstall;
  if (btnInstallWiz) btnInstallWiz.onclick = triggerPwaInstall;

  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator &&
        typeof location !== "undefined" &&
        (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
    if (typeof window !== "undefined") {
      window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        syncInstallButtons(true);
      });
      window.addEventListener("appinstalled", () => {
        deferredInstallPrompt = null;
        syncInstallButtons(false);
      });
    }
  } catch (_) {}

  // Global WebAudio toggle & first-gesture unlock
  if (btnAudioToggle) {
    if (window.FMAudio) {
      btnAudioToggle.textContent = FMAudio.isMuted() ? "🔇" : "🔊";
    }
    btnAudioToggle.onclick = () => {
      if (!window.FMAudio) return;
      FMAudio.init();
      const muted = FMAudio.toggleMute();
      btnAudioToggle.textContent = muted ? "🔇" : "🔊";
    };
  }
  const initAudioOnce = () => {
    if (window.FMAudio) FMAudio.init();
  };
  window.addEventListener("pointerdown", initAudioOnce, { once: true });
  window.addEventListener("keydown", initAudioOnce, { once: true });
  const setupWeatherCanvas = document.getElementById("setup-weather-canvas");
  const liveWeatherCanvas = document.getElementById("live-weather-canvas");
  const liveStrategyWeatherCanvas = document.getElementById("live-strategy-weather-canvas");
  const lapChartCanvas = document.getElementById("lap-chart-canvas");
  const track3DWrap = document.getElementById("track-3d-wrap");
  const btnView2D = document.getElementById("btn-view-2d");
  const btnView3D = document.getElementById("btn-view-3d");
  const camPills = document.getElementById("cam-pills");

  function setViewMode(mode) {
    if (mode === "3d") {
      if (!window.THREE || !window.FMView3D) {
        addRadio("VISTA 3D", "Three.js requiere conexión a internet la primera vez para cargar.", "warn");
        return;
      }
      track3DWrap.classList.remove("hidden");
      canvas.classList.add("hidden");
      camPills.classList.remove("hidden");
      btnView3D.classList.add("active");
      btnView2D.classList.remove("active");
      if (!FMView3D.init(track3DWrap)) {
        addRadio("VISTA 3D", "No se pudo iniciar WebGL 3D en este navegador. Usando vista 2.5D.", "warn");
        setViewMode("2d");
        return;
      }
      FMView3D.resize();
      viewMode = "3d";
    } else {
      viewMode = "2d";
      track3DWrap.classList.add("hidden");
      canvas.classList.remove("hidden");
      camPills.classList.add("hidden");
      btnView2D.classList.add("active");
      btnView3D.classList.remove("active");
      resizeCanvas();
    }
  }
  btnView2D.onclick = () => setViewMode("2d");
  btnView3D.onclick = () => setViewMode("3d");
  document.querySelectorAll("#cam-pills .c-pill").forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll("#cam-pills .c-pill").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      if (window.FMView3D) FMView3D.setCameraMode(b.dataset.cam);
    };
  });

  function formatTraitBadges(traits) {
    if (!traits || !traits.length) return "";
    return `<span class="trait-badges">${traits.map((k) => {
      const tr = DRIVER_TRAITS[k];
      return tr ? `<span class="trait-pill" data-tip="${tr.label} — ${tr.desc}">${tr.icon}</span>` : "";
    }).join("")}</span>`;
  }

  function buildCustomTeamObject(cfg, teamId, usedCodesSet) {
    const engines = typeof MYTEAM_ENGINES !== "undefined" && Array.isArray(MYTEAM_ENGINES) && MYTEAM_ENGINES.length
      ? MYTEAM_ENGINES
      : [{ id: "ferrari", icon: "🐎", name: "Ferrari", carPerf: 92, reliability: 89, pitSkill: 88, strategyIQ: 86, budgetM: 12.0, desc: "" }];
    const agents = typeof MYTEAM_FREE_AGENTS !== "undefined" && Array.isArray(MYTEAM_FREE_AGENTS) && MYTEAM_FREE_AGENTS.length
      ? MYTEAM_FREE_AGENTS
      : BASE_TEAMS[0].drivers.map((d) => ({ ...d, costM: 2.0 }));

    const eng = engines.find((e) => e.id === cfg.engineId) || engines[0];
    const codes = Array.isArray(cfg.driverCodes) ? cfg.driverCodes : [];
    const d0Src = agents.find((a) => a.code === codes[0]) || agents[0];
    const d1Src = agents.find((a) => a.code === codes[1] && a.code !== d0Src.code)
      || agents.find((a) => a.code !== d0Src.code)
      || agents[1]
      || agents[0];

    const cloneUniqueDriver = (src) => {
      const copy = JSON.parse(JSON.stringify(src));
      if (usedCodesSet.has(copy.code)) {
        let uniqueCode = copy.code.slice(0, 2) + "2";
        let suffix = 2;
        while (usedCodesSet.has(uniqueCode) && suffix < 9) {
          suffix++;
          uniqueCode = copy.code.slice(0, 2) + String(suffix);
        }
        copy.code = uniqueCode;
        copy.num = (copy.num || 50) + 1;
      }
      usedCodesSet.add(copy.code);
      return copy;
    };

    const d0Copy = cloneUniqueDriver(d0Src);
    const d1Copy = cloneUniqueDriver(d1Src);
    const baseBudget = Math.max(3.5, +((eng.budgetM || 10) - (d0Src.costM || 0) - (d1Src.costM || 0)).toFixed(1));

    return {
      id: teamId,
      isMyTeam: true,
      name: (cfg.name && cfg.name.trim()) || "My Team GP",
      color: cfg.color || "#00e5a0",
      secondaryColor: cfg.secondaryColor || "#ffd166",
      engineName: eng.name,
      carPerf: eng.carPerf,
      reliability: eng.reliability,
      pitSkill: eng.pitSkill,
      strategyIQ: eng.strategyIQ,
      _baseStats: {
        carPerf: eng.carPerf,
        reliability: eng.reliability,
        pitSkill: eng.pitSkill,
        strategyIQ: eng.strategyIQ,
      },
      baseBudget,
      riskAppetite: 0.35,
      drivers: [d0Copy, d1Copy],
    };
  }

  function rebuildActiveTeamsGrid() {
    const usedCodes = new Set();
    const freshBase = JSON.parse(JSON.stringify(BASE_TEAMS));
    freshBase.forEach((t) => t.drivers.forEach((d) => usedCodes.add(d.code)));
    TEAMS.length = 0;
    TEAMS.push(...freshBase);

    const hostMyTeam = mpSession.role === "guest" ? remoteHostMyTeamConfig : myTeamConfig;
    if (hostMyTeam && hostMyTeam.enabled) {
      TEAMS.push(buildCustomTeamObject(hostMyTeam, "myteam_p1", usedCodes));
    }
    if (guestMyTeamConfig && guestMyTeamConfig.enabled) {
      TEAMS.push(buildCustomTeamObject(guestMyTeamConfig, "myteam_p2", usedCodes));
    }

    if (binotto && binotto.active && binotto.teamsDev) {
      TEAMS.forEach((t) => {
        if (!binotto.teamsDev[t.id]) {
          binotto.teamsDev[t.id] = {
            carPerf: t.carPerf,
            reliability: t.reliability ?? 85,
            pitSkill: t.pitSkill,
            strategyIQ: t.strategyIQ,
            greyPartId: null,
          };
        }
        if (binotto.teamPts && binotto.teamPts[t.id] === undefined) {
          binotto.teamPts[t.id] = 0;
        }
        if (binotto.driverPts) {
          t.drivers.forEach((d) => {
            if (binotto.driverPts[d.code] === undefined) binotto.driverPts[d.code] = 0;
          });
        }
      });
    }

    syncTeamsFromMode();
  }

  function syncTeamsFromMode() {
    if (gameMode === "binotto" && binotto && binotto.active && binotto.teamsDev) {
      TEAMS.forEach((t) => {
        const base = BASE_TEAMS.find((b) => b.id === t.id) || t._baseStats;
        const dev = binotto.teamsDev[t.id];
        if (dev) {
          t.carPerf = dev.carPerf;
          t.reliability = dev.reliability;
          t.pitSkill = dev.pitSkill;
          t.strategyIQ = dev.strategyIQ;
        } else if (base) {
          t.carPerf = base.carPerf;
          t.reliability = base.reliability ?? 85;
          t.pitSkill = base.pitSkill;
          t.strategyIQ = base.strategyIQ;
        }
      });
    } else {
      TEAMS.forEach((t) => {
        const base = BASE_TEAMS.find((b) => b.id === t.id) || t._baseStats;
        if (base) {
          t.carPerf = base.carPerf;
          t.reliability = base.reliability ?? 85;
          t.pitSkill = base.pitSkill;
          t.strategyIQ = base.strategyIQ;
        }
      });
    }
  }

  function getActiveCalendarCircuits() {
    if (gameMode === "binotto") {
      const ids = (binotto && Array.isArray(binotto.calendarIds) && binotto.calendarIds.length)
        ? binotto.calendarIds
        : ((typeof BINOTTO_CALENDARS !== "undefined" && BINOTTO_CALENDARS[binottoSeasonLen])
          ? BINOTTO_CALENDARS[binottoSeasonLen]
          : CIRCUITS.slice(0, binottoSeasonLen).map((c) => c.id));
      const list = ids.map((id) => CIRCUITS.find((c) => c.id === id)).filter(Boolean);
      return list.length ? list : CIRCUITS;
    }
    return CIRCUITS;
  }

  function getAvailableSponsors(team) {
    const pool = typeof SPONSOR_POOL !== "undefined" ? SPONSOR_POOL : [];
    if (!pool.length) return [];
    const eligible = pool.filter((sp) => (team ? team.carPerf : 80) >= sp.minPerf);
    const src = eligible.length >= 3 ? eligible : pool;
    if (src.length <= 3) return [...src];
    const picks = [src[0], src[Math.floor((src.length - 1) / 2)], src[src.length - 1]];
    const unique = [];
    picks.forEach((sp) => { if (sp && !unique.includes(sp)) unique.push(sp); });
    for (const sp of src) {
      if (unique.length >= 3) break;
      if (!unique.includes(sp)) unique.push(sp);
    }
    return unique;
  }

  function updateBinottoTopbarHUD() {
    const isBin = gameMode === "binotto" && binotto && binotto.active;
    if (btnFactoryTop) btnFactoryTop.classList.toggle("hidden", !isBin);
    if (hudBudgetPill) {
      hudBudgetPill.classList.toggle("hidden", !isBin);
      if (isBin) {
        const ammoStr = binotto.t34Enabled ? ` · 🎯${binotto.t34Ammo}` : "";
        hudBudgetPill.textContent = `💰 $${binotto.budgetM.toFixed(1)}M${ammoStr}`;
      }
    }
    const wizBudgetVal = document.getElementById("wiz-budget-val");
    if (wizBudgetVal && isBin) {
      wizBudgetVal.textContent = `$${binotto.budgetM.toFixed(1)}M`;
    }
  }

  function initBinottoCareer() {
    delete saveStamps[BINOTTO_STORAGE_KEY]; // a brand new career may replace the stored one
    syncTeamsFromMode();
    const baseTeam = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    const calIds = (typeof BINOTTO_CALENDARS !== "undefined" && BINOTTO_CALENDARS[binottoSeasonLen])
      ? [...BINOTTO_CALENDARS[binottoSeasonLen]]
      : CIRCUITS.slice(0, binottoSeasonLen).map((c) => c.id);
    const driverPts = {};
    const teamPts = {};
    const teamsDev = {};
    TEAMS.forEach((t) => {
      teamPts[t.id] = 0;
      t.drivers.forEach((d) => { driverPts[d.code] = 0; });
      teamsDev[t.id] = {
        carPerf: t.carPerf,
        reliability: t.reliability ?? 85,
        pitSkill: t.pitSkill,
        strategyIQ: t.strategyIQ,
        greyPartId: null,
      };
    });
    const chkT34 = document.getElementById("chk-t34-mode");
    const availSponsors = getAvailableSponsors(baseTeam);
    const defSponsor = availSponsors[1] || availSponsors[0];
    binotto = {
      active: true,
      season: 1,
      seasonLen: binottoSeasonLen,
      calendarIds: calIds,
      roundIdx: 0,
      t34Enabled: !!(chkT34 && chkT34.checked),
      budgetM: baseTeam.baseBudget || 9.0,
      t34Ammo: 0,
      selectedSponsorId: defSponsor ? defSponsor.id : "top10_one",
      activeRules: { doubleFinale: false, reverseTop8: false, twoStopsDry: false, noDRS: false, underdogSub: false },
      driverPts,
      teamPts,
      morale: [82, 82],
      carBonus: [0, 0],
      greyParts: [],
      teamsDev,
    };
    champ = binotto;
    binottoInitMeta = { teamId: selectedTeamId, seasonLen: binottoSeasonLen, t34Enabled: binotto.t34Enabled };
    fmLog("event", "BINOTTO_CAREER_INIT", null, { teamId: selectedTeamId, seasonLen: binottoSeasonLen, t34Enabled: binotto.t34Enabled });
    syncTeamsFromMode();
    updateBinottoTopbarHUD();
  }

  function resetChampionship() {
    delete saveStamps[CHAMP_STORAGE_KEY];
    const driverPts = {}, teamPts = {};
    TEAMS.forEach((t) => {
      teamPts[t.id] = 0;
      t.drivers.forEach((d) => { driverPts[d.code] = 0; });
    });
    champ = { roundIdx: 0, driverPts, teamPts, active: true };
  }

  function clearQualyTimers() {
    if (qualyInterval) { clearInterval(qualyInterval); qualyInterval = null; }
    if (qualyAutoLaunchTimeout) { clearTimeout(qualyAutoLaunchTimeout); qualyAutoLaunchTimeout = null; }
  }

  // ===== 3-STEP WIZARD CONTROLLER =====
  function refreshForecastAndPlans(circuit) {
    const team = getLocalTeam();
    if (team) document.documentElement.style.setProperty("--team-accent", team.color);
    if (cachedCircuitWeather.circuitId !== circuit.id || !cachedCircuitWeather.actual) {
      cachedCircuitWeather = { circuitId: circuit.id, actual: null, radars: {} };
    }
    const cache = cachedCircuitWeather;
    cache.radars = cache.radars || {};
    const key = `${team.id}:${team.strategyIQ}`;
    // A career keeps the weather of its round: a reload must not re-roll it
    const wx = champ && wizContinueChamp ? champ.wx : null;
    const wxSeasonMatch = wx && wx.round === champ.roundIdx && wx.season === (champ.season || 1) && wx.circuitId === circuit.id;
    const wxPlan = wxSeasonMatch && typeof wx.key === "string" ? FMLobbyCore.sanitizeWeatherPlan(wx.plan) : null;
    if (wxPlan) {
      cache.actual = wxPlan.actual;
      cache.radars[wx.key] = wxPlan;
    }
    pendingForecast = cache.radars[key] || FMPlanner.buildWeatherCurve(circuit, team, cache.actual);
    cache.radars[key] = pendingForecast;
    if (!cache.actual) cache.actual = pendingForecast.actual;
    if (wizContinueChamp && champ && !champ.gpDone && !(wxPlan && wx.key === key)) {
      champ.wx = { round: champ.roundIdx, season: champ.season || 1, circuitId: circuit.id, key, plan: pendingForecast };
      saveChampionshipState();
    }
    driverPlans = [
      FMPlanner.buildDefaultPlan(circuit, pendingForecast, 0),
      FMPlanner.buildDefaultPlan(circuit, pendingForecast, 1),
    ];
  }

  function renderBinottoPreGpBar() {
    const bar = document.getElementById("binotto-pregp-bar");
    if (!bar) return;
    const isBin = gameMode === "binotto" && binotto && binotto.active;
    bar.classList.toggle("hidden", !isBin);
    if (!isBin) return;

    const team = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    updateBinottoTopbarHUD();

    const rulesEl = document.getElementById("active-rules-chips");
    if (rulesEl) {
      const proposals = typeof FIA_RULE_PROPOSALS !== "undefined" ? FIA_RULE_PROPOSALS : [];
      const activeList = Object.entries(binotto.activeRules || {})
        .filter(([, v]) => v)
        .map(([k]) => proposals.find((r) => r.id === k))
        .filter(Boolean);
      rulesEl.innerHTML = activeList.length
        ? activeList.map((r) => `<span class="rule-chip active" title="${r.desc}">${r.icon} ${r.name}</span>`).join("")
        : `<span class="rule-chip">⚖️ Reglamento FIA Estándar</span>`;
    }

    const spWrap = document.getElementById("sponsor-picks");
    if (spWrap) {
      const avail = getAvailableSponsors(team);
      if (avail.length && !avail.some((s) => s.id === binotto.selectedSponsorId)) {
        binotto.selectedSponsorId = (avail[1] || avail[0]).id;
      }
      spWrap.innerHTML = "";
      avail.forEach((sp) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "sponsor-card" + (sp.id === binotto.selectedSponsorId ? " selected" : "");
        card.innerHTML = `
          <div class="sp-top"><span>${sp.icon} ${sp.name}</span><strong>+$${sp.rewardM.toFixed(1)}M</strong></div>
          <div class="sp-desc">${sp.desc}</div>
        `;
        card.onclick = () => {
          binotto.selectedSponsorId = sp.id;
          fmLog("event", "SPONSOR_SELECTED", null, { id: sp.id });
          renderBinottoPreGpBar();
          if (wizContinueChamp) saveBinottoState();
        };
        spWrap.appendChild(card);
      });
    }
  }

  function goToStep(step, dir = 1) {
    wizStep = Math.max(1, Math.min(3, step));
    setupModal.dataset.step = String(wizStep);

    for (let s = 1; s <= 3; s++) {
      const panel = document.getElementById(`wiz-step-${s}`);
      panel.classList.remove("active", "dir-back");
      if (s === wizStep) {
        panel.classList.add("active");
        if (dir < 0) panel.classList.add("dir-back");
      }
    }

    document.querySelectorAll(".wiz-step-ind").forEach((btn) => {
      const s = Number(btn.dataset.gotoStep);
      btn.classList.toggle("active", s === wizStep);
      btn.classList.toggle("done", s < wizStep || (wizContinueChamp && s < 3));
      btn.disabled = wizContinueChamp && s < 3;
    });
    document.getElementById("wiz-line-1").classList.toggle("filled", wizStep >= 2);
    document.getElementById("wiz-line-2").classList.toggle("filled", wizStep >= 3);

    const btnBack = document.getElementById("btn-wiz-back");
    const btnNext = document.getElementById("btn-wiz-next");
    const btnLaunch = document.getElementById("btn-start-race");
    btnBack.disabled = wizStep === 1 || wizContinueChamp;
    btnNext.classList.toggle("hidden", wizStep === 3);
    btnLaunch.classList.toggle("hidden", wizStep !== 3);

    if (wizStep === 3) {
      if (gameMode === "binotto" && !wizContinueChamp) {
        const chkT34El = document.getElementById("chk-t34-mode");
        const t34Now = !!(chkT34El && chkT34El.checked);
        const needsInit = !binotto || !binottoInitMeta ||
          binottoInitMeta.teamId !== selectedTeamId ||
          binottoInitMeta.seasonLen !== binottoSeasonLen ||
          binottoInitMeta.t34Enabled !== t34Now;
        if (needsInit) initBinottoCareer();
      }
      const activeCal = getActiveCalendarCircuits();
      const activeIdx = wizContinueChamp && champ ? champ.roundIdx : Math.min(selectedCircuitIdx, activeCal.length - 1);
      const circuit = activeCal[activeIdx] || CIRCUITS[0];
      setCircuit(circuit);
      // Generate fresh team-accurate weather radar ONLY when entering Step 3!
      refreshForecastAndPlans(circuit);
      renderSetupModal(wizContinueChamp);
      requestAnimationFrame(() => FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, circuit.totalLaps, 0, false));
    } else {
      renderSetupModal(wizContinueChamp);
    }
  }

  function updateResumeBanner() {
    const banner = document.getElementById("resume-champ-banner");
    const textEl = document.getElementById("resume-champ-text");
    if (banner && textEl) {
      const saved = !wizContinueChamp ? loadChampionshipState() : null;
      if (saved && saved.champ && saved.champ.roundIdx < CIRCUITS.length) {
        const t = BASE_TEAMS.find((x) => x.id === saved.selectedTeamId)
          || TEAMS.find((x) => x.id === saved.selectedTeamId)
          || (saved.myTeamConfig && saved.selectedTeamId === "myteam_p1" ? saved.myTeamConfig : null);
        const cir = CIRCUITS[saved.champ.roundIdx];
        textEl.textContent = `${t ? t.name : saved.selectedTeamId} · Ronda ${saved.champ.roundIdx + 1}/${CIRCUITS.length} (${cir.flag} ${cir.name})`;
        banner.classList.remove("hidden");
      } else {
        banner.classList.add("hidden");
      }
    }

    const bBanner = document.getElementById("resume-binotto-banner");
    const bText = document.getElementById("resume-binotto-text");
    if (bBanner && bText) {
      const savedB = !wizContinueChamp ? loadBinottoState() : null;
      if (savedB && savedB.binotto) {
        const b = savedB.binotto;
        const t = BASE_TEAMS.find((x) => x.id === savedB.selectedTeamId)
          || TEAMS.find((x) => x.id === savedB.selectedTeamId)
          || (savedB.myTeamConfig && savedB.selectedTeamId === "myteam_p1" ? savedB.myTeamConfig : null);
        const cirId = b.calendarIds[b.roundIdx];
        const cir = CIRCUITS.find((c) => c.id === cirId) || CIRCUITS[0];
        const where = b.seasonOver ? "Fin de temporada: Consejo Mundial FIA" : `Ronda ${b.roundIdx + 1}/${b.calendarIds.length} (${cir.flag} ${cir.name})`;
        bText.textContent = `${t ? t.name : savedB.selectedTeamId} · Temp ${b.season || 1} · ${where} · $${(b.budgetM ?? 0).toFixed(1)}M`;
        bBanner.classList.remove("hidden");
      } else {
        bBanner.classList.add("hidden");
      }
    }
  }

  const btnResumeChamp = document.getElementById("btn-resume-champ");
  if (btnResumeChamp) {
    btnResumeChamp.onclick = () => {
      if (mpSession.role === "guest") return;
      const saved = loadChampionshipState();
      if (!saved) return;
      if (mpSession.role === "host" && validSavedRace(saved, saved.champ, CIRCUITS.map((c) => c.id))) {
        lobbyToast("Termina primero la carrera guardada en solitario", "warn");
        return;
      }
      if (saved.myTeamConfig && typeof saved.myTeamConfig === "object") {
        myTeamConfig = saved.myTeamConfig;
        saveMyTeamConfig();
      }
      saveStamps[CHAMP_STORAGE_KEY] = saved.savedAt;
      champ = saved.champ;
      fmLog("event", "CHAMPIONSHIP_RESUMED", null, { round: saved.champ.roundIdx + 1 });
      binotto = null;
      binottoInitMeta = null;
      selectedTeamId = saved.selectedTeamId || selectedTeamId;
      gameMode = "championship";
      rebuildActiveTeamsGrid();
      document.querySelectorAll("#mode-picks .m-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === "championship"));
      btnStandings.classList.remove("hidden");
      if (!resumeSavedRace(saved, champ)) openSetup(true);
    };
  }
  const btnDiscardChamp = document.getElementById("btn-discard-champ");
  if (btnDiscardChamp) {
    btnDiscardChamp.onclick = () => {
      if (!window.confirm("¿Borrar esta partida guardada? No se puede deshacer.")) return;
      clearChampionshipState();
      updateResumeBanner();
    };
  }

  const btnResumeBinotto = document.getElementById("btn-resume-binotto");
  if (btnResumeBinotto) {
    btnResumeBinotto.onclick = () => {
      if (mpSession.role === "guest") return;
      const saved = loadBinottoState();
      if (!saved) return;
      if (mpSession.role === "host" && validSavedRace(saved, saved.binotto, saved.binotto.calendarIds)) {
        lobbyToast("Termina primero la carrera guardada en solitario", "warn");
        return;
      }
      if (saved.myTeamConfig && typeof saved.myTeamConfig === "object") {
        myTeamConfig = saved.myTeamConfig;
        saveMyTeamConfig();
      }
      saveStamps[BINOTTO_STORAGE_KEY] = saved.savedAt;
      binotto = saved.binotto;
      binotto.active = true;
      fmLog("event", "CAREER_RESUMED", null, { round: binotto.roundIdx + 1, season: binotto.season, budgetM: binotto.budgetM });
      champ = binotto;
      selectedTeamId = saved.selectedTeamId || selectedTeamId;
      binottoSeasonLen = binotto.seasonLen || binotto.calendarIds.length || 12;
      gameMode = "binotto";
      document.querySelectorAll("#mode-picks .m-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === "binotto"));
      rebuildActiveTeamsGrid();
      btnStandings.classList.remove("hidden");
      if (resumeSavedRace(saved, binotto)) return;
      if (!resumeSeasonOver()) openSetup(true);
    };
  }
  const btnDiscardBinotto = document.getElementById("btn-discard-binotto");
  if (btnDiscardBinotto) {
    btnDiscardBinotto.onclick = () => {
      if (!window.confirm("¿Borrar esta partida guardada? No se puede deshacer.")) return;
      clearBinottoState();
      updateResumeBanner();
    };
  }

  function openSetup(continueChamp = false) {
    if (raceInProgress()) parkRace();
    if (logSessionReady) fmLog("endSession", continueChamp ? "next_round" : "back_to_menu");
    logSessionReady = true;
    if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
    if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
    clearQualyTimers();
    if (qualyModal) qualyModal.classList.add("hidden");
    if (factoryModal) factoryModal.classList.add("hidden");
    if (fiaVoteModal) fiaVoteModal.classList.add("hidden");
    lightsOverlay.classList.add("hidden");
    if (window.FMAudio) FMAudio.stopDrone();
    wizContinueChamp = continueChamp;
    cachedCircuitWeather = { circuitId: null, actual: null };
    if (!continueChamp) {
      champ = null;
      binotto = null;
      binottoInitMeta = null;
      syncTeamsFromMode();
      btnStandings.classList.add("hidden");
    } else {
      syncTeamsFromMode();
    }
    const activeCal = getActiveCalendarCircuits();
    const circuit = continueChamp && champ ? (activeCal[champ.roundIdx] || CIRCUITS[0]) : (activeCal[selectedCircuitIdx] || CIRCUITS[0]);
    setCircuit(circuit);
    const team = getLocalTeam();
    if (team) document.documentElement.style.setProperty("--team-accent", team.color);
    setupModal.classList.remove("hidden");
    updateResumeBanner();
    updateBinottoTopbarHUD();
    const roundPill = document.getElementById("wiz-round-pill");
    if (continueChamp && champ) {
      roundPill.textContent = gameMode === "binotto" && binotto
        ? `RONDA ${binotto.roundIdx + 1} / ${activeCal.length} · TEMP ${binotto.season}`
        : `RONDA ${champ.roundIdx + 1} / ${activeCal.length}`;
      roundPill.classList.remove("hidden");
      goToStep(3, 1);
    } else {
      roundPill.classList.add("hidden");
      goToStep(1, 1);
    }
    if (mpSession.role === "host" && lobby.core && lobby.core.snap()) {
      const stageNow = lobby.core.snap().stage;
      if (continueChamp || stageNow === "race" || stageNow === "results") {
        const calNow = getActiveCalendarCircuits();
        lobby.core.returnTo(continueChamp ? "strategy" : (lobby.target || "circuit"), {
          round: champ ? { n: champ.roundIdx + 1, total: calNow.length, season: binotto ? binotto.season : null } : null,
          teamsLocked: !!continueChamp,
          circuitId: currentCircuit.id,
          gameMode,
          seasonLen: binottoSeasonLen,
          hostTeamId: selectedTeamId,
        });
        lobby.target = null;
        lobbyOpen();
      }
    }
  }

  function renderSetupModal(continueChamp = false) {
    const activeCal = getActiveCalendarCircuits();
    const activeIdx = continueChamp && champ ? champ.roundIdx : Math.min(selectedCircuitIdx, activeCal.length - 1);
    const circuit = activeCal[activeIdx] || CIRCUITS[0];
    const team = TEAMS.find((t) => t.id === selectedTeamId);

    const binConfigBar = document.getElementById("binotto-config-bar");
    if (binConfigBar) {
      binConfigBar.classList.toggle("hidden", !(gameMode === "binotto" && !continueChamp));
    }

    if (gameMode === "binotto") {
      document.getElementById("circuit-sec-title").textContent = `Calendario Carrera Mattia Binotto (${activeCal.length} Grandes Premios)`;
      document.getElementById("circuit-sec-hint").textContent = `Temporada ${binotto ? binotto.season : 1} · Se disputan ${activeCal.length} rondas en orden`;
    } else {
      document.getElementById("circuit-sec-title").textContent =
        gameMode === "championship" ? `Calendario Oficial F1 2026 (${CIRCUITS.length} Grandes Premios)` : `Elige el Circuito (${CIRCUITS.length} disponibles)`;
      document.getElementById("circuit-sec-hint").textContent =
        gameMode === "championship" ? `Se disputan las ${CIRCUITS.length} rondas en orden · Desliza para ver todo` : "Haz clic en el circuito que quieras correr";
    }

    // Step 1: Circuit cards (NO weather radar here — only country historical rain %)
    const cGrid = document.getElementById("circuit-grid");
    cGrid.classList.toggle("is-calendar", continueChamp || gameMode === "championship" || gameMode === "binotto");
    cGrid.innerHTML = "";
    activeCal.forEach((c, idx) => {
      const card = document.createElement("div");
      const isDone = continueChamp && champ && idx < champ.roundIdx;
      const isSel = idx === activeIdx;
      card.className = "c-card" + (isSel ? " selected" : "") + (isDone ? " done" : "");
      card.innerHTML = `
        <div class="c-top"><span class="c-title">${c.flag} ${c.gpName}</span></div>
        <div class="c-sub">${c.name} · ${c.lengthKm}</div>
        ${buildMiniCircuitSVG(c.points)}
        <div class="c-sub">${c.totalLaps}v · 🌧️ ${Math.round(c.rainChance * 100)}% · 🚨 SC ${Math.round(c.scChance * 100)}%</div>
      `;
      if (!continueChamp && gameMode === "single") {
        card.onclick = () => {
          selectedCircuitIdx = idx;
          cachedCircuitWeather = { circuitId: null, actual: null };
          setCircuit(c);
          renderSetupModal(false);
        };
      }
      cGrid.appendChild(card);
    });

    // Step 2: 11+ Team cards + Create My Team card + selected team spotlight
    const teamSecTitle = document.getElementById("team-sec-title");
    if (teamSecTitle) {
      teamSecTitle.textContent = `${TEAMS.length} Escuderías · ${TEAMS.length * 2} Pilotos`;
    }
    const grid = document.getElementById("team-grid");
    grid.innerHTML = "";
    TEAMS.forEach((t) => {
      const card = document.createElement("div");
      card.className = "team-card" + (t.id === selectedTeamId ? " selected" : "") + (t.isMyTeam ? " is-myteam" : "");
      const swatchBg = t.secondaryColor
        ? `linear-gradient(135deg, ${esc(t.color)} 55%, ${esc(t.secondaryColor)} 55%)`
        : esc(t.color);
      card.innerHTML = `
        <div class="tc-head"><span class="tc-swatch" style="background:${swatchBg}"></span>${esc(t.name)}${t.isMyTeam ? ' <span class="mt-tag">MY TEAM</span>' : ""}</div>
        <div class="tc-drivers">
          <div>#${t.drivers[0].num} ${esc(t.drivers[0].code)} ${formatTraitBadges(t.drivers[0].traits)}</div>
          <div>#${t.drivers[1].num} ${esc(t.drivers[1].code)} ${formatTraitBadges(t.drivers[1].traits)}</div>
        </div>
        <div class="tc-bars">
          <div class="tc-b"><span>Auto ${t.carPerf}</span><div class="tc-b-track"><div class="tc-b-fill" style="width:${Math.min(100, t.carPerf)}%;background:${esc(t.color)}"></div></div></div>
          <div class="tc-b"><span>Pit ${t.pitSkill}</span><div class="tc-b-track"><div class="tc-b-fill" style="width:${Math.min(100, t.pitSkill)}%;background:#00e5a0"></div></div></div>
          <div class="tc-b"><span>Est ${t.strategyIQ}</span><div class="tc-b-track"><div class="tc-b-fill" style="width:${Math.min(100, t.strategyIQ)}%;background:#38bdf8"></div></div></div>
        </div>
      `;
      card.onclick = () => {
        selectedTeamId = t.id;
        document.documentElement.style.setProperty("--team-accent", t.color);
        renderSetupModal(false);
      };
      grid.appendChild(card);
    });

    // My Team creator / editor card
    const mtCard = document.createElement("div");
    mtCard.className = "team-card myteam-create-card";
    mtCard.innerHTML = myTeamConfig && myTeamConfig.enabled
      ? `<div class="tc-head">✏️ Editar Mi Escudería</div><div class="tc-drivers"><div>${esc(myTeamConfig.name)}</div><div style="color:#00e5a0">Motor & Pilotos libres</div></div>`
      : `<div class="tc-head">✨ Crear Mi Escudería</div><div class="tc-drivers"><div>Escudería #12 personalizada</div><div style="color:#ffd166">Librea bicolor · Motor · Pilotos</div></div>`;
    mtCard.onclick = () => {
      if (typeof openMyTeamModal === "function") openMyTeamModal(false);
    };
    grid.appendChild(mtCard);

    // Selected team spotlight
    const spot = document.createElement("div");
    spot.className = "team-spotlight";
    const binInfo = gameMode === "binotto"
      ? `<small style="margin-top:6px;color:#ffd166">Presupuesto inicial: $${(team.baseBudget || 9.0).toFixed(1)}M · Fiabilidad: ${team.reliability ?? 85}</small>`
      : "";
    spot.innerHTML = `
      <small>ESCUDERÍA SELECCIONADA</small>
      <strong>${esc(team.name)}</strong>
      <span>#${team.drivers[0].num} ${esc(team.drivers[0].name)} <em style="color:#7dd3fc;font-style:normal">(Exp ${team.drivers[0].experience})</em> ${formatTraitBadges(team.drivers[0].traits)}</span>
      <span>#${team.drivers[1].num} ${esc(team.drivers[1].name)} <em style="color:#7dd3fc;font-style:normal">(Exp ${team.drivers[1].experience})</em> ${formatTraitBadges(team.drivers[1].traits)}</span>
      ${binInfo}
    `;
    grid.appendChild(spot);

    // Footer live breadcrumb summary & Launch button label
    const fSum = document.getElementById("wiz-footer-summary");
    const modeLabel = gameMode === "binotto"
      ? `Modo Mattia Binotto (T${binotto ? binotto.season : 1} · ${activeCal.length} GP)`
      : (gameMode === "championship" ? `Campeonato (${CIRCUITS.length} GP)` : "Carrera Única");
    fSum.textContent = `${modeLabel} · ${circuit.flag} ${circuit.name} · ${team.name}`;
    const btnLaunchEl = document.getElementById("btn-start-race");
    if (btnLaunchEl) {
      btnLaunchEl.textContent = gameMode === "binotto" ? "⏱️ ¡IR A QUALY Q3!" : "🚦 ¡A LA PARRILLA!";
    }

    // Step 3: Strategy Room + Team Weather Radar (only populated when on Step 3)
    if (wizStep === 3 && pendingForecast) {
      document.getElementById("wiz-gp-summary").textContent = continueChamp && champ
        ? (gameMode === "binotto" && binotto
          ? `Temp ${binotto.season} · Ronda ${champ.roundIdx + 1}/${activeCal.length}: ${circuit.flag} ${circuit.gpName}`
          : `Ronda ${champ.roundIdx + 1}/${activeCal.length}: ${circuit.flag} ${circuit.gpName}`)
        : `Sala de Estrategia · ${circuit.flag} ${circuit.gpName}`;
      document.getElementById("wiz-context-chips").innerHTML = `
        <span class="w-chip">${circuit.flag} ${circuit.name} (${circuit.totalLaps}v)</span>
        <span class="w-chip w-team">${esc(team.name)}</span>
      `;
      renderBinottoPreGpBar();

      const planWrap = document.getElementById("strategy-planner");
      planWrap.innerHTML = "";
      const L = circuit.totalLaps;
      const allCompounds = ["S", "M", "H", "I", "W"];
      const startOpts = pendingForecast.startsWet ? ["I", "W"] : ["S", "M", "H"];

      team.drivers.forEach((d, idx) => {
        const plan = driverPlans[idx];
        plan.stops.sort((a, b) => a.lap - b.lap);
        const stints = [];
        let curStart = 1;
        let curTire = plan.startTire;
        plan.stops.forEach((st) => {
          const len = Math.max(1, st.lap - curStart);
          stints.push({ tire: curTire, from: curStart, to: st.lap - 1, len });
          curStart = st.lap;
          curTire = st.tire;
        });
        stints.push({ tire: curTire, from: curStart, to: L, len: Math.max(1, L - curStart + 1) });

        const card = document.createElement("div");
        card.className = "plan-card";
        card.innerHTML = `
          <div class="plan-head">
            <span>#${d.num} ${esc(d.name)}</span>
            <div style="display:flex;align-items:center;gap:6px">
              <span style="font-size:10px;color:#8a95ad">Salida:</span>
              <div class="tire-pick" id="st-start-${idx}"></div>
              ${plan.stops.length < 3 ? `<button type="button" class="plan-add-btn" id="st-add-${idx}">+ Parada</button>` : ""}
            </div>
          </div>
          <div class="stint-bar">
            ${stints.map((s) => `<div class="stint-seg" style="flex:${s.len};background:${TIRES[s.tire].color}">${s.tire} (V${s.from}-${s.to})</div>`).join("")}
          </div>
          <div class="plan-stops" id="st-stops-${idx}"></div>
        `;
        planWrap.appendChild(card);

        const stPick = card.querySelector(`#st-start-${idx}`);
        startOpts.forEach((c) => {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = c;
          if (plan.startTire === c) b.className = `sel-${c}`;
          b.onclick = () => { plan.startTire = c; renderSetupModal(continueChamp); };
          stPick.appendChild(b);
        });

        const addBtn = card.querySelector(`#st-add-${idx}`);
        if (addBtn) {
          addBtn.onclick = () => {
            const lastLap = plan.stops.length ? plan.stops[plan.stops.length - 1].lap : 2;
            const newLap = Math.min(L - 1, Math.max(3, lastLap + 3));
            plan.stops.push({ lap: newLap, tire: plan.startTire === "S" ? "M" : "S" });
            renderSetupModal(continueChamp);
          };
        }

        const stopsEl = card.querySelector(`#st-stops-${idx}`);
        if (plan.stops.length === 0) {
          stopsEl.innerHTML = `<span style="font-size:10.5px;color:#8a95ad">Sin paradas planeadas (0 stops)</span>`;
        } else {
          plan.stops.forEach((st, sIdx) => {
            const chip = document.createElement("div");
            chip.className = "stop-chip";
            chip.innerHTML = `
              <span>P${sIdx + 1}:</span>
              <button type="button" data-act="minus">-</button>
              <span>V${st.lap}</span>
              <button type="button" data-act="plus">+</button>
              <button type="button" data-act="tire" style="color:${TIRES[st.tire].color};border:1px solid ${TIRES[st.tire].color};background:#0b0e15">${st.tire}</button>
              <button type="button" data-act="del" class="del-stop">×</button>
            `;
            chip.querySelector('[data-act="minus"]').onclick = () => { st.lap = Math.max(2, st.lap - 1); renderSetupModal(continueChamp); };
            chip.querySelector('[data-act="plus"]').onclick = () => { st.lap = Math.min(L - 1, st.lap + 1); renderSetupModal(continueChamp); };
            chip.querySelector('[data-act="tire"]').onclick = () => {
              st.tire = allCompounds[(allCompounds.indexOf(st.tire) + 1) % allCompounds.length];
              renderSetupModal(continueChamp);
            };
            chip.querySelector('[data-act="del"]').onclick = () => { plan.stops.splice(sIdx, 1); renderSetupModal(continueChamp); };
            stopsEl.appendChild(chip);
          });
        }
      });

      document.getElementById("weather-chart-title").textContent =
        `Radar Meteorológico (${team.name} · Precisión ~${pendingForecast.accuracyPct}%)`;
      const fc = document.getElementById("forecast-card");
      const temp = pendingForecast.startsWet ? circuit.tempWet : circuit.tempDry;
      fc.innerHTML = `
        <div class="f-main">${pendingForecast.summary}</div>
        <div class="f-meta">${circuit.flag} ${circuit.country} · Prob. lluvia: <strong>${pendingForecast.forecastPct}%</strong> · ${temp}°C · Box ~${circuit.pitNetLossEst}s</div>
      `;
      requestAnimationFrame(() => FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, circuit.totalLaps, 0, false));
    }
  }

  // Wizard step navigation listeners
  document.getElementById("btn-wiz-back").onclick = () => {
    if (wizStep > 1 && !wizContinueChamp) goToStep(wizStep - 1, -1);
  };
  document.getElementById("btn-wiz-next").onclick = () => {
    if (wizStep < 3) goToStep(wizStep + 1, 1);
  };
  document.querySelectorAll(".wiz-step-ind").forEach((btn) => {
    btn.onclick = () => {
      const target = Number(btn.dataset.gotoStep);
      if (wizContinueChamp && target < 3) return;
      if (target !== wizStep) goToStep(target, target > wizStep ? 1 : -1);
    };
  });

  document.querySelectorAll("#mode-picks .m-btn").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("#mode-picks .m-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      gameMode = btn.dataset.mode;
      binotto = null;
      champ = null;
      binottoInitMeta = null;
      syncTeamsFromMode();
      updateBinottoTopbarHUD();
      if (gameMode === "championship" || gameMode === "binotto") {
        selectedCircuitIdx = 0;
        const activeCal = getActiveCalendarCircuits();
        const c0 = activeCal[0] || CIRCUITS[0];
        setCircuit(c0);
        refreshForecastAndPlans(c0);
      }
      renderSetupModal(false);
    };
  });

  document.querySelectorAll("#binotto-len-picks .bcb-pill").forEach((pill) => {
    pill.onclick = () => {
      document.querySelectorAll("#binotto-len-picks .bcb-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      binottoSeasonLen = Number(pill.dataset.len) || 12;
      if (gameMode === "binotto" && !wizContinueChamp) {
        selectedCircuitIdx = 0;
        binotto = null;
        binottoInitMeta = null;
        const cal = getActiveCalendarCircuits();
        if (cal[0]) setCircuit(cal[0]);
      }
      renderSetupModal(false);
    };
  });

  const chkT34Mode = document.getElementById("chk-t34-mode");
  if (chkT34Mode) {
    chkT34Mode.onchange = () => {
      if (gameMode === "binotto" && binotto && !wizContinueChamp) {
        binotto.t34Enabled = !!chkT34Mode.checked;
        if (binottoInitMeta) binottoInitMeta.t34Enabled = binotto.t34Enabled;
        updateBinottoTopbarHUD();
      }
    };
  }

  document.getElementById("btn-start-race").onclick = () => {
    if (mpSession.role !== "none") {
      lobbyOpen();
      return;
    }
    if (!confirmOverwriteCareer()) return;
    launchRace();
  };

  // A new career overwrites the saved one of the same mode
  function confirmOverwriteCareer() {
    const saved = !wizContinueChamp && ((gameMode === "championship" && loadChampionshipState())
      || (gameMode === "binotto" && loadBinottoState()));
    return !saved || window.confirm("Ya tienes una partida guardada de este modo. Si empiezas otra, se borrará. ¿Continuar?");
  }

  function launchRace() {
    if (gameMode === "championship" && !champ) {
      resetChampionship();
      fmLog("event", "CHAMPIONSHIP_START", null, { teamId: selectedTeamId, rounds: CIRCUITS.length });
    } else if (gameMode === "binotto") {
      if (!binotto) initBinottoCareer();
      champ = binotto;
      saveBinottoState();
    }
    if (champ && gameMode !== "binotto") {
      // A My Team created on the guest side may be new: every team and driver needs a 0 entry
      TEAMS.forEach((t) => {
        if (champ.teamPts[t.id] === undefined) champ.teamPts[t.id] = 0;
        t.drivers.forEach((d) => { if (champ.driverPts[d.code] === undefined) champ.driverPts[d.code] = 0; });
      });
    }
    const activeCal = getActiveCalendarCircuits();
    if (champ) {
      setCircuit(activeCal[champ.roundIdx] || CIRCUITS[0]);
      btnStandings.classList.remove("hidden");
    } else {
      setCircuit(activeCal[selectedCircuitIdx] || CIRCUITS[0]);
      btnStandings.classList.add("hidden");
    }
    setupModal.classList.add("hidden");
    resultsModal.classList.add("hidden");
    initRace(gameMode === "binotto");
  }

  // ===== HUB DE FÁBRICA E I+D (#factory-modal) =====
  let factoryPrevPaused = false;
  function openFactoryModal() {
    if (gameMode !== "binotto" || !binotto || !factoryModal) return;
    if (state && state.phase !== "FINISHED") {
      factoryPrevPaused = state.paused;
      state.paused = true;
    }
    renderFactoryModal();
    factoryModal.classList.remove("hidden");
  }
  function closeFactoryModal() {
    if (!factoryModal) return;
    factoryModal.classList.add("hidden");
    if (state && state.phase !== "FINISHED") {
      state.paused = factoryPrevPaused;
    }
    if (!setupModal.classList.contains("hidden") && wizStep === 3) {
      renderSetupModal(wizContinueChamp);
    }
    updateBinottoTopbarHUD();
  }

  function renderFactoryModal() {
    if (!binotto || !factoryModal) return;
    const team = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    const dev = binotto.teamsDev[team.id] || { carPerf: team.carPerf, reliability: team.reliability ?? 85, pitSkill: team.pitSkill, strategyIQ: team.strategyIQ };
    const canBuy = !raceInProgress();
    const catalog = typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : [];
    const greyBonus = (binotto.greyParts || []).reduce((s, id) => {
      const gp = catalog.find((x) => x.id === id);
      return s + (gp ? gp.perfBonus : 0);
    }, 0);

    const facTitle = document.getElementById("factory-title");
    const facBadge = document.getElementById("factory-budget-badge");
    const facBody = document.getElementById("factory-body");
    if (facTitle) facTitle.textContent = `🏭 Fábrica & I+D — ${team.name} (Temp ${binotto.season})`;
    if (facBadge) facBadge.textContent = `💰 Presupuesto: $${binotto.budgetM.toFixed(1)}M`;
    if (!facBody) return;

    const d0 = team.drivers[0];
    const d1 = team.drivers[1];
    const m0 = Math.round(binotto.morale[0] ?? 82);
    const m1 = Math.round(binotto.morale[1] ?? 82);
    const eff0 = +(Math.min(104, dev.carPerf + (binotto.carBonus[0] || 0) + greyBonus)).toFixed(1);
    const eff1 = +(Math.min(104, dev.carPerf + (binotto.carBonus[1] || 0) + greyBonus)).toFixed(1);
    const moraleColor = (m) => (m >= 70 ? "#00e5a0" : m >= 40 ? "#ffd166" : "#ff5b57");
    const moraleIcon = (m) => (m >= 70 ? "😊" : m >= 40 ? "😐" : "😡");

    facBody.innerHTML = `
      ${!canBuy ? `<div class="fac-lock-banner">⚠️ GP en curso: el desarrollo de fábrica, piezas grises y munición solo están habilitados antes o después de la carrera.</div>` : ""}

      <div class="fac-section">
        <div class="fac-sec-title">👥 Estado de Pilotos y Moral del Garaje</div>
        <div class="fac-drivers-grid">
          ${[0, 1].map((idx) => {
            const d = team.drivers[idx];
            const m = idx === 0 ? m0 : m1;
            const eff = idx === 0 ? eff0 : eff1;
            const behindMate = (binotto.carBonus[idx] || 0) < (binotto.carBonus[1 - idx] || 0);
            const isJealous = d.traits && d.traits.includes("jealous");
            return `
              <div class="fac-driver-card">
                <div class="fdc-head">
                  <span>#${d.num} ${esc(d.name)} ${formatTraitBadges(d.traits)}</span>
                  <span class="fdc-auto">Auto ${eff}</span>
                </div>
                <div class="fdc-morale-row">
                  <span>${moraleIcon(m)} Moral: <strong>${m}%</strong></span>
                  <div class="tc-b-track" style="flex:1"><div class="tc-b-fill" style="width:${m}%;background:${moraleColor(m)}"></div></div>
                </div>
                ${behindMate ? `<div class="fdc-warn">😒 ¡Auto inferior al de su compañero!${isJealous ? " (Celoso: penalización doble)" : ""}</div>` : ""}
                <button type="button" class="btn-ghost fac-btn" data-fac="morale-${idx}" ${!canBuy || binotto.budgetM < 0.5 || m >= 100 ? "disabled" : ""}>🎉 Prima Moral ($0.5M → +14%)</button>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <div class="fac-section">
        <div class="fac-sec-title">🔬 Ramas de Desarrollo I+D (Fábrica)</div>
        <div class="fac-rnd-grid">
          <div class="fac-card">
            <div class="fc-head"><span>🏎️ Chasis / Motor (carPerf)</span><strong>Base ${dev.carPerf.toFixed(1)}</strong></div>
            <div class="fc-sub">Bono #1 (${esc(d0.code)}): +${(binotto.carBonus[0] || 0).toFixed(1)} · Bono #2 (${esc(d1.code)}): +${(binotto.carBonus[1] || 0).toFixed(1)} (máx +12)</div>
            <div class="fc-actions">
              <button type="button" class="btn-primary fac-btn" data-fac="car-0" ${!canBuy || binotto.budgetM < 2.2 || (binotto.carBonus[0] || 0) >= 12 ? "disabled" : ""}>Mejorar Auto #1 (${esc(d0.code)}) +1.5 — $2.2M</button>
              <button type="button" class="btn-primary fac-btn" data-fac="car-1" ${!canBuy || binotto.budgetM < 2.2 || (binotto.carBonus[1] || 0) >= 12 ? "disabled" : ""}>Mejorar Auto #2 (${esc(d1.code)}) +1.5 — $2.2M</button>
              <button type="button" class="btn-ghost fac-btn" data-fac="car-both" ${!canBuy || binotto.budgetM < 4.0 || ((binotto.carBonus[0] || 0) >= 12 && (binotto.carBonus[1] || 0) >= 12) ? "disabled" : ""}>Paquete Doble Ambos +1.5 — $4.0M</button>
            </div>
          </div>

          <div class="fac-card">
            <div class="fc-head"><span>🔩 Fiabilidad</span><strong>${dev.reliability} / 99</strong></div>
            <div class="fc-sub">Reduce la probabilidad de abandono mecánico (motor/hidráulico) en carrera.</div>
            <div class="fc-actions">
              <button type="button" class="btn-primary fac-btn" data-fac="reliability" ${!canBuy || binotto.budgetM < 1.8 || dev.reliability >= 99 ? "disabled" : ""}>+3 Fiabilidad — $1.8M</button>
            </div>
          </div>

          <div class="fac-card">
            <div class="fc-head"><span>🔧 Pit Crew</span><strong>${dev.pitSkill} / 99</strong></div>
            <div class="fc-sub">Paradas en boxes más rápidas y menor riesgo de error con la pistola/rueda.</div>
            <div class="fc-actions">
              <button type="button" class="btn-primary fac-btn" data-fac="pitSkill" ${!canBuy || binotto.budgetM < 1.6 || dev.pitSkill >= 99 ? "disabled" : ""}>+3 Pit Crew — $1.6M</button>
            </div>
          </div>

          <div class="fac-card">
            <div class="fc-head"><span>🌦️ Radar Meteorológico</span><strong>${dev.strategyIQ} / 99</strong></div>
            <div class="fc-sub">Mejora la precisión del radar de lluvia en Step 3 y durante la carrera.</div>
            <div class="fc-actions">
              <button type="button" class="btn-primary fac-btn" data-fac="strategyIQ" ${!canBuy || binotto.budgetM < 1.7 || dev.strategyIQ >= 99 ? "disabled" : ""}>+4 Radar/Estrategia — $1.7M</button>
            </div>
          </div>
        </div>
      </div>

      <div class="fac-section">
        <div class="fac-sec-title">🕵️ Piezas Grises / Zona Gris FIA (${(binotto.greyParts || []).length} / 2 instaladas)</div>
        <div class="fac-grey-grid">
          ${catalog.map((gp) => {
            const installed = (binotto.greyParts || []).includes(gp.id);
            return `
              <div class="fac-card ${installed ? "installed" : ""}">
                <div class="fc-head"><span>${gp.icon} ${gp.name}</span><strong>+${gp.perfBonus} Auto</strong></div>
                <div class="fc-sub">${gp.desc}</div>
                <div class="fc-meta">Coste: $${gp.costM.toFixed(1)}M · Riesgo FIA: <strong>${Math.round(gp.fiaRisk * 100)}%</strong></div>
                <div class="fc-actions">
                  ${installed
                    ? `<button type="button" class="btn-danger fac-btn" data-fac="grey-rm-${gp.id}" ${!canBuy ? "disabled" : ""}>Desmontar</button>`
                    : `<button type="button" class="btn-primary fac-btn" data-fac="grey-add-${gp.id}" ${!canBuy || binotto.budgetM < gp.costM || (binotto.greyParts || []).length >= 2 ? "disabled" : ""}>Fabricar e Instalar ($${gp.costM.toFixed(1)}M)</button>`}
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      ${binotto.t34Enabled ? `
        <div class="fac-section">
          <div class="fac-sec-title">🪖 Mercado Negro: Munición Cañón T-34 (85mm)</div>
          <div class="fac-card">
            <div class="fc-head"><span>🎯 Proyectiles 85mm perforantes</span><strong>${binotto.t34Ammo} / 2</strong></div>
            <div class="fc-sub">Permite disparar desde el muro cuando un piloto está a &lt;1.25s del rival de adelante (no disponible bajo SC/VSC).</div>
            <div class="fc-actions">
              <button type="button" class="btn-primary fac-btn" data-fac="t34-buy" ${!canBuy || binotto.budgetM < 1.5 || binotto.t34Ammo >= 2 ? "disabled" : ""}>Comprar Obús 85mm ($1.5M)</button>
            </div>
          </div>
        </div>
      ` : ""}
    `;

    facBody.querySelectorAll("[data-fac]").forEach((btn) => {
      btn.onclick = () => {
        if (!canBuy) return;
        const act = btn.dataset.fac;
        const facBudgetBefore = binotto.budgetM;
        if (act === "morale-0" || act === "morale-1") {
          const i = act.endsWith("0") ? 0 : 1;
          if (binotto.budgetM < 0.5 || binotto.morale[i] >= 100) return;
          binotto.budgetM = +(binotto.budgetM - 0.5).toFixed(2);
          binotto.morale[i] = Math.min(100, Math.round(binotto.morale[i] + 14));
        } else if (act === "car-0") {
          if (binotto.budgetM < 2.2 || binotto.carBonus[0] >= 12) return;
          binotto.budgetM = +(binotto.budgetM - 2.2).toFixed(2);
          binotto.carBonus[0] = Math.min(12, +(binotto.carBonus[0] + 1.5).toFixed(1));
          if (binotto.carBonus[0] > binotto.carBonus[1]) {
            const pen = d1.traits && d1.traits.includes("jealous") ? 16 : 8;
            binotto.morale[1] = Math.max(5, Math.round(binotto.morale[1] - pen));
          } else if (binotto.carBonus[0] === binotto.carBonus[1]) {
            binotto.morale[0] = Math.min(100, Math.round(binotto.morale[0] + 10));
          }
        } else if (act === "car-1") {
          if (binotto.budgetM < 2.2 || binotto.carBonus[1] >= 12) return;
          binotto.budgetM = +(binotto.budgetM - 2.2).toFixed(2);
          binotto.carBonus[1] = Math.min(12, +(binotto.carBonus[1] + 1.5).toFixed(1));
          if (binotto.carBonus[1] > binotto.carBonus[0]) {
            const pen = d0.traits && d0.traits.includes("jealous") ? 16 : 8;
            binotto.morale[0] = Math.max(5, Math.round(binotto.morale[0] - pen));
          } else if (binotto.carBonus[1] === binotto.carBonus[0]) {
            binotto.morale[1] = Math.min(100, Math.round(binotto.morale[1] + 10));
          }
        } else if (act === "car-both") {
          if (binotto.budgetM < 4.0 || (binotto.carBonus[0] >= 12 && binotto.carBonus[1] >= 12)) return;
          binotto.budgetM = +(binotto.budgetM - 4.0).toFixed(2);
          binotto.carBonus[0] = Math.min(12, +(binotto.carBonus[0] + 1.5).toFixed(1));
          binotto.carBonus[1] = Math.min(12, +(binotto.carBonus[1] + 1.5).toFixed(1));
          binotto.morale[0] = Math.min(100, Math.round(binotto.morale[0] + 4));
          binotto.morale[1] = Math.min(100, Math.round(binotto.morale[1] + 4));
        } else if (act === "reliability") {
          if (binotto.budgetM < 1.8 || dev.reliability >= 99) return;
          binotto.budgetM = +(binotto.budgetM - 1.8).toFixed(2);
          dev.reliability = Math.min(99, dev.reliability + 3);
        } else if (act === "pitSkill") {
          if (binotto.budgetM < 1.6 || dev.pitSkill >= 99) return;
          binotto.budgetM = +(binotto.budgetM - 1.6).toFixed(2);
          dev.pitSkill = Math.min(99, dev.pitSkill + 3);
        } else if (act === "strategyIQ") {
          if (binotto.budgetM < 1.7 || dev.strategyIQ >= 99) return;
          binotto.budgetM = +(binotto.budgetM - 1.7).toFixed(2);
          dev.strategyIQ = Math.min(99, dev.strategyIQ + 4);
          syncTeamsFromMode();
          if (!setupModal.classList.contains("hidden") && wizStep === 3) {
            refreshForecastAndPlans(currentCircuit);
            FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, currentCircuit.totalLaps, 0, false);
          }
        } else if (act.startsWith("grey-add-")) {
          const gpId = act.replace("grey-add-", "");
          const gp = catalog.find((x) => x.id === gpId);
          if (!gp || binotto.budgetM < gp.costM || binotto.greyParts.length >= 2 || binotto.greyParts.includes(gpId)) return;
          binotto.budgetM = +(binotto.budgetM - gp.costM).toFixed(2);
          binotto.greyParts.push(gpId);
        } else if (act.startsWith("grey-rm-")) {
          const gpId = act.replace("grey-rm-", "");
          binotto.greyParts = binotto.greyParts.filter((id) => id !== gpId);
        } else if (act === "t34-buy") {
          if (!binotto.t34Enabled || binotto.budgetM < 1.5 || binotto.t34Ammo >= 2) return;
          binotto.budgetM = +(binotto.budgetM - 1.5).toFixed(2);
          binotto.t34Ammo = Math.min(2, binotto.t34Ammo + 1);
        }
        logFactoryAction(act, facBudgetBefore);
        syncTeamsFromMode();
        // Buying while preparing a NEW career must not overwrite the saved one
        if (wizContinueChamp || binotto.gpDone || binotto.seasonOver) saveBinottoState();
        updateBinottoTopbarHUD();
        renderFactoryModal();
      };
    });
  }

  if (btnFactoryTop) btnFactoryTop.onclick = openFactoryModal;
  const btnOpenFactoryWiz = document.getElementById("btn-open-factory-wiz");
  if (btnOpenFactoryWiz) btnOpenFactoryWiz.onclick = openFactoryModal;
  const btnCloseFactory = document.getElementById("btn-close-factory");
  if (btnCloseFactory) btnCloseFactory.onclick = closeFactoryModal;
  const btnFactoryEnd = document.getElementById("btn-factory-end");
  if (btnFactoryEnd) btnFactoryEnd.onclick = openFactoryModal;

  // ===== END-OF-SEASON FIA WORLD MOTOR SPORT COUNCIL (#fia-vote-modal) =====
  // A career saved after its last GP goes straight to the council (old saves: WCC prize already paid)
  function resumeSeasonOver() {
    if (!binotto || !(binotto.seasonOver || binotto._wccPaidSeason === binotto.season)) return false;
    binotto.seasonOver = true;
    setupModal.classList.add("hidden");
    lobbyClose();
    openFiaVoteModal();
    return true;
  }

  function openFiaVoteModal() {
    if (!binotto || !fiaVoteModal) return;
    const allDrivers = [];
    TEAMS.forEach((t) => t.drivers.forEach((d) => allDrivers.push({ ...d, teamName: t.name, color: t.color, pts: binotto.driverPts[d.code] || 0 })));
    allDrivers.sort((a, b) => b.pts - a.pts);

    const allTeams = TEAMS.map((t) => ({ ...t, pts: binotto.teamPts[t.id] || 0 })).sort((a, b) => b.pts - a.pts || b.carPerf - a.carPerf);
    const wccIdx = Math.max(0, allTeams.findIndex((t) => t.id === selectedTeamId));
    const wccPrize = +(14.0 - wccIdx * 0.85).toFixed(2);
    if (binotto._wccPaidSeason !== binotto.season) {
      binotto._wccPaidSeason = binotto.season;
      binotto.budgetM = +(binotto.budgetM + wccPrize).toFixed(2);
      fmLog("event", "WCC_PRIZE", null, { amountM: wccPrize, pos: wccIdx + 1 });
      saveBinottoState();
    }
    updateBinottoTopbarHUD();

    const allProposals = typeof FIA_RULE_PROPOSALS !== "undefined" ? FIA_RULE_PROPOSALS : [];
    // Reuse the picks saved for this season so a reload does not re-roll the council
    const savedPicks = binotto.fiaPicks;
    const canReuse = !!savedPicks && savedPicks.season === binotto.season && Array.isArray(savedPicks.picks) && savedPicks.picks.length === 3
      && savedPicks.picks.every((sp) => allProposals.some((p) => p.id === sp.id) && Number.isInteger(sp.aiYes) && sp.aiYes >= 4 && sp.aiYes <= 6);
    let picked;
    if (canReuse) {
      picked = savedPicks.picks.map((sp) => ({ proposal: allProposals.find((p) => p.id === sp.id), aiYes: sp.aiYes, aiNo: 10 - sp.aiYes, playerVote: null }));
    } else {
      const proposals = [...allProposals];
      for (let i = proposals.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [proposals[i], proposals[j]] = [proposals[j], proposals[i]];
      }
      picked = proposals.slice(0, 3).map((p) => {
        const aiYes = 4 + Math.floor(Math.random() * 3); // 4..6 YES out of 10 AI teams
        return { proposal: p, aiYes, aiNo: 10 - aiYes, playerVote: null };
      });
      binotto.fiaPicks = { season: binotto.season, picks: picked.map((item) => ({ id: item.proposal.id, aiYes: item.aiYes })) };
      saveBinottoState();
    }

    const titleEl = document.getElementById("fia-vote-title");
    const bodyEl = document.getElementById("fia-vote-body");
    if (titleEl) titleEl.textContent = `🏛️ Consejo Mundial FIA — Fin de Temporada ${binotto.season}`;

    const renderVoteBody = () => {
      if (!bodyEl) return;
      bodyEl.innerHTML = `
        <div class="fia-season-summary">
          <div><span>🏆 Campeón Pilotos (WDC):</span> <strong>${esc(allDrivers[0].name)} (${allDrivers[0].pts} pts)</strong></div>
          <div><span>🏭 Campeón Constructores (WCC):</span> <strong>${esc(allTeams[0].name)} (${allTeams[0].pts} pts)</strong></div>
          <div><span>💰 Premio WCC (${esc(allTeams[wccIdx].name)} · P${wccIdx + 1}):</span> <strong style="color:#00e5a0">+$${wccPrize.toFixed(2)}M</strong> · Caja: <strong>$${binotto.budgetM.toFixed(1)}M</strong></div>
        </div>
        <div class="fia-proposals-list">
          ${picked.map((item, idx) => {
            const p = item.proposal;
            const yesTotal = item.aiYes + (item.playerVote === "yes" ? 1 : 0);
            const noTotal = item.aiNo + (item.playerVote === "no" ? 1 : 0);
            const passed = yesTotal > noTotal;
            return `
              <div class="fia-prop-card">
                <div class="fp-head">
                  <span>${p.icon} <strong>${p.name}</strong></span>
                  <span class="fp-tally ${passed ? "pass" : "fail"}">${yesTotal} - ${noTotal} · ${passed ? "APROBADA" : "RECHAZADA"}</span>
                </div>
                <div class="fp-desc">${p.desc}</div>
                <div class="fp-actions">
                  <span class="fp-ai-note">Voto IA (10 equipos): ${item.aiYes} SÍ / ${item.aiNo} NO</span>
                  <div class="fp-btns">
                    <button type="button" class="btn-ghost fp-vote-btn ${item.playerVote === "yes" ? "active yes" : ""}" data-prop="${idx}" data-vote="yes">👍 SÍ</button>
                    <button type="button" class="btn-ghost fp-vote-btn ${item.playerVote === "no" ? "active no" : ""}" data-prop="${idx}" data-vote="no">👎 NO</button>
                  </div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      `;
      bodyEl.querySelectorAll(".fp-vote-btn").forEach((b) => {
        b.onclick = () => {
          const idx = Number(b.dataset.prop);
          picked[idx].playerVote = b.dataset.vote;
          renderVoteBody();
        };
      });
    };

    renderVoteBody();
    fiaVoteModal.classList.remove("hidden");

    const btnNextSeason = document.getElementById("btn-next-season");
    if (btnNextSeason) {
      btnNextSeason.onclick = () => {
        if (!binotto || (!binotto.gpDone && !binotto.seasonOver)) return;
        const nextRules = { doubleFinale: false, reverseTop8: false, twoStopsDry: false, noDRS: false, underdogSub: false };
        picked.forEach((item) => {
          const yesTotal = item.aiYes + (item.playerVote === "yes" ? 1 : 0);
          const noTotal = item.aiNo + (item.playerVote === "no" ? 1 : 0);
          if (yesTotal > noTotal && item.proposal.id in nextRules) {
            nextRules[item.proposal.id] = true;
          }
        });
        binotto.activeRules = nextRules;
        fmLog("event", "FIA_VOTE_RESULT", null, { activeRules: { ...nextRules }, season: binotto.season });
        if (nextRules.underdogSub) {
          binotto.budgetM = +(binotto.budgetM + 3.5).toFixed(2);
        }
        binotto.gpDone = false;
        binotto.seasonOver = false;
        binotto.season++;
        binotto.roundIdx = 0;
        Object.keys(binotto.driverPts).forEach((k) => { binotto.driverPts[k] = 0; });
        Object.keys(binotto.teamPts).forEach((k) => { binotto.teamPts[k] = 0; });
        champ = binotto;
        saveBinottoState();
        updateBinottoTopbarHUD();
        fiaVoteModal.classList.add("hidden");
        openSetup(true);
      };
    }
  }

  // Pause Menu (prevents accidental race/championship reset)
  let pausePrevPaused = false;
  function openPauseMenu() {
    if (!state || state.phase === "FINISHED") {
      openSetup(false);
      return;
    }
    pausePrevPaused = state.paused;
    state.paused = true;
    document.getElementById("pause-title").textContent = `${currentCircuit.flag} ${currentCircuit.gpName} — Vuelta ${Math.min(currentCircuit.totalLaps, Math.max(1, Math.floor(getLeaderProgress()) + 1))}/${currentCircuit.totalLaps}`;
    pauseModal.classList.remove("hidden");
  }
  function closePauseMenu() {
    pauseModal.classList.add("hidden");
    if (state) state.paused = pausePrevPaused;
  }
  document.getElementById("btn-setup").onclick = openPauseMenu;
  document.getElementById("btn-pause-resume").onclick = closePauseMenu;
  document.getElementById("btn-pause-strategy").onclick = () => {
    pauseModal.classList.add("hidden");
    liveStratPrevPaused = pausePrevPaused;
    liveStrategyModal.classList.remove("hidden");
    renderLiveStrategyModal();
  };
  document.getElementById("btn-pause-log").onclick = () => exportRaceLog();
  document.getElementById("btn-pause-quit").onclick = () => {
    pauseModal.classList.add("hidden");
    if (mpSession.role === "guest") {
      leaveRoom(true);
      return;
    }
    // Quitting a non-career race or a hosted one loses it; a solo career race stays saved
    const quitText = champ
      ? "La carrera quedará guardada: hay que terminarla en solitario antes de seguirla en 2J. ¿Salir?"
      : "La carrera en curso se perderá. ¿Salir?";
    if ((!champ || mpSession.role === "host") && !window.confirm(quitText)) {
      pauseModal.classList.remove("hidden");
      return;
    }
    openSetup(false);
  };
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (myTeamModal && !myTeamModal.classList.contains("hidden")) { myTeamModal.classList.add("hidden"); return; }
      if (window.FMLobbyUI && FMLobbyUI.isOpen() && (mpSession.role === "none" || (state && setupModal.classList.contains("hidden")))) {
        FMLobbyUI.close();
        return;
      }
    }
    if (e.key === "Escape" && setupModal.classList.contains("hidden") && resultsModal.classList.contains("hidden") && redflagModal.classList.contains("hidden") && (!qualyModal || qualyModal.classList.contains("hidden")) && (!fiaVoteModal || fiaVoteModal.classList.contains("hidden"))) {
      if (factoryModal && !factoryModal.classList.contains("hidden")) closeFactoryModal();
      else if (!pauseModal.classList.contains("hidden")) closePauseMenu();
      else if (!liveStrategyModal.classList.contains("hidden")) document.getElementById("btn-live-strat-close").click();
      else if (!standingsModal.classList.contains("hidden")) standingsModal.classList.add("hidden");
      else openPauseMenu();
    }
  });

  document.getElementById("btn-standings").onclick = () => showStandingsModal();
  document.getElementById("btn-view-champ-end").onclick = () => showStandingsModal();
  document.getElementById("btn-close-standings").onclick = () => standingsModal.classList.add("hidden");

  // ===== LIVE IN-RACE STRATEGY RE-PLANNER =====
  let liveStratPrevPaused = false;
  // Guest plan edits go to the host, which runs the pit calls
  function sendGuestPlan(c) {
    if (mpSession.role !== "guest" || !window.FMNet2P || !c || !c.plan) return;
    FMNet2P.send({ type: "PLAN_SYNC", carId: c.id, plan: { startTire: c.plan.startTire, stops: c.plan.stops } });
  }

  function renderLiveStrategyModal() {
    if (!state) return;
    const cir = currentCircuit;
    const pTeam = getLocalTeam();
    const lapNow = Math.min(cir.totalLaps, Math.max(1, Math.floor(getLeaderProgress()) + 1));
    const L = cir.totalLaps;
    const allCompounds = ["S", "M", "H", "I", "W"];

    document.getElementById("live-strat-title").textContent = `${cir.flag} ${cir.gpName} — Vuelta ${lapNow}/${L} (Pista engomada: ${Math.round(state.trackRubber)}%)`;
    document.getElementById("live-strat-radar-title").textContent = `Radar ${pTeam.name} (Precisión ~${state.weatherPlan.accuracyPct}%)`;
    document.getElementById("live-strat-forecast").innerHTML = `
      <div class="f-main">${state.weatherPlan.summary}</div>
      <div class="f-meta">Estado actual: <strong>${state.weather >= WET_HEAVY ? "Lluvia Fuerte" : state.weather >= WET_LIGHT ? "Lluvia Ligera" : "Seco"}</strong> · Box ~${state.safetyCar ? Math.round(cir.pitNetLossEst * 0.54) : state.vsc ? Math.round(cir.pitNetLossEst * 0.64) : cir.pitNetLossEst}s</div>
    `;

    const wrap = document.getElementById("live-strategy-planner");
    wrap.innerHTML = "";
    state.cars.filter((c) => c.isPlayer).forEach((c) => {
      if (!c.plan) c.plan = { startTire: c.tire, stops: [] };
      c.plan.stops.sort((a, b) => a.lap - b.lap);
      const upcoming = c.plan.stops.filter((s) => s.lap >= c.lap);

      // Visual remaining stints from current lap to L
      const stints = [];
      let curStart = c.lap;
      let curTire = c.tire;
      upcoming.forEach((st) => {
        if (st.lap > curStart) {
          stints.push({ tire: curTire, from: curStart, to: st.lap - 1, len: st.lap - curStart });
        }
        curStart = st.lap;
        curTire = st.tire;
      });
      stints.push({ tire: curTire, from: curStart, to: L, len: Math.max(1, L - curStart + 1) });

      const card = document.createElement("div");
      card.className = "plan-card";
      card.innerHTML = `
        <div class="plan-head">
          <span>#${c.num} ${esc(c.name)} ${formatTraitBadges(c.traits)} <small style="color:#8a95ad">(${c.tire} ${Math.round(c.tireLife)}%)</small></span>
          ${c.plan.stops.length < 4 && !c.dnf && c.lap < L ? `<button type="button" class="plan-add-btn" id="ls-add-${c.id}">+ Parada</button>` : ""}
        </div>
        <div class="stint-bar">
          ${stints.map((s) => `<div class="stint-seg" style="flex:${s.len};background:${TIRES[s.tire].color}">${s.tire} (V${s.from}-${s.to})</div>`).join("")}
        </div>
        <div class="plan-stops" id="ls-stops-${c.id}"></div>
      `;
      wrap.appendChild(card);

      const addBtn = card.querySelector(`#ls-add-${c.id}`);
      if (addBtn) {
        addBtn.onclick = () => {
          const newLap = Math.min(L - 1, Math.max(c.lap, c.lap + 1));
          const defTire = state.weather >= WET_LIGHT ? "I" : (c.tire === "S" ? "M" : "S");
          c.plan.stops.push({ lap: newLap, tire: defTire });
          c.alertedStops.clear();
          sendGuestPlan(c);
          renderLiveStrategyModal();
        };
      }

      const stopsEl = card.querySelector(`#ls-stops-${c.id}`);
      if (upcoming.length === 0) {
        stopsEl.innerHTML = `<span style="font-size:10.5px;color:#8a95ad">Sin más paradas planeadas hasta meta</span>`;
      } else {
        upcoming.forEach((st, idx) => {
          const realIdx = c.plan.stops.indexOf(st);
          const chip = document.createElement("div");
          chip.className = "stop-chip";
          chip.innerHTML = `
            <span>Plan ${idx + 1}:</span>
            <button type="button" data-act="minus">-</button>
            <span>V${st.lap}</span>
            <button type="button" data-act="plus">+</button>
            <button type="button" data-act="tire" style="color:${TIRES[st.tire].color};border:1px solid ${TIRES[st.tire].color};background:#0b0e15">${st.tire}</button>
            <button type="button" data-act="del" class="del-stop">×</button>
          `;
          chip.querySelector('[data-act="minus"]').onclick = () => { st.lap = Math.max(c.lap, st.lap - 1); c.alertedStops.clear(); sendGuestPlan(c); renderLiveStrategyModal(); };
          chip.querySelector('[data-act="plus"]').onclick = () => { st.lap = Math.min(L - 1, st.lap + 1); c.alertedStops.clear(); sendGuestPlan(c); renderLiveStrategyModal(); };
          chip.querySelector('[data-act="tire"]').onclick = () => {
            st.tire = allCompounds[(allCompounds.indexOf(st.tire) + 1) % allCompounds.length];
            sendGuestPlan(c);
            renderLiveStrategyModal();
          };
          chip.querySelector('[data-act="del"]').onclick = () => { c.plan.stops.splice(realIdx, 1); sendGuestPlan(c); renderLiveStrategyModal(); };
          stopsEl.appendChild(chip);
        });
      }
    });

    requestAnimationFrame(() => FMPlanner.drawWeatherChart(liveStrategyWeatherCanvas, state.weatherPlan, L, lapNow, false));
  }

  document.getElementById("btn-live-strategy").onclick = () => {
    if (!state || state.phase === "FINISHED") return;
    liveStratPrevPaused = state.paused;
    if (mpSession.role !== "guest") state.paused = true;
    liveStrategyModal.classList.remove("hidden");
    renderLiveStrategyModal();
  };
  document.getElementById("btn-live-strat-close").onclick = () => {
    liveStrategyModal.classList.add("hidden");
    if (state && mpSession.role !== "guest") state.paused = liveStratPrevPaused;
  };

  document.querySelectorAll("#speed-controls button").forEach((btn) => {
    btn.onclick = () => {
      if (mpSession.role === "guest") {
        addRadio("2J ONLINE", "Velocidad y pausa sincronizadas con el Host.", "pit", true);
        return;
      }
      document.querySelectorAll("#speed-controls button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      speedMult = Number(btn.dataset.speed);
    };
  });

  const btnGapMode = document.getElementById("btn-gap-mode");
  function syncGapToggleLabel() {
    btnGapMode.textContent = gapMode === "interval" ? "INT (adelante) ⇄" : "GAP (vs líder) ⇄";
  }
  btnGapMode.onclick = () => {
    gapMode = gapMode === "interval" ? "leader" : "interval";
    syncGapToggleLabel();
    updateTimingUI();
  };
  syncGapToggleLabel();

  // ===== LOG EXPORTER =====
  function exportRaceLog() {
    const file = fmLog("export");
    addRadio("📋 LOG", file ? "Log exportado." : "No se pudo exportar el log.", file ? "" : "warn");
  }
  window.exportRaceLog = exportRaceLog;
  document.getElementById("btn-export-log").onclick = () => fmLog("openPanel");
  const btnWizLogs = document.getElementById("btn-wiz-logs");
  if (btnWizLogs) btnWizLogs.onclick = () => fmLog("openPanel");
  document.getElementById("btn-export-log-end").onclick = () => exportRaceLog();

  // Results tab switching (Table vs Lap Chart)
  document.querySelectorAll(".results-tabs .rtab").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".results-tabs .rtab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const showChart = btn.dataset.rtab === "chart";
      document.getElementById("results-tab-table").classList.toggle("hidden", showChart);
      document.getElementById("results-tab-chart").classList.toggle("hidden", !showChart);
      if (showChart && state && state.log) {
        requestAnimationFrame(() => FMPlanner.drawLapChart(lapChartCanvas, state.log.lapSnapshots, getLocalTeam().id));
      }
    };
  });

  // Red Flag resume button
  document.getElementById("btn-redflag-resume").onclick = () => {
    if (!(state && state.phase === "RED_FLAG" && mpSession.role !== "guest")) return;
    const pCars = state.cars.filter((c) => c.isPlayer && !c.dnf);
    pCars.forEach((c, idx) => {
      const chosen = redFlagChoice[idx] || c.tire;
      c.tire = chosen;
      c.usedCompounds.add(chosen);
      c.tireLife = 100;
      c.punctured = false;
      c.pitQueued = false;
      c.pitState = "TRACK";
      c.pitTimer = 0;
      c.pitBotched = false;
      c.doubleStacked = false;
      c.wasPitOutLap = true;
      c.warnedTire = false;
    });
    // AI cars also take free fresh tires for current weather
    const isWet = state.weather >= WET_LIGHT;
    const isHeavy = state.weather >= WET_HEAVY;
    state.cars.filter((c) => !c.isPlayer && !c.dnf).forEach((c) => {
      if (c.isRemoteHuman && c._rfTire) {
        c.tire = c._rfTire;
      } else if (isWet) {
        c.tire = isHeavy ? "W" : "I";
      } else {
        let dryChoice = currentCircuit.totalLaps - c.lap <= 4 ? "S" : "M";
        if (c.usedCompounds.size < 2 && c.usedCompounds.has(dryChoice)) {
          dryChoice = dryChoice === "S" ? "M" : "S";
        }
        c.tire = dryChoice;
      }
      c.usedCompounds.add(c.tire);
      c.tireLife = 100;
      c.punctured = false;
      c.pitQueued = false;
      c.pitState = "TRACK";
      c.pitTimer = 0;
      c.pitBotched = false;
      c.doubleStacked = false;
      c.wasPitOutLap = true;
    });
    // Regroup on the grid for the lap after the interrupted one (that lap counts as done)
    _frameSorted = null;
    const activeSorted = getSortedCars().filter((c) => !c.dnf && !c.finished);
    const restartLap = Math.min(currentCircuit.totalLaps - 1, Math.max(1, Math.floor(activeSorted[0] ? activeSorted[0].progress : 0) + 1));
    activeSorted.forEach((c, idx) => {
      const row = Math.floor(idx / 2);
      c.progress = restartLap - 0.008 - row * 0.0110 - (idx % 2) * 0.0052;
      c.lateral = (idx % 2 === 0 ? -1 : 1) * 5.6;
      c.targetLateral = c.lateral;
      c.lap = restartLap;
      c.lapStartTime = state.raceTime;
    });
    _frameSorted = null;
    state.redFlag = false;
    state.safetyCar = false;
    state.vsc = false;
    state.lastNeutralEndTime = state.raceTime;
    state.phase = "LIGHTS";
    logEvent("RED_FLAG_RESTART", null, { tires: state.cars.map((c) => ({ code: c.code, tire: c.tire })) });
    fmLog("rebase", "red_flag");
    redflagModal.classList.add("hidden");
    addRadio("🚦 RELANZAMIENTO", "Todos cambian neumáticos gratis bajo Bandera Roja. ¡Relanzamiento desde parrilla!", "warn");
    buildDriverCards();
    if (mpSession.role === "host" && window.FMNet2P && FMNet2P.getState().connected) {
      FMNet2P.send({
        type: "REDFLAG_RESUME_SYNC",
        n: snapSeq,
        cars: state.cars.map((c) => ({
          id: c.id,
          tire: c.tire,
          tireLife: c.tireLife,
          progress: c.progress,
          lateral: c.lateral,
          targetLateral: c.targetLateral,
          lap: c.lap,
        })),
      });
    }
    showLightsSequence();
  };

  // ===== INITIALIZE RACE (22 / 24 / 26 CARS) =====
  function initRace(startWithQualy = false, ckpt = null) {
    const cir = currentCircuit;
    const pTeam = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    const localTeam = getLocalTeam();
    const wp = pendingForecast || FMPlanner.buildWeatherCurve(cir, pTeam);
    const activeCal = getActiveCalendarCircuits();
    const isBin = gameMode === "binotto" && binotto && binotto.active;
    const catalog = typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : [];
    const playerGreyBonus = isBin
      ? (binotto.greyParts || []).reduce((s, id) => {
          const gp = catalog.find((x) => x.id === id);
          return s + (gp ? gp.perfBonus : 0);
        }, 0)
      : 0;

    const roundTag = champ
      ? (isBin ? `T${binotto.season} · Ronda ${champ.roundIdx + 1}/${activeCal.length} · ` : `Ronda ${champ.roundIdx + 1}/${activeCal.length} · `)
      : "";
    elGpTitle.textContent = `${cir.flag} ${cir.gpName} — ${cir.name.toUpperCase()}`;

    const cars = [];
    TEAMS.forEach((team) => {
      const dev = isBin && binotto.teamsDev ? binotto.teamsDev[team.id] : null;
      const aiGrey = team.id !== selectedTeamId && !isGuestRivalTeam(team.id) && dev && dev.greyPartId ? catalog.find((x) => x.id === dev.greyPartId) : null;
      team.drivers.forEach((drv, dIdx) => {
        const isHostTeam = team.id === selectedTeamId;
        const isPlayer = isLocalControlledCar({ teamId: team.id, driverIdx: dIdx });
        const isRemoteHuman = isRemoteHumanCar({ teamId: team.id, driverIdx: dIdx });
        let carPerf = dev ? dev.carPerf : team.carPerf;
        let morale = 80;
        let aiT34Ammo = 0;
        if (isBin && isHostTeam) {
          carPerf = Math.min(104, carPerf + (binotto.carBonus[dIdx] || 0) + playerGreyBonus);
          morale = binotto.morale[dIdx] ?? 82;
        } else if (isBin && !isHostTeam) {
          if (aiGrey) carPerf = Math.min(104, carPerf + aiGrey.perfBonus);
          if (binotto.t34Enabled && carPerf >= 92 && !isGuestRivalTeam(team.id) && Math.random() < 0.16) aiT34Ammo = 1;
        }
        const reliability = dev ? dev.reliability : (team.reliability ?? 85);
        const qualiScore = carPerf * 0.62 + drv.pace * 0.38 + (Math.random() - 0.5) * 4.8;
        let tire = "M";
        if (isPlayer) {
          tire = driverPlans[dIdx] ? driverPlans[dIdx].startTire : "M";
        } else if (isRemoteHuman) {
          const gPlan = guestPlansNet[dIdx];
          tire = gPlan ? gPlan.startTire : (wp.startsWet ? (wp.startWeather >= WET_HEAVY ? "W" : "I") : "M");
        } else if (wp.startsWet) {
          tire = wp.startWeather >= WET_HEAVY ? "W" : "I";
        } else {
          const r = Math.random();
          tire = r < 0.42 ? "S" : r < 0.85 ? "M" : "H";
        }
        const softPit = Math.max(3, Math.round(cir.totalLaps * 0.38));
        const medPit = Math.max(4, Math.round(cir.totalLaps * 0.54));
        cars.push({
          id: `${team.id}_${drv.code}`,
          teamId: team.id,
          teamName: team.name,
          color: team.color,
          secondaryColor: team.secondaryColor || null,
          carPerf,
          reliability,
          pitSkill: dev ? dev.pitSkill : team.pitSkill,
          strategyIQ: dev ? dev.strategyIQ : team.strategyIQ,
          riskAppetite: team.riskAppetite,
          driverIdx: dIdx,
          code: drv.code,
          name: drv.name,
          num: drv.num,
          paceStat: drv.pace,
          racecraft: drv.racecraft,
          tireMgmt: drv.tireMgmt,
          ego: drv.ego ?? 65,
          experience: drv.experience ?? 75,
          traits: drv.traits || [],
          isPlayer,
          isRemoteHuman,
          morale,
          aiT34Ammo,
          fiaTimePenalty: 0,
          dsq: false,
          twoStopPenalty: false,
          gridPos: 1,
          qualiScore,
          progress: 0,
          lap: 1,
          lapStartTime: 0,
          lastLapTime: 0,
          bestLapTime: Infinity,
          tire,
          usedCompounds: new Set([tire]),
          tireLife: 100,
          ers: 75,
          paceMode: "normal",
          ersMode: "neutral",
          pitQueued: false,
          nextTire: wp.startsWet ? "I" : (tire === "S" ? "M" : "S"),
          pitState: "TRACK",
          pitTimer: 0,
          pitStopDuration: 0,
          pitCount: 0,
          wasPitOutLap: false,
          doubleStacked: false,
          dryCompoundPenalty: false,
          lateral: 0,
          targetLateral: 0,
          drsActive: false,
          finished: false,
          finishTime: 0,
          dnf: false,
          dnfReason: "",
          punctured: false,
          warnedTire: false,
          plan: isPlayer && driverPlans[dIdx]
            ? JSON.parse(JSON.stringify(driverPlans[dIdx]))
            : (isRemoteHuman && guestPlansNet[dIdx] ? JSON.parse(JSON.stringify(guestPlansNet[dIdx])) : null),
          alertedStops: new Set(),
          lettingPassTimer: 0,
          holdPosition: false,
          orderCooldown: 0,
          complainCooldown: 0,
          aiPitLap: tire === "S" ? softPit + Math.floor(Math.random() * 2) : medPit + Math.floor(Math.random() * 2),
          lastAiDecisionLap: 0,
        });
      });
    });

    cars.sort((a, b) => b.qualiScore - a.qualiScore);
    cars.forEach((c, idx) => {
      c.gridPos = idx + 1;
      const row = Math.floor(idx / 2);
      c.progress = -0.008 - row * 0.0110 - (idx % 2) * 0.0052;
      c.lateral = (idx % 2 === 0 ? -1 : 1) * 5.6;
      c.targetLateral = c.lateral;
    });

    elGpSub.textContent = `${roundTag}Distancia 25% (${cir.totalLaps}v) · ${cars.length} Monoplazas · ${cir.lengthKm}`;
    elTeamTitle.textContent = `${localTeam.name.toUpperCase()} · MURO`;
    elRadio.innerHTML = "";
    elFL.classList.add("hidden");
    lastBinottoPostRace = null;
    mpSession.guestT34Ammo = (isBin && binotto.t34Enabled) ? 2 : 0;

    state = {
      syncEpoch: Math.floor(100000 + Math.random() * 900000),
      cars,
      raceTime: 0,
      phase: startWithQualy ? "QUALY" : "LIGHTS",
      lightsStep: 0,
      weather: wp.startWeather,
      hadRain: wp.startWeather >= WET_LIGHT,
      weatherPlan: wp,
      rainForecast: wp.forecastPct,
      trackRubber: wp.startsWet ? 5 : 12, // Track Evolution: 0..100% rubber laid on asphalt
      safetyCar: false,
      vsc: false,
      scTimer: 0,
      scTotalDuration: 0,
      scUnlapped: false,
      scUsed: false,
      vscUsed: false,
      lastNeutralEndTime: -999,
      redFlag: false,
      redFlagUsed: false,
      fastestLap: { code: null, time: Infinity },
      paused: false,
      lastLoggedLap: 0,
      _lastLiveRadarKey: "",
      explosions2D: [],
      log: { events: [], lapSnapshots: [] },
    };
    _frameSorted = null;
    if (ckpt) {
      applyRaceCheckpoint(ckpt, cir);
      if (state.fastestLap.code && Number.isFinite(state.fastestLap.time)) {
        elFL.textContent = `⚡ VR: ${state.fastestLap.code} ${formatTime(state.fastestLap.time)}`;
        elFL.classList.remove("hidden");
      }
    }

    startLogSession();
    logEvent("SESSION_START", null, { speed: speedMult, circuit: cir.id, mode: gameMode, cars: cars.length });

    addRadio(cir.flag, `Parrilla en ${cir.name} (${cir.totalLaps}v · 25%). Pronóstico: ${wp.summary} (${wp.forecastPct}%).`);
    if (window.FMView3D) FMView3D.resetCars();
    document.querySelectorAll("#cam-pills .c-pill").forEach((x) => x.classList.toggle("active", x.dataset.cam === "orbit"));
    buildDriverCards();
    updateTimingUI();
    updateBinottoTopbarHUD();
    if (ckpt) {
      // Resume without rolling anything again: the times and the weather already exist
      if (ckpt.phase === "QUALY") {
        state.phase = "QUALY";
        startExpressQualy(false);
      } else if (ckpt.phase === "RED_FLAG") {
        state.phase = "RED_FLAG";
        showRedFlagModal(state._redFlagReason);
      } else if (ckpt.phase === "RACING") {
        state.phase = "RACING";
        addRadio("💾", "Carrera recuperada donde la dejaste.");
        openPauseMenu(); // starts paused
      } else {
        showLightsSequence();
      }
    } else if (startWithQualy) {
      rollExpressQualyTimes(state.cars, cir);
      sendRaceStartSync();
      startExpressQualy(false);
    } else {
      sendRaceStartSync();
      showLightsSequence();
    }
    saveRaceCheckpoint();
  }

  // ===== MINI-QUALY EXPRESS Q3 (#qualy-modal) =====
  function rollExpressQualyTimes(cars, cir) {
    const rawS1 = [], rawS2 = [], rawS3 = [];
    cars.forEach((c) => {
      const qTime = cir.baseLapSec * 0.965 + (98 - c.qualiScore) * 0.14 + (Math.random() - 0.5) * 0.06;
      const w1 = 0.31 + (Math.random() - 0.5) * 0.02;
      const w2 = 0.36 + (Math.random() - 0.5) * 0.02;
      const w3 = 1 - w1 - w2;
      c._qualyTime = +qTime.toFixed(4);
      c._qS1 = +(qTime * w1).toFixed(4);
      c._qS2 = +(qTime * w2).toFixed(4);
      c._qS3 = +(qTime * w3).toFixed(4);
      c._qRevealTick = 2 + Math.floor(Math.random() * 4);
      rawS1.push(c._qS1);
      rawS2.push(c._qS2);
      rawS3.push(c._qS3);
    });
    const bestS1 = Math.min(...rawS1) + 0.04;
    const bestS2 = Math.min(...rawS2) + 0.04;
    const bestS3 = Math.min(...rawS3) + 0.04;
    const medS1 = [...rawS1].sort((a, b) => a - b)[10] || bestS1 + 0.5;
    const medS2 = [...rawS2].sort((a, b) => a - b)[10] || bestS2 + 0.5;
    const medS3 = [...rawS3].sort((a, b) => a - b)[10] || bestS3 + 0.5;

    cars.forEach((c) => {
      c._qCls1 = c._qS1 <= bestS1 ? "s-purple" : c._qS1 <= medS1 ? "s-green" : "s-yellow";
      c._qCls2 = c._qS2 <= bestS2 ? "s-purple" : c._qS2 <= medS2 ? "s-green" : "s-yellow";
      c._qCls3 = c._qS3 <= bestS3 ? "s-purple" : c._qS3 <= medS3 ? "s-green" : "s-yellow";
    });
  }

  function startExpressQualy(fromNet = false) {
    if (!state) return;
    if (!qualyModal) {
      if (mpSession.role !== "guest") {
        state.phase = "LIGHTS";
        sendRaceStartSync();
        showLightsSequence();
      }
      return;
    }
    clearQualyTimers();
    const cir = currentCircuit;
    const cars = state.cars;
    const isGuest = mpSession.role === "guest";

    if (!fromNet && ( !cars.length || typeof cars[0]._qualyTime !== "number")) {
      rollExpressQualyTimes(cars, cir);
    }

    const qTitle = document.getElementById("qualy-title");
    const qStatus = document.getElementById("qualy-status-pill");
    const qRuleBanner = document.getElementById("qualy-rule-banner");
    const qGrid = document.getElementById("qualy-grid-list");
    const btnSkip = document.getElementById("btn-qualy-skip");
    const btnLaunch = document.getElementById("btn-qualy-launch");

    if (qTitle) qTitle.textContent = `⏱️ Clasificación Express Q3 — ${cir.flag} ${cir.gpName}`;
    if (qStatus) qStatus.textContent = isGuest ? "🔴 Q3 EN VIVO (2J) · 0%" : "🔴 Q3 EN CURSO · 0%";
    if (qRuleBanner) qRuleBanner.classList.add("hidden");
    if (btnLaunch) btnLaunch.classList.add("hidden");
    if (btnSkip) {
      if (isGuest) {
        btnSkip.classList.add("hidden");
      } else {
        btnSkip.classList.remove("hidden");
        btnSkip.onclick = () => finishExpressQualy(true);
      }
    }
    qualyModal.classList.remove("hidden");

    const TOTAL_TICKS = 14;
    let tick = 0;

    const renderQualyTick = (finalized = false) => {
      if (!qGrid) return;
      const ordered = [...cars].sort((a, b) => {
        if (finalized) return a._qualyTime - b._qualyTime;
        const aDone = tick >= a._qRevealTick + 9 ? 2 : tick >= a._qRevealTick ? 1 : 0;
        const bDone = tick >= b._qRevealTick + 9 ? 2 : tick >= b._qRevealTick ? 1 : 0;
        if (aDone !== bDone) return bDone - aDone;
        return a._qualyTime - b._qualyTime;
      });
      const poleTime = ordered[0]._qualyTime;
      qGrid.innerHTML = ordered.map((c, idx) => {
        const s1On = finalized || tick >= c._qRevealTick + 2;
        const s2On = finalized || tick >= c._qRevealTick + 5;
        const s3On = finalized || tick >= c._qRevealTick + 9;
        const timeStr = s3On
          ? (idx === 0 ? formatTime(c._qualyTime) : `+${(c._qualyTime - poleTime).toFixed(3)}s`)
          : (s2On ? "S2..." : s1On ? "S1..." : "EN VUELTA");
        return `
          <div class="q-row ${c.isPlayer ? "is-player" : ""} ${idx === 0 && s3On ? "is-pole" : ""}">
            <span class="q-pos">${idx + 1}</span>
            <span class="q-bar" style="background:${esc(c.color)}"></span>
            <span class="q-driver"><strong>${esc(c.code)}</strong> <small>${esc(c.teamName)}</small></span>
            <span class="q-sectors">
              <i class="q-sec ${s1On ? c._qCls1 : ""}"></i>
              <i class="q-sec ${s2On ? c._qCls2 : ""}"></i>
              <i class="q-sec ${s3On ? c._qCls3 : ""}"></i>
            </span>
            <span class="q-time">${timeStr}</span>
          </div>
        `;
      }).join("");
    };

    const launchFromQualy = () => {
      clearQualyTimers();
      qualyModal.classList.add("hidden");
      if (state) {
        state.phase = "LIGHTS";
        sendRaceStartSync();
        showLightsSequence();
      }
    };

    const finishExpressQualy = (skipped) => {
      clearQualyTimers();
      cars.sort((a, b) => a._qualyTime - b._qualyTime);
      if (window.FMAudio) FMAudio.playQualyPole();

      const revTop8 = !!(state._reverseTop8 || (binotto && binotto.activeRules && binotto.activeRules.reverseTop8));
      if (revTop8 && cars.length >= 8) {
        const top8 = cars.slice(0, 8).reverse();
        cars.splice(0, 8, ...top8);
        if (qRuleBanner) {
          qRuleBanner.textContent = "🔄 REGLA FIA ACTIVA: ¡Parrilla Invertida en el Top 8! (P1 ↔ P8)";
          qRuleBanner.classList.remove("hidden");
        }
      }

      cars.forEach((c, idx) => {
        c.gridPos = idx + 1;
        const row = Math.floor(idx / 2);
        c.progress = -0.008 - row * 0.0110 - (idx % 2) * 0.0052;
        c.lateral = (idx % 2 === 0 ? -1 : 1) * 5.6;
        c.targetLateral = c.lateral;
      });
      _frameSorted = null;

      logEvent("QUALY_FINISHED", cars[0].code, {
        pole: cars[0].code,
        reverseTop8: revTop8,
        grid: cars.map((c, i) => ({ pos: i + 1, code: c.code, time: Number(c._qualyTime.toFixed(3)) })),
      });
      fmLog("updateRace", { grid: logGridRows(cars) });

      buildDriverCards();
      updateTimingUI();

      if (skipped && !isGuest) {
        launchFromQualy();
        return;
      }

      tick = TOTAL_TICKS;
      // Render final order in modal (preserving reversed top 8 order if active)
      if (qGrid) {
        const poleTime = Math.min(...cars.map((x) => x._qualyTime));
        qGrid.innerHTML = cars.map((c, idx) => `
          <div class="q-row ${c.isPlayer ? "is-player" : ""} ${idx === 0 ? "is-pole" : ""}">
            <span class="q-pos">${idx + 1}</span>
            <span class="q-bar" style="background:${esc(c.color)}"></span>
            <span class="q-driver"><strong>${esc(c.code)}</strong> <small>${esc(c.teamName)}</small></span>
            <span class="q-sectors">
              <i class="q-sec ${c._qCls1}"></i>
              <i class="q-sec ${c._qCls2}"></i>
              <i class="q-sec ${c._qCls3}"></i>
            </span>
            <span class="q-time">${c._qualyTime === poleTime ? formatTime(c._qualyTime) : `+${(c._qualyTime - poleTime).toFixed(3)}s`}</span>
          </div>
        `).join("");
      }
      if (isGuest) {
        if (qStatus) qStatus.textContent = `🏁 Q3 FINALIZADA · P1: ${cars[0].code} (Esperando semáforo del Host...)`;
        if (btnSkip) btnSkip.classList.add("hidden");
        if (btnLaunch) btnLaunch.classList.add("hidden");
        return;
      }
      if (qStatus) qStatus.textContent = `🏁 Q3 FINALIZADA · P1: ${cars[0].code}`;
      if (btnSkip) btnSkip.classList.add("hidden");
      if (btnLaunch) {
        btnLaunch.classList.remove("hidden");
        btnLaunch.onclick = launchFromQualy;
      }
      qualyAutoLaunchTimeout = setTimeout(launchFromQualy, 1500);
    };

    renderQualyTick(false);
    qualyInterval = setInterval(() => {
      if (!state || state.phase !== "QUALY") {
        clearQualyTimers();
        return;
      }
      tick++;
      const hasPurple = cars.some((c) =>
        (tick === c._qRevealTick + 2 && c._qCls1 === "s-purple") ||
        (tick === c._qRevealTick + 5 && c._qCls2 === "s-purple") ||
        (tick === c._qRevealTick + 9 && c._qCls3 === "s-purple")
      );
      if (window.FMAudio) FMAudio.playQualyTick(hasPurple);
      if (qStatus) qStatus.textContent = `🔴 Q3 EN CURSO · ${Math.round((tick / TOTAL_TICKS) * 100)}%`;
      renderQualyTick(false);
      if (tick >= TOTAL_TICKS) {
        finishExpressQualy(false);
      }
    }, 480);
  }

  // Session logger: FMLog reads this context (race time, leader lap, phase) when it appends an event
  fmLog("setContext", () => (state && state.cars.length ? {
    t: Number(state.raceTime.toFixed(2)),
    lap: Math.max(1, Math.min(currentCircuit.totalLaps, Math.floor(Math.max(0, getLeaderProgress())) + 1)),
    phase: state.phase,
  } : null));
  let logSessionReady = false; // the first openSetup() at startup must not end a session

  function logEvent(type, driver, data = {}) {
    if (!state) return;
    fmLog("event", type, driver || null, data);
  }

  function recordLapSnapshot(lapNum) {
    if (!state || !state.log) return;
    const sorted = getSortedCars();
    const leader = sorted[0];
    const snap = {
      lap: lapNum,
      t: Number(state.raceTime.toFixed(2)),
      weather: Number(state.weather.toFixed(3)),
      trackRubber: Math.round(state.trackRubber),
      safetyCar: state.safetyCar,
      standings: sorted.map((c, idx) => ({
        pos: idx + 1,
        code: c.code,
        team: c.teamName,
        isPlayer: c.isPlayer,
        progress: Number(c.progress.toFixed(4)),
        gapSec: idx === 0 ? 0 : (c.finished && leader.finished ? Number((c.finishTime - leader.finishTime).toFixed(2)) : Number(((leader.progress - c.progress) * currentCircuit.baseLapSec).toFixed(2))),
        tire: c.tire,
        tireLife: Math.round(c.tireLife),
        pitState: c.pitState,
        pitCount: c.pitCount,
        dnf: c.dnf,
      })),
    };
    state.log.lapSnapshots.push(snap);
    fmLog("lapSnapshot", snap);
  }

  // ===== SESSION LOGGER HOOKS (FMLog) =====
  // Never throw: every helper below is wrapped or only reads guarded state.
  const fmTickViewObj = { state: null, sorted: [], circuitId: null, totalLaps: 0, baseLapSec: 0, pitTransitSec: 0, speed: 1, isGuest: false, menuOpen: false };

  function logGridRows(cars) {
    return (cars || []).slice().sort((a, b) => (a.gridPos || 0) - (b.gridPos || 0)).map((c) => ({
      pos: c.gridPos,
      code: c.code,
      team: c.teamName,
      tire: c.tire,
      qualyTimeSec: Number.isFinite(c._qualyTime) ? Number(c._qualyTime.toFixed(3)) : null,
    }));
  }

  function rejectCmd(c, cmd, reason) {
    if (!state || !c) return undefined;
    logEvent("COMMAND_REJECTED", c.code, { cmd, reason });
    return undefined;
  }

  function logCmd(c, cmd, val, source) {
    if (!state || !c) return;
    logEvent("PLAYER_COMMAND", c.code, { cmd, val, source });
  }

  function logFactoryAction(act, budgetBefore) {
    try {
      if (!binotto) return;
      fmLog("event", "FACTORY_ACTION", null, {
        action: act,
        budgetBefore,
        budgetAfter: binotto.budgetM,
        morale: Array.isArray(binotto.morale) ? [...binotto.morale] : null,
        carBonus: Array.isArray(binotto.carBonus) ? [...binotto.carBonus] : null,
        greyParts: Array.isArray(binotto.greyParts) ? [...binotto.greyParts] : null,
        t34Ammo: binotto.t34Ammo,
      });
    } catch (e) {
      fmLog("anomaly", "LOGGER_HOOK_FAILED", "logFactoryAction: " + (e && e.message), { severity: "error" });
    }
  }

  // Captures the race setup once per race session (host and guest). Called after state is built.
  function startLogSession() {
    try {
      if (!state) return;
      const cir = currentCircuit;
      const isGuest = mpSession.role === "guest";
      // A guest does not know the host's career: its local champ/binotto are leftovers and must not be reported
      const isBin = !isGuest && !!(gameMode === "binotto" && binotto && binotto.active);
      const liveChamp = isGuest ? null : champ;
      const activeCal = getActiveCalendarCircuits();
      const localTeam = getLocalTeam();
      const hostTeam = TEAMS.find((t) => t.id === selectedTeamId) || null;
      const myTeamInfo = (id) => {
        const t = TEAMS.find((x) => x.id === id);
        return t && state.cars.some((c) => c.teamId === id)
          ? { name: t.name, engineName: t.engineName ?? null, driverCodes: t.drivers.map((d) => d.code) }
          : null;
      };
      const championship = liveChamp ? {
        before: { driverPts: { ...liveChamp.driverPts }, teamPts: { ...liveChamp.teamPts } },
      } : null;
      fmLog("startRace", {
        race: {
          circuit: {
            id: cir.id, name: cir.name, gpName: cir.gpName, country: cir.country ?? null,
            totalLaps: cir.totalLaps, baseLapSec: cir.baseLapSec, pitNetLossEst: cir.pitNetLossEst, scChance: cir.scChance ?? null,
          },
          mode: gameMode,
          modeLabel: gameMode === "binotto" ? "Modo Mattia Binotto" : (gameMode === "championship" ? "Campeonato Mundial" : "Carrera Única"),
          round: liveChamp ? liveChamp.roundIdx + 1 : null,
          roundsTotal: liveChamp ? activeCal.length : null,
          season: isBin ? binotto.season : null,
          localTeam: localTeam ? { id: localTeam.id, name: localTeam.name } : null,
          hostTeam: hostTeam ? { id: hostTeam.id, name: hostTeam.name } : null,
          playerDrivers: state.cars.filter((c) => c.isPlayer).map((c) => c.code),
          distanceLabel: "25%",
          carsCount: state.cars.length,
          activeRules: isBin && binotto.activeRules ? { ...binotto.activeRules } : null,
          t34Enabled: isGuest ? !!mpSession.t34EnabledNet : !!(isBin && binotto.t34Enabled),
          myTeam: localTeam && String(localTeam.id).startsWith("myteam_") ? myTeamInfo(localTeam.id) : null,
          hostMyTeam: mpSession.role === "none" ? null : myTeamInfo("myteam_p1"),
          guestMyTeam: mpSession.role === "none" ? null : myTeamInfo("myteam_p2"),
          syncEpoch: state.syncEpoch,
          multiplayer: mpSession.role === "none" ? null : { role: mpSession.role, mpMode: mpSession.mpMode, guestTeamId: mpSession.mpMode === "coop" ? null : mpSession.guestTeamId },
        },
        entries: state.cars.map((c) => ({
          code: c.code, name: c.name, num: c.num ?? null, team: c.teamName, teamId: c.teamId,
          isPlayer: !!c.isPlayer, isRemoteHuman: !!c.isRemoteHuman,
          carPerf: c.carPerf, reliability: c.reliability, plan: c.plan || null,
        })),
        grid: logGridRows(state.cars),
        weatherPlan: state.weatherPlan,
        championship,
      });
    } catch (e) {
      fmLog("anomaly", "LOGGER_HOOK_FAILED", "startLogSession: " + (e && e.message), { severity: "error" });
    }
  }

  // Records the classification when the results modal opens (host and guest). Never throws.
  function finishLogSession(sorted) {
    try {
      if (!state || !sorted || !sorted.length) return;
      // Points mirror the results modal (local state); only the reported fields are nulled for a guest
      const isGuest = mpSession.role === "guest";
      const isBinLocal = !!(gameMode === "binotto" && binotto && binotto.active);
      const isBin = !isGuest && isBinLocal;
      const activeCal = getActiveCalendarCircuits();
      const isFinalChampRace = !!(champ && champ.roundIdx >= activeCal.length - 1);
      const isDoubleFinale = !!(isBinLocal && binotto.activeRules && binotto.activeRules.doubleFinale && isFinalChampRace);
      const mult = isDoubleFinale ? 2 : 1;
      const leader = sorted[0];
      const round3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
      const fl = state.fastestLap;
      const results = sorted.map((c, i) => {
        let pts = c.dnf ? 0 : (POINTS_SYSTEM[i] || 0);
        const flBonus = !c.dnf && i < 10 && !!fl && fl.code === c.code;
        if (flBonus) pts += 1;
        pts *= mult;
        const penalties = [];
        if (c.dryCompoundPenalty) penalties.push({ type: "DRY_2_COMPOUNDS", sec: 15 });
        if (c.twoStopPenalty) penalties.push({ type: "TWO_STOPS_DRY", sec: 20 });
        if (c.fiaTimePenalty > 0) penalties.push({ type: "FIA_TIME", sec: c.fiaTimePenalty });
        return {
          pos: i + 1,
          driver: c.code,
          name: c.name,
          team: c.teamName,
          teamId: c.teamId,
          isPlayer: !!c.isPlayer,
          gridPos: c.gridPos,
          finishTimeSec: c.dnf ? null : round3(c.finishTime),
          gapSec: c.dnf ? null : round3(c.finishTime - leader.finishTime),
          status: c.dsq ? "DSQ" : (c.dnf ? "DNF" : "FIN"),
          dnfReason: c.dnfReason || null,
          simulatedFinish: isGuest ? null : !!c._simFinish,
          pits: c.pitCount,
          compounds: isGuest ? null : (c.usedCompounds ? [...c.usedCompounds] : []),
          bestLapSec: round3(c.bestLapTime),
          penalties,
          points: pts,
        };
      });
      fmLog("finishRace", {
        results,
        fastestLap: fl && fl.code ? { driver: fl.code, timeSec: round3(fl.time) } : null,
        championship: !isGuest && champ ? {
          after: { driverPts: { ...champ.driverPts }, teamPts: { ...champ.teamPts } },
          round: champ.roundIdx + 1,
        } : null,
        economy: isBin ? {
          ...(lastBinottoPostRace || {}),
          budgetM: binotto.budgetM,
          morale: Array.isArray(binotto.morale) ? [...binotto.morale] : null,
        } : null,
      });
    } catch (e) {
      fmLog("anomaly", "LOGGER_HOOK_FAILED", "finishLogSession: " + (e && e.message), { severity: "error" });
    }
  }

  // Tick view for FMLog: one reused object, read-only for the logger.
  function fmTickView(speed, isGuest) {
    const v = fmTickViewObj;
    try {
      v.state = state;
      v.sorted = state && state.cars && state.cars.length ? getSortedCars() : [];
      v.speed = speed;
      v.isGuest = !!isGuest;
      v.menuOpen = !!(setupModal && !setupModal.classList.contains("hidden"));
      v.circuitId = currentCircuit.id;
      v.totalLaps = currentCircuit.totalLaps;
      v.baseLapSec = currentCircuit.baseLapSec;
      v.pitTransitSec = currentCircuit.pitTransitSec;
    } catch (_) {
      v.sorted = [];
    }
    return v;
  }

  function addRadio(tag, text, type = "", fromNet = false) {
    if (state && (!fromNet || mpSession.role === "guest")) {
      logEvent("RADIO", null, { tag: String(tag), text: String(text).replace(/<[^>]*>/g, ""), level: type || "" });
    }
    const lapNum = state ? Math.max(1, Math.min(currentCircuit.totalLaps, Math.floor(getLeaderProgress()) + 1)) : 1;
    const cleanTag = tag.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "").trim() || "RADIO";
    const div = document.createElement("div");
    div.className = `radio-msg ${type}`;
    div.innerHTML = `<span class="r-lap">V${lapNum}</span><span class="r-pill">${esc(cleanTag)}</span>${esc(text)}`;
    elRadio.prepend(div);
    while (elRadio.children.length > 40) elRadio.lastChild.remove();

    if (!fromNet && mpSession.role === "host" && window.FMNet2P && FMNet2P.getState().connected &&
        state && (state.phase === "LIGHTS" || state.phase === "RACING" || state.phase === "RED_FLAG")) {
      FMNet2P.send({ type: "RADIO_SYNC", tag, text, msgType: type });
    }

    if (window.FMAudio) {
      if (tag.includes("SAFETY") || tag.includes("VSC") || tag.includes("BANDERA ROJA")) {
        FMAudio.playAlert("sc");
      } else if (type === "rain") {
        FMAudio.playAlert("rain");
      } else if (tag.includes("FIA") || tag.includes("DSQ")) {
        FMAudio.playAlert("fia");
      } else if (state && state.phase === "RACING") {
        FMAudio.playRadioChirp(type);
      }
    }
  }

  function showLightsSequence() {
    if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
    if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
    lightsOverlay.classList.remove("hidden");
    lightsText.textContent = "EN SUS MARCAS...";
    for (let i = 1; i <= 5; i++) document.getElementById(`light-${i}`).classList.remove("on");
    let step = 0;
    if (state) state.lightsStep = 0;
    lightsInterval = setInterval(() => {
      if (!state || state.phase !== "LIGHTS") {
        clearInterval(lightsInterval);
        lightsInterval = null;
        return;
      }
      if (state.paused || (mpSession.role !== "guest" && speedMult === 0)) return;
      step++;
      if (step <= 5) {
        state.lightsStep = step;
        document.getElementById(`light-${step}`).classList.add("on");
        if (window.FMAudio) FMAudio.playLightBeep();
      } else {
        clearInterval(lightsInterval);
        lightsInterval = null;
        state.lightsStep = 0;
        for (let i = 1; i <= 5; i++) document.getElementById(`light-${i}`).classList.remove("on");
        lightsText.textContent = `¡SALIDA EN ${currentCircuit.name.split(" ")[0].toUpperCase()}!`;
        state.phase = "RACING";
        logEvent("RACE_GREEN", null, {});
        if (window.FMAudio) FMAudio.playLightsOut();
        addRadio("🚦", `¡SE APAGAN LOS SEMÁFOROS! ¡Arranca el ${currentCircuit.gpName}!`);
        lightsTimeout = setTimeout(() => {
          lightsOverlay.classList.add("hidden");
          lightsTimeout = null;
        }, 750);
      }
    }, 430);
  }

  // ===== PIT WALL DRIVER CARDS =====
  function sendGuestPlayerCmd(car, cmd, val) {
    if (mpSession.role !== "guest" || !window.FMNet2P) return false;
    if (car) car._optimisticUntil = performance.now() + 350;
    return FMNet2P.send({ type: "PLAYER_CMD", carId: car ? car.id : "", cmd, val });
  }

  function executeHoldOrder(c, forcedVal = null) {
    if (!state || c.dnf || c.finished) return;
    c.holdPosition = typeof forcedVal === "boolean" ? forcedVal : !c.holdPosition;
    const holdBtn = document.getElementById(`hold-${c.id}`);
    if (holdBtn) {
      holdBtn.classList.toggle("active", c.holdPosition);
      holdBtn.textContent = c.holdPosition ? "🛡️ MANTENIENDO" : "🛡️ NO ATACAR";
    }
    if (c.holdPosition) {
      addRadio("ORDEN " + c.code, `"Copiado, no ataco a mi compañero. Mantengo posición."`, "pit");
    } else {
      addRadio("ORDEN " + c.code, `"¡Entendido, libres para competir!"`);
    }
    logEvent("TEAM_ORDER_HOLD", c.code, { holdPosition: c.holdPosition });
  }

  function executeTeamOrder(c) {
    if (!state || state.phase !== "RACING" || c.dnf || c.finished || c.pitState !== "TRACK") {
      return rejectCmd(c, "order", state && state.phase !== "RACING" ? "not_racing" : "car_unavailable");
    }
    const mate = state.cars.find((x) => x.teamId === c.teamId && x !== c && !x.dnf && !x.finished);
    if (!mate) return rejectCmd(c, "order", "no_teammate");
    if (mate.progress >= c.progress) {
      addRadio("ORDEN " + c.code, `"Ya está delante de mí, jefe."`);
      return;
    }
    if (c.orderCooldown > 0) return rejectCmd(c, "order", "cooldown");
    const gapSec = (c.progress - mate.progress) * currentCircuit.baseLapSec;
    if (gapSec > 6.5) {
      addRadio("ORDEN " + c.code, `"Está a ${gapSec.toFixed(1)}s atrás, todavía no me alcanza."`);
      return;
    }
    let obeyProb = Math.max(0.10, Math.min(0.95, 1.08 - (c.ego / 100) * 1.02));
    if (c.tireLife < mate.tireLife - 18) obeyProb = Math.min(0.96, obeyProb + 0.14);
    const isBin = gameMode === "binotto" && binotto && binotto.active && c.teamId === selectedTeamId;
    const isJealousBehindSpec = !!(c.traits && c.traits.includes("jealous") && mate && c.carPerf < mate.carPerf);
    if (isBin) {
      obeyProb += ((c.morale - 70) / 100) * 0.55;
      if (isJealousBehindSpec) obeyProb -= 0.28;
      obeyProb = Math.max(0.05, Math.min(0.96, obeyProb));
      c.morale = Math.max(5, Math.round(c.morale - (c.traits && c.traits.includes("jealous") ? 13 : 6)));
      binotto.morale[c.driverIdx] = c.morale;
    }
    const obeyed = Math.random() < obeyProb;
    c.orderCooldown = 24;

    if (obeyed) {
      c.lettingPassTimer = 14;
      const yesLines = [
        `"Copiado, levanto el pie y dejo pasar a ${mate.code}."`,
        `"Entendido, por el equipo. Le abro la puerta a ${mate.code}."`,
        `"De acuerdo, que pase ${mate.code} en la próxima recta."`,
      ];
      const line = yesLines[Math.floor(Math.random() * yesLines.length)];
      addRadio("ORDEN " + c.code, line, "pit");
      logEvent("TEAM_ORDER", c.code, { targetMate: mate.code, ego: c.ego, obeyed: true, gapSec: Number(gapSec.toFixed(2)) });
    } else {
      let line;
      if (isBin && (isJealousBehindSpec || c.morale < 55)) {
        line = isJealousBehindSpec
          ? `"¡Mattia, primero dame el mismo coche que a ${mate.code}! ¡No pienso apartarme!"`
          : `"¡Ni hablar, Mattia! Con este trato en el garaje no regalo ni una décima."`;
      } else {
        const noLines = c.code === "VER"
          ? [`"¡NO! Ya les di mis razones y no voy a cambiar de opinión."`, `"¡Ni lo sueñen! No vuelvan a pedirme eso."`]
          : c.code === "ALO"
            ? [`"¡Jaja, ni loco! Dile a ${mate.code} que me pase en pista."`, `"No voy a regalar mi posición, tengo buen ritmo."`]
            : [`"¡Negativo! Si ${mate.code} es más rápido, que me adelante en pista."`, `"No voy a levantar el pie, estoy peleando mi carrera."`];
        line = noLines[Math.floor(Math.random() * noLines.length)];
      }
      addRadio("ORDEN " + c.code, line, "warn");
      logEvent("TEAM_ORDER", c.code, { targetMate: mate.code, ego: c.ego, obeyed: false, gapSec: Number(gapSec.toFixed(2)) });
    }
  }

  function executeT34Order(c) {
    if (!state || state.phase !== "RACING" || state.safetyCar || state.vsc || !binotto || !binotto.t34Enabled) return rejectCmd(c, "t34", "t34_unavailable");
    if (c.dnf || c.finished || c.pitState !== "TRACK") return rejectCmd(c, "t34", "car_unavailable");
    const isGuestShooter = isRemoteHumanCar(c) && mpSession.mpMode === "rivals";
    if (isGuestShooter) {
      if (mpSession.guestT34Ammo <= 0) return rejectCmd(c, "t34", "no_ammo");
    } else if (c.teamId !== selectedTeamId || binotto.t34Ammo <= 0) {
      return rejectCmd(c, "t34", "no_ammo_or_not_host_team");
    }
    const order = getSortedCars();
    const idx = order.indexOf(c);
    const target = idx > 0 ? order[idx - 1] : null;
    if (!target || target.dnf || target.finished || target.pitState !== "TRACK") return rejectCmd(c, "t34", "no_target");
    const gapSec = (target.progress - c.progress) * currentCircuit.baseLapSec;
    if (gapSec > 0 && gapSec <= 1.25) {
      fireT34Cannon(c, target);
    } else {
      rejectCmd(c, "t34", "out_of_range");
    }
  }

  function executeBoxOrder(c, forcedVal = null) {
    if (!state || c.dnf || c.finished || c.pitState !== "TRACK") return;
    c.pitQueued = typeof forcedVal === "boolean" ? forcedVal : !c.pitQueued;
    const boxBtn = document.getElementById(`box-${c.id}`);
    if (boxBtn) {
      boxBtn.classList.toggle("queued", c.pitQueued);
      boxBtn.textContent = c.pitQueued ? `BOX (${c.nextTire}) ✓` : "BOXES";
    }
    logEvent("BOX_ORDER", c.code, { queued: !!c.pitQueued, nextTire: c.nextTire });
    if (c.pitQueued) addRadio("📻 " + c.code, `"Box esta vuelta, montamos ${TIRES[c.nextTire].name}."`, "pit");
    else addRadio("📻 " + c.code, `"¡Quédate afuera! Parada cancelada."`);
  }

  function applyPlayerCommand(car, cmd, val) {
    if (!state || !car) return;
    if (cmd === "pace" && (val === "save" || val === "normal" || val === "push")) {
      car.paceMode = val;
    } else if (cmd === "ers" && (val === "harvest" || val === "neutral" || val === "attack")) {
      car.ersMode = val;
    } else if (cmd === "nextTire" && Object.prototype.hasOwnProperty.call(TIRES, val)) {
      car.nextTire = val;
    } else if (cmd === "box") {
      executeBoxOrder(car, typeof val === "boolean" ? val : null);
    } else if (cmd === "hold") {
      executeHoldOrder(car, typeof val === "boolean" ? val : null);
    } else if (cmd === "order") {
      executeTeamOrder(car);
    } else if (cmd === "t34") {
      executeT34Order(car);
    } else if (cmd === "rfTire" && Object.prototype.hasOwnProperty.call(TIRES, val) && state.phase === "RED_FLAG" && car.isRemoteHuman) {
      car._rfTire = val;
    }
  }

  function buildDriverCards() {
    elDriverCards.innerHTML = "";
    const showMorale = gameMode === "binotto" && ((binotto && binotto.active) || mpSession.role === "guest");
    const netT34On = mpSession.role === "guest" ? !!mpSession.t34EnabledNet : !!(binotto && binotto.active && binotto.t34Enabled);
    state.cars.filter((c) => c.isPlayer).forEach((c) => {
      const showT34 = netT34On && (mpSession.role === "guest" || c.teamId === selectedTeamId);
      const mVal = Math.round(c.morale ?? 82);
      const mEmoji = mVal >= 70 ? "😊" : mVal >= 40 ? "😐" : "😡";
      const mCls = mVal >= 70 ? "high" : mVal >= 40 ? "mid" : "low";
      const card = document.createElement("div");
      card.className = "d-card";
      card.id = `card-${c.id}`;
      card.style.borderLeftColor = c.color;
      card.innerHTML = `
        <div class="d-top">
          <div class="d-name"><span class="d-pos-tag" id="pos-${c.id}">P-</span> ${esc(c.name)} ${formatTraitBadges(c.traits)} ${showMorale ? `<span class="morale-pill ${mCls}" id="morale-${c.id}">${mEmoji} ${mVal}%</span>` : ""}</div>
          <div class="order-btns">
            <button class="btn-hold" id="hold-${c.id}" title="No atacar a tu compañero (mantiene posición sin pelear ni perder tiempo)">🛡️ NO ATACAR</button>
            <button class="btn-order" id="order-${c.id}" title="Orden de equipo: pedir que deje pasar a su compañero">⇄ PASAR</button>
          </div>
          <span class="tire-badge tire-${c.tire}" id="tbadge-${c.id}">${c.tire}</span>
        </div>
        <div class="pit-window-alert hidden" id="pwin-${c.id}"></div>
        <div class="d-telemetry">
          <div class="bar-wrap">
            <div class="bar-label"><span id="tname-${c.id}">GOMA (${TIRES[c.tire].name})</span><span id="tlife-${c.id}">100%</span></div>
            <div class="bar-track tire-track"><div class="bar-fill" id="tbar-${c.id}" style="width:100%;background:${TIRES[c.tire].color}"></div></div>
          </div>
          <div class="bar-wrap">
            <div class="bar-label"><span>BATERÍA ERS</span><span id="ers-${c.id}">75%</span></div>
            <div class="bar-track"><div class="bar-fill" id="ersbar-${c.id}" style="width:75%;background:#b56bff"></div></div>
          </div>
        </div>
        <div class="ctrl-row">
          <span class="ctrl-label">RITMO</span>
          <div class="seg-group" data-driver="${c.id}" data-kind="pace">
            <button data-val="save" class="${c.paceMode === "save" ? "active save" : ""}">Ahorrar</button>
            <button data-val="normal" class="${c.paceMode === "normal" ? "active" : ""}">Normal</button>
            <button data-val="push" class="${c.paceMode === "push" ? "active push" : ""}">Empujar</button>
          </div>
        </div>
        <div class="ctrl-row">
          <span class="ctrl-label">ERS</span>
          <div class="seg-group" data-driver="${c.id}" data-kind="ers">
            <button data-val="harvest" class="${c.ersMode === "harvest" ? "active save" : ""}">Cargar</button>
            <button data-val="neutral" class="${c.ersMode === "neutral" ? "active" : ""}">Neutro</button>
            <button data-val="attack" class="${c.ersMode === "attack" ? "active attack" : ""}">Atacar</button>
          </div>
        </div>
        <div class="pit-row">
          <div class="tire-pick" data-driver="${c.id}">
            ${["S", "M", "H", "I", "W"].map((t) => `<button data-tire="${t}" class="${c.nextTire === t ? "sel-" + t : ""}">${t}</button>`).join("")}
          </div>
          ${showT34 ? `<button class="btn-t34" id="t34-${c.id}" title="Disparar cañón T-34 85mm al coche directamente adelante (&lt;1.25s)">🎯 T-34</button>` : ""}
          <button class="btn-box" id="box-${c.id}">BOXES</button>
        </div>
      `;
      elDriverCards.appendChild(card);

      card.querySelectorAll(".seg-group button").forEach((b) => {
        b.onclick = () => {
          const grp = b.parentElement;
          const val = b.dataset.val;
          logCmd(c, grp.dataset.kind, val, mpSession.role === "guest" ? "guest_local" : "local");
          if (grp.dataset.kind === "pace") {
            c.paceMode = val;
            sendGuestPlayerCmd(c, "pace", val);
          } else {
            c.ersMode = val;
            sendGuestPlayerCmd(c, "ers", val);
          }
          grp.querySelectorAll("button").forEach((x) => x.className = "");
          b.className = "active" + (val === "push" ? " push" : val === "save" || val === "harvest" ? " save" : val === "attack" ? " attack" : "");
        };
      });

      card.querySelectorAll(".tire-pick button").forEach((b) => {
        b.onclick = () => {
          logCmd(c, "nextTire", b.dataset.tire, mpSession.role === "guest" ? "guest_local" : "local");
          c.nextTire = b.dataset.tire;
          b.parentElement.querySelectorAll("button").forEach((x) => x.className = "");
          b.className = `sel-${c.nextTire}`;
          sendGuestPlayerCmd(c, "nextTire", c.nextTire);
        };
      });

      // Bind HOLD POSITION ("No atacar") toggle
      const holdBtn = document.getElementById(`hold-${c.id}`);
      holdBtn.onclick = () => {
        if (!state || c.dnf || c.finished) return;
        logCmd(c, "hold", !c.holdPosition, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          c.holdPosition = !c.holdPosition;
          holdBtn.classList.toggle("active", c.holdPosition);
          holdBtn.textContent = c.holdPosition ? "🛡️ MANTENIENDO" : "🛡️ NO ATACAR";
          sendGuestPlayerCmd(c, "hold", c.holdPosition);
          return;
        }
        executeHoldOrder(c);
      };

      // Bind TEAM ORDER ("Dejar pasar") button with ego-based personality response
      const orderBtn = document.getElementById(`order-${c.id}`);
      orderBtn.onclick = () => {
        if (!state || state.phase !== "RACING" || c.dnf || c.finished || c.pitState !== "TRACK") return;
        logCmd(c, "order", true, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          sendGuestPlayerCmd(c, "order", true);
          return;
        }
        executeTeamOrder(c);
      };

      const t34Btn = document.getElementById(`t34-${c.id}`);
      if (t34Btn) {
        t34Btn.onclick = () => {
          logCmd(c, "t34", true, mpSession.role === "guest" ? "guest_local" : "local");
          if (mpSession.role === "guest") {
            sendGuestPlayerCmd(c, "t34", true);
            return;
          }
          executeT34Order(c);
        };
      }

      const boxBtn = document.getElementById(`box-${c.id}`);
      boxBtn.disabled = c.dnf || c.finished;
      boxBtn.onclick = () => {
        if (c.dnf || c.finished || c.pitState !== "TRACK") return;
        logCmd(c, "box", !c.pitQueued, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          c.pitQueued = !c.pitQueued;
          boxBtn.classList.toggle("queued", c.pitQueued);
          boxBtn.textContent = c.pitQueued ? `BOX (${c.nextTire}) ✓` : "BOXES";
          sendGuestPlayerCmd(c, "box", c.pitQueued);
          return;
        }
        executeBoxOrder(c);
      };
    });
  }

  function updateDriverCards() {
    const order = getSortedCars();
    const cir = currentCircuit;
    state.cars.filter((c) => c.isPlayer).forEach((c) => {
      const pos = order.indexOf(c) + 1;
      const posEl = document.getElementById(`pos-${c.id}`);
      if (!posEl) return;
      posEl.textContent = c.dnf ? (c.dsq ? "DSQ" : "DNF") : `P${pos}`;

      const moraleEl = document.getElementById(`morale-${c.id}`);
      if (moraleEl && gameMode === "binotto") {
        const mVal = Math.round(c.morale ?? 82);
        const mEmoji = mVal >= 70 ? "😊" : mVal >= 40 ? "😐" : "😡";
        const mCls = mVal >= 70 ? "high" : mVal >= 40 ? "mid" : "low";
        moraleEl.textContent = `${mEmoji} ${mVal}%`;
        moraleEl.className = `morale-pill ${mCls}`;
      }

      const t34Btn = document.getElementById(`t34-${c.id}`);
      const t34OnHere = mpSession.role === "guest" ? !!mpSession.t34EnabledNet : !!(gameMode === "binotto" && binotto && binotto.t34Enabled);
      if (t34Btn && t34OnHere) {
        const ammoHere = mpSession.role === "guest" ? (mpSession.guestT34Ammo || 0) : (binotto ? binotto.t34Ammo : 0);
        const idx = order.indexOf(c);
        const target = idx > 0 ? order[idx - 1] : null;
        const gapSec = target && !target.dnf && target.pitState === "TRACK" ? (target.progress - c.progress) * cir.baseLapSec : 99;
        const armed = !!(state.phase === "RACING" && !state.safetyCar && !state.vsc && ammoHere > 0 && !c.dnf && !c.finished && c.pitState === "TRACK" && target && gapSec > 0 && gapSec <= 1.25);
        t34Btn.disabled = !armed;
        t34Btn.classList.toggle("armed", armed);
        t34Btn.textContent = ammoHere > 0
          ? (armed ? `🎯 FUEGO 85mm (${target.code})` : `🎯 T-34 (${ammoHere})`)
          : "🎯 T-34 (0)";
      }

      // Planned pit window alert banner
      const winEl = document.getElementById(`pwin-${c.id}`);
      if (winEl) {
        const nextStop = c.plan && c.plan.stops[c.pitCount];
        if (!c.dnf && !c.finished && c.punctured) {
          winEl.classList.remove("hidden");
          winEl.innerHTML = `<span>💥 ¡PINCHAZO! Entra a boxes YA</span>`;
        } else if (!c.dnf && !c.finished && nextStop && Math.abs(c.lap - nextStop.lap) <= 1 && c.pitState === "TRACK") {
          winEl.classList.remove("hidden");
          winEl.innerHTML = `<span>📋 Ventana plan: V${nextStop.lap} → ${TIRES[nextStop.tire].name}</span><span>${c.pitQueued ? "LISTO" : "TÚ DECIDES"}</span>`;
        } else {
          winEl.classList.add("hidden");
        }
      }

      // Live estimated pit rejoin position (integrated right into BOX button)
      const estLossSec = state.safetyCar ? cir.pitNetLossEst * 0.54 : state.vsc ? cir.pitNetLossEst * 0.64 : cir.pitNetLossEst;
      const projProg = c.progress - estLossSec / cir.baseLapSec;
      let estPos = 1;
      for (const other of state.cars) if (other !== c && !other.dnf && other.progress > projProg) estPos++;

      const tBadge = document.getElementById(`tbadge-${c.id}`);
      tBadge.textContent = c.tire;
      tBadge.className = `tire-badge tire-${c.tire}`;

      const life = Math.max(0, Math.round(c.tireLife));
      document.getElementById(`tlife-${c.id}`).textContent = `${life}%`;
      const tbar = document.getElementById(`tbar-${c.id}`);
      tbar.style.width = `${life}%`;
      tbar.style.background = life < 25 ? "#ff3b30" : TIRES[c.tire].color;
      tbar.classList.toggle("critical", life < 25);
      const tnameEl = document.getElementById(`tname-${c.id}`);
      if (tnameEl) tnameEl.textContent = `GOMA (${TIRES[c.tire].name})`;

      const ers = Math.round(c.ers);
      document.getElementById(`ers-${c.id}`).textContent = `${ers}%`;
      document.getElementById(`ersbar-${c.id}`).style.width = `${ers}%`;

      const boxBtn = document.getElementById(`box-${c.id}`);
      boxBtn.disabled = c.dnf || c.finished;
      const orderBtn = document.getElementById(`order-${c.id}`);
      if (orderBtn) {
        const mate = state.cars.find((x) => x.teamId === c.teamId && x !== c && !x.dnf && !x.finished);
        const isAheadOfMate = mate && c.progress > mate.progress && !c.dnf && !c.finished;
        orderBtn.disabled = !isAheadOfMate || c.orderCooldown > 0;
        orderBtn.classList.toggle("active", c.lettingPassTimer > 0);
        orderBtn.textContent = c.lettingPassTimer > 0 ? "⇄ CEDIENDO" : "⇄ PASAR";
      }
      const holdBtn = document.getElementById(`hold-${c.id}`);
      if (holdBtn) {
        holdBtn.disabled = c.dnf || c.finished;
        holdBtn.classList.toggle("active", c.holdPosition);
        holdBtn.textContent = c.holdPosition ? "🛡️ MANTENIENDO" : "🛡️ NO ATACAR";
      }
      if (c.dnf) {
        boxBtn.textContent = `DNF (${c.dnfReason})`;
        boxBtn.classList.remove("queued");
      } else if (c.pitState === "PIT_BOX") {
        boxBtn.textContent = `EN BOX (${c.pitTimer.toFixed(1)}s)`;
        boxBtn.classList.add("queued");
      } else if (c.doubleStacked) {
        boxBtn.textContent = "DOUBLE STACK...";
        boxBtn.classList.add("queued");
      } else if (c.pitState === "PIT_IN" || c.pitState === "PIT_OUT") {
        boxBtn.textContent = "PIT LANE...";
        boxBtn.classList.add("queued");
      } else if (c.pitQueued) {
        boxBtn.textContent = `BOX (${c.nextTire}) → P${estPos} ✓`;
        boxBtn.classList.add("queued");
      } else {
        boxBtn.textContent = `BOXES → P${estPos} (-${Math.round(estLossSec)}s)`;
        boxBtn.classList.remove("queued");
      }
    });
  }

  // ===== SIMULATION STEP =====
  function getLeaderProgress() {
    let best = 0;
    for (const c of state.cars) if (!c.dnf && c.progress > best) best = c.progress;
    return best;
  }

  function getSortedCars() {
    if (_frameSorted) return _frameSorted;
    _frameSorted = [...state.cars].sort((a, b) => {
      if (a.dnf && b.dnf) return b.progress - a.progress;
      if (a.dnf) return 1;
      if (b.dnf) return -1;
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    return _frameSorted;
  }

  function triggerRedFlag(reason) {
    _frameSorted = null;
    state.redFlag = true;
    state.redFlagUsed = true;
    state.phase = "RED_FLAG";
    state._redFlagReason = reason;
    state._ckptDirty = true;
    logEvent("RED_FLAG", null, { reason });
    addRadio("🚩 BANDERA ROJA", `¡${reason}! Carrera detenida — cambio de neumáticos GRATIS.`, "warn");
    // Forget tyre picks from a previous red flag
    state.cars.forEach((c) => { c._rfTire = null; });
    showRedFlagModal(reason);
  }

  function showRedFlagModal(reason) {
    document.getElementById("redflag-reason").textContent = `${reason} — Cambio de neumáticos GRATIS`;
    const wrap = document.getElementById("redflag-tires");
    wrap.innerHTML = "";
    const isGuest = mpSession.role === "guest";
    const resumeBtn = document.getElementById("btn-redflag-resume");
    resumeBtn.classList.toggle("hidden", isGuest);
    if (isGuest) {
      const waiting = document.createElement("div");
      waiting.className = "st-row";
      waiting.textContent = "Esperando a que el anfitrión relance la carrera…";
      wrap.appendChild(waiting);
    }
    const pCars = state.cars.filter((c) => c.isPlayer && !c.dnf);
    const opts = state.weather >= WET_LIGHT ? ["I", "W", "S", "M"] : ["S", "M", "H", "I"];
    pCars.forEach((c, idx) => {
      redFlagChoice[idx] = state.weather >= WET_HEAVY ? "W" : state.weather >= WET_LIGHT ? "I" : "S";
      if (isGuest) sendGuestPlayerCmd(c, "rfTire", redFlagChoice[idx]);
      const row = document.createElement("div");
      row.className = "st-row";
      row.innerHTML = `<span>#${c.num} ${esc(c.name)} (actual: ${c.tire} ${Math.round(c.tireLife)}%)</span>`;
      const picks = document.createElement("div");
      picks.className = "tire-pick";
      opts.forEach((t) => {
        const b = document.createElement("button");
        b.textContent = t;
        if (redFlagChoice[idx] === t) b.className = `sel-${t}`;
        b.onclick = () => {
          redFlagChoice[idx] = t;
          picks.querySelectorAll("button").forEach((x) => x.className = "");
          b.className = `sel-${t}`;
          if (isGuest) sendGuestPlayerCmd(c, "rfTire", t);
        };
        picks.appendChild(b);
      });
      row.appendChild(picks);
      wrap.appendChild(row);
    });
    redflagModal.classList.remove("hidden");
  }

  function cornerSpeedFactor(lapFrac) {
    let mult = 1.0;
    for (const z of currentCircuit.slowZones) {
      let d = Math.abs(lapFrac - z.t);
      if (d > 0.5) d = 1 - d;
      if (d < z.width) {
        const k = 1 - d / z.width;
        mult = Math.min(mult, 1 - (1 - z.mult) * (k * k * (3 - 2 * k)));
      }
    }
    return mult;
  }

  function inDRSZone(lapFrac) {
    return currentCircuit.drsZones.some(([a, b]) => lapFrac >= a && lapFrac <= b);
  }

  function deployNeutralization(causeCar, isCrash) {
    if (!state) return;
    const cir = currentCircuit;
    const leaderLap = Math.min(cir.totalLaps, Math.floor(Math.max(0, getLeaderProgress())) + 1);
    const neutralCooldownOk = (state.raceTime - (state.lastNeutralEndTime || -999)) > cir.baseLapSec * 1.4;
    if (state.safetyCar || state.vsc || state.redFlag || !neutralCooldownOk || leaderLap >= cir.totalLaps - 1) return;
    // Severe crash mid-race -> chance of Red Flag
    if (isCrash && !state.redFlagUsed && leaderLap >= 3 && leaderLap <= cir.totalLaps - 3 && Math.random() < 0.24 * cir.scChance) {
      triggerRedFlag(`Accidente fuerte de ${causeCar.name} (${causeCar.teamName}) contra el muro`);
      return;
    }
    // Decide Full Safety Car vs VSC based on circuit's real historical SC probability & incident severity
    const fullScProb = isCrash ? Math.min(0.92, cir.scChance + 0.22) : cir.scChance * 0.65;
    if (!state.scUsed && leaderLap <= cir.totalLaps - 3 && Math.random() < fullScProb) {
      state.safetyCar = true;
      state.scUsed = true;
      state.scUnlapped = false;
      state.scTotalDuration = cir.baseLapSec * (1.75 + Math.random() * 0.30);
      state.scTimer = state.scTotalDuration;
      logEvent("SAFETY_CAR_DEPLOYED", causeCar.code, { cause: causeCar.code, reason: causeCar.dnfReason, durationSec: Math.round(state.scTimer) });
      addRadio("SAFETY CAR", `Sale el Safety Car (~2 vueltas) por el incidente de ${causeCar.name}. ¡El pelotón se reagrupa!`, "warn");
    } else if (!state.vscUsed) {
      state.vsc = true;
      state.vscUsed = true;
      state.scTimer = 38 + Math.random() * 14;
      logEvent("VSC_DEPLOYED", causeCar.code, { cause: causeCar.code, reason: causeCar.dnfReason, durationSec: Math.round(state.scTimer) });
      addRadio("VSC", `Virtual Safety Car (~${Math.round(state.scTimer)}s) para retirar el auto de ${causeCar.name}.`, "warn");
    }
  }

  function fireT34Cannon(shooter, target) {
    if (!state || state.phase !== "RACING" || !shooter || !target || shooter.dnf || target.dnf || target.finished) return;
    if (isRemoteHumanCar(shooter) && mpSession.mpMode === "rivals" && gameMode === "binotto" && binotto && binotto.t34Enabled) {
      if (mpSession.guestT34Ammo <= 0) return;
      mpSession.guestT34Ammo--;
    } else if (shooter.teamId === selectedTeamId && gameMode === "binotto" && binotto && binotto.t34Enabled) {
      if (binotto.t34Ammo <= 0) return;
      binotto.t34Ammo--;
      updateBinottoTopbarHUD();
    } else {
      if ((shooter.aiT34Ammo || 0) <= 0) return;
      shooter.aiT34Ammo--;
    }
    state._ckptDirty = true;

    if (window.FMAudio) FMAudio.playExplosion();
    if (window.FMView3D && FMView3D.triggerExplosion) FMView3D.triggerExplosion(target.id);
    if (!state.explosions2D) state.explosions2D = [];
    state.explosions2D.push({ progress: target.progress, lateral: target.lateral, bornAt: performance.now(), durationMs: 1100 });
    if (mpSession.role === "host" && window.FMNet2P && FMNet2P.getState().connected) {
      FMNet2P.send({ type: "EXPLOSION_SYNC", carId: target.id, progress: target.progress, lateral: target.lateral });
    }

    const hit = Math.random() < 0.65;
    if (hit) {
      target.dnf = true;
      target.dnfReason = "Volado por T-34 (85mm)";
      state._ckptDirty = true;
      target.targetLateral = 16.5;
      _frameSorted = null;
      logEvent("T34_FIRED", shooter.code, { hit: true, target: target.code });
      logEvent("DNF_CRASH", target.code, { team: target.teamName, reason: target.dnfReason, attacker: shooter.code });
      addRadio("💥 CAÑÓN T-34", `💥 ¡CAÑONAZO T-34 DE ${shooter.code}! ¡Impacto de 85mm en ${target.name}!`, "warn");
      deployNeutralization(target, true);
    } else {
      target.targetLateral = target.lateral >= 0 ? -7.5 : 7.5;
      logEvent("T34_FIRED", shooter.code, { hit: false, target: target.code });
      addRadio("💨 CAÑÓN T-34", `💨 ¡${shooter.code} dispara el 85mm y falla por centímetros! ¡${target.code} esquiva el cráter!`, "warn");
    }

    if (Math.random() < 0.22) {
      shooter.fiaTimePenalty = (shooter.fiaTimePenalty || 0) + 10;
      logEvent("FIA_T34_PENALTY", shooter.code, { penaltySec: 10 });
      addRadio("🚨 FIA STEWARDS", `🚨 FIA STEWARDS: +10s a ${shooter.code} por artillería pesada en zona DRS.`, "warn");
    }
    updateDriverCards();
  }

  function stepSimulation(dt) {
    if (!state || state.phase !== "RACING" || state.paused || speedMult === 0) return;
    _frameSorted = null;

    const cir = currentCircuit;
    const simDt = dt * speedMult * 2.4;
    state.raceTime += simDt;

    const leaderProg = getLeaderProgress();
    const leaderLap = Math.min(cir.totalLaps, Math.floor(Math.max(0, leaderProg)) + 1);

    // Smoothly follow REAL per-lap weather curve (which may differ from team forecast!)
    const wp = state.weatherPlan;
    const targetWeather = wp.actual[Math.min(cir.totalLaps, leaderLap)] || 0;
    const prevW = state.weather;
    state.weather += (targetWeather - state.weather) * Math.min(1, simDt * 0.045);
    if (state.weather >= WET_LIGHT) state.hadRain = true;
    if (prevW < WET_LIGHT && state.weather >= WET_LIGHT) {
      logEvent("WEATHER_RAIN_START", null, { weather: Number(state.weather.toFixed(3)) });
      addRadio("🌧️ CLIMA", `¡Empieza a llover en ${cir.country}! Los Intermedios (I) ya ganan tiempo.`, "rain");
    } else if (prevW >= WET_LIGHT && state.weather < WET_LIGHT) {
      logEvent("WEATHER_RAIN_END", null, { weather: Number(state.weather.toFixed(3)) });
      addRadio("☀️ CLIMA", `¡Deja de llover en ${cir.country}! La pista se seca rápido.`, "rain");
    }

    // Track Evolution: rubber builds up on dry asphalt, rain washes rubber away!
    if (state.weather >= 0.25) {
      state.trackRubber = Math.max(5, state.trackRubber - simDt * 0.42);
    } else {
      state.trackRubber = Math.min(100, state.trackRubber + simDt * 0.085);
    }

    if (leaderLap > state.lastLoggedLap && leaderProg >= 0.05) {
      state.lastLoggedLap = leaderLap;
      recordLapSnapshot(leaderLap);
      saveRaceCheckpoint();
    }

    // Neutralization timers (NO ghost SC/VSC — all neutralizations are now triggered by real driver crashes or mechanical DNFs!)
    if (state.vsc) {
      state.scTimer -= simDt;
      if (state.scTimer <= 0) {
        state.vsc = false;
        state.lastNeutralEndTime = state.raceTime;
        logEvent("VSC_ENDED", null, {});
        addRadio("PISTA VERDE", "¡Termina el Virtual Safety Car! ¡A fondo otra vez!");
      }
    } else if (state.safetyCar) {
      state.scTimer -= simDt;
      // Unlap lapped cars ~0.45 laps before SC comes in
      if (!state.scUnlapped && state.scTimer <= cir.baseLapSec * 0.45) {
        state.scUnlapped = true;
        const leaderFloor = Math.floor(leaderProg);
        const lapped = state.cars.filter((x) => !x.dnf && !x.finished && x.pitState === "TRACK" && Math.floor(x.progress) < leaderFloor);
        if (lapped.length > 0) {
          const onLeadLap = state.cars.filter((x) => !x.dnf && !x.finished && Math.floor(x.progress) >= leaderFloor);
          const tailProg = onLeadLap.length ? Math.min(...onLeadLap.map((x) => x.progress)) : leaderProg - 0.08;
          lapped.forEach((lc, i) => {
            lc.progress = Math.max(lc.progress, tailProg - 0.009 * (i + 1));
            lc.lap = Math.min(cir.totalLaps, Math.floor(lc.progress) + 1);
          });
          _frameSorted = null;
          logEvent("LAPPED_CARS_UNLAPPED", null, { count: lapped.length, drivers: lapped.map((x) => x.code) });
          fmLog("rebase", "unlapped");
          addRadio("FIA", `Dirección de Carrera autoriza a ${lapped.length} auto(s) doblados a desdoblarse antes del relanzamiento.`, "pit");
        }
      }
      if (state.scTimer <= 0) {
        state.safetyCar = false;
        state.lastNeutralEndTime = state.raceTime;
        logEvent("SAFETY_CAR_IN", null, {});
        addRadio("PISTA VERDE", "¡Safety Car entra en esta vuelta! ¡Relanzamiento con todo el pelotón pegado!");
      }
    }

    const sorted = getSortedCars();

    for (let rank = 0; rank < sorted.length; rank++) {
      const c = sorted[rank];
      if (c.finished || c.dnf) continue;

      const ahead = rank > 0 ? sorted[rank - 1] : null;
      const gapLaps = ahead ? (ahead.progress - c.progress) : 99;
      const gapSec = gapLaps * cir.baseLapSec;

      // PIT LANE state machine
      if (c.pitState !== "TRACK") {
        if (c.pitState === "PIT_IN") {
          c.pitTimer += simDt;
          if (c.pitTimer >= cir.pitTransitSec * 0.45) {
            const mateInBox = state.cars.find((x) => x.teamId === c.teamId && x !== c && x.pitState === "PIT_BOX");
            if (mateInBox) {
              if (!c.doubleStacked) {
                c.doubleStacked = true;
                logEvent("DOUBLE_STACK", c.code, { waitingFor: mateInBox.code, team: c.teamName });
                if (c.isPlayer) addRadio("⚠️ BOX " + c.code, `¡Double Stack! Esperando a que salga ${mateInBox.code} del box.`, "warn");
              }
            } else {
              c.doubleStacked = false;
              c.pitState = "PIT_BOX";
              c.pitTimer = 0;
              let stopTime = Math.max(2.0, 3.85 - (c.pitSkill - 74) * 0.072 + (Math.random() - 0.4) * 0.55);
              const botchChance = Math.max(0.02, (98 - c.pitSkill) * 0.0075);
              let botched = false;
              if (Math.random() < botchChance) {
                const penalty = 2.2 + Math.random() * 3.4;
                stopTime += penalty;
                botched = true;
                logEvent("PIT_BOTCHED", c.code, { team: c.teamName, extraSec: Number(penalty.toFixed(2)), totalStopSec: Number(stopTime.toFixed(2)) });
                addRadio("⚠️ BOX " + c.code, `¡Problemas con la rueda en ${c.teamName}! Parada lenta de ${stopTime.toFixed(1)}s.`, "warn");
              }
              c.pitStopDuration = stopTime;
              c.pitBotched = botched;
            }
          }
        } else if (c.pitState === "PIT_BOX") {
          c.pitTimer += simDt;
          if (c.pitTimer >= c.pitStopDuration) {
            const oldTire = c.tire;
            const oldLife = Math.round(c.tireLife);
            c.tire = c.nextTire;
            c.usedCompounds.add(c.tire);
            c.tireLife = 100;
            c.punctured = false;
            c.warnedTire = false;
            c.pitCount++;
            c.pitState = "PIT_OUT";
            c.pitTimer = 0;
            logEvent("PIT_STOP", c.code, { oldTire, oldLife, newTire: c.tire, stopDurationSec: Number(c.pitStopDuration.toFixed(2)), botched: !!c.pitBotched });
            if (c.isPlayer && !c.pitBotched) {
              addRadio("🔧 BOX " + c.code, `Parada completada en ${c.pitStopDuration.toFixed(2)}s → neumáticos ${TIRES[c.tire].name}.`, "pit");
            }
          }
        } else if (c.pitState === "PIT_OUT") {
          c.pitTimer += simDt;
          if (c.pitTimer >= cir.pitTransitSec * 0.55) {
            c.pitState = "TRACK";
            c.pitQueued = false;
            c.wasPitOutLap = true;
            const curLapInt = Math.floor(c.progress + 0.15);
            c.progress = curLapInt + cir.pitExitFrac;
            c.lap = Math.min(cir.totalLaps, curLapInt + 1);
            c.lapStartTime = state.raceTime;
            const totalElapsed = state.raceTime - (c.pitEnterTime || state.raceTime);
            const leaderNow = getLeaderProgress();
            const gapAfter = Number(((leaderNow - c.progress) * cir.baseLapSec).toFixed(2));
            const netLoss = Number((gapAfter - (c.pitEnterGap || 0)).toFixed(2));
            _frameSorted = null;
            const posAfterPit = getSortedCars().indexOf(c) + 1;
            logEvent("PIT_EXIT", c.code, {
              totalPitElapsedSec: Number(totalElapsed.toFixed(2)),
              gapBeforeSec: c.pitEnterGap || 0,
              gapAfterSec: gapAfter,
              netTimeLostSec: netLoss,
              posBefore: c.pitEnterPos,
              posAfter: posAfterPit,
            });
            fmLog("lapTime", { driver: c.code, lap: curLapInt, timeSec: null, viaPit: true, tire: c.tire, tireLife: Math.round(c.tireLife), pos: posAfterPit });
            if (curLapInt >= cir.totalLaps) {
              c.progress = cir.totalLaps;
              c.finished = true;
              c.finishTime = state.raceTime;
              const finishPos = state.cars.filter((x) => x.finished).length;
              logEvent("CAR_FINISHED", c.code, { pos: finishPos, finishTimeSec: Number(c.finishTime.toFixed(3)) });
              if (finishPos === 1) {
                addRadio("🏁 VICTORIA", `¡${c.name} (${c.teamName}) gana el ${cir.gpName}!`, "fl");
              }
            }
          }
        }
        continue;
      }

      // Team-differentiated AI strategy (NEVER overrides Host or Remote 2P Guest!)
      if (!c.isPlayer && !c.isRemoteHuman) {
        const isWetTrack = state.weather >= WET_LIGHT;
        const isHeavyWet = state.weather >= WET_HEAVY;
        const lapsRem = cir.totalLaps - c.lap;

        // Evaluate pit call once per lap (only once past lap 1 start, after 55% of lap)
        const weatherMismatch = (isWetTrack && c.tire !== "I" && c.tire !== "W") || (!isWetTrack && (c.tire === "I" || c.tire === "W"));
        const canEvalLap = c.progress > 0.55 && (weatherMismatch || c.lap >= 3);
        const allowLastLapPit = weatherMismatch || c.punctured;
        if (!c.pitQueued && canEvalLap && (lapsRem >= 2 || (lapsRem >= 1 && allowLastLapPit)) && c.lap > c.lastAiDecisionLap && (((c.progress % 1) + 1) % 1) > 0.55) {
          c.lastAiDecisionLap = c.lap;
          const pitCostSec = state.safetyCar ? cir.pitNetLossEst * 0.54 : state.vsc ? cir.pitNetLossEst * 0.64 : cir.pitNetLossEst;

          let idealTire = isWetTrack ? (isHeavyWet ? "W" : "I") : (lapsRem <= Math.ceil(cir.totalLaps * 0.35) && c.tire !== "S" ? "S" : (c.tire !== "M" ? "M" : "H"));
          const curT = TIRES[c.tire];
          const newT = TIRES[idealTire];
          const wBlend = state.weather >= WET_LIGHT ? Math.min(1, (state.weather - 0.2) / 0.45) : 0;
          // Evaluate gain over realistic stint horizon including projected tire degradation
          const horizonLaps = weatherMismatch ? lapsRem : Math.min(lapsRem, 7);
          const avgCurWearLoss = Math.min(35, curT.wearBase * cir.wearFactor * horizonLaps * 0.5);
          const avgNewWearLoss = Math.min(35, newT.wearBase * cir.wearFactor * horizonLaps * 0.5);
          const projCurLife = Math.max(5, c.tireLife - avgCurWearLoss);
          const projNewLife = Math.max(5, 100 - avgNewWearLoss);
          const curWearPen = projCurLife < 25 ? ((25 - projCurLife) / 25) * 0.085 : ((100 - projCurLife) / 100) * 0.022;
          const newWearPen = projNewLife < 25 ? ((25 - projNewLife) / 25) * 0.085 : ((100 - projNewLife) / 100) * 0.022;
          const curGripNow = (curT.grip * (1 - wBlend) + curT.wetGrip * wBlend) - curWearPen;
          const newGripNow = (newT.grip * (1 - wBlend) + newT.wetGrip * wBlend) - newWearPen;
          const estGainTotalSec = (newGripNow - curGripNow) * cir.baseLapSec * horizonLaps;

          const iqNoiseRange = ((100 - c.strategyIQ) / 100) * 22;
          const perceivedGain = estGainTotalSec + (Math.random() - 0.5) * 2 * iqNoiseRange;

          const isTwoStopDry = !!(gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.twoStopsDry && !isWetTrack);
          const targetLap1 = Math.max(3, Math.round(cir.totalLaps * 0.35));
          const targetLap2 = Math.max(targetLap1 + 2, Math.round(cir.totalLaps * 0.70));
          const twoStopDue = isTwoStopDry && ((c.pitCount === 0 && c.lap >= targetLap1) || (c.pitCount === 1 && c.lap >= targetLap2 && lapsRem >= 2));
          const mustPit = (c.pitCount === 0 && c.lap >= c.aiPitLap) || c.tireLife < 22 || twoStopDue;
          const scOpportunity = (state.safetyCar || state.vsc) && (c.pitCount === 0 || (isTwoStopDry && c.pitCount < 2)) && c.lap >= 3;

          let shouldPit = false;
          let callReason = "optimal";

          if (perceivedGain > pitCostSec + 1.5) {
            shouldPit = true;
            callReason = estGainTotalSec > pitCostSec ? "optimal" : "blunder_early_pit";
          } else if (mustPit && lapsRem >= 2) {
            shouldPit = true;
            callReason = "scheduled_stop";
          } else if (scOpportunity) {
            shouldPit = true;
            callReason = "safety_car_stop";
          } else if (Math.random() < c.riskAppetite * 0.14 && c.lap >= 4 && lapsRem >= 2 && c.pitCount < 2) {
            shouldPit = true;
            callReason = "team_gamble";
            // Fair forecast check (no peeking at hidden wp.actual / wp.willRain)
            const nextLapForecast = (wp.forecast && wp.forecast[Math.min(cir.totalLaps, c.lap + 1)]) || 0;
            if (!isWetTrack && nextLapForecast >= WET_LIGHT) idealTire = "I";
          }

          if (shouldPit && !c.punctured && !(mustPit && lapsRem <= 2) && Math.random() < ((100 - c.strategyIQ) / 100) * 0.22) {
            shouldPit = false;
            logEvent("AI_STRATEGY_CALL", c.code, { team: c.teamName, decision: "STAY_OUT_BLUNDER", lapsRem, tire: c.tire, tireLife: Math.round(c.tireLife), estGainSec: Number(estGainTotalSec.toFixed(1)), pitCostSec: Number(pitCostSec.toFixed(1)) });
          } else if (shouldPit) {
            c.pitQueued = true;
            c.nextTire = idealTire;
            logEvent("AI_STRATEGY_CALL", c.code, { team: c.teamName, decision: "BOX", reason: callReason, lapsRem, oldTire: c.tire, newTire: idealTire, estGainSec: Number(estGainTotalSec.toFixed(1)), pitCostSec: Number(pitCostSec.toFixed(1)) });
          }
        }
        c.paceMode = c.tireLife < 32 ? "save" : (gapSec < 1.2 && c.ers > 30 ? "push" : "normal");
        c.ersMode = (gapSec < 1.0 && c.ers > 20) ? "attack" : (c.ers < 30 ? "harvest" : "neutral");
      }

      // Physics, Driver Traits & Track Evolution
      const tInfo = TIRES[c.tire];
      let grip = tInfo.grip;
      const isRainMaster = c.traits && c.traits.includes("rainMaster");
      const isTireWhisperer = c.traits && c.traits.includes("tireWhisperer");
      const isAggressive = c.traits && c.traits.includes("aggressive");

      if (state.weather >= 0.25) {
        const wBlend = Math.min(1, (state.weather - 0.2) / 0.45);
        grip = grip * (1 - wBlend) + tInfo.wetGrip * wBlend;
        if (isRainMaster) grip += 0.018 * wBlend; // Rain Master shines in the wet!
      }
      // Track evolution grip bonus (green 0.980 -> fully rubbered 1.016)
      const trackEvoMult = 0.980 + (state.trackRubber / 100) * 0.036;
      grip *= trackEvoMult;

      if (c.tireLife < 25) grip -= ((25 - c.tireLife) / 25) * 0.085;
      else grip -= ((100 - c.tireLife) / 100) * 0.022;

      const paceMult = c.paceMode === "push" ? (isAggressive ? 1.026 : 1.018) : c.paceMode === "save" ? 0.984 : 1.0;
      const traitWearMult = (isTireWhisperer ? 0.84 : 1.0) * (isAggressive ? 1.14 : 1.0);
      // Wet tires overheat & shred fast on dry asphalt; SC/VSC significantly reduces tire wear
      const dryWetWearMult = state.weather < 0.20 ? (c.tire === "W" ? 2.8 : c.tire === "I" ? 2.1 : 1.0) : 1.0;
      const scWearMult = (state.safetyCar || state.vsc) ? 0.35 : 1.0;
      const wearMult = (c.paceMode === "push" ? 1.38 : c.paceMode === "save" ? 0.72 : 1.0) * traitWearMult * dryWetWearMult * scWearMult;

      let ersMult = 1.0;
      if (state.safetyCar || state.vsc) {
        c.ers = Math.min(100, c.ers + simDt * 0.35);
      } else if (c.ersMode === "attack" && c.ers > 2) {
        ersMult = 1.016;
        c.ers = Math.max(0, c.ers - simDt * 1.45);
      } else if (c.ersMode === "harvest") {
        ersMult = 0.992;
        c.ers = Math.min(100, c.ers + simDt * 1.1);
      } else {
        c.ers = Math.min(100, c.ers + simDt * 0.18);
      }

      const lapFrac = ((c.progress % 1) + 1) % 1;
      const noDrsRule = !!(gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.noDRS);
      const drsAllowed = !noDrsRule && !state.safetyCar && !state.vsc && state.weather < 0.3 && c.lap >= 2;
      c.drsActive = drsAllowed && inDRSZone(lapFrac) && ahead && ahead.pitState === "TRACK" && gapSec > 0 && gapSec < 1.05;
      const drsMult = c.drsActive ? (1 + 0.03 * cir.overtakeEase) : 1.0;

      const effPace = c.paceStat + (gameMode === "binotto" && c.teamId === selectedTeamId ? ((c.morale - 70) / 30) * 2.0 : 0);
      const skillFactor = 0.96 + ((c.carPerf * 0.65 + effPace * 0.35) - 80) * 0.0024;
      const cornerFactor = cornerSpeedFactor(lapFrac);
      // Under VSC everyone holds 65% delta (gaps stay frozen).
      // Under Full SC: P1 slows to 55% behind SC, trailing cars catch up at up to 88% until bunched (~0.65s apart)!
      let scFactor = 1.0;
      if (state.vsc) {
        scFactor = 0.65;
      } else if (state.safetyCar) {
        if (rank === 0) {
          scFactor = 0.55;
        } else if (ahead && ahead.pitState === "TRACK") {
          if (gapSec > 1.2) scFactor = 0.88;      // catching up to the Safety Car train!
          else if (gapSec > 0.65) scFactor = 0.64; // easing into queue
          else scFactor = 0.54;                    // bunched behind car ahead (no overtaking!)
        } else {
          scFactor = 0.72;
        }
      }

      // Puncture risk if tireLife < 10%
      if (!c.punctured && c.tireLife < 10 && Math.random() < simDt * 0.018 * (10 - c.tireLife) / 10) {
        c.punctured = true;
        logEvent("PUNCTURE", c.code, { team: c.teamName, tire: c.tire, tireLife: Math.round(c.tireLife) });
        if (c.isPlayer) {
          addRadio("💥 " + c.code, `"¡PINCHAZO! ¡Se reventó la goma ${TIRES[c.tire].name}! ¡Necesito boxes YA!"`, "warn");
        } else {
          c.pitQueued = true;
          c.nextTire = state.weather >= WET_LIGHT ? "I" : "S";
          addRadio("💥 INCIDENTE", `${c.name} (${c.teamName}) sufre un pinchazo y vuelve lento a boxes.`, "warn");
        }
      }

      // 1. REAL INCREMENTAL CRASH RISK (depends on driver experience, circuit SC danger, weather, tire wear & push)
      if (!state.safetyCar && !state.vsc && c.lap >= 1 && c.progress > 0.08 && c.lap < cir.totalLaps) {
        const expRisk = Math.pow((106 - c.experience) / 55, 1.5); // rookies (~1.0) vs veterans like ALO/HAM/VER (~0.06..0.12)
        const onSlicksInRain = state.weather >= WET_LIGHT && c.tire !== "I" && c.tire !== "W";
        const weatherRisk = onSlicksInRain ? 3.8 : (state.weather >= WET_LIGHT ? 1.85 : 1.0);
        const wearRisk = c.tireLife < 25 ? (1 + ((25 - c.tireLife) / 25) * 1.4) : 1.0;
        const pushRisk = c.paceMode === "push" ? 1.45 : (c.paceMode === "save" ? 0.65 : 1.0);
        const traitRisk = isAggressive ? 1.25 : 1.0;
        // Calibrated so Interlagos (86%) / Monaco (70%) see ~1-2 real crashes per race, Monza (31%) rare
        const crashRatePerSec = 0.000048 * cir.scChance * expRisk * weatherRisk * wearRisk * pushRisk * traitRisk;
        if (Math.random() < simDt * crashRatePerSec) {
          c.dnf = true;
          c.dnfReason = onSlicksInRain ? "Aquaplaning / Muro" : "Choque";
          state._ckptDirty = true;
          c.targetLateral = 17;
          logEvent("DNF_CRASH", c.code, {
            team: c.teamName,
            experience: c.experience,
            weather: Number(state.weather.toFixed(2)),
            tire: c.tire,
            tireLife: Math.round(c.tireLife),
            reason: c.dnfReason,
          });
          addRadio("CHOQUE " + c.code, `¡${c.name} (${c.teamName}) se fue contra el muro (${c.dnfReason})!`, "warn");
          deployNeutralization(c, true);
          if (state.redFlag) return;
          continue;
        }
      }

      // 2. REAL MECHANICAL FAILURE (DNF) — depends on team reliability
      const mechProb = ((104 - (c.reliability ?? c.carPerf)) / 100) * 0.000085;
      if (c.lap >= 2 && c.lap < cir.totalLaps && Math.random() < simDt * mechProb) {
        c.dnf = true;
        c.dnfReason = Math.random() < 0.65 ? "Motor" : "Hidráulico";
        state._ckptDirty = true;
        c.targetLateral = 16;
        logEvent("DNF_MECHANICAL", c.code, { team: c.teamName, reason: c.dnfReason, lap: c.lap });
        addRadio("ABANDONO " + c.code, `¡${c.name} (${c.teamName}) abandona por fallo de ${c.dnfReason}!`, "warn");
        deployNeutralization(c, false);
        if (state.redFlag) return;
        continue;
      }

      // 3. AI T-34 85mm cannon usage (Binotto T-34 mode)
      if (gameMode === "binotto" && binotto && binotto.t34Enabled && !c.isPlayer && !c.isRemoteHuman && (c.aiT34Ammo || 0) > 0 && !state.safetyCar && !state.vsc && c.lap >= 3 && c.lap < cir.totalLaps && c.pitState === "TRACK") {
        if (ahead && !ahead.dnf && !ahead.finished && ahead.pitState === "TRACK" && ahead.teamId !== c.teamId && gapSec > 0 && gapSec < 0.65 && Math.random() < simDt * 0.04) {
          fireT34Cannon(c, ahead);
          if (state.redFlag) return;
        }
      }

      // Player planned pit window reminder (advisory only — player decides!)
      if ((c.isPlayer || c.isRemoteHuman) && c.plan) {
        const nextStop = c.plan.stops[c.pitCount];
        if (nextStop && c.lap === nextStop.lap && !c.alertedStops.has(c.pitCount)) {
          c.alertedStops.add(c.pitCount);
          logEvent("PIT_WINDOW_ALERT", c.code, { plannedLap: nextStop.lap, plannedTire: nextStop.tire });
          const alertTag = "📋 ESTRATEGIA " + c.code;
          const alertText = `Ventana de parada planificada (V${nextStop.lap} → ${TIRES[nextStop.tire].name}). Tú decides si entras.`;
          if (c.isPlayer) {
            addRadio(alertTag, alertText, "pit");
          } else if (window.FMNet2P && FMNet2P.getState().connected) {
            // Remote guest's car: the alert goes only to that guest, not to the host radio
            FMNet2P.send({ type: "RADIO_SYNC", tag: alertTag, text: alertText, msgType: "pit" });
          }
        }
      }

      // Team order timers & high-ego radio complaints when stuck behind teammate
      if (c.orderCooldown > 0) c.orderCooldown = Math.max(0, c.orderCooldown - simDt);
      if (c.complainCooldown > 0) c.complainCooldown = Math.max(0, c.complainCooldown - simDt);
      if (c.lettingPassTimer > 0) {
        c.lettingPassTimer = Math.max(0, c.lettingPassTimer - simDt);
        const mate = state.cars.find((x) => x.teamId === c.teamId && x !== c);
        if (mate && mate.progress > c.progress + 0.003) c.lettingPassTimer = 0;
      }
      if ((c.isPlayer || c.isRemoteHuman) && c.ego >= 75 && c.complainCooldown <= 0 && ahead && ahead.teamId === c.teamId && ahead.pitState === "TRACK" && gapSec > 0 && gapSec < 1.25 && (c.tireLife > ahead.tireLife + 8 || c.paceStat > ahead.paceStat + 3)) {
        c.complainCooldown = 55;
        const gripe = c.code === "VER"
          ? `"¡Estoy perdiendo muchísimo tiempo detrás de ${ahead.code}! ¡Dile que se quite!"`
          : `"Soy más rápido que ${ahead.code}, me está frenando. ¿Lo dejamos pasar?"`;
        addRadio("RADIO " + c.code, gripe, "warn");
      }

      const punctureMult = c.punctured ? 0.56 : 1.0;
      const yieldMult = c.lettingPassTimer > 0 ? 0.84 : 1.0;
      let lapSpeed = (1 / cir.baseLapSec) * skillFactor * grip * paceMult * ersMult * drsMult * scFactor * punctureMult * yieldMult;

      if (c.lettingPassTimer > 0) {
        c.targetLateral = 9.5;
      } else if ((state.safetyCar || state.vsc) && ahead && ahead.pitState === "TRACK" && gapLaps > 0 && gapLaps < 0.014) {
        // Strict no-overtaking under SC/VSC: match the actual speed of the car ahead (even if ahead is on slicks in rain!)
        c.targetLateral = 0;
        const aheadSpeed = ahead._lastLapSpeed || ((1 / cir.baseLapSec) * 0.50);
        lapSpeed = Math.min(lapSpeed, aheadSpeed * 0.985);
      } else if (c.holdPosition && ahead && ahead.teamId === c.teamId && ahead.pitState === "TRACK" && gapLaps > 0 && gapLaps < 0.012) {
        // Hold Position behind teammate: tuck cleanly behind without fighting/overtaking or wasting tires!
        c.targetLateral = 0;
        c.drsActive = false;
        const aheadLapSpeed = ahead._lastLapSpeed || lapSpeed;
        lapSpeed = Math.min(lapSpeed, aheadLapSpeed * 0.995);
      } else if (ahead && ahead.pitState === "TRACK" && gapLaps > 0 && gapLaps < 0.009) {
        const aggrBonus = isAggressive ? 0.22 : 0;
        if (c.drsActive || paceMult > 1.0 || ahead.lettingPassTimer > 0 || (c.racecraft > ahead.racecraft && Math.random() < (0.35 + aggrBonus) * cir.overtakeEase)) {
          c.targetLateral = ahead.lateral > 0 ? -7 : 7;
        } else {
          lapSpeed *= (0.972 + 0.008 * cir.overtakeEase);
        }
      } else {
        c.targetLateral = 0;
      }
      c.lateral += (c.targetLateral - c.lateral) * Math.min(1, dt * 4);

      c._lastLapSpeed = lapSpeed;
      const prevProg = c.progress;
      const deltaProg = lapSpeed * (cornerFactor / 0.84) * simDt;
      c.progress += deltaProg;

      // Hard physical no-pass barrier under SC/VSC (impossible to overtake car ahead on track)
      if ((state.safetyCar || state.vsc) && ahead && ahead.pitState === "TRACK" && !ahead.dnf && !ahead.finished) {
        const maxProg = ahead.progress - 0.0045;
        if (c.progress > maxProg) c.progress = Math.max(prevProg, maxProg);
      }

      const mgmtFactor = 1.12 - (c.tireMgmt / 100) * 0.22;
      c.tireLife = Math.max(0, c.tireLife - deltaProg * tInfo.wearBase * cir.wearFactor * wearMult * mgmtFactor);

      if (c.isPlayer && !c.warnedTire && c.tireLife < 24 && c.lap < cir.totalLaps) {
        c.warnedTire = true;
        addRadio("📻 " + c.code, `"¡Mis gomas ${TIRES[c.tire].name} están muertas (${Math.round(c.tireLife)}%)! Necesito boxes."`, "warn");
      }

      const prevFrac = ((prevProg % 1) + 1) % 1;
      const newFrac = ((c.progress % 1) + 1) % 1;
      if (c.pitQueued && c.progress > 0.5 && prevFrac < cir.pitEntryFrac && newFrac >= cir.pitEntryFrac) {
        c.pitState = "PIT_IN";
        c.pitTimer = 0;
        c.pitEnterTime = state.raceTime;
        c.pitEnterPos = rank + 1;
        c.pitEnterGap = Number(((getLeaderProgress() - c.progress) * cir.baseLapSec).toFixed(2));
        logEvent("PIT_ENTER", c.code, { posBefore: c.pitEnterPos, gapBeforeSec: c.pitEnterGap, tire: c.tire, tireLife: Math.round(c.tireLife), nextTire: c.nextTire });
        continue;
      }

      if (Math.floor(c.progress) > Math.floor(prevProg) && c.progress >= 1) {
        const completedLap = Math.floor(c.progress);
        const lapTime = state.raceTime - c.lapStartTime;
        c.lapStartTime = state.raceTime;
        const lapValid = !c.wasPitOutLap && completedLap >= 2 && lapTime > cir.baseLapSec * 0.65 && lapTime < cir.baseLapSec * 1.45;
        if (lapValid) {
          c.lastLapTime = lapTime;
          if (lapTime < c.bestLapTime) c.bestLapTime = lapTime;
          if (lapTime < state.fastestLap.time) {
            state.fastestLap = { code: c.code, time: lapTime };
            logEvent("FASTEST_LAP", c.code, { timeSec: Number(lapTime.toFixed(3)), lap: completedLap });
            elFL.textContent = `⚡ VR: ${c.code} ${formatTime(lapTime)}`;
            elFL.classList.remove("hidden");
            addRadio("⚡ VUELTA RÁPIDA", `${c.name} marca ${formatTime(lapTime)}!`, "fl");
          }
        }
        c.wasPitOutLap = false;
        c.lap = Math.min(cir.totalLaps, completedLap + 1);
        fmLog("lapTime", { driver: c.code, lap: completedLap, timeSec: Number(lapTime.toFixed(3)), tire: c.tire, tireLife: Math.round(c.tireLife), pos: rank + 1, valid: lapValid, restart: lapTime < cir.baseLapSec * 0.2 || undefined });

        if (completedLap >= cir.totalLaps) {
          c.finished = true;
          c.finishTime = state.raceTime;
          const finishPos = state.cars.filter((x) => x.finished).length;
          logEvent("CAR_FINISHED", c.code, { pos: finishPos, finishTimeSec: Number(c.finishTime.toFixed(3)) });
          if (finishPos === 1) {
            addRadio("🏁 VICTORIA", `¡${c.name} (${c.teamName}) gana el ${cir.gpName}!`, "fl");
          }
        }
      }
    }

    // Smooth lateral anti-clipping separation (NEVER teleports cars backwards! Only steers side-by-side on the SAME lap)
    _frameSorted = null;
    const SAME_LAP_MIN_LON = 0.0068;
    const SAME_LAP_MIN_LAT = 5.4;
    const onTrackCars = state.cars
      .filter((x) => !x.dnf && !x.finished && x.pitState === "TRACK")
      .sort((a, b) => b.progress - a.progress);
    for (let i = 0; i < onTrackCars.length; i++) {
      const a = onTrackCars[i];
      for (let j = i + 1; j < onTrackCars.length; j++) {
        const b = onTrackCars[j];
        const lonDiff = a.progress - b.progress;
        if (lonDiff > SAME_LAP_MIN_LON) break;
        const isLapping = Math.abs(Math.floor(a.progress) - Math.floor(b.progress)) >= 1 && Math.abs(a.progress - b.progress) >= 0.45;
        if (isLapping) continue;
        const latDiff = Math.abs(a.lateral - b.lateral);
        if (latDiff < SAME_LAP_MIN_LAT && !state.safetyCar && !state.vsc) {
          // Deterministic side choice so two close cars don't oscillate left/right
          const pushSign = Math.abs(b.lateral - a.lateral) > 0.4
            ? (b.lateral >= a.lateral ? 1 : -1)
            : (a.lateral >= 0 ? -1 : 1);
          const desiredLat = Math.max(-8.8, Math.min(8.8, a.lateral + pushSign * SAME_LAP_MIN_LAT));
          b.targetLateral = desiredLat;
          b.lateral += (desiredLat - b.lateral) * Math.min(1, dt * 6.5);
        }
      }
    }

    const finishedCount = state.cars.filter((c) => c.finished).length;
    const activeCount = state.cars.filter((c) => !c.dnf).length;
    // End race as soon as the podium (top 3) crosses the line, simulating the rest smoothly!
    if (finishedCount >= Math.min(3, activeCount)) {
      const remaining = state.cars
        .filter((c) => !c.finished && !c.dnf)
        .sort((a, b) => b.progress - a.progress);
      let prevFinish = Math.max(state.raceTime, ...state.cars.filter((c) => c.finished).map((c) => c.finishTime));
      remaining.forEach((c) => {
        if ((c.pitState === "PIT_IN" || c.pitState === "PIT_BOX") && c.nextTire) {
          c.usedCompounds.add(c.nextTire);
        }
        const remLaps = Math.max(0.002, cir.totalLaps - c.progress);
        const estSpeed = Math.max(1 / (cir.baseLapSec * 1.35), c._lastLapSpeed || (1 / cir.baseLapSec));
        const pitExtra = c.pitState !== "TRACK" ? cir.pitNetLossEst * 0.45 : 0;
        const projected = state.raceTime + remLaps / estSpeed + pitExtra;
        c.finishTime = Math.max(prevFinish + 0.08, projected);
        prevFinish = c.finishTime;
        c.finished = true;
        c._simFinish = true;
        logEvent("CAR_FINISHED", c.code, { simulated: true, finishTimeSec: Number(c.finishTime.toFixed(3)) });
      });

      // Mandatory 2-compound FIA rule in dry races (+15s penalty if < 2 compounds used)
      if (!state.hadRain) {
        state.cars.forEach((c) => {
          if (!c.dnf && c.usedCompounds && c.usedCompounds.size < 2) {
            c.dryCompoundPenalty = true;
            c.finishTime += 15;
            logEvent("PENALTY_NO_2_COMPOUNDS", c.code, { team: c.teamName, usedCompounds: [...c.usedCompounds], penaltySec: 15 });
          }
        });
      }

      // Active FIA rule: 2 mandatory stops in dry races (+20s penalty)
      if (!state.hadRain && gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.twoStopsDry) {
        state.cars.forEach((c) => {
          if (!c.dnf && c.pitCount < 2) {
            c.twoStopPenalty = true;
            c.finishTime += 20;
            logEvent("PENALTY_TWO_STOPS_DRY", c.code, { team: c.teamName, pitCount: c.pitCount, penaltySec: 20 });
          }
        });
      }

      // Apply in-race FIA time penalties (e.g., T-34 camera detection)
      state.cars.forEach((c) => {
        if (!c.dnf && c.fiaTimePenalty > 0) {
          c.finishTime += c.fiaTimePenalty;
        }
      });

      state.phase = "FINISHED";
      _frameSorted = null;
      let finalSorted = getSortedCars();

      let inspectionSummary = null;
      if (gameMode === "binotto" && binotto && binotto.active) {
        inspectionSummary = runBinottoScrutineering(finalSorted);
        _frameSorted = null;
        finalSorted = getSortedCars();
      }

      recordLapSnapshot(cir.totalLaps + 1);
      logEvent("RACE_FINISH", finalSorted[0].code, { winner: finalSorted[0].name, team: finalSorted[0].teamName, simulatedTail: remaining.length });

      if (champ) {
        applyChampionshipPoints(finalSorted);
        champ.gpDone = true; // reloading must not run this GP again
        if (gameMode === "binotto" && binotto && binotto.active) {
          lastBinottoPostRace = runBinottoEconomyAndRD(finalSorted, inspectionSummary);
          saveBinottoState();
        } else {
          if (champ.roundIdx >= CIRCUITS.length - 1) clearChampionshipState();
          else saveChampionshipState();
        }
      }

      if (window.FMAudio) {
        FMAudio.stopDrone();
        FMAudio.playVictory();
      }
      updateTimingUI();
      updateBinottoTopbarHUD();
      sendRaceFinishSync(finalSorted);
      showResultsModal(finalSorted);
    }
  }

  function runBinottoScrutineering(sorted) {
    const catalog = typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : [];
    const result = { playerCaught: false, text: "🛡️ Inspección FIA: Limpia", kind: "clean", aiDsq: [] };

    if (binotto.greyParts && binotto.greyParts.length > 0) {
      const combinedRisk = 1 - binotto.greyParts.reduce((p, id) => {
        const gp = catalog.find((x) => x.id === id);
        return p * (1 - (gp ? gp.fiaRisk : 0.2));
      }, 1);

      if (Math.random() < combinedRisk) {
        result.playerCaught = true;
        const roll = Math.random();
        if (roll < 0.40) {
          binotto.budgetM = Math.max(0, +(binotto.budgetM - 2.2).toFixed(2));
          result.kind = "fine";
          result.text = "🚨 FIA: Multa de -$2.2M por anomalía técnica";
        } else if (roll < 0.75) {
          const removedId = binotto.greyParts.pop();
          const gp = catalog.find((x) => x.id === removedId);
          binotto.budgetM = Math.max(0, +(binotto.budgetM - 1.0).toFixed(2));
          result.kind = "confiscate";
          result.text = `🚨 FIA: Pieza confiscada (${gp ? gp.name : removedId}) + multa -$1.0M`;
        } else {
          const hasFuel2019 = binotto.greyParts.includes("fuel_2019");
          const pActive = sorted.filter((c) => c.teamId === selectedTeamId && !c.dnf);
          const toDsq = hasFuel2019 ? pActive : (pActive[0] ? [pActive[0]] : []);
          toDsq.forEach((c) => {
            c.dnf = true;
            c.dsq = true;
            c.dnfReason = "DSQ FIA (Pieza Ilegal)";
          });
          if (hasFuel2019) {
            binotto.greyParts = binotto.greyParts.filter((id) => id !== "fuel_2019");
          } else {
            binotto.greyParts.pop();
          }
          result.kind = "dsq";
          result.text = `⛔ ¡DSQ FIA! ${toDsq.map((c) => c.code).join(" & ") || "Equipo"} descalificado(s) + pieza confiscada`;
        }
        logEvent("FIA_INSPECTION", selectedTeamId, { caught: true, kind: result.kind, detail: result.text });
        addRadio("🕵️ FIA", result.text, "warn");
      } else {
        logEvent("FIA_INSPECTION", selectedTeamId, { caught: false, greyParts: [...binotto.greyParts] });
      }
    }

    // AI grey parts scrutiny (25% catch rate)
    Object.entries(binotto.teamsDev || {}).forEach(([teamId, dev]) => {
      if (teamId !== selectedTeamId && !isGuestRivalTeam(teamId) && dev.greyPartId) {
        if (Math.random() < 0.25) {
          state.cars.filter((c) => c.teamId === teamId && !c.dnf).forEach((c) => {
            c.dnf = true;
            c.dsq = true;
            c.dnfReason = "DSQ FIA (Pieza Ilegal)";
          });
          const tObj = TEAMS.find((t) => t.id === teamId);
          result.aiDsq.push(tObj ? tObj.name : teamId);
          dev.greyPartId = null;
          logEvent("FIA_INSPECTION", teamId, { caught: true, kind: "dsq_ai" });
          addRadio("🕵️ FIA", `¡DSQ FIA para ${tObj ? tObj.name : teamId} por pieza ilegal!`, "warn");
        }
      }
    });

    return result;
  }

  function runBinottoEconomyAndRD(finalSorted, inspectionSummary) {
    const activeCal = getActiveCalendarCircuits();
    const isDoubleFinale = !!(binotto.activeRules && binotto.activeRules.doubleFinale && binotto.roundIdx === activeCal.length - 1);
    const mult = isDoubleFinale ? 2 : 1;

    const pEntries = finalSorted.map((c, idx) => ({ c, pos: idx + 1 })).filter((x) => x.c.teamId === selectedTeamId);
    let gpPoints = 0;
    pEntries.forEach(({ c, pos }) => {
      if (c.dnf) return;
      let pts = POINTS_SYSTEM[pos - 1] || 0;
      if (pos <= 10 && state.fastestLap.code === c.code) pts += 1;
      gpPoints += pts * mult;
    });

    const pool = typeof SPONSOR_POOL !== "undefined" ? SPONSOR_POOL : [];
    const sponsorObj = pool.find((s) => s.id === binotto.selectedSponsorId) || pool[0];
    let sponsorMet = false;
    if (sponsorObj) {
      if (sponsorObj.id === "finish_both") sponsorMet = pEntries.length === 2 && pEntries.every((x) => !x.c.dnf);
      else if (sponsorObj.id === "gain_5") sponsorMet = pEntries.filter((x) => !x.c.dnf).reduce((sum, x) => sum + ((x.c.gridPos || x.pos) - x.pos), 0) >= 5;
      else if (sponsorObj.id === "top10_one") sponsorMet = pEntries.some((x) => !x.c.dnf && x.pos <= 10);
      else if (sponsorObj.id === "top8_one") sponsorMet = pEntries.some((x) => !x.c.dnf && x.pos <= 8);
      else if (sponsorObj.id === "double_pts") sponsorMet = pEntries.length === 2 && pEntries.every((x) => !x.c.dnf && x.pos <= 10);
      else if (sponsorObj.id === "podium_one") sponsorMet = pEntries.some((x) => !x.c.dnf && x.pos <= 3);
    }

    const gpPrizeM = +(1.2 + gpPoints * 0.12).toFixed(2);
    const sponsorRewardM = sponsorMet && sponsorObj ? sponsorObj.rewardM : 0;
    binotto.budgetM = +(binotto.budgetM + gpPrizeM + sponsorRewardM).toFixed(2);

    // Post-race morale updates
    pEntries.forEach(({ c, pos }) => {
      const dIdx = c.driverIdx;
      let m = binotto.morale[dIdx] ?? 82;
      if (c.dnf) m -= 5;
      else if (pos <= 3) m += 10;
      else if (pos <= 10) m += 4;
      if ((binotto.carBonus[dIdx] || 0) < (binotto.carBonus[1 - dIdx] || 0)) {
        const isJealous = c.traits && c.traits.includes("jealous");
        m -= isJealous ? 14 : 7;
      }
      binotto.morale[dIdx] = Math.max(5, Math.min(100, Math.round(m)));
    });

    // AI R&D progression (4..6 AI teams upgrade randomly + riskAppetite >= 0.48 grey part gamble)
    const aiTeams = TEAMS.filter((t) => t.id !== selectedTeamId && !isGuestRivalTeam(t.id));
    const shuffledAi = [...aiTeams].sort(() => Math.random() - 0.5);
    const upgradeCount = 4 + Math.floor(Math.random() * 3);
    const upgradedNames = [];
    shuffledAi.slice(0, upgradeCount).forEach((t) => {
      const dev = binotto.teamsDev[t.id];
      if (!dev) return;
      const statRoll = Math.floor(Math.random() * 4);
      if (statRoll === 0) dev.carPerf = Math.min(99, +(dev.carPerf + 1.0).toFixed(1));
      else if (statRoll === 1) dev.reliability = Math.min(98, (dev.reliability || 85) + 2);
      else if (statRoll === 2) dev.pitSkill = Math.min(98, dev.pitSkill + 2);
      else dev.strategyIQ = Math.min(98, dev.strategyIQ + 2);
      upgradedNames.push(t.name);
    });

    const catalog = typeof GREY_PARTS_CATALOG !== "undefined" ? GREY_PARTS_CATALOG : [];
    aiTeams.forEach((t) => {
      const dev = binotto.teamsDev[t.id];
      if (dev && !dev.greyPartId && t.riskAppetite >= 0.48 && catalog.length && Math.random() < 0.16) {
        dev.greyPartId = catalog[Math.floor(Math.random() * catalog.length)].id;
      }
    });
    syncTeamsFromMode();

    return {
      gpPoints,
      gpPrizeM,
      sponsorName: sponsorObj ? `${sponsorObj.icon} ${sponsorObj.name}` : "Patrocinador",
      sponsorMet,
      sponsorRewardM,
      inspection: inspectionSummary || { playerCaught: false, text: "🛡️ Inspección FIA: Limpia", kind: "clean", aiDsq: [] },
      aiUpgradeCount: upgradeCount,
    };
  }

  function applyChampionshipPoints(sorted) {
    const activeCal = getActiveCalendarCircuits();
    const isDoubleFinale = !!(gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.doubleFinale && binotto.roundIdx === activeCal.length - 1);
    const mult = isDoubleFinale ? 2 : 1;
    sorted.forEach((c, i) => {
      if (c.dnf) return;
      let pts = POINTS_SYSTEM[i] || 0;
      if (i < 10 && state.fastestLap.code === c.code) pts += 1; // +1 FL bonus in top 10
      pts *= mult;
      champ.driverPts[c.code] = (champ.driverPts[c.code] || 0) + pts;
      champ.teamPts[c.teamId] = (champ.teamPts[c.teamId] || 0) + pts;
    });
  }

  // ===== TIMING, RESULTS & STANDINGS UI =====
  function ensureTimingRows(count) {
    if (timingRowRefs.length === count && elTiming.childElementCount === count) return;
    elTiming.textContent = "";
    timingRowRefs = [];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const row = document.createElement("div");
      row.className = "t-row";

      const pos = document.createElement("span");
      pos.className = "t-pos";
      pos.textContent = String(i + 1);

      const bar = document.createElement("span");
      bar.className = "t-bar";

      const code = document.createElement("span");
      code.className = "t-code";

      const meta = document.createElement("span");
      meta.className = "t-meta";
      const teamText = document.createTextNode("");
      const drsPill = document.createElement("span");
      drsPill.className = "pill-drs hidden";
      drsPill.textContent = "DRS";
      const flPill = document.createElement("span");
      flPill.className = "pill-fl hidden";
      flPill.textContent = "FL";
      meta.append(teamText, drsPill, flPill);

      const gap = document.createElement("span");
      gap.className = "t-gap";

      const ring = document.createElement("span");
      ring.className = "tire-ring";
      const ringInner = document.createElement("span");
      ringInner.className = "tire-inner";
      ring.appendChild(ringInner);

      row.append(pos, bar, code, meta, gap, ring);
      frag.appendChild(row);
      timingRowRefs.push({ row, pos, bar, code, teamText, drsPill, flPill, gap, ring, ringInner });
    }
    elTiming.appendChild(frag);
  }

  function updateTimingUI() {
    if (!state) return;
    const cir = currentCircuit;
    const sorted = getSortedCars();
    const leader = sorted[0];
    const lapNow = Math.min(cir.totalLaps, Math.max(1, leader.lap));
    elLap.textContent = `${lapNow} / ${cir.totalLaps}`;

    elFlag.className = "stat-pill " + (state.phase === "FINISHED" ? "flag-checkered" : state.redFlag ? "flag-red" : (state.safetyCar || state.vsc) ? "flag-sc" : "flag-green");
    elFlagText.textContent = state.phase === "FINISHED" ? "BANDERA A CUADROS" : state.redFlag ? "BANDERA ROJA" : state.safetyCar ? `SAFETY CAR (${Math.ceil(state.scTimer)}s)` : state.vsc ? `VSC DELTA (${Math.ceil(state.scTimer)}s)` : "PISTA VERDE";

    if (state.weather >= WET_HEAVY) {
      elWeatherIcon.textContent = "⛈️";
      elWeatherText.textContent = `LLUVIA FUERTE · ${cir.tempWet}°C`;
    } else if (state.weather >= WET_LIGHT) {
      elWeatherIcon.textContent = "🌧️";
      elWeatherText.textContent = `LLUVIA LIGERA · ${cir.tempWet + 2}°C`;
    } else {
      elWeatherIcon.textContent = "☀️";
      elWeatherText.textContent = `SECO · ${cir.tempDry}°C`;
    }
    if (elRubberVal) elRubberVal.textContent = `${Math.round(state.trackRubber)}%`;
    elRainRadar.textContent = `Radar ~${state.weatherPlan.accuracyPct}%`;
    const radarKey = `${currentCircuit.id}|${lapNow}|${state.weatherPlan.accuracyPct}|${liveWeatherCanvas.clientWidth}`;
    if (state._lastLiveRadarKey !== radarKey) {
      state._lastLiveRadarKey = radarKey;
      FMPlanner.drawWeatherChart(liveWeatherCanvas, state.weatherPlan, cir.totalLaps, lapNow, true);
    }

    ensureTimingRows(sorted.length);
    for (let idx = 0; idx < sorted.length; idx++) {
      const c = sorted[idx];
      const ref = timingRowRefs[idx];
      let gapStr = "LÍDER";
      let gapCls = "";
      if (c.dnf) {
        gapStr = c.dsq ? "DSQ" : "DNF";
        gapCls = "dnf-badge";
      } else if (c.pitState !== "TRACK") {
        gapStr = c.pitState === "PIT_BOX" ? "BOX" : "PIT";
        gapCls = "pit-badge";
      } else if (idx > 0) {
        const refProg = gapMode === "interval" ? sorted[idx - 1].progress : leader.progress;
        const diffSec = Math.max(0, (refProg - c.progress) * cir.baseLapSec);
        gapStr = diffSec > cir.baseLapSec * 0.92 ? "+1 V" : `+${diffSec.toFixed(1)}s`;
      }
      const isFL = state.fastestLap.code === c.code;
      if (isFL && idx === 0) gapCls = "fl-badge";
      const tColor = TIRES[c.tire].color;
      const deg = Math.round(Math.max(0, Math.min(100, c.tireLife)) * 3.6);
      const ringBg = `conic-gradient(${c.tireLife < 22 ? "#ff3b30" : tColor} ${deg}deg, #222938 0deg)`;

      if (ref._lastCarId !== c.id) {
        ref._lastCarId = c.id;
        ref.row.dataset.carId = c.id;
        ref.row.title = `Clic para enfocar cámara 3D en ${c.name}`;
        ref.bar.style.background = c.color;
        ref.code.textContent = c.code;
        ref.teamText.textContent = c.teamName;
      }
      const rowCls = "t-row" + (c.isPlayer ? " is-player" : "") + (c.dnf ? " is-dnf" : "") + (c.pitState !== "TRACK" ? " is-pit" : "");
      if (ref._lastRowCls !== rowCls) {
        ref._lastRowCls = rowCls;
        ref.row.className = rowCls;
      }
      const posStr = String(idx + 1);
      if (ref.pos.textContent !== posStr) ref.pos.textContent = posStr;
      const drsCls = c.drsActive ? "pill-drs" : "pill-drs hidden";
      if (ref.drsPill.className !== drsCls) ref.drsPill.className = drsCls;
      const flCls = isFL ? "pill-fl" : "pill-fl hidden";
      if (ref.flPill.className !== flCls) ref.flPill.className = flCls;
      const fullGapCls = gapCls ? `t-gap ${gapCls}` : "t-gap";
      if (ref.gap.className !== fullGapCls) ref.gap.className = fullGapCls;
      if (ref.gap.textContent !== gapStr) ref.gap.textContent = gapStr;
      if (ref._lastRingBg !== ringBg) {
        ref._lastRingBg = ringBg;
        ref.ring.style.background = ringBg;
      }
      const ringTitle = `${TIRES[c.tire].name} ${Math.round(c.tireLife)}%`;
      if (ref.ring.title !== ringTitle) ref.ring.title = ringTitle;
      if (ref._lastTire !== c.tire) {
        ref._lastTire = c.tire;
        ref.ringInner.style.color = tColor;
        ref.ringInner.textContent = c.tire;
      }
    }
    updateDriverCards();
  }

  function showResultsModal(sorted) {
    finishLogSession(sorted);
    if (window.FMLobbyUI) FMLobbyUI.resultsNote(null);
    if (mpSession.role === "guest") lobby.resultsEp = state.syncEpoch;
    if (mpSession.role === "host" && lobby.core) lobby.core.raceFinished();
    const cir = currentCircuit;
    const leaderTime = sorted[0].finishTime;
    const activeCal = getActiveCalendarCircuits();
    const isFinalChampRace = champ && champ.roundIdx >= activeCal.length - 1;
    const isBin = gameMode === "binotto" && binotto && binotto.active;
    const isDoubleFinale = !!(isBin && binotto.activeRules && binotto.activeRules.doubleFinale && isFinalChampRace);
    // Guest has no binotto state, so the host's multiplier comes in the sync message
    const mult = mpSession.role === "guest" ? (state._ptsMult || 1) : (isDoubleFinale ? 2 : 1);

    document.getElementById("results-badge").textContent = isFinalChampRace
      ? (isBin ? `🏆 FIN DE TEMPORADA ${binotto.season}` : "🏆 FIN DEL CAMPEONATO MUNDIAL")
      : `🏁 BANDERA A CUADROS · ${cir.flag} ${cir.gpName}${isDoubleFinale ? " (×2 PTS)" : ""}`;
    document.getElementById("results-title").textContent = `Resultados — ${cir.name} (${cir.totalLaps} vueltas)`;

    const pod = document.getElementById("podium");
    // Broadcast elevated podium order: P2 (left), P1 (center elevated), P3 (right)
    const podSlots = [
      { idx: 1, label: "🥈 P2", cls: "" },
      { idx: 0, label: "🥇 P1", cls: "pod-first" },
      { idx: 2, label: "🥉 P3", cls: "" },
    ];
    pod.innerHTML = podSlots.map(({ idx, label, cls }) => {
      const c = sorted[idx];
      if (!c) return "";
      return `
        <div class="pod-card ${cls}" style="border-top:4px solid ${esc(c.color)}">
          <div class="pod-pos">${label}</div>
          <div class="pod-name">${esc(c.name)}</div>
          <div class="pod-team">${esc(c.teamName)}</div>
        </div>
      `;
    }).join("");

    const tbody = document.getElementById("results-tbody");
    tbody.innerHTML = sorted.map((c, i) => {
      let pts = c.dnf ? 0 : (POINTS_SYSTEM[i] || 0);
      const flBonus = !c.dnf && i < 10 && state.fastestLap.code === c.code;
      if (flBonus) pts += 1;
      pts *= mult;
      let penTag = "";
      if (c.dryCompoundPenalty) penTag += ` <span style="color:#ff5b57;font-weight:800">(+15s FIA)</span>`;
      if (c.twoStopPenalty) penTag += ` <span style="color:#ff5b57;font-weight:800">(+20s 2-Stop)</span>`;
      if (c.fiaTimePenalty > 0) penTag += ` <span style="color:#ff5b57;font-weight:800">(+${c.fiaTimePenalty}s FIA)</span>`;
      const statusStr = c.dsq ? `DSQ (${esc(c.dnfReason)})` : `DNF (${esc(c.dnfReason)})`;
      const gap = c.dnf ? statusStr : (i === 0 ? formatTime(c.finishTime) + penTag : `+${(c.finishTime - leaderTime).toFixed(2)}s${penTag}`);
      return `
        <tr class="${c.isPlayer ? "is-player" : ""}">
          <td><strong>${i + 1}</strong></td>
          <td><span style="color:${esc(c.color)}">●</span> ${esc(c.name)} ${state.fastestLap.code === c.code ? "⚡" : ""}</td>
          <td>${esc(c.teamName)}</td>
          <td>${gap}</td>
          <td>${c.pitCount}</td>
          <td><strong>${pts > 0 ? "+" + pts + (flBonus ? "⚡" : "") : "—"}</strong></td>
        </tr>
      `;
    }).join("");

    const postBox = document.getElementById("binotto-postrace-box");
    const btnFactoryEnd = document.getElementById("btn-factory-end");
    if (isBin && lastBinottoPostRace) {
      if (postBox) {
        const pr = lastBinottoPostRace;
        const insp = pr.inspection;
        postBox.classList.remove("hidden");
        postBox.innerHTML = `
          <span class="bpr-pill gain">💰 Premio GP: +$${pr.gpPrizeM.toFixed(2)}M</span>
          <span class="bpr-pill ${pr.sponsorMet ? "gain" : "loss"}">${pr.sponsorMet ? "✅" : "❌"} ${esc(pr.sponsorName)}: ${pr.sponsorMet ? `+$${pr.sponsorRewardM.toFixed(1)}M` : "Fallido"}</span>
          <span class="bpr-pill ${insp.playerCaught ? "loss" : "ok"}">${esc(insp.text)}</span>
          ${insp.aiDsq && insp.aiDsq.length ? `<span class="bpr-pill loss">🕵️ DSQ IA: ${esc(insp.aiDsq.join(", "))}</span>` : ""}
          <span class="bpr-pill">🔬 Desarrollo IA: ${pr.aiUpgradeCount} equipos</span>
          <span class="bpr-pill">🏦 Caja: $${binotto.budgetM.toFixed(1)}M</span>
        `;
      }
      if (btnFactoryEnd) {
        btnFactoryEnd.classList.remove("hidden");
        btnFactoryEnd.onclick = openFactoryModal;
      }
    } else {
      if (postBox) postBox.classList.add("hidden");
      if (btnFactoryEnd) btnFactoryEnd.classList.add("hidden");
    }

    const btnChampEnd = document.getElementById("btn-view-champ-end");
    const btnNext = document.getElementById("btn-next-race");
    const btnLobbyChange = document.getElementById("btn-lobby-change");
    if (mpSession.role === "guest") {
      btnChampEnd.classList.add("hidden");
      if (btnLobbyChange) btnLobbyChange.classList.add("hidden");
      const guestSingle = gameMode === "single";
      btnNext.textContent = guestSingle ? "🔁 Revancha" : "➡️ Siguiente ronda";
      btnNext.onclick = () => {
        if (!lobby.core || !state) return;
        lobby.dismissedEp = state.syncEpoch;
        lobby.core.setAgain(state.syncEpoch);
        resultsModal.classList.add("hidden");
        openSetup(false);
        lobbyOpen();
      };
    } else if (champ) {
      if (btnLobbyChange) btnLobbyChange.classList.add("hidden");
      btnChampEnd.classList.remove("hidden");
      if (!isFinalChampRace) {
        const nextCir = activeCal[champ.roundIdx + 1] || CIRCUITS[0];
        btnNext.textContent = `➡️ Siguiente GP (${champ.roundIdx + 2}/${activeCal.length}): ${nextCir.flag} ${nextCir.name.split(" ")[0]}`;
        btnNext.onclick = () => {
          if (!champ || !champ.gpDone) return; // a double click must not skip a round
          champ.gpDone = false;
          champ.roundIdx++;
          saveChampionshipState();
          resultsModal.classList.add("hidden");
          openSetup(true);
        };
      } else if (isBin) {
        btnNext.textContent = "🏛️ Consejo Mundial FIA (Fin de Temporada)";
        btnNext.onclick = () => {
          resultsModal.classList.add("hidden");
          openFiaVoteModal();
        };
      } else {
        btnNext.textContent = "🏆 Nuevo Campeonato / Menú Principal";
        btnNext.onclick = () => {
          resultsModal.classList.add("hidden");
          openSetup(false);
        };
      }
    } else if (mpSession.role === "host" && lobby.core) {
      btnChampEnd.classList.add("hidden");
      btnNext.textContent = "🔁 Revancha (mismo circuito)";
      btnNext.onclick = () => {
        lobby.target = "strategy";
        resultsModal.classList.add("hidden");
        openSetup(false);
      };
      if (btnLobbyChange) {
        btnLobbyChange.classList.remove("hidden");
        btnLobbyChange.onclick = () => {
          lobby.target = "circuit";
          resultsModal.classList.add("hidden");
          openSetup(false);
        };
      }
    } else {
      btnChampEnd.classList.add("hidden");
      if (btnLobbyChange) btnLobbyChange.classList.add("hidden");
      btnNext.textContent = "🔁 Correr otra vez / Cambiar circuito";
      btnNext.onclick = () => {
        resultsModal.classList.add("hidden");
        openSetup(false);
      };
    }

    // Reset results tab to table first
    document.querySelectorAll(".results-tabs .rtab").forEach((b) => b.classList.toggle("active", b.dataset.rtab === "table"));
    document.getElementById("results-tab-table").classList.remove("hidden");
    document.getElementById("results-tab-chart").classList.add("hidden");
    resultsModal.classList.remove("hidden");
  }

  function showStandingsModal() {
    if (!champ) return;
    const activeCal = getActiveCalendarCircuits();
    const allDrivers = [];
    TEAMS.forEach((t) => t.drivers.forEach((d) => allDrivers.push({ ...d, teamName: t.name, teamId: t.id, color: t.color, pts: champ.driverPts[d.code] || 0 })));
    allDrivers.sort((a, b) => b.pts - a.pts);

    const allTeams = TEAMS.map((t) => ({ ...t, pts: champ.teamPts[t.id] || 0 })).sort((a, b) => b.pts - a.pts);

    const seasonPrefix = gameMode === "binotto" && binotto ? `Temp ${binotto.season} · ` : "";
    const roundStatus = state && state.phase !== "FINISHED"
      ? `${seasonPrefix}Ronda ${champ.roundIdx + 1} de ${activeCal.length} (en curso)`
      : `${seasonPrefix}Tras Ronda ${champ.roundIdx + 1} de ${activeCal.length}`;
    const localTeamId = getLocalTeam().id;
    document.getElementById("standings-title").textContent = `${roundStatus} — Líder: ${allDrivers[0].name} (${allDrivers[0].pts} pts)`;
    document.getElementById("wdc-tbody").innerHTML = allDrivers.map((d, i) => `
      <tr class="${d.teamId === localTeamId ? "is-player" : ""}">
        <td><strong>${i + 1}</strong></td>
        <td><span style="color:${esc(d.color)}">●</span> ${esc(d.name)}</td>
        <td>${esc(d.teamName)}</td>
        <td><strong>${d.pts}</strong></td>
      </tr>
    `).join("");

    document.getElementById("wcc-tbody").innerHTML = allTeams.map((t, i) => `
      <tr class="${t.id === localTeamId ? "is-player" : ""}">
        <td><strong>${i + 1}</strong></td>
        <td><span style="color:${esc(t.color)}">●</span> ${esc(t.name)}</td>
        <td><strong>${t.pts}</strong></td>
      </tr>
    `).join("");

    standingsModal.classList.remove("hidden");
  }

  // ===== 2.5D CACHED TRACK & TOP-DOWN F1 CAR RENDERER =====
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    staticCacheKey = "";
    if (state) state._lastLiveRadarKey = "";
    if (!setupModal.classList.contains("hidden") && wizStep === 3 && pendingForecast) {
      FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, currentCircuit.totalLaps, 0, false);
    }
    if (viewMode === "3d" && window.FMView3D) FMView3D.resize();
  }
  window.addEventListener("resize", resizeCanvas);

  function toScreen(nx, ny, w, h) {
    const pad = 44;
    const availW = w - pad * 2;
    const availH = h - pad * 2;
    const size = Math.min(availW, availH * 1.15);
    const ox = (w - size) / 2;
    const oy = (h - size * 0.88) / 2;
    return [ox + nx * size, oy + ny * size * 0.88];
  }

  function rebuildStaticTrack(w, h, isWet) {
    const dpr = window.devicePixelRatio || 1;
    staticTrackCanvas.width = Math.max(1, Math.floor(w * dpr));
    staticTrackCanvas.height = Math.max(1, Math.floor(h * dpr));
    const sctx = staticTrackCanvas.getContext("2d");
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.clearRect(0, 0, w, h);

    // Subtle telemetry grid
    sctx.strokeStyle = "rgba(255,255,255,0.025)";
    sctx.lineWidth = 1;
    for (let x = 0; x < w; x += 40) { sctx.beginPath(); sctx.moveTo(x, 0); sctx.lineTo(x, h); sctx.stroke(); }
    for (let y = 0; y < h; y += 40) { sctx.beginPath(); sctx.moveTo(0, y); sctx.lineTo(w, y); sctx.stroke(); }

    const tracePath = (offY = 0) => {
      sctx.beginPath();
      trackLUT.raw.forEach(([tx, ty], i) => {
        const [sx, sy] = toScreen(tx, ty, w, h);
        if (i === 0) sctx.moveTo(sx, sy + offY);
        else sctx.lineTo(sx, sy + offY);
      });
      sctx.closePath();
    };

    // 1. 2.5D drop shadow extrusion under track
    tracePath(6);
    sctx.strokeStyle = "rgba(3, 4, 7, 0.85)";
    sctx.lineWidth = 24;
    sctx.lineJoin = "round";
    sctx.stroke();

    // 2. Outer runoff / gravel border
    tracePath(0);
    sctx.strokeStyle = isWet ? "#121c29" : "#181e2a";
    sctx.lineWidth = 22;
    sctx.stroke();

    // 3. Pit lane asphalt + amber guide
    sctx.beginPath();
    currentCircuit.pitPoints.forEach(([px, py], i) => {
      const [sx, sy] = toScreen(px, py, w, h);
      if (i === 0) sctx.moveTo(sx, sy);
      else sctx.lineTo(sx, sy);
    });
    sctx.strokeStyle = "#1c2230";
    sctx.lineWidth = 9;
    sctx.lineCap = "round";
    sctx.lineJoin = "round";
    sctx.stroke();
    sctx.strokeStyle = "rgba(255, 159, 28, 0.7)";
    sctx.lineWidth = 2;
    sctx.setLineDash([5, 5]);
    sctx.stroke();
    sctx.setLineDash([]);

    // 4. Red & white kerbs on slowZones (apexes)
    currentCircuit.slowZones.forEach((z) => {
      const segs = 12;
      for (let i = 0; i < segs; i++) {
        const u0 = z.t - z.width + (2 * z.width * i) / segs;
        const u1 = z.t - z.width + (2 * z.width * (i + 1)) / segs;
        const p0 = sampleTrack(u0), p1 = sampleTrack(u1);
        const [x0, y0] = toScreen(p0.x, p0.y, w, h);
        const [x1, y1] = toScreen(p1.x, p1.y, w, h);
        for (const side of [-1, 1]) {
          sctx.beginPath();
          sctx.moveTo(x0 + p0.nx * 7.5 * side, y0 + p0.ny * 7.5 * side);
          sctx.lineTo(x1 + p1.nx * 7.5 * side, y1 + p1.ny * 7.5 * side);
          sctx.strokeStyle = i % 2 === 0 ? "#e10600" : "#eef2f9";
          sctx.lineWidth = 2.6;
          sctx.stroke();
        }
      }
    });

    // 5. Main asphalt surface
    tracePath(0);
    sctx.strokeStyle = isWet ? "#1c2c40" : "#252c3b";
    sctx.lineWidth = 13.5;
    sctx.stroke();

    // 6. Rubbered dark racing line
    tracePath(0);
    sctx.strokeStyle = isWet ? "rgba(120,190,255,0.18)" : "rgba(10,12,16,0.45)";
    sctx.lineWidth = 4;
    sctx.stroke();

    // 7. DRS Zones with directional chevrons
    currentCircuit.drsZones.forEach(([a, b]) => {
      sctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const pt = sampleTrack(a + (b - a) * (i / 24));
        const [sx, sy] = toScreen(pt.x, pt.y, w, h);
        if (i === 0) sctx.moveTo(sx, sy); else sctx.lineTo(sx, sy);
      }
      sctx.strokeStyle = "rgba(0, 229, 160, 0.78)";
      sctx.lineWidth = 3;
      sctx.stroke();
      // Chevrons along DRS
      for (let k = 1; k <= 4; k++) {
        const pt = sampleTrack(a + (b - a) * (k / 5));
        const [cx, cy] = toScreen(pt.x, pt.y, w, h);
        sctx.save();
        sctx.translate(cx, cy);
        sctx.rotate(pt.angle);
        sctx.strokeStyle = "#00e5a0";
        sctx.lineWidth = 1.6;
        sctx.beginPath();
        sctx.moveTo(-3, -3.5); sctx.lineTo(2, 0); sctx.lineTo(-3, 3.5);
        sctx.stroke();
        sctx.restore();
      }
    });

    // 8. Checkered Start/Finish line
    const sf = sampleTrack(0);
    const [sfx, sfy] = toScreen(sf.x, sf.y, w, h);
    sctx.save();
    sctx.translate(sfx, sfy);
    sctx.rotate(sf.angle);
    for (let r = 0; r < 6; r++) {
      for (let col = 0; col < 2; col++) {
        sctx.fillStyle = (r + col) % 2 === 0 ? "#ffffff" : "#0b0d12";
        sctx.fillRect(-3 + col * 3, -9 + r * 3, 3, 3);
      }
    }
    sctx.restore();

    // 9. Corner labels inside dark translucent pills
    sctx.font = '700 10.5px "Titillium Web", sans-serif';
    sctx.textAlign = "center";
    currentCircuit.labels.forEach((lbl) => {
      const [lx, ly] = toScreen(lbl.x, lbl.y, w, h);
      const tw = sctx.measureText(lbl.name).width + 10;
      sctx.fillStyle = "rgba(9, 12, 18, 0.78)";
      sctx.beginPath();
      sctx.roundRect(lx - tw / 2, ly - 10, tw, 15, 4);
      sctx.fill();
      sctx.strokeStyle = "rgba(255,255,255,0.08)";
      sctx.lineWidth = 1;
      sctx.stroke();
      sctx.fillStyle = "#c9d4e8";
      sctx.fillText(lbl.name, lx, ly + 1);
    });
  }

  function drawF1Car(sx, sy, angle, color, isPlayer, drsActive, isDnf, isWet, secondaryColor) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    const s = isPlayer ? 1.18 : 0.96;
    ctx.scale(s, s);

    // Rain spray wake behind car
    if (isWet && !isDnf) {
      const spray = ctx.createLinearGradient(-22, 0, -6, 0);
      spray.addColorStop(0, "rgba(170, 215, 255, 0)");
      spray.addColorStop(1, "rgba(170, 215, 255, 0.38)");
      ctx.fillStyle = spray;
      ctx.beginPath();
      ctx.moveTo(-6, -3); ctx.lineTo(-22, -6); ctx.lineTo(-22, 6); ctx.lineTo(-6, 3);
      ctx.closePath();
      ctx.fill();
    }

    // Soft 2.5D shadow
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.beginPath();
    ctx.ellipse(0, 2.2, 9.5, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4 wheels
    ctx.fillStyle = "#0a0c10";
    ctx.fillRect(3.2, -4.6, 3.2, 2.0);
    ctx.fillRect(3.2, 2.6, 3.2, 2.0);
    ctx.fillRect(-6.8, -4.8, 3.6, 2.2);
    ctx.fillRect(-6.8, 2.6, 3.6, 2.2);

    // Front wing (secondary livery color if My Team)
    ctx.fillStyle = isDnf ? "#4b5563" : (secondaryColor || color);
    ctx.fillRect(7.4, -4.2, 1.8, 8.4);

    // Tapered F1 chassis + sidepods
    ctx.beginPath();
    ctx.moveTo(8.5, 0);
    ctx.lineTo(3.5, -2.1);
    ctx.lineTo(-2.5, -3.2);
    ctx.lineTo(-7.2, -2.1);
    ctx.lineTo(-7.2, 2.1);
    ctx.lineTo(-2.5, 3.2);
    ctx.lineTo(3.5, 2.1);
    ctx.closePath();
    ctx.fillStyle = isDnf ? "#4b5563" : color;
    ctx.fill();
    if (isPlayer) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Cockpit halo
    ctx.fillStyle = "#0b0e15";
    ctx.beginPath();
    ctx.ellipse(-0.6, 0, 2.2, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rear wing (glows bright green when DRS open; secondary livery color when closed!)
    ctx.fillStyle = drsActive ? "#00e5a0" : (isDnf ? "#ff5b57" : (secondaryColor || "#111622"));
    ctx.fillRect(-8.6, -3.8, 1.8, 7.6);
    if (drsActive) {
      ctx.shadowColor = "#00e5a0";
      ctx.shadowBlur = 8;
      ctx.fillRect(-8.6, -3.8, 1.8, 7.6);
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  function renderTrack() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    const isWet = !!(state && state.weather >= 0.25);
    const cacheKey = `${currentCircuit.id}_${isWet ? 1 : 0}_${Math.round(w)}_${Math.round(h)}`;
    if (cacheKey !== staticCacheKey) {
      staticCacheKey = cacheKey;
      rebuildStaticTrack(w, h, isWet);
    }

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(staticTrackCanvas, 0, 0, w, h);

    // Safety Car / VSC / Red Flag subtle perimeter pulse
    if (state && (state.safetyCar || state.vsc || state.redFlag)) {
      const pulse = 0.22 + 0.18 * Math.sin(performance.now() * 0.006);
      ctx.strokeStyle = state.redFlag ? `rgba(255,59,48,${pulse + 0.25})` : `rgba(255,209,102,${pulse + 0.15})`;
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    }

    if (state) {
      const sorted = getSortedCars();

      // Draw physical Safety Car ahead of P1 when Full SC is active
      if (state.safetyCar && sorted[0] && !sorted[0].dnf) {
        const scPt = sampleTrack(sorted[0].progress + 0.013);
        const [scx, scy] = toScreen(scPt.x, scPt.y, w, h);
        ctx.save();
        ctx.translate(scx, scy);
        ctx.rotate(scPt.angle);
        ctx.fillStyle = "#e5e7eb";
        ctx.fillRect(-7, -3.6, 14, 7.2);
        const flash = Math.floor(performance.now() / 180) % 2 === 0;
        ctx.fillStyle = flash ? "#ff9f1c" : "#ffd166";
        ctx.fillRect(-1.5, -2.5, 3, 5);
        ctx.restore();
        ctx.font = '900 9.5px "Barlow Condensed", sans-serif';
        ctx.textAlign = "center";
        ctx.fillStyle = "#ffd166";
        ctx.fillText("SC", scx, scy - 10);
      }
      const drawOrder = [...sorted].sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));

      // Visual-only Blue Flag detection relative to player's team (NO slowdown applied)
      const blueFlagIds = new Set();
      const playerCars = sorted.filter((x) => x.isPlayer && !x.dnf && x.pitState === "TRACK");
      for (const pc of playerCars) {
        const pcFrac = ((pc.progress % 1) + 1) % 1;
        for (const other of sorted) {
          if (other === pc || other.dnf || other.pitState !== "TRACK") continue;
          const lapDiff = Math.floor(pc.progress) - Math.floor(other.progress);
          const oFrac = ((other.progress % 1) + 1) % 1;
          let d = Math.abs(pcFrac - oFrac);
          if (d > 0.5) d = 1 - d;
          if (d < 0.045) {
            if (lapDiff >= 1) blueFlagIds.add(other.id);
            else if (lapDiff <= -1) blueFlagIds.add(other.id);
          }
        }
      }

      drawOrder.forEach((c) => {
        let sx, sy, ang = 0;
        if (c.pitState !== "TRACK") {
          let pitFrac = 0.5;
          if (c.pitState === "PIT_IN") pitFrac = Math.min(0.45, (c.pitTimer / (currentCircuit.pitTransitSec * 0.45)) * 0.45);
          else if (c.pitState === "PIT_BOX") pitFrac = 0.48;
          else pitFrac = 0.52 + Math.min(0.48, (c.pitTimer / (currentCircuit.pitTransitSec * 0.55)) * 0.48);
          const pp = samplePitLane(pitFrac);
          const ppNext = samplePitLane(Math.min(1, pitFrac + 0.02));
          const [x0, y0] = toScreen(pp.x, pp.y, w, h);
          const [x1, y1] = toScreen(ppNext.x, ppNext.y, w, h);
          sx = x0; sy = y0;
          ang = Math.atan2(y1 - y0, x1 - x0);
        } else {
          const pt = sampleTrack(c.progress);
          const [bx, by] = toScreen(pt.x, pt.y, w, h);
          sx = bx + pt.nx * c.lateral;
          sy = by + pt.ny * c.lateral;
          ang = pt.angle;
        }

        drawF1Car(sx, sy, ang, c.color, c.isPlayer, c.drsActive, c.dnf, isWet, c.secondaryColor);

        // Blue flag icon above lapped car (or leader lapping player's car)
        if (blueFlagIds.has(c.id)) {
          ctx.save();
          ctx.fillStyle = "#0a84ff";
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.roundRect(sx - 8, sy - 25, 16, 11, 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = "#7dd3fc";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(sx - 6, sy - 16);
          ctx.lineTo(sx + 6, sy - 23);
          ctx.stroke();
          ctx.restore();
        }

        // Broadcast tag for player cars & race leader
        if (c.isPlayer || sorted[0] === c) {
          ctx.font = '800 10.5px "Barlow Condensed", sans-serif';
          ctx.textAlign = "center";
          const tagW = 34;
          ctx.fillStyle = c.isPlayer ? c.color : "rgba(12,15,22,0.88)";
          ctx.beginPath();
          ctx.roundRect(sx - tagW / 2, sy - 23, tagW, 14, 3);
          ctx.fill();
          ctx.strokeStyle = "rgba(255,255,255,0.45)";
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.fillStyle = c.isPlayer && (c.color === "#27F4D2" || c.color === "#E6B800" || c.color === "#FF87BC") ? "#0b0d12" : "#ffffff";
          ctx.fillText(c.code, sx, sy - 12.5);
        }
      });

      // 2.5D expanding T-34 explosion fireballs
      if (state.explosions2D && state.explosions2D.length) {
        const nowMs = performance.now();
        state.explosions2D = state.explosions2D.filter((ex) => nowMs - ex.bornAt < ex.durationMs);
        state.explosions2D.forEach((ex) => {
          const t = Math.min(1, (nowMs - ex.bornAt) / ex.durationMs);
          const pt = sampleTrack(ex.progress);
          const [bx, by] = toScreen(pt.x, pt.y, w, h);
          const exX = bx + pt.nx * ex.lateral;
          const exY = by + pt.ny * ex.lateral;
          const r = 6 + t * 34;
          const alpha = Math.max(0, 1 - t);
          ctx.save();
          const grad = ctx.createRadialGradient(exX, exY, 1, exX, exY, r);
          grad.addColorStop(0, `rgba(255, 250, 210, ${alpha})`);
          grad.addColorStop(0.35, `rgba(255, 130, 20, ${alpha * 0.9})`);
          grad.addColorStop(0.75, `rgba(225, 20, 0, ${alpha * 0.55})`);
          grad.addColorStop(1, "rgba(40, 40, 40, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(exX, exY, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(255, 215, 100, ${alpha * 0.7})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(exX, exY, r * 0.8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        });
      }

      // 2-layer parallax rain overlay
      if (state.weather >= 0.22) {
        ctx.lineCap = "round";
        rainDrops.forEach((r, idx) => {
          const fg = idx % 3 === 0;
          r.y = (r.y + r.spd * (fg ? 0.036 : 0.020)) % 1;
          r.x = (r.x + (fg ? 0.006 : 0.003)) % 1;
          ctx.strokeStyle = `rgba(145, 205, 255, ${Math.min(fg ? 0.55 : 0.28, state.weather * (fg ? 0.65 : 0.35))})`;
          ctx.lineWidth = fg ? 1.5 : 0.9;
          ctx.beginPath();
          ctx.moveTo(r.x * w, r.y * h);
          ctx.lineTo(r.x * w + (fg ? 5 : 3), r.y * h + (fg ? r.len * 1.25 : r.len * 0.75));
          ctx.stroke();
        });
      }
    }
  }

  // ===== MY TEAM MODAL (#myteam-modal) =====
  const myTeamModal = document.getElementById("myteam-modal");
  const myTeamTitle = document.getElementById("myteam-title");
  const mtNameInput = document.getElementById("mt-name");
  const mtColor1Input = document.getElementById("mt-color1");
  const mtColor2Input = document.getElementById("mt-color2");
  const mtPreviewBox = document.getElementById("mt-preview-box");
  const mtEnginesEl = document.getElementById("mt-engines");
  const mtDriversEl = document.getElementById("mt-drivers");
  const mtSummaryBar = document.getElementById("mt-summary-bar");
  const btnMyTeamDisable = document.getElementById("btn-myteam-disable");
  const btnMyTeamCancel = document.getElementById("btn-myteam-cancel");
  const btnMyTeamSave = document.getElementById("btn-myteam-save");
  const btnOpenMyTeam = document.getElementById("btn-open-myteam");
  let mtDraft = null;

  function renderMyTeamPreview() {
    if (!mtDraft || !mtPreviewBox) return;
    const c1 = esc(mtDraft.color || "#00e5a0");
    const c2 = esc(mtDraft.secondaryColor || "#ffd166");
    const teamLabel = esc((mtDraft.name || "MY TEAM GP").toUpperCase());
    mtPreviewBox.innerHTML = `
      <svg viewBox="0 0 260 110" style="width:100%;max-width:260px;height:100px;display:block;margin:0 auto">
        <defs>
          <linearGradient id="mtBodyGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="${c1}" />
            <stop offset="100%" stop-color="${c1}" stop-opacity="0.88" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="260" height="110" rx="10" fill="rgba(10,14,22,0.75)" stroke="rgba(255,255,255,0.08)" />
        <!-- Front Wing -->
        <rect x="206" y="27" width="14" height="56" rx="3" fill="${c2}" />
        <!-- Rear Wing -->
        <rect x="36" y="30" width="13" height="50" rx="2" fill="${c2}" />
        <!-- Tires -->
        <rect x="172" y="20" width="24" height="13" rx="3" fill="#11151d" stroke="#2d3648" />
        <rect x="172" y="77" width="24" height="13" rx="3" fill="#11151d" stroke="#2d3648" />
        <rect x="52" y="19" width="28" height="15" rx="3" fill="#11151d" stroke="#2d3648" />
        <rect x="52" y="76" width="28" height="15" rx="3" fill="#11151d" stroke="#2d3648" />
        <!-- Chassis & Sidepods -->
        <path d="M214 55 L176 44 L132 33 L64 41 L54 55 L64 69 L132 77 L176 66 Z" fill="url(#mtBodyGrad)" stroke="rgba(255,255,255,0.35)" stroke-width="1.2" />
        <!-- Secondary Nose Stripe -->
        <path d="M206 55 L164 50 L164 60 Z" fill="${c2}" opacity="0.9" />
        <!-- Cockpit & Halo + Helmet -->
        <ellipse cx="125" cy="55" rx="16" ry="8" fill="#0b0e15" />
        <circle cx="121" cy="55" r="5.5" fill="${c2}" stroke="#ffffff" stroke-width="1" />
        <text x="130" y="102" text-anchor="middle" fill="#cbd5e1" font-size="9.5" font-weight="800" font-family="Barlow Condensed, sans-serif">${teamLabel}</text>
      </svg>
    `;
  }

  function renderMyTeamModal() {
    if (!mtDraft) return;
    const engines = typeof MYTEAM_ENGINES !== "undefined" && Array.isArray(MYTEAM_ENGINES) ? MYTEAM_ENGINES : [];
    const agents = typeof MYTEAM_FREE_AGENTS !== "undefined" && Array.isArray(MYTEAM_FREE_AGENTS) ? MYTEAM_FREE_AGENTS : [];

    renderMyTeamPreview();

    if (mtEnginesEl) {
      mtEnginesEl.innerHTML = "";
      engines.forEach((eng) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "mt-eng-card" + (mtDraft.engineId === eng.id ? " selected" : "");
        card.innerHTML = `
          <div class="mte-head"><span>${eng.icon} ${eng.name}</span><strong>$${eng.budgetM.toFixed(1)}M</strong></div>
          <div class="mte-stats">Auto ${eng.carPerf} · Fiab ${eng.reliability} · Pit ${eng.pitSkill} · Est ${eng.strategyIQ}</div>
          <div class="mte-desc">${eng.desc}</div>
        `;
        card.onclick = () => {
          mtDraft.engineId = eng.id;
          renderMyTeamModal();
        };
        mtEnginesEl.appendChild(card);
      });
    }

    if (mtDriversEl) {
      mtDriversEl.innerHTML = "";
      agents.forEach((drv) => {
        const isSel = mtDraft.driverCodes.includes(drv.code);
        const card = document.createElement("button");
        card.type = "button";
        card.className = "mt-drv-card" + (isSel ? " selected" : "");
        card.innerHTML = `
          <div class="mtd-head">
            <span>#${drv.num} <strong>${drv.code}</strong> ${drv.name} ${formatTraitBadges(drv.traits)}</span>
            <strong>-$${drv.costM.toFixed(1)}M</strong>
          </div>
          <div class="mtd-stats">Ritmo ${drv.pace} · Lucha ${drv.racecraft} · Gomas ${drv.tireMgmt} · Exp ${drv.experience} · Ego ${drv.ego}</div>
        `;
        card.onclick = () => {
          const idx = mtDraft.driverCodes.indexOf(drv.code);
          if (idx >= 0) {
            mtDraft.driverCodes.splice(idx, 1);
          } else {
            if (mtDraft.driverCodes.length >= 2) mtDraft.driverCodes.shift();
            mtDraft.driverCodes.push(drv.code);
          }
          renderMyTeamModal();
        };
        mtDriversEl.appendChild(card);
      });
    }

    if (mtSummaryBar) {
      const eng = engines.find((e) => e.id === mtDraft.engineId) || engines[0] || { name: "Ferrari", carPerf: 92, reliability: 89, budgetM: 12 };
      const pickedDrivers = mtDraft.driverCodes.map((c) => agents.find((a) => a.code === c)).filter(Boolean);
      const drvCost = pickedDrivers.reduce((s, d) => s + (d.costM || 0), 0);
      const netBudget = Math.max(3.5, +((eng.budgetM || 10) - drvCost).toFixed(1));
      const drvNames = pickedDrivers.length === 2
        ? `${pickedDrivers[0].code} & ${pickedDrivers[1].code}`
        : `Selecciona 2 pilotos (${pickedDrivers.length}/2)`;
      mtSummaryBar.innerHTML = `
        <span>🏎️ Auto: <strong>${eng.carPerf}</strong></span>
        <span>🔩 Fiabilidad: <strong>${eng.reliability}</strong></span>
        <span>⚙️ Motor: <strong>${eng.name}</strong></span>
        <span>👥 Pilotos: <strong>${drvNames}</strong> ($${drvCost.toFixed(1)}M)</span>
        <span>💰 Caja Inicial Neta: <strong style="color:#00e5a0">$${netBudget.toFixed(1)}M</strong></span>
      `;
    }

    if (btnMyTeamSave) {
      btnMyTeamSave.disabled = mtDraft.driverCodes.length !== 2;
    }
  }

  function openMyTeamModal(forGuest = false) {
    if (!myTeamModal) return;
    editingGuestMyTeam = !!forGuest;
    const baseSrc = editingGuestMyTeam
      ? (guestMyTeamConfig || (myTeamConfig && myTeamConfig.enabled ? myTeamConfig : {
          enabled: true,
          id: "myteam_p2",
          name: "Guest GP",
          color: "#38bdf8",
          secondaryColor: "#ff5b57",
          engineId: "mercedes",
          driverCodes: ["TSU", "RIC"],
        }))
      : myTeamConfig;
    mtDraft = JSON.parse(JSON.stringify(baseSrc));
    if (!Array.isArray(mtDraft.driverCodes)) mtDraft.driverCodes = ["PAL", "MON"];
    if (myTeamTitle) {
      myTeamTitle.textContent = editingGuestMyTeam
        ? "✨ Tu Escudería (Invitado 2P)"
        : "✨ Crear / Editar Mi Escudería (My Team)";
    }
    if (mtNameInput) mtNameInput.value = mtDraft.name || "";
    if (mtColor1Input) mtColor1Input.value = mtDraft.color || "#00e5a0";
    if (mtColor2Input) mtColor2Input.value = mtDraft.secondaryColor || "#ffd166";
    if (btnMyTeamDisable) {
      const hasExisting = editingGuestMyTeam
        ? !!(guestMyTeamConfig && guestMyTeamConfig.enabled)
        : !!(myTeamConfig && myTeamConfig.enabled);
      btnMyTeamDisable.classList.toggle("hidden", !hasExisting);
    }
    renderMyTeamModal();
    myTeamModal.classList.remove("hidden");
  }

  if (btnOpenMyTeam) btnOpenMyTeam.onclick = () => openMyTeamModal(false);
  if (mtNameInput) {
    mtNameInput.oninput = () => {
      if (!mtDraft) return;
      mtDraft.name = mtNameInput.value;
      renderMyTeamPreview();
    };
  }
  if (mtColor1Input) {
    mtColor1Input.oninput = () => {
      if (!mtDraft) return;
      mtDraft.color = mtColor1Input.value;
      renderMyTeamPreview();
    };
  }
  if (mtColor2Input) {
    mtColor2Input.oninput = () => {
      if (!mtDraft) return;
      mtDraft.secondaryColor = mtColor2Input.value;
      renderMyTeamPreview();
    };
  }
  if (btnMyTeamCancel) {
    btnMyTeamCancel.onclick = () => {
      if (myTeamModal) myTeamModal.classList.add("hidden");
    };
  }
  function teamChangeBlocked() {
    const snap = lobby.core && lobby.core.snap();
    if (!snap) return false;
    const me = mpSession.role === "guest" ? snap.guest : snap.host;
    const open = snap.stage === "room" || snap.stage === "circuit" ||
      (snap.stage === "teams" && !me.ready && !(snap.teamsLocked && me.teamId));
    if (open) return false;
    lobbyToast("Ya confirmaste tu escudería: quita el Listo para cambiarla", "warn");
    if (myTeamModal) myTeamModal.classList.add("hidden");
    return true;
  }

  if (btnMyTeamDisable) {
    btnMyTeamDisable.onclick = () => {
      if (teamChangeBlocked()) return;
      if (editingGuestMyTeam) {
        logMyTeamEvent("MYTEAM_DISABLED", null);
        guestMyTeamConfig = null;
        rebuildActiveTeamsGrid();
        if (lobby.core && mpSession.role === "guest") lobby.core.setMyTeam(null);
      } else {
        myTeamConfig.enabled = false;
        logMyTeamEvent("MYTEAM_DISABLED", null);
        saveMyTeamConfig();
        const wasMine = selectedTeamId === "myteam_p1";
        if (wasMine) selectedTeamId = mpSession.role === "host" && mpSession.guestTeamId === "ferrari" ? "mclaren" : "ferrari";
        rebuildActiveTeamsGrid();
        if (lobby.core && mpSession.role === "host") {
          lobby.core.setMyTeam(null);
          const dSnap = lobby.core.snap();
          if (wasMine && dSnap && dSnap.stage === "teams") lobby.core.pickTeam(selectedTeamId);
        }
        if (!wizContinueChamp && (!binotto || binotto.roundIdx === 0)) {
          binottoInitMeta = null;
          if (gameMode === "binotto") binotto = null;
        }
        const team = getLocalTeam();
        if (team) document.documentElement.style.setProperty("--team-accent", team.color);
        if (wizStep === 3) refreshForecastAndPlans(currentCircuit);
        renderSetupModal(wizContinueChamp);
      }
      if (myTeamModal) myTeamModal.classList.add("hidden");
    };
  }
  if (btnMyTeamSave) {
    btnMyTeamSave.onclick = () => {
      if (!mtDraft || mtDraft.driverCodes.length !== 2) return;
      if (teamChangeBlocked()) return;
      mtDraft.name = (mtNameInput && mtNameInput.value.replace(/[<>]/g, "").trim()) || (editingGuestMyTeam ? "Guest GP" : "Andes Motorsport");
      mtDraft.color = (mtColor1Input && mtColor1Input.value) || mtDraft.color || "#00e5a0";
      mtDraft.secondaryColor = (mtColor2Input && mtColor2Input.value) || mtDraft.secondaryColor || "#ffd166";
      mtDraft.enabled = true;

      if (editingGuestMyTeam) {
        guestMyTeamConfig = JSON.parse(JSON.stringify(mtDraft));
        guestMyTeamConfig.id = "myteam_p2";
        logMyTeamEvent("MYTEAM_SAVED", guestMyTeamConfig);
        rebuildActiveTeamsGrid();
        if (lobby.core && mpSession.role === "guest") {
          lobby.core.setMyTeam(guestMyTeamConfig);
          const gSnap = lobby.core.snap();
          if (gSnap && gSnap.stage === "teams") lobby.core.pickTeam("myteam_p2");
          else lobby.core.setFav("myteam_p2");
        }
      } else {
        myTeamConfig = JSON.parse(JSON.stringify(mtDraft));
        myTeamConfig.id = "myteam_p1";
        logMyTeamEvent("MYTEAM_SAVED", myTeamConfig);
        saveMyTeamConfig();
        rebuildActiveTeamsGrid();
        selectedTeamId = "myteam_p1";
        document.documentElement.style.setProperty("--team-accent", myTeamConfig.color);
        if (lobby.core && mpSession.role === "host") {
          lobby.core.setMyTeam(myTeamConfig);
          const hSnap = lobby.core.snap();
          if (hSnap && hSnap.stage === "teams") lobby.core.pickTeam("myteam_p1", myTeamConfig);
        }
        if (!wizContinueChamp && (!binotto || binotto.roundIdx === 0)) {
          binottoInitMeta = null;
          if (gameMode === "binotto") binotto = null;
        }
        if (wizStep === 3) refreshForecastAndPlans(currentCircuit);
        renderSetupModal(wizContinueChamp);
      }
      if (myTeamModal) myTeamModal.classList.add("hidden");
    };
  }

  // ===== 2-PLAYER ONLINE (lobby controller: lobby-core.js state machine, lobby-ui.js DOM, net2p.js transport) =====
  const btnMpTop = document.getElementById("btn-mp-top");
  const hudMpStatus = document.getElementById("hud-mp-status");
  const btnMpWiz = document.getElementById("btn-mp-wiz");
  const lobby = { core: null, lines: [], target: null, prev: null, dismissedEp: null, resultsEp: null, raceVer: -1 };
  const LOBBY_SESSION_KEY = "fm26_room";
  const LOBBY_SESSION_MAX_AGE_MS = 3 * 60 * 60 * 1000;
  let lobbyRoomCode = null;
  let lastFullSyncReqAt = 0;
  let lastNeedSyncAt = 0;
  let guestFollowSince = 0;
  let guestResultsSince = 0;

  function serializeFastestLap(fl) {
    if (!fl || !fl.code || !Number.isFinite(fl.time)) return null;
    return { code: fl.code, time: +fl.time.toFixed(3) };
  }

  function updateMpHud() {
    const netConnected = !!(window.FMNet2P && FMNet2P.getState().connected);
    if (hudMpStatus) {
      const netSt = window.FMNet2P ? FMNet2P.getState() : { transport: "none" };
      const viaTag = netSt.transport && netSt.transport !== "none" ? ` · ${netSt.transport}` : "";
      hudMpStatus.textContent = netConnected
        ? `2J ON${viaTag}`
        : (mpSession.role === "host" && lobbyRoomCode ? lobbyRoomCode : "OFF");
      hudMpStatus.classList.toggle("online", netConnected);
    }
  }

  function sendRaceStartSync() {
    if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
    FMNet2P.send({
      type: "RACE_START_SYNC",
      n: snapSeq,
      syncEpoch: state.syncEpoch || 1,
      phase: state.phase || "LIGHTS",
      raceTime: +(state.raceTime || 0).toFixed(2),
      reverseTop8: !!(gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.reverseTop8),
      circuitId: currentCircuit.id,
      gameMode,
      mpMode: mpSession.mpMode,
      hostTeamId: selectedTeamId,
      guestTeamId: mpSession.guestTeamId,
      t34Enabled: !!(gameMode === "binotto" && binotto && binotto.t34Enabled),
      guestT34Ammo: mpSession.guestT34Ammo || 0,
      myTeamConfig: myTeamConfig && myTeamConfig.enabled ? myTeamConfig : null,
      guestMyTeamConfig: guestMyTeamConfig && guestMyTeamConfig.enabled ? guestMyTeamConfig : null,
      weatherPlan: state.weatherPlan,
      fastestLap: serializeFastestLap(state.fastestLap),
      carsInit: state.cars.map((c) => ({
        id: c.id,
        teamId: c.teamId,
        teamName: c.teamName,
        color: c.color,
        secondaryColor: c.secondaryColor || null,
        carPerf: c.carPerf,
        reliability: c.reliability,
        pitSkill: c.pitSkill,
        strategyIQ: c.strategyIQ,
        riskAppetite: c.riskAppetite,
        driverIdx: c.driverIdx,
        code: c.code,
        name: c.name,
        num: c.num,
        paceStat: c.paceStat,
        racecraft: c.racecraft,
        tireMgmt: c.tireMgmt,
        ego: c.ego,
        experience: c.experience,
        traits: c.traits,
        plan: c.isRemoteHuman ? c.plan : null,
        morale: c.morale,
        gridPos: c.gridPos,
        progress: +c.progress.toFixed(5),
        lateral: +(c.lateral || 0).toFixed(2),
        targetLateral: +(c.targetLateral ?? c.lateral ?? 0).toFixed(2),
        lap: c.lap || 1,
        tire: c.tire,
        tireLife: Math.round(c.tireLife),
        ers: Math.round(c.ers),
        nextTire: c.nextTire,
        pitState: c.pitState || "TRACK",
        pitCount: c.pitCount || 0,
        dnf: !!c.dnf,
        dnfReason: c.dnfReason || "",
        _lastLapSpeed: +(c._lastLapSpeed || 0).toFixed(6),
        _qualyTime: typeof c._qualyTime === "number" ? c._qualyTime : null,
        _qS1: typeof c._qS1 === "number" ? c._qS1 : null,
        _qS2: typeof c._qS2 === "number" ? c._qS2 : null,
        _qS3: typeof c._qS3 === "number" ? c._qS3 : null,
        _qRevealTick: typeof c._qRevealTick === "number" ? c._qRevealTick : 3,
        _qCls1: c._qCls1 || "s-yellow",
        _qCls2: c._qCls2 || "s-yellow",
        _qCls3: c._qCls3 || "s-yellow",
      })),
    });
  }

  function sendStateSnap() {
    if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
    FMNet2P.send({
      type: "STATE_SNAP",
      n: ++snapSeq,
      ep: state.syncEpoch || 1,
      raceTime: +(state.raceTime || 0).toFixed(2),
      phase: state.phase,
      lightsStep: state.lightsStep || 0,
      paused: !!(state.paused || speedMult === 0),
      speedMult,
      weather: +(state.weather || 0).toFixed(3),
      trackRubber: Math.round(state.trackRubber || 0),
      safetyCar: !!state.safetyCar,
      vsc: !!state.vsc,
      scTimer: +(state.scTimer || 0).toFixed(1),
      redFlag: !!state.redFlag,
      fastestLap: serializeFastestLap(state.fastestLap),
      guestT34Ammo: mpSession.mpMode === "coop" ? (binotto ? binotto.t34Ammo : 0) : (mpSession.guestT34Ammo || 0),
      cars: state.cars.map((c) => [
        c.id,
        +c.progress.toFixed(5),
        +(c.lateral || 0).toFixed(2),
        c.lap || 1,
        c.tire,
        Math.round(c.tireLife || 0),
        Math.round(c.ers || 0),
        c.pitState || "TRACK",
        +(c.pitTimer || 0).toFixed(1),
        c.pitCount || 0,
        c.drsActive ? 1 : 0,
        c.dnf ? 1 : 0,
        c.dnfReason || "",
        c.paceMode || "normal",
        c.ersMode || "neutral",
        c.nextTire || "M",
        c.pitQueued ? 1 : 0,
        c.holdPosition ? 1 : 0,
        +(c.lettingPassTimer || 0).toFixed(1),
        +(c._lastLapSpeed || 0).toFixed(6),
      ]),
    });
  }

  function sendRaceFinishSync(finalSorted) {
    if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
    FMNet2P.send({
      type: "RACE_FINISH_SYNC",
      n: snapSeq,
      ptsMult: (gameMode === "binotto" && binotto && binotto.activeRules && binotto.activeRules.doubleFinale && binotto.roundIdx === getActiveCalendarCircuits().length - 1) ? 2 : 1,
      ep: state.syncEpoch || 1,
      fastestLap: serializeFastestLap(state.fastestLap),
      results: finalSorted.map((c) => ({
        id: c.id,
        dnf: !!c.dnf,
        dsq: !!c.dsq,
        dnfReason: c.dnfReason || "",
        finishTime: +(c.finishTime || 0).toFixed(3),
        finished: !!c.finished,
        pitCount: c.pitCount || 0,
        dryCompoundPenalty: !!c.dryCompoundPenalty,
        twoStopPenalty: !!c.twoStopPenalty,
        fiaTimePenalty: c.fiaTimePenalty || 0,
      })),
    });
  }

  function syncActiveSessionToGuestIfRunning() {
    if (mpSession.role !== "host" || !state || !setupModal.classList.contains("hidden")) return;
    sendRaceStartSync();
    if (state.phase === "RACING" || state.phase === "LIGHTS" || state.phase === "RED_FLAG") {
      sendStateSnap();
    } else if (state.phase === "FINISHED") {
      sendRaceFinishSync(getSortedCars());
    }
  }

  let guestGoneAt = 0;
  function syncGuestControl() {
    if (mpSession.role !== "host" || !lobby.core || !raceInProgress()) return;
    const snap = lobby.core.snap();
    if (!snap) return;
    const here = !snap.guest.away && lobbyConnected();
    if (here) guestGoneAt = 0;
    else if (!guestGoneAt) guestGoneAt = Date.now();
    const keep = here || Date.now() - guestGoneAt < 25000;
    state.cars.forEach((c) => {
      const theirs = mpSession.mpMode === "coop"
        ? c.teamId === selectedTeamId && c.driverIdx === 1
        : c.teamId === mpSession.guestTeamId;
      if (theirs) c.isRemoteHuman = keep;
    });
  }
  setInterval(syncGuestControl, 1000);

  function handleNetMessage(msg) {
    if (!window.FMLobbyCore || !lobby.core) return;
    msg = FMLobbyCore.sanitizeMessage(msg);
    if (!msg) return;

    if (msg.type.indexOf("LOBBY_") === 0) {
      if (msg.type === "LOBBY_LEAVE" && mpSession.role === "host" && state && state.phase !== "FINISHED") {
        state.cars.forEach((c) => { if (c.isRemoteHuman) c.isRemoteHuman = false; });
        guestGoneAt = 1;
        addRadio("🔌 2J", "Tu rival abandonó la sala: sus monoplazas pasan a la IA.", "warn");
      }
      lobby.core.receive(msg);
      return;
    }

    const guestOnly = ["RACE_START_SYNC", "REDFLAG_RESUME_SYNC", "RADIO_SYNC", "EXPLOSION_SYNC", "RACE_FINISH_SYNC"];
    if (guestOnly.indexOf(msg.type) !== -1 && mpSession.role !== "guest") return;

    if (msg.type === "NEED_FULL_SYNC" && mpSession.role === "host") {
      syncActiveSessionToGuestIfRunning();
    } else if (msg.type === "RACE_START_SYNC") {
      if (state && state.phase === "FINISHED" && lobby.resultsEp === msg.syncEpoch) return; // late repeat of a race already shown
      const prevSync = state ? { epoch: state.syncEpoch, phase: state.phase, raceTime: state.raceTime } : null;
      // Resync only when the logger still has a race session open; otherwise (menu, or a finished race resent) open/skip accordingly.
      // Fallback when FMLog.isRaceActive is missing: previous phase is not FINISHED.
      const logHasRaceFn = !!(window.FMLog && typeof FMLog.isRaceActive === "function");
      const logRaceActive = logHasRaceFn ? fmLog("isRaceActive") === true : !!(prevSync && prevSync.phase !== "FINISHED");
      const isResync = !!(prevSync && prevSync.epoch === msg.syncEpoch && logRaceActive);
      clearQualyTimers();
      if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
      if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
      if (setupModal) setupModal.classList.add("hidden");
      lobbyClose();
      if (resultsModal) resultsModal.classList.add("hidden");
      if (standingsModal) standingsModal.classList.add("hidden");
      if (pauseModal) pauseModal.classList.add("hidden");
      if (liveStrategyModal) liveStrategyModal.classList.add("hidden");
      if (redflagModal) redflagModal.classList.add("hidden");
      if (qualyModal) qualyModal.classList.add("hidden");
      if (lightsOverlay) lightsOverlay.classList.add("hidden");

      const lobbySnap = lobby.core ? lobby.core.snap() : null;
      lobby.raceVer = lobbySnap ? lobbySnap.ver : -1;
      gameMode = msg.gameMode || "single";
      // Drop any leftover solo career so the guest never resumes it mid-match
      champ = null;
      binotto = null;
      binottoInitMeta = null;
      mpSession.mpMode = msg.mpMode === "coop" ? "coop" : "rivals";
      selectedTeamId = msg.hostTeamId || selectedTeamId;
      mpSession.guestTeamId = msg.guestTeamId || mpSession.guestTeamId;
      mpSession.t34EnabledNet = !!msg.t34Enabled;
      mpSession.guestT34Ammo = msg.guestT34Ammo ?? (msg.t34Enabled ? 2 : 0);
      remoteHostMyTeamConfig = msg.myTeamConfig || null;
      guestMyTeamConfig = msg.guestMyTeamConfig || guestMyTeamConfig;
      rebuildActiveTeamsGrid();

      const cir = CIRCUITS.find((c) => c.id === msg.circuitId) || CIRCUITS[0];
      setCircuit(cir);
      const localTeam = getLocalTeam();
      if (localTeam) document.documentElement.style.setProperty("--team-accent", localTeam.color);

      const cars = (msg.carsInit || []).map((ci) => {
        const isPlayer = isLocalControlledCar({ teamId: ci.teamId, driverIdx: ci.driverIdx });
        const oldCar = state && state.cars ? state.cars.find((x) => x.id === ci.id) : null;
        return {
          ...ci,
          isPlayer,
          isRemoteHuman: false,
          fiaTimePenalty: 0,
          dsq: false,
          twoStopPenalty: false,
          lap: ci.lap || 1,
          lapStartTime: 0,
          lastLapTime: 0,
          bestLapTime: Infinity,
          usedCompounds: new Set([ci.tire]),
          paceMode: "normal",
          ersMode: "neutral",
          pitQueued: false,
          pitState: ci.pitState || "TRACK",
          pitTimer: 0,
          pitStopDuration: 0,
          pitCount: ci.pitCount || 0,
          wasPitOutLap: false,
          doubleStacked: false,
          dryCompoundPenalty: false,
          drsActive: false,
          finished: false,
          finishTime: 0,
          dnf: !!ci.dnf,
          dnfReason: ci.dnfReason || "",
          punctured: false,
          warnedTire: false,
          plan: isPlayer && ci.plan
            ? ci.plan
            : (isResync && oldCar && oldCar.plan ? oldCar.plan : null),
          alertedStops: new Set(),
          lettingPassTimer: 0,
          holdPosition: false,
          orderCooldown: 0,
          complainCooldown: 0,
          _netSpeed: ci._lastLapSpeed || 0,
        };
      });

      elGpTitle.textContent = `${cir.flag} ${cir.gpName} — ${cir.name.toUpperCase()}`;
      elGpSub.textContent = `2J Online · Distancia 25% (${cir.totalLaps}v) · ${cars.length} Monoplazas · ${cir.lengthKm}`;
      elTeamTitle.textContent = `${localTeam ? localTeam.name.toUpperCase() : "MURO"} · MURO`;
      elRadio.innerHTML = "";
      elFL.classList.add("hidden");

      const wp = msg.weatherPlan || FMPlanner.buildWeatherCurve(cir, localTeam);
      const targetPhase = msg.phase || "LIGHTS";
      state = {
        syncEpoch: msg.syncEpoch || 1,
        _reverseTop8: !!msg.reverseTop8,
        _snapN: msg.n || 0,
        cars,
        raceTime: msg.raceTime || 0,
        phase: targetPhase,
        lightsStep: 0,
        weather: wp.startWeather || 0,
        hadRain: (wp.startWeather || 0) >= WET_LIGHT,
        weatherPlan: wp,
        rainForecast: wp.forecastPct || 0,
        trackRubber: wp.startsWet ? 5 : 12,
        safetyCar: false,
        vsc: false,
        scTimer: 0,
        scTotalDuration: 0,
        scUnlapped: false,
        scUsed: false,
        vscUsed: false,
        lastNeutralEndTime: -999,
        redFlag: false,
        redFlagUsed: false,
        fastestLap: (msg.fastestLap && msg.fastestLap.code && Number.isFinite(msg.fastestLap.time))
          ? msg.fastestLap
          : { code: null, time: Infinity },
        paused: false,
        lastLoggedLap: 0,
        _lastLiveRadarKey: "",
        _netSpeedMult: 1,
        explosions2D: [],
        log: { events: [], lapSnapshots: [] },
      };
      if (isResync) {
        fmLog("rebase", "resync");
        logEvent("NET_RESYNC", null, { phase: prevSync.phase, raceTime: prevSync.raceTime });
        fmLog("updateRace", { grid: logGridRows(state.cars) });
      } else {
        startLogSession();
        logEvent("SESSION_START", null, { speed: speedMult, circuit: cir.id, mode: gameMode, cars: cars.length });
      }
      if (state.fastestLap && state.fastestLap.code && Number.isFinite(state.fastestLap.time)) {
        elFL.textContent = `⚡ VR: ${state.fastestLap.code} ${formatTime(state.fastestLap.time)}`;
        elFL.classList.remove("hidden");
      }
      _frameSorted = null;
      addRadio(cir.flag, `2J Online en ${cir.name} (${cir.totalLaps}v). ¡Sincronizado con el Host!`);
      if (window.FMView3D) FMView3D.resetCars();
      document.querySelectorAll("#cam-pills .c-pill").forEach((x) => x.classList.toggle("active", x.dataset.cam === "orbit"));
      buildDriverCards();
      updateTimingUI();
      if (targetPhase === "QUALY") {
        startExpressQualy(true);
      } else if (targetPhase === "LIGHTS") {
        showLightsSequence();
      } else if (targetPhase === "RED_FLAG") {
        showRedFlagModal("Carrera detenida");
      }
    } else if (msg.type === "REDFLAG_RESUME_SYNC" && state) {
      if (msg.n) state._snapN = Math.max(state._snapN || 0, msg.n);
      (msg.cars || []).forEach((rc) => {
        const c = state.cars.find((x) => x.id === rc.id);
        if (!c) return;
        c.tire = rc.tire;
        c.tireLife = rc.tireLife;
        c.progress = rc.progress;
        c.lateral = rc.lateral;
        c.targetLateral = rc.targetLateral;
        c.lap = rc.lap;
        c.pitState = "TRACK";
        c.pitQueued = false;
      });
      _frameSorted = null;
      state.redFlag = false;
      state.safetyCar = false;
      state.vsc = false;
      state.phase = "LIGHTS";
      fmLog("rebase", "red_flag");
      if (redflagModal) redflagModal.classList.add("hidden");
      buildDriverCards();
      showLightsSequence();
    } else if (msg.type === "STATE_SNAP" && mpSession.role === "guest") {
      // Self-healing sync: if Guest missed RACE_START_SYNC or joined mid-race, request full snapshot
      const hostLobbyStage = lobby.core && lobby.core.snap() ? lobby.core.snap().stage : null;
      if (!state || (msg.ep && state.syncEpoch !== msg.ep) || (setupModal && !setupModal.classList.contains("hidden"))) {
        const nowReq = Date.now();
        // Late packets of a race the host already left must not pull the guest out of the lobby
        if (hostLobbyStage === "race" && nowReq - lastFullSyncReqAt > 1000 && window.FMNet2P) {
          lastFullSyncReqAt = nowReq;
          FMNet2P.send({ type: "NEED_FULL_SYNC" });
        }
        return;
      }

      if (state.phase === "FINISHED" && msg.phase !== "FINISHED") return;
      if (msg.n && msg.n <= (state._snapN || 0)) return; // older than a snapshot already applied
      if (msg.n) state._snapN = msg.n;

      const prevPhase = state.phase;
      state.raceTime = msg.raceTime ?? state.raceTime;
      state.weather = msg.weather ?? state.weather;
      state.trackRubber = msg.trackRubber ?? state.trackRubber;
      state.safetyCar = !!msg.safetyCar;
      state.vsc = !!msg.vsc;
      state.scTimer = msg.scTimer ?? state.scTimer;
      state.redFlag = !!msg.redFlag;
      state.paused = !!msg.paused;
      state._netSpeedMult = msg.speedMult ?? 1;
      if (typeof msg.guestT34Ammo === "number") mpSession.guestT34Ammo = msg.guestT34Ammo;

      const hostEffSpeed = state.paused ? 0 : state._netSpeedMult;
      document.querySelectorAll("#speed-controls button").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.speed) === hostEffSpeed);
      });

      if (msg.fastestLap && msg.fastestLap.code && Number.isFinite(msg.fastestLap.time) && msg.fastestLap.time !== state.fastestLap.time) {
        state.fastestLap = { code: msg.fastestLap.code, time: msg.fastestLap.time };
        elFL.textContent = `⚡ VR: ${msg.fastestLap.code} ${formatTime(msg.fastestLap.time)}`;
        elFL.classList.remove("hidden");
      }

      if (msg.phase === "LIGHTS") {
        clearQualyTimers();
        if (qualyModal && !qualyModal.classList.contains("hidden")) qualyModal.classList.add("hidden");
        if (lightsOverlay && lightsOverlay.classList.contains("hidden")) lightsOverlay.classList.remove("hidden");
        state.phase = "LIGHTS";
        state.lightsStep = msg.lightsStep || 0;
        for (let i = 1; i <= 5; i++) {
          const bulb = document.getElementById(`light-${i}`);
          if (bulb) bulb.classList.toggle("on", i <= state.lightsStep);
        }
      } else if (msg.phase === "RACING") {
        clearQualyTimers();
        if (qualyModal && !qualyModal.classList.contains("hidden")) qualyModal.classList.add("hidden");
        if (prevPhase !== "RACING") {
          if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
          if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
          state.lightsStep = 0;
          for (let i = 1; i <= 5; i++) {
            const bulb = document.getElementById(`light-${i}`);
            if (bulb) bulb.classList.remove("on");
          }
          lightsText.textContent = `¡SALIDA EN ${currentCircuit.name.split(" ")[0].toUpperCase()}!`;
          state.phase = "RACING";
          logEvent("RACE_GREEN", null, { derived: true });
          if (state.raceTime < 1.5) {
            if (window.FMAudio) FMAudio.playLightsOut();
            lightsTimeout = setTimeout(() => {
              lightsOverlay.classList.add("hidden");
              lightsTimeout = null;
            }, 650);
          } else {
            lightsOverlay.classList.add("hidden");
          }
        } else if (state.raceTime > 1.5 && lightsOverlay && !lightsOverlay.classList.contains("hidden")) {
          lightsOverlay.classList.add("hidden");
        }
      } else if (msg.phase && msg.phase !== "FINISHED") {
        state.phase = msg.phase;
        if (msg.phase === "RED_FLAG" && prevPhase !== "RED_FLAG") showRedFlagModal("Carrera detenida");
      }
      if (redflagModal && (state.phase === "LIGHTS" || state.phase === "RACING")) redflagModal.classList.add("hidden");

      const nowMs = performance.now();
      (msg.cars || []).forEach((tuple) => {
        const [
          id, progress, lateral, lap, tire, tireLife, ers, pitState, pitTimer,
          pitCount, drsActive, dnf, dnfReason, paceMode, ersMode, nextTire,
          pitQueued, holdPosition, lettingPassTimer, lastLapSpeed,
        ] = tuple;
        const c = state.cars.find((x) => x.id === id);
        if (!c) return;
        const prevPitState = c.pitState;
        if (pitState !== "TRACK" || prevPitState !== "TRACK") {
          c.progress = progress;
        } else if (Math.abs(progress - c.progress) > 0.08) {
          c.progress = progress;
        } else if (progress >= c.progress) {
          c.progress += (progress - c.progress) * 0.45;
        } else if (c.progress - progress > 0.02) {
          c.progress = progress;
        }
        c.targetLateral = lateral;
        if (Math.abs(lateral - c.lateral) > 4) c.lateral = lateral;
        c.lap = lap;
        c.tire = tire;
        c.tireLife = tireLife;
        c.ers = ers;
        c.pitState = pitState;
        c.pitTimer = pitTimer;
        c.pitCount = pitCount;
        c.drsActive = !!drsActive;
        c.dnf = !!dnf;
        c.dnfReason = dnfReason || "";
        c.lettingPassTimer = lettingPassTimer || 0;
        c._netSpeed = lastLapSpeed || 0;

        if (!c.isPlayer || !c._optimisticUntil || nowMs > c._optimisticUntil) {
          c.paceMode = paceMode;
          c.ersMode = ersMode;
          c.nextTire = nextTire;
          c.pitQueued = !!pitQueued;
          c.holdPosition = !!holdPosition;
        }
      });
      _frameSorted = null;
    } else if (msg.type === "RADIO_SYNC") {
      addRadio(msg.tag || "RADIO", msg.text || "", msg.msgType || "", true);
    } else if (msg.type === "EXPLOSION_SYNC") {
      if (window.FMAudio) FMAudio.playExplosion();
      if (window.FMView3D && FMView3D.triggerExplosion && msg.carId) FMView3D.triggerExplosion(msg.carId);
      if (state) {
        if (!state.explosions2D) state.explosions2D = [];
        state.explosions2D.push({ progress: msg.progress || 0, lateral: msg.lateral || 0, bornAt: performance.now(), durationMs: 1100 });
      }
    } else if (msg.type === "PLAN_SYNC" && mpSession.role === "host" && state) {
      const planCar = state.cars.find((x) => x.id === msg.carId);
      if (planCar && isRemoteHumanCar(planCar)) {
        planCar.plan = msg.plan;
        planCar.alertedStops.clear();
      }
    } else if (msg.type === "PLAYER_CMD" && mpSession.role === "host" && state) {
      const targetCar = state.cars.find((x) => x.id === msg.carId);
      const known = ["pace", "ers", "nextTire", "box", "hold", "order", "t34", "rfTire"].includes(msg.cmd);
      if (targetCar && isRemoteHumanCar(targetCar) && known) {
        logCmd(targetCar, msg.cmd, msg.val, "guest_remote");
        applyPlayerCommand(targetCar, msg.cmd, msg.val);
      } else {
        logEvent("COMMAND_REJECTED", targetCar ? targetCar.code : null, {
          cmd: msg.cmd, carId: msg.carId, source: "guest_remote",
          reason: !targetCar ? "unknown_car" : !known ? "unknown_command" : "not_guest_car",
        });
      }
    } else if (msg.type === "RACE_FINISH_SYNC" && state) {
      // Finish of a race whose start has not arrived yet, or a repeat: the lobby snapshot triggers a resync if needed
      if (msg.ep !== state.syncEpoch || lobby.resultsEp === msg.ep) return;
      state.phase = "FINISHED";
      state._ptsMult = msg.ptsMult || 1;
      if (msg.fastestLap) state.fastestLap = msg.fastestLap;
      (msg.results || []).forEach((res) => {
        const c = state.cars.find((x) => x.id === res.id);
        if (!c) return;
        c.dnf = !!res.dnf;
        c.dsq = !!res.dsq;
        c.dnfReason = res.dnfReason || "";
        c.finishTime = res.finishTime;
        c.finished = res.finished;
        c.pitCount = res.pitCount;
        c.dryCompoundPenalty = !!res.dryCompoundPenalty;
        c.twoStopPenalty = !!res.twoStopPenalty;
        c.fiaTimePenalty = res.fiaTimePenalty || 0;
      });
      _frameSorted = null;
      const finalSorted = getSortedCars();
      if (window.FMAudio) {
        FMAudio.stopDrone();
        FMAudio.playVictory();
      }
      updateTimingUI();
      showResultsModal(finalSorted);
    }
  }

  // ----- lobby helpers -----
  const LOBBY_STAGE_NAMES = { room: "Sala", circuit: "Circuito", teams: "Escuderías", strategy: "Estrategia", grid: "Parrilla", race: "Carrera", results: "Resultados" };

  function lobbyConnected() {
    return !!(window.FMNet2P && FMNet2P.getState().connected);
  }

  function lobbyNet() {
    const s = window.FMNet2P ? FMNet2P.getState() : {};
    return {
      active: !!s.active,
      connected: !!s.connected,
      transport: s.transport || "none",
      pingMs: s.pingMs || 0,
      roomCode: lobbyRoomCode || s.roomCode || "",
      lastRxAgoMs: s.lastRxAgoMs ?? null,
    };
  }

  function lobbyLine(text) {
    lobby.lines.unshift(text);
    if (lobby.lines.length > 30) lobby.lines.length = 30;
  }

  function lobbyLog(type, data) {
    fmLog("event", type, null, data);
    const theirs = (who) => (who === "guest") === (mpSession.role === "host");
    let text = null;
    if (type === "LOBBY_STAGE") text = "➡️ Fase: " + (LOBBY_STAGE_NAMES[data && data.stage] || "—");
    else if (type === "LOBBY_TEAM") text = theirs(data && data.who) ? "🏁 Tu amigo eligió escudería" : "🏁 Elegiste escudería";
    else if (type === "LOBBY_READY" && data && data.ready) text = theirs(data.who) ? "✅ Tu amigo está listo" : "✅ Estás listo";
    else if (type === "LOBBY_GUEST_AWAY") text = "🔌 Tu amigo se desconectó (lo esperamos)";
    else if (type === "LOBBY_GUEST_BACK") text = "🟢 Tu amigo volvió";
    else if (type === "LOBBY_GUEST_LEFT") text = "🚪 Tu amigo salió de la sala";
    if (text) lobbyLine(text);
  }

  function lobbyToast(text, kind = "info") {
    if (window.FMLobbyUI) FMLobbyUI.toast(text, kind);
    else addRadio("2J", text, kind === "warn" ? "warn" : "pit");
  }

  function lobbyOpen() {
    if (!window.FMLobbyUI) {
      addRadio("2J", "El lobby 2J no está disponible en este navegador.", "warn");
      return;
    }
    FMLobbyUI.open();
    renderLobby();
  }

  function lobbyClose() {
    if (window.FMLobbyUI) FMLobbyUI.close();
  }

  function lobbyCalendarCircuitId() {
    if (gameMode === "single") return currentCircuit.id;
    const cal = getActiveCalendarCircuits();
    return cal[0] ? cal[0].id : currentCircuit.id;
  }

  function lobbyModel() {
    const core = lobby.core;
    const snap = core ? core.snap() : null;
    let own = { teamId: null, myTeam: null, plans: null, ready: false, favTeamId: null, pending: false };
    if (core && snap && mpSession.role === "host") {
      const full = core.full();
      own = {
        teamId: snap.host.teamId,
        myTeam: snap.host.myTeam,
        plans: full && full.host ? full.host.plans : null,
        ready: !!snap.host.ready,
        favTeamId: null,
        pending: false,
      };
    } else if (core && mpSession.role === "guest") {
      const g = core.own();
      own = { ...g, ready: !!(snap && g.readyFor && g.readyFor === snap.key) };
    }
    return {
      role: mpSession.role,
      net: lobbyNet(),
      snap,
      own,
      inRace: !!state && setupModal.classList.contains("hidden"),
      lines: lobby.lines,
    };
  }

  function renderLobby() {
    if (window.FMLobbyUI) FMLobbyUI.render(lobbyModel());
  }

  // Same preparation as goToStep(3), without rendering the wizard. The host
  // forecast uses a neutral accuracy team (mean strategy IQ) in rivals.
  function lobbyMakeForecast() {
    if (gameMode === "binotto" && !wizContinueChamp) {
      const chkT34El = document.getElementById("chk-t34-mode");
      const t34Now = !!(chkT34El && chkT34El.checked);
      const needsInit = !binotto || !binottoInitMeta ||
        binottoInitMeta.teamId !== selectedTeamId ||
        binottoInitMeta.seasonLen !== binottoSeasonLen ||
        binottoInitMeta.t34Enabled !== t34Now;
      if (needsInit) initBinottoCareer();
    }
    const activeCal = getActiveCalendarCircuits();
    const activeIdx = champ ? champ.roundIdx : (gameMode === "single" ? Math.min(selectedCircuitIdx, activeCal.length - 1) : 0);
    const circuit = activeCal[activeIdx] || CIRCUITS[0];
    setCircuit(circuit);
    const hostTeam = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    let accTeam = hostTeam;
    const guestTeam = mpSession.mpMode === "coop" ? null : TEAMS.find((t) => t.id === mpSession.guestTeamId);
    if (guestTeam && guestTeam.id !== hostTeam.id) {
      accTeam = { ...hostTeam, strategyIQ: Math.round((hostTeam.strategyIQ + guestTeam.strategyIQ) / 2) };
    }
    // Reuse the circuit's cached actual so stepping back in the lobby does not re-roll the weather
    const cachedActual = cachedCircuitWeather.circuitId === circuit.id ? cachedCircuitWeather.actual : null;
    const radars = cachedActual ? (cachedCircuitWeather.radars || {}) : {};
    const radarKey = `${accTeam.id}:${accTeam.strategyIQ}`;
    pendingForecast = radars[radarKey] || FMPlanner.buildWeatherCurve(circuit, accTeam, cachedActual);
    radars[radarKey] = pendingForecast;
    cachedCircuitWeather = { circuitId: circuit.id, actual: pendingForecast.actual, radars };
    return pendingForecast;
  }

  // Binotto pre-GP bar lives in the lobby while the host is in strategy
  function returnBinottoPreGpBar() {
    const bar = document.getElementById("binotto-pregp-bar");
    const grid = document.querySelector("#wiz-step-3 .wiz-strategy-grid");
    if (bar && grid && grid.parentNode) grid.parentNode.insertBefore(bar, grid);
  }

  function placeBinottoPreGpBar(stage) {
    const bar = document.getElementById("binotto-pregp-bar");
    const slot = document.getElementById("lb-pregp-slot");
    const isBin = gameMode === "binotto" && binotto && binotto.active;
    if (bar && slot && stage === "strategy" && isBin && mpSession.role === "host") {
      slot.appendChild(bar);
      renderBinottoPreGpBar();
    } else {
      returnBinottoPreGpBar();
    }
  }

  function persistLobby() {
    try {
      if (mpSession.role === "none" || !lobbyRoomCode) {
        sessionStorage.removeItem(LOBBY_SESSION_KEY);
        return;
      }
      const data = { role: mpSession.role, code: lobbyRoomCode, savedAt: Date.now() };
      if (mpSession.role === "host" && lobby.core) {
        const snap = lobby.core.snap();
        const chkT34El = document.getElementById("chk-t34-mode");
        data.core = lobby.core.serialize();
        data.stage = snap ? snap.stage : "room";
        data.gameMode = gameMode;
        data.seasonLen = binottoSeasonLen;
        data.t34 = !!(chkT34El && chkT34El.checked);
        // Finished race: the next round is what a reload must resume (season end starts fresh)
        let career = champ;
        if (career && career.gpDone && gameMode !== "binotto" && career.roundIdx >= CIRCUITS.length - 1) career = null;
        else if (career) career = careerForSave(career);
        data.champ = career;
        data.circuitId = currentCircuit.id;
        data.selectedTeamId = selectedTeamId;
        data.pendingForecast = pendingForecast;
      }
      sessionStorage.setItem(LOBBY_SESSION_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function requestFullSync() {
    const now = Date.now();
    if (!lobbyConnected() || now - lastNeedSyncAt < 1000) return;
    lastNeedSyncAt = now;
    FMNet2P.send({ type: "NEED_FULL_SYNC" });
  }

  // Guest keeps up with the host when a snapshot says the race moved on
  let guestStaleSince = 0;
  function followHostTick() {
    if (mpSession.role !== "guest" || !lobby.core) return;
    const snap = lobby.core.snap();
    if (!snap) return;
    const now = Date.now();
    const ep = snap.ep;

    // The host is back in the lobby: the race this guest still holds is over (wait out late snapshots)
    const stale = ["circuit", "teams", "strategy"].includes(snap.stage) && raceInProgress();
    guestStaleSince = stale ? (guestStaleSince || now) : 0;
    if (stale && now - guestStaleSince > 3000) abandonRace();

    const mismatchRace = snap.stage === "race" && (!state || state.syncEpoch !== ep);
    guestFollowSince = mismatchRace ? (guestFollowSince || now) : 0;
    if (mismatchRace && now - guestFollowSince > 1500) requestFullSync();

    const mismatchResults = snap.stage === "results" && lobby.dismissedEp !== ep &&
      (!state || state.syncEpoch !== ep || lobby.resultsEp !== ep);
    guestResultsSince = mismatchResults ? (guestResultsSince || now) : 0;
    if (mismatchResults && now - guestResultsSince > 1500) requestFullSync();

    if (snap.stage !== "race" && snap.stage !== "results") {
      const raceOnScreen = setupModal.classList.contains("hidden");
      if (snap.stage === "grid" || snap.ver <= lobby.raceVer) return;
      if (state && state.phase !== "FINISHED" && raceOnScreen) {
        openSetup(false);
        lobbyOpen();
        lobbyToast("El anfitrión terminó la carrera", "info");
      } else if (resultsModal && !resultsModal.classList.contains("hidden") && window.FMLobbyUI) {
        FMLobbyUI.resultsNote("El anfitrión ya está en la sala");
      }
    }
  }

  function onLobbyChange(why) {
    const core = lobby.core;
    if (!core) return;
    if (why === "closed" || why === "full") {
      lobbyToast(why === "full" ? "La sala ya está llena" : "El anfitrión cerró la sala", "warn");
      leaveRoom(false);
      return;
    }
    const snap = core.snap();
    if (!snap) return;

    if (mpSession.role === "host") {
      const prevGuestMy = JSON.stringify(guestMyTeamConfig);
      guestMyTeamConfig = snap.guest.myTeam || null;
      if (JSON.stringify(guestMyTeamConfig) !== prevGuestMy) rebuildActiveTeamsGrid();
      mpSession.guestTeamId = snap.guest.teamId || null;
      if (mpSession.mpMode !== snap.mpMode) {
        mpSession.mpMode = snap.mpMode;
        if (window.FMNet2P) FMNet2P.setMpMode(snap.mpMode);
      }
      if (snap.guest.again && state && snap.guest.again === state.syncEpoch &&
          resultsModal && !resultsModal.classList.contains("hidden") && window.FMLobbyUI) {
        FMLobbyUI.resultsNote("🟢 Tu amigo quiere seguir");
      }
      placeBinottoPreGpBar(snap.stage);
    } else if (mpSession.role === "guest") {
      const before = JSON.stringify([remoteHostMyTeamConfig, guestMyTeamConfig]);
      gameMode = snap.gameMode || gameMode;
      mpSession.mpMode = snap.mpMode;
      binottoSeasonLen = snap.seasonLen || binottoSeasonLen;
      if (snap.host.teamId) selectedTeamId = snap.host.teamId;
      mpSession.guestTeamId = snap.guest.teamId || null;
      remoteHostMyTeamConfig = snap.host.myTeam || null;
      guestMyTeamConfig = snap.guest.myTeam || null;
      if (snap.circuitId && snap.circuitId !== currentCircuit.id && snap.stage !== "race" && snap.stage !== "results") {
        const c = CIRCUITS.find((x) => x.id === snap.circuitId);
        if (c) setCircuit(c);
      }
      if (JSON.stringify([remoteHostMyTeamConfig, guestMyTeamConfig]) !== before) rebuildActiveTeamsGrid();
      const ownTeam = TEAMS.find((t) => t.id === (snap.mpMode === "coop" ? snap.host.teamId : snap.guest.teamId));
      if (ownTeam) document.documentElement.style.setProperty("--team-accent", ownTeam.color);
    }

    if (why && why.indexOf("react:") === 0 && window.FMLobbyUI) {
      FMLobbyUI.showReaction(Number(why.slice(6)), false);
    } else if (why === "reject:team_taken") {
      lobbyToast("Esa escudería ya la tomó tu rival", "warn");
    } else if (why === "reject:bad_team") {
      lobbyToast("Esa escudería no está disponible", "warn");
    }

    if (mpSession.role === "guest") followHostTick();
    persistLobby();
    renderLobby();
  }

  // Host: race started from the lobby countdown
  function startLobbyRace() {
    if (!lobby.core || mpSession.role !== "host" || !lobbyConnected()) return;
    const full = lobby.core.full();
    const snap = lobby.core.snap();
    driverPlans = JSON.parse(JSON.stringify(full.host.plans || [null, null]));
    guestPlansNet = JSON.parse(JSON.stringify((snap && snap.guest.plans) || [null, null]));
    lobbyClose();
    launchRace();
    lobby.core.raceStarted(state.syncEpoch);
  }

  function raceInProgress() {
    return !!(state && ["RACING", "LIGHTS", "QUALY", "RED_FLAG"].includes(state.phase));
  }

  // ===== RACE CHECKPOINT (stored in the career save, so a reload resumes the GP) =====
  const CKPT_STATE_NUM = ["raceTime", "weather", "trackRubber", "scTimer", "scTotalDuration", "lastNeutralEndTime", "lastLoggedLap"];
  const CKPT_STATE_BOOL = ["hadRain", "safetyCar", "vsc", "scUnlapped", "scUsed", "vscUsed", "redFlag", "redFlagUsed"];
  const CKPT_NUM = ["gridPos", "qualiScore", "progress", "lap", "lapStartTime", "lastLapTime", "bestLapTime", "tireLife", "ers", "pitTimer", "pitStopDuration", "pitCount", "lateral", "targetLateral", "finishTime", "lettingPassTimer", "orderCooldown", "complainCooldown", "aiPitLap", "lastAiDecisionLap", "fiaTimePenalty", "aiT34Ammo", "morale", "pitEnterTime", "pitEnterPos", "pitEnterGap", "_lastLapSpeed", "_qualyTime", "_qS1", "_qS2", "_qS3", "_qRevealTick"];
  const CKPT_BOOL = ["pitQueued", "wasPitOutLap", "doubleStacked", "pitBotched", "finished", "dnf", "dsq", "punctured", "warnedTire", "holdPosition"];
  const CKPT_PHASES = ["LIGHTS", "QUALY", "RACING", "RED_FLAG"];
  const CKPT_PACE = ["normal", "push", "save"];
  const CKPT_ERS = ["attack", "harvest", "neutral"];
  const CKPT_PIT = ["TRACK", "PIT_IN", "PIT_BOX", "PIT_OUT"];
  const CKPT_QCLS = ["s-purple", "s-green", "s-yellow"];

  // Copies only the finite numbers and the booleans of the listed keys (Infinity is left out)
  function ckptPick(src, keys) {
    const out = {};
    keys.forEach((k) => {
      const v = src[k];
      if (typeof v === "number" ? Number.isFinite(v) : typeof v === "boolean") out[k] = v;
    });
    return out;
  }

  function raceCheckpoint() {
    if (!champ || !raceInProgress() || mpSession.role === "guest" || champ.gpDone) return null;
    const cars = state.cars.map((c) => {
      const o = ckptPick(c, [...CKPT_NUM, ...CKPT_BOOL]);
      o.id = c.id;
      o.tire = c.tire;
      o.nextTire = c.nextTire;
      o.paceMode = c.paceMode;
      o.ersMode = c.ersMode;
      o.pitState = c.pitState;
      o.dnfReason = c.dnfReason || "";
      o.used = Array.from(c.usedCompounds || []);
      ["_qCls1", "_qCls2", "_qCls3"].forEach((k) => { if (c[k]) o[k] = c[k]; });
      if (c.isPlayer && c.plan) o.plan = c.plan;
      return o;
    });
    return {
      v: 1,
      round: champ.roundIdx,
      season: champ.season || 1,
      circuitId: currentCircuit.id,
      phase: state.phase,
      redFlagReason: state._redFlagReason || "",
      s: ckptPick(state, [...CKPT_STATE_NUM, ...CKPT_STATE_BOOL]),
      fastestLap: {
        code: state.fastestLap.code,
        time: Number.isFinite(state.fastestLap.time) ? state.fastestLap.time : null,
      },
      weatherPlan: state.weatherPlan,
      cars,
    };
  }

  function saveRaceCheckpoint() {
    if (champ && raceInProgress() && mpSession.role !== "guest") saveChampionshipState();
  }

  // Leaves the race behind the menu, keeping its checkpoint in the career
  function parkRace() {
    saveRaceCheckpoint();
    abandonRace();
  }

  window.addEventListener("pagehide", () => saveRaceCheckpoint());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveRaceCheckpoint();
  });

  function careerCalendarIds(career) {
    return career.calendarIds || CIRCUITS.map((c) => c.id);
  }

  // Pure check: the saved race belongs to this career's current round and is usable
  function validSavedRace(saved, career, calendarIds) {
    const r = saved && saved.race;
    if (!r || typeof r !== "object" || r.v !== 1) return false;
    if (!career || r.round !== career.roundIdx || r.season !== (career.season || 1)) return false;
    if (!Array.isArray(calendarIds) || calendarIds[career.roundIdx] !== r.circuitId) return false;
    if (!CKPT_PHASES.includes(r.phase) || !Array.isArray(r.cars)) return false;
    if (saved.selectedTeamId && r.cars.filter((c) => c && String(c.id).startsWith(saved.selectedTeamId + "_")).length < 2) return false;
    const core = window.FMLobbyCore;
    return !!(core && core.sanitizeWeatherPlan(r.weatherPlan));
  }

  // Restores the saved GP instead of starting the round again; false when there is nothing valid to resume
  function resumeSavedRace(saved, career) {
    if (!validSavedRace(saved, career, careerCalendarIds(career))) return false;
    wizContinueChamp = true;
    pendingForecast = FMLobbyCore.sanitizeWeatherPlan(saved.race.weatherPlan);
    setCircuit(getActiveCalendarCircuits()[career.roundIdx] || CIRCUITS[0]);
    setupModal.classList.add("hidden");
    resultsModal.classList.add("hidden");
    btnStandings.classList.remove("hidden");
    if (logSessionReady) fmLog("endSession", "next_round");
    logSessionReady = true;
    initRace(false, saved.race);
    return true;
  }

  function isTireKey(t) {
    return typeof t === "string" && Object.prototype.hasOwnProperty.call(TIRES, t);
  }

  // Applies a saved checkpoint to the cars and state built by initRace; values are checked by type
  function applyRaceCheckpoint(ckpt, cir) {
    const core = window.FMLobbyCore;
    Object.keys(ckpt.s || {}).forEach((k) => {
      const v = ckpt.s[k];
      if (CKPT_STATE_NUM.includes(k) && typeof v === "number" && Number.isFinite(v)) state[k] = v;
      if (CKPT_STATE_BOOL.includes(k) && typeof v === "boolean") state[k] = v;
    });
    state._redFlagReason = core ? core.cleanText(ckpt.redFlagReason, 60) : "";
    const fl = ckpt.fastestLap;
    if (fl && typeof fl.code === "string" && state.cars.some((c) => c.code === fl.code)) {
      state.fastestLap = { code: fl.code, time: Number.isFinite(fl.time) ? fl.time : Infinity };
    }
    const byId = new Map(state.cars.map((c) => [c.id, c]));
    const ordered = [];
    (ckpt.cars || []).forEach((o) => {
      const c = o && byId.get(o.id);
      if (!c) return;
      ordered.push(c);
      CKPT_NUM.forEach((k) => { if (typeof o[k] === "number" && Number.isFinite(o[k])) c[k] = o[k]; });
      CKPT_BOOL.forEach((k) => { if (typeof o[k] === "boolean") c[k] = o[k]; });
      if (isTireKey(o.tire)) c.tire = o.tire;
      if (isTireKey(o.nextTire)) c.nextTire = o.nextTire;
      if (Array.isArray(o.used)) c.usedCompounds = new Set(o.used.filter(isTireKey));
      if (CKPT_PACE.includes(o.paceMode)) c.paceMode = o.paceMode;
      if (CKPT_ERS.includes(o.ersMode)) c.ersMode = o.ersMode;
      if (CKPT_PIT.includes(o.pitState)) c.pitState = o.pitState;
      if (typeof o.dnfReason === "string" && core) c.dnfReason = core.cleanText(o.dnfReason, 60);
      ["_qCls1", "_qCls2", "_qCls3"].forEach((k) => { if (CKPT_QCLS.includes(o[k])) c[k] = o[k]; });
      if (c.isPlayer && o.plan && core) c.plan = core.sanitizePlans([o.plan, null], cir.totalLaps, !!(state.weatherPlan && state.weatherPlan.startsWet))[0];
    });
    // Cars missing from the checkpoint keep their rebuilt values and go last
    state.cars.forEach((c) => { if (!ordered.includes(c)) ordered.push(c); });
    state.cars = ordered;
  }

  // A race left behind the menu must not keep simulating, open results or award points
  function abandonRace() {
    clearQualyTimers();
    if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
    if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
    if (state && state.phase !== "FINISHED") state.phase = "ABANDONED";
    [resultsModal, redflagModal, pauseModal, liveStrategyModal].forEach((m) => { if (m) m.classList.add("hidden"); });
  }

  function confirmLeaveSoloRace() {
    // A career race is kept in the save, so leaving it is not a loss
    if (champ || !raceInProgress() || !setupModal.classList.contains("hidden")) return true;
    return window.confirm("Hay una carrera en curso y se perderá. ¿Continuar?");
  }

  function createRoom(code = null, data = null) {
    if (!window.FMLobbyCore || !window.FMNet2P) {
      lobbyToast("La sala 2J no está disponible en este navegador", "warn");
      return;
    }
    if (!FMNet2P.isSupported()) {
      lobbyToast("La sala 2J necesita abrir el juego por HTTPS o desde localhost", "warn");
      return;
    }
    if (mpSession.role !== "none") {
      lobbyToast("Ya estás en una sala", "warn");
      return;
    }
    const restore = data && data.core ? data.core : null;
    if (!restore) {
      if (!confirmLeaveSoloRace()) return;
      parkRace();
      openSetup(false);
    }
    lobby.prev = { gameMode, selectedTeamId, binottoSeasonLen };
    mpSession.role = "host";
    lobby.core = FMLobbyCore.createHost({
      send: (m) => FMNet2P.send(m),
      change: onLobbyChange,
      log: lobbyLog,
      launch: () => startLobbyRace(),
      now: () => Date.now(),
      teamExists: (id) => TEAMS.some((t) => t.id === id),
      totalLaps: () => currentCircuit.totalLaps,
      makeForecast: () => lobbyMakeForecast(),
      restore,
    });
    if (!restore) {
      const chkT34El = document.getElementById("chk-t34-mode");
      const calIdx = getActiveCalendarCircuits().indexOf(currentCircuit);
      if (gameMode === "single" && calIdx >= 0) selectedCircuitIdx = calIdx;
      lobby.core.setMpMode(mpSession.mpMode);
      lobby.core.setFormat({
        gameMode,
        seasonLen: binottoSeasonLen,
        t34: !!(chkT34El && chkT34El.checked),
        circuitId: lobbyCalendarCircuitId(),
      });
      if (myTeamConfig && myTeamConfig.enabled) lobby.core.setMyTeam(myTeamConfig);
    }
    mpSession.mpMode = lobby.core.snap().mpMode;
    lobbyRoomCode = code || null;
    FMNet2P.hostRoom(mpSession.mpMode, onNetEvent, { code: code || undefined });
    persistLobby();
    renderLobby();
  }

  function joinRoom(raw) {
    if (!window.FMLobbyCore || !window.FMNet2P) {
      lobbyToast("La sala 2J no está disponible en este navegador", "warn");
      return;
    }
    if (!FMNet2P.isSupported()) {
      lobbyToast("La sala 2J necesita abrir el juego por HTTPS o desde localhost", "warn");
      return;
    }
    if (mpSession.role !== "none") {
      lobbyToast("Ya estás en una sala", "warn");
      return;
    }
    const clean = FMNet2P.normalizeCode(raw);
    if (!clean) {
      lobbyToast("El código de sala debe tener 10 caracteres (FM-XXXXX-XXXXX)", "warn");
      return;
    }
    if (!confirmLeaveSoloRace()) return;
    parkRace();
    openSetup(false);
    lobby.prev = { gameMode, selectedTeamId, binottoSeasonLen };
    mpSession.role = "guest";
    lobby.core = FMLobbyCore.createGuest({
      send: (m) => FMNet2P.send(m),
      change: onLobbyChange,
      log: lobbyLog,
      now: () => Date.now(),
    });
    lobbyRoomCode = FMNet2P.formatCode(clean);
    FMNet2P.joinRoom(clean, onNetEvent);
    persistLobby();
    renderLobby();
  }

  function leaveRoom(notify = true) {
    if (mpSession.role === "host") saveRaceCheckpoint(); // before gameMode is restored
    const core = lobby.core;
    if (core && notify) {
      try {
        if (mpSession.role === "guest") core.leave();
        else core.close();
      } catch (_) {}
    }
    setTimeout(() => {
      if (window.FMNet2P && mpSession.role === "none") FMNet2P.disconnect();
    }, 150);

    mpSession.role = "none";
    lobby.core = null;
    lobbyRoomCode = null;
    remoteHostMyTeamConfig = null;
    guestMyTeamConfig = null;
    guestPlansNet = [null, null];
    try { sessionStorage.removeItem(LOBBY_SESSION_KEY); } catch (_) {}
    returnBinottoPreGpBar();
    if (lobby.prev) {
      gameMode = lobby.prev.gameMode;
      selectedTeamId = lobby.prev.selectedTeamId;
      binottoSeasonLen = lobby.prev.binottoSeasonLen;
    }
    abandonRace();
    lobby.prev = null;
    lobby.target = null;
    lobby.lines = [];
    lobby.dismissedEp = null;
    lobby.resultsEp = null;
    guestFollowSince = 0;
    guestResultsSince = 0;
    document.querySelectorAll("#mode-picks .m-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === gameMode));
    rebuildActiveTeamsGrid();
    openSetup(false);
    lobbyClose();
    updateMpHud();
  }

  // Host-side format changes go through the existing mode/seasonLen/T-34 controls
  function lobbyApplyFormat(patch) {
    if (mpSession.role !== "host" || !lobby.core || !patch) return;
    if (patch.gameMode) {
      const b = document.querySelector(`#mode-picks .m-btn[data-mode="${patch.gameMode}"]`);
      if (b) b.click();
    }
    if (patch.seasonLen) {
      const p = document.querySelector(`#binotto-len-picks .bcb-pill[data-len="${Number(patch.seasonLen)}"]`);
      if (p) p.click();
    }
    if (typeof patch.t34 === "boolean") {
      const chk = document.getElementById("chk-t34-mode");
      if (chk) {
        chk.checked = patch.t34;
        if (chk.onchange) chk.onchange();
      }
    }
    const chkT34El = document.getElementById("chk-t34-mode");
    lobby.core.setFormat({
      gameMode,
      seasonLen: binottoSeasonLen,
      t34: !!(chkT34El && chkT34El.checked),
      circuitId: lobbyCalendarCircuitId(),
    });
  }

  const lobbyActions = {
    create: () => createRoom(),
    join: (code) => joinRoom(code),
    leave: () => { if (mpSession.role !== "none") leaveRoom(true); },
    setMpMode: (m) => {
      if (mpSession.role !== "none" && mpSession.role !== "host") return;
      mpSession.mpMode = m === "coop" ? "coop" : "rivals";
      if (lobby.core && mpSession.role === "host") lobby.core.setMpMode(mpSession.mpMode);
      if (window.FMNet2P) FMNet2P.setMpMode(mpSession.mpMode);
    },
    getMpMode: () => mpSession.mpMode,
    setFormat: (patch) => lobbyApplyFormat(patch),
    setCircuit: (id) => {
      if (mpSession.role !== "host" || !lobby.core) return;
      const cal = getActiveCalendarCircuits();
      const c = cal.find((x) => x.id === id) || CIRCUITS.find((x) => x.id === id);
      if (!c) return;
      const idx = cal.indexOf(c);
      if (idx >= 0) selectedCircuitIdx = idx;
      cachedCircuitWeather = { circuitId: null, actual: null };
      setCircuit(c);
      lobby.core.setCircuit(c.id);
    },
    confirmCircuit: () => {
      if (!lobby.core) return;
      if (mpSession.role === "host" && !confirmOverwriteCareer()) return;
      lobby.core.confirmCircuit();
    },
    back: () => { if (lobby.core) lobby.core.back(); },
    pickTeam: (id) => {
      if (!lobby.core) return;
      if (mpSession.role === "host") {
        const cfg = id === "myteam_p1" && myTeamConfig && myTeamConfig.enabled ? myTeamConfig : null;
        if (lobby.core.pickTeam(id, cfg)) {
          selectedTeamId = id;
          const t = TEAMS.find((x) => x.id === id);
          if (t) document.documentElement.style.setProperty("--team-accent", t.color);
        }
      } else if (mpSession.role === "guest") {
        const snap = lobby.core.snap();
        if (snap && snap.stage === "teams") lobby.core.pickTeam(id);
        else {
          lobby.core.setFav(id);
          renderLobby();
        }
      }
    },
    openMyTeam: () => openMyTeamModal(mpSession.role === "guest"),
    setReady: (b) => { if (lobby.core) lobby.core.setReady(!!b); },
    setPlans: (plans) => { if (lobby.core) lobby.core.setPlans(plans); },
    react: (i) => {
      if (!lobby.core) return;
      lobby.core.react(i);
      if (window.FMLobbyUI) FMLobbyUI.showReaction(i, true);
    },
    resumeSaved: (kind) => {
      const btn = document.getElementById(kind === "binotto" ? "btn-resume-binotto" : "btn-resume-champ");
      if (btn) btn.click();
    },
    savedInfo: () => {
      const champSaved = loadChampionshipState();
      const binSaved = loadBinottoState();
      const nameOf = (id) => {
        const t = BASE_TEAMS.find((x) => x.id === id);
        return t ? t.name : (id || "—");
      };
      return {
        championship: champSaved
          ? `${nameOf(champSaved.selectedTeamId)} · Ronda ${champSaved.champ.roundIdx + 1}/${CIRCUITS.length}`
          : null,
        binotto: binSaved
          ? `${nameOf(binSaved.selectedTeamId)} · Temp ${binSaved.binotto.season || 1} · ${binSaved.binotto.seasonOver ? "Fin de temporada: Consejo Mundial FIA" : `Ronda ${binSaved.binotto.roundIdx + 1}/${binSaved.binotto.calendarIds.length}`}`
          : null,
      };
    },
    openFactory: () => openFactoryModal(),
    closeToGame: () => lobbyClose(),
    teams: () => TEAMS,
    circuits: () => getActiveCalendarCircuits(),
    circuit: (id) => CIRCUITS.find((c) => c.id === id) || null,
    miniSvg: (points) => buildMiniCircuitSVG(points),
    traitBadges: (traits) => formatTraitBadges(traits),
    drawWeather: (cv, fc, laps) => FMPlanner.drawWeatherChart(cv, fc, laps, 0, false),
  };

  function onNetEvent(evt) {
    if (!evt) return;
    if (evt.type === "code") {
      lobbyRoomCode = evt.roomCode || lobbyRoomCode;
      lobbyLine("📡 Sala creada. Comparte el código con tu amigo.");
      persistLobby();
    } else if (evt.type === "connected") {
      if (lobby.core) lobby.core.setConnected(true);
      lobbyLine(mpSession.role === "host" ? "🔗 Invitado conectado" : "🔗 Conectado al anfitrión");
    } else if (evt.type === "disconnected") {
      if (lobby.core) lobby.core.setConnected(false);
      lobbyLine("⚠️ Conexión P2P cerrada");
    } else if (evt.type === "error") {
      lobbyLine("❌ " + (evt.message || "Error P2P"));
    } else if (evt.type === "full_wait") {
      const msg = "La sala tiene a otro jugador conectado; reintentando unos segundos…";
      lobbyToast(msg, "warn");
      lobbyLine(msg);
    } else if (evt.type === "full") {
      onLobbyChange("full");
      return;
    } else if (evt.type === "data") {
      handleNetMessage(evt.payload);
    }
    renderLobby();
    updateMpHud();
  }

  // Reopen a room saved in this tab (3 h max)
  function restoreLobbySession() {
    let data = null;
    try { data = JSON.parse(sessionStorage.getItem(LOBBY_SESSION_KEY) || "null"); } catch (_) { data = null; }
    if (!data || typeof data.code !== "string" || typeof data.savedAt !== "number" ||
        Date.now() - data.savedAt > LOBBY_SESSION_MAX_AGE_MS) {
      try { sessionStorage.removeItem(LOBBY_SESSION_KEY); } catch (_) {}
      return;
    }
    if (!window.FMLobbyCore || !window.FMNet2P) return;
    data = FMLobbyCore.cleanSaved(data);
    if (!data) return;
    if (data.role === "guest") {
      joinRoom(data.code);
      lobbyOpen();
      return;
    }
    if (data.role !== "host") return;

    if (data.gameMode === "championship" || data.gameMode === "binotto") {
      const stored = data.gameMode === "binotto" ? loadBinottoState() : loadChampionshipState();
      const career = stored && (stored.binotto || stored.champ);
      if (career && validSavedRace(stored, career, careerCalendarIds(career))) {
        try { sessionStorage.removeItem(LOBBY_SESSION_KEY); } catch (_) {}
        window.alert("La carrera quedó guardada. Termínala en solitario y vuelve a crear la sala.");
        return;
      }
    }

    if (["single", "championship", "binotto"].indexOf(data.gameMode) !== -1) gameMode = data.gameMode;
    if (data.champ) {
      data.champ = FMLobbyCore.sanitizeCareer(data.champ, data.gameMode === "binotto" ? "binotto" : "championship");
    }
    const seasonLen = Number(data.seasonLen);
    if (Number.isInteger(seasonLen) && seasonLen >= 1 && seasonLen <= 50) binottoSeasonLen = seasonLen;
    if (typeof data.selectedTeamId === "string" && /^[A-Za-z0-9_\-]{1,40}$/.test(data.selectedTeamId)) {
      selectedTeamId = data.selectedTeamId;
    }
    const chkT34El = document.getElementById("chk-t34-mode");
    if (chkT34El) chkT34El.checked = !!data.t34;
    document.querySelectorAll("#mode-picks .m-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === gameMode));
    document.querySelectorAll("#binotto-len-picks .bcb-pill").forEach((p) => p.classList.toggle("active", Number(p.dataset.len) === binottoSeasonLen));
    const cir = CIRCUITS.find((c) => c.id === data.circuitId);
    if (cir) {
      setCircuit(cir);
      selectedCircuitIdx = gameMode === "single" ? Math.max(0, CIRCUITS.indexOf(cir)) : 0;
    }
    rebuildActiveTeamsGrid();
    const pf = data.pendingForecast;
    pendingForecast = pf && typeof pf === "object" && Array.isArray(pf.forecast) && pf.forecast.length &&
      Array.isArray(pf.actual) && pf.actual.length ? pf : null;
    createRoom(data.code, data);

    const stage = data.stage;
    if (lobby.core && stage !== "room" && stage !== "circuit" && data.champ && gameMode !== "single") {
      champ = data.champ;
      binotto = gameMode === "binotto" ? data.champ : null;
      if (binotto) binotto.active = true;
      rebuildActiveTeamsGrid();
      btnStandings.classList.remove("hidden");
      if (resumeSeasonOver()) return; // the FIA council is shown instead of the lobby
      openSetup(true);
    } else if (lobby.core && ["strategy", "grid", "race", "results"].includes(stage)) {
      lobby.core.returnTo("strategy", { round: null, teamsLocked: false, circuitId: currentCircuit.id, gameMode, seasonLen: binottoSeasonLen, hostTeamId: selectedTeamId });
    }
    lobbyOpen();
  }

  if (btnMpTop) btnMpTop.onclick = () => lobbyOpen();
  if (btnMpWiz) btnMpWiz.onclick = () => lobbyOpen();

  elTiming.addEventListener("click", (e) => {
    const row = e.target.closest(".t-row[data-car-id]");
    if (!row) return;
    const carId = row.dataset.carId;
    if (viewMode === "3d" && window.FMView3D && typeof FMView3D.focusDriver === "function") {
      document.querySelectorAll("#cam-pills .c-pill").forEach((x) => x.classList.remove("active"));
      FMView3D.focusDriver(carId);
    }
  });

  function frame(ts) {
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    const isGuest = mpSession.role === "guest";
    const effSpeed = isGuest ? (state ? (state._netSpeedMult || 1) : 1) : speedMult;
    if (isGuest) {
      if (state && state.phase === "RACING" && !state.paused && effSpeed > 0) {
        state.cars.forEach((c) => {
          if (c.pitState === "TRACK" && !c.dnf && !c.finished) {
            const lapFrac = ((c.progress % 1) + 1) % 1;
            const cf = cornerSpeedFactor(lapFrac) / 0.84;
            c.progress += (c._netSpeed || 0) * cf * dt * 2.4 * effSpeed;
          }
          c.lateral += ((c.targetLateral ?? c.lateral) - c.lateral) * Math.min(1, dt * 6);
        });
        _frameSorted = null;
      }
    } else {
      stepSimulation(dt);
      if (mpSession.role === "host" && window.FMNet2P && FMNet2P.getState().connected &&
          state && (state.phase === "LIGHTS" || state.phase === "RACING" || state.phase === "RED_FLAG")) {
        mpSession.netAccum += dt;
        const snapInterval = FMNet2P.getState().transport === "Relay" ? 0.095 : 0.066;
        if (mpSession.netAccum >= snapInterval) {
          mpSession.netAccum = 0;
          sendStateSnap();
        }
      }
    }
    const droneActive = !!(state && state.phase === "RACING" && !state.paused && effSpeed > 0 && setupModal.classList.contains("hidden") && resultsModal.classList.contains("hidden"));
    if (window.FMAudio) {
      if (typeof FMAudio.updateRaceAudio === "function") {
        if (!droneActive || !state || !state.cars.length) {
          FMAudio.updateRaceAudio(null);
        } else {
          const camInfo = (viewMode === "3d" && window.FMView3D && typeof FMView3D.getCameraInfo === "function")
            ? FMView3D.getCameraInfo()
            : { camMode: "orbit", focusedCarId: null };
          const isChase = viewMode === "3d" && camInfo.camMode !== "orbit";
          const sortedNow = getSortedCars();
          const pCars = state.cars.filter((x) => x.isPlayer);
          let focusCar = sortedNow[0];
          if (isChase) {
            if (camInfo.camMode === "driver" && camInfo.focusedCarId) {
              focusCar = state.cars.find((x) => x.id === camInfo.focusedCarId) || sortedNow[0];
            } else if (camInfo.camMode === "p1" && pCars[0]) focusCar = pCars[0];
            else if (camInfo.camMode === "p2" && pCars[1]) focusCar = pCars[1];
            else focusCar = sortedNow[0];
          }
          // Detect Start/Finish main-straight fly-bys for stereo Doppler pass-by in Orbit cam
          let flyByCount = 0;
          for (let i = 0; i < state.cars.length; i++) {
            const c = state.cars[i];
            const curLapFloor = Math.floor(Math.max(0, c.progress));
            if (c._audioLap !== undefined && curLapFloor > c._audioLap && !c.dnf && c.pitState === "TRACK") {
              flyByCount++;
            }
            c._audioLap = curLapFloor;
          }
          const focusActive = focusCar && !focusCar.dnf;
          const focusFrac = focusCar ? (((focusCar.progress % 1) + 1) % 1) : 0;
          const focusSpeedRatio = focusActive ? cornerSpeedFactor(focusFrac) * (focusCar.punctured ? 0.58 : 1.0) : 0.4;
          FMAudio.updateRaceAudio({
            active: focusActive || !isChase,
            camMode: isChase ? "chase" : "orbit",
            speedMult,
            safetyCar: !!(state.safetyCar || state.vsc),
            isWet: state.weather >= WET_LIGHT,
            speedRatio: focusSpeedRatio,
            drsActive: !!(focusCar && focusCar.drsActive),
            ersAttack: !!(focusCar && focusCar.ersMode === "attack" && focusCar.ers > 2),
            inPit: !!(focusCar && (focusCar.pitState === "PIT_IN" || focusCar.pitState === "PIT_OUT")),
            inPitBox: !!(focusCar && focusCar.pitState === "PIT_BOX"),
            flyByCount,
            flyByFast: !(state.safetyCar || state.vsc),
          });
        }
      } else {
        let leadSpeedRatio = 1.0;
        if (droneActive && state.cars.length) {
          const leadFrac = ((getLeaderProgress() % 1) + 1) % 1;
          leadSpeedRatio = cornerSpeedFactor(leadFrac);
        }
        FMAudio.updateEngineDrone(droneActive, leadSpeedRatio, speedMult);
      }
    }
    if (viewMode === "3d" && window.FMView3D) {
      FMView3D.render(state, currentCircuit, trackLUT, sampleTrack, samplePitLane, getSortedCars);
    } else {
      renderTrack();
    }
    uiTickAccum += dt;
    if (uiTickAccum >= 0.15) {
      uiTickAccum = 0;
      if (state && !state.paused && effSpeed !== 0 && setupModal.classList.contains("hidden")) {
        updateTimingUI();
      }
    }
    fmLog("tick", fmTickView(effSpeed, isGuest));
    if (state && state._ckptDirty) {
      state._ckptDirty = false;
      saveRaceCheckpoint();
    }
  }

  // One exception must not kill the rAF loop for good
  let lastLoopErrorLogAt = 0;
  function reportLoopError(e) {
    const now = Date.now();
    if (now - lastLoopErrorLogAt < 5000) return;
    lastLoopErrorLogAt = now;
    fmLog("anomaly", "LOOP_ERROR", String(e && e.message), { severity: "error" });
    console.error(e);
  }

  function loop(ts) {
    try { frame(ts); } catch (e) { reportLoopError(e); }
    requestAnimationFrame(loop);
  }

  // Keep-alive tick when Host alt-tabs (browsers pause requestAnimationFrame on hidden tabs)
  setInterval(() => {
    try {
      if (typeof document === "undefined" || !document.hidden) return;
      if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
      if (state.phase === "RACING" && !state.paused && speedMult > 0) {
        stepSimulation(0.1);
        lastTs = 0;
        sendStateSnap();
        fmLog("tick", fmTickView(speedMult, false));
      } else if (state.phase === "LIGHTS" || state.phase === "RED_FLAG") {
        sendStateSnap();
      }
    } catch (e) { reportLoopError(e); }
  }, 100);

  rebuildActiveTeamsGrid();
  updateMpHud();
  resizeCanvas();
  setViewMode(window.THREE && window.FMView3D ? "3d" : "2d");
  if (window.FMNet2P) fmLog("attachNet", window.FMNet2P);
  if (window.FMLobbyUI) FMLobbyUI.init(lobbyActions);
  openSetup(false);
  restoreLobbySession();
  setInterval(() => {
    if (lobby.core) {
      const silentMs = lobbyNet().lastRxAgoMs;
      if (mpSession.role === "host" && silentMs !== null && silentMs > 3000) lobby.core.guestSilent();
      lobby.core.tick();
    }
    if (window.FMLobbyUI) FMLobbyUI.renderConn(lobbyNet());
    updateMpHud();
    followHostTick();
  }, 250);
  requestAnimationFrame(loop);
})();
