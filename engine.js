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
  const RK = FMRace.K; // race tuning (race.js)
  const CH = FMCaos.K; // chaos bar tuning (caos.js)
  // Old saves: converted once into a career slot, never written nor deleted
  const CHAMP_STORAGE_KEY = "fm26_championship_v1";
  const BINOTTO_STORAGE_KEY = "fm26_binotto_v1";
  const MIGRATED_KEY = "fm26_migrated_v2";
  const CAREER_SLOTS = [1, 2, 3];
  const PREFS_KEY = "fm26_prefs_v1";
  const MYTEAM_STORAGE_KEY = "fm26_myteam_v1";
  const BASE_TEAMS = JSON.parse(JSON.stringify(TEAMS));

  function careerKey(slot) {
    return `fm26_career_${slot}`;
  }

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
  function sanitizeSavedGame(parsed) {
    if (!parsed || typeof parsed !== "object" || !window.FMRules || !window.FMLobbyCore) return null;
    const core = window.FMLobbyCore;
    const career = FMRules.sanitizeCareer(parsed.career);
    if (!career) return null;
    if (career.wx) career.wx = core.cleanSaved(career.wx);
    const teamId = typeof parsed.selectedTeamId === "string" && /^[A-Za-z0-9_\-]{1,40}$/.test(parsed.selectedTeamId)
      ? parsed.selectedTeamId
      : "ferrari";
    return {
      career,
      selectedTeamId: teamId,
      myTeamConfig: core.sanitizeSavedMyTeam(parsed.myTeamConfig),
      guestMyTeamConfig: core.sanitizeMyTeam(parsed.guestMyTeamConfig, "myteam_p2"),
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
      // Race checkpoint: validated again by validSavedRace before it is used
      race: parsed.race && typeof parsed.race === "object" ? core.cleanSaved(parsed.race) : null,
    };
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
  function restoreMyTeam() {
    const own = loadMyTeamConfig();
    if (own) myTeamConfig = own;
    else myTeamConfig.enabled = false;
  }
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
    extrasNet: null, // extras of the running race or lobby (guest side)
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
      copy.gpDone = false;
      if (copy.roundIdx >= c.calendarIds.length - 1) copy.seasonOver = true;
      else copy.roundIdx++;
    }
    return copy;
  }

  function saveCareer() {
    if (!champ || !champ.active || !careerSlot || mpSession.role === "guest") return;
    try {
      saveGameData(careerKey(careerSlot), JSON.stringify({
        career: careerForSave(champ),
        race: raceCheckpoint(),
        selectedTeamId,
        myTeamConfig,
        guestMyTeamConfig,
        savedAt: Date.now(),
      }));
    } catch (e) {
      fmLog("anomaly", "SAVE_FAILED", "saveCareer: " + (e && e.name), { severity: "error" });
    }
  }

  function loadCareerSlot(slot) {
    try {
      const raw = localStorage.getItem(careerKey(slot));
      return raw ? sanitizeSavedGame(JSON.parse(raw)) : null;
    } catch (_) {
      return null;
    }
  }

  function clearCareerSlot(slot) {
    delete saveStamps[careerKey(slot)];
    try { localStorage.removeItem(careerKey(slot)); } catch (_) {}
  }

  function slotIsEmpty(slot) {
    try { return localStorage.getItem(careerKey(slot)) === null; } catch (_) { return true; }
  }

  // Slot for a brand new career; asks before replacing one. Null when the player says no.
  function pickSlotForNew() {
    const free = CAREER_SLOTS.find(slotIsEmpty);
    if (free) return free;
    const oldest = CAREER_SLOTS.map((slot) => ({ slot, saved: loadCareerSlot(slot) }))
      .sort((a, b) => (a.saved ? a.saved.savedAt : 0) - (b.saved ? b.saved.savedAt : 0))[0];
    const name = oldest.saved ? `${teamNameOf(oldest.saved)} (temporada ${oldest.saved.career.season})` : "una partida dañada";
    return window.confirm(`No quedan espacios de guardado. ¿Reemplazar la partida más antigua: ${name}? No se puede deshacer.`) ? oldest.slot : null;
  }

  // Championship and Binotto saves of older versions become careers once; the originals stay untouched
  function migrateOldSaves() {
    let done = {};
    try { done = JSON.parse(localStorage.getItem(MIGRATED_KEY) || "{}") || {}; } catch (_) {}
    [["champ", CHAMP_STORAGE_KEY, "championship"], ["binotto", BINOTTO_STORAGE_KEY, "binotto"]].forEach(([field, key, kind]) => {
      if (done[field]) return;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const old = FMLobbyCore.sanitizeCareer(parsed[field], kind);
        const teamId = FMLobbyCore.isId(parsed.selectedTeamId) ? parsed.selectedTeamId : "ferrari";
        const career = old && (kind === "binotto" ? FMRules.migrateBinotto(old, teamId) : FMRules.migrateChampionship(old));
        const slot = CAREER_SLOTS.find(slotIsEmpty);
        if (career && !slot) setTimeout(() => lobbyToast("Hay una partida antigua sin convertir: libera un espacio y recarga", "warn"), 1200);
        if (!career || !slot) return;
        localStorage.setItem(careerKey(slot), JSON.stringify({
          career, race: parsed.race || null, selectedTeamId: teamId, myTeamConfig: parsed.myTeamConfig || null, savedAt: parsed.savedAt || Date.now(),
        }));
        done[field] = Date.now();
        localStorage.setItem(MIGRATED_KEY, JSON.stringify(done));
        fmLog("event", "SAVE_MIGRATED", null, { from: kind, slot, round: career.roundIdx + 1, season: career.season });
      } catch (e) {
        fmLog("anomaly", "MIGRATION_FAILED", `${kind}: ${e && e.message}`, { severity: "error" });
      }
    });
  }

  // ===== PREFERENCES (last quick race, start speed) =====
  const prefs = { circuitId: null, teamId: null, extras: null, cfg: null, startSpeed: 1 };
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
      if (!p || typeof p !== "object") return;
      if (FMLobbyCore.isId(p.circuitId)) prefs.circuitId = p.circuitId;
      if (FMLobbyCore.isId(p.teamId)) prefs.teamId = p.teamId;
      if (p.extras) prefs.extras = FMRules.sanitizeExtras(p.extras);
      if (p.cfg) prefs.cfg = FMRules.sanitizeConfig(p.cfg);
      if ([1, 2, 4, 8].includes(p.startSpeed)) prefs.startSpeed = p.startSpeed;
    } catch (_) {}
  }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
  }

  // ===== GLOBAL & CAREER STATE =====
  let gameMode = "single"; // single | career
  let champ = null; // running career (rules.js shape); null in a single race and on the guest side
  let careerSlot = null;
  let careerMeta = null; // what an unstarted lobby career was created with
  let netCareer = null; // guest's copy of the host career
  let netCanBuy = false;
  let netSeasonEnd = false;
  let quickExtras = FMRules.sanitizeExtras({});
  let newCfg = FMRules.sanitizeConfig({ ...FMRules.PRESETS[1], preset: FMRules.PRESETS[1].id });
  let seasonEnd = null; // { offers, jobId, extras } while the council is open
  let guestForecast = null; // radar of the rival guest, same real weather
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
  function syncInstallButtons(visible) {
    if (btnInstallPwa) btnInstallPwa.classList.toggle("hidden", !visible);
    refreshMenu();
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
      btnAudioToggle.textContent = FMAudio.isMuted() ? "🔇 Sonido" : "🔊 Sonido";
    }
    btnAudioToggle.onclick = () => {
      if (!window.FMAudio) return;
      FMAudio.init();
      const muted = FMAudio.toggleMute();
      btnAudioToggle.textContent = muted ? "🔇 Sonido" : "🔊 Sonido";
    };
  }
  const initAudioOnce = () => {
    if (window.FMAudio) FMAudio.init();
  };
  window.addEventListener("pointerdown", initAudioOnce, { once: true });
  window.addEventListener("keydown", initAudioOnce, { once: true });
  // iOS only unlocks audio on touch/click gestures: retry on every tap until it runs
  const unlockAudioTap = () => { if (window.FMAudio && typeof FMAudio.unlock === "function") FMAudio.unlock(); };
  window.addEventListener("touchend", unlockAudioTap, { passive: true });
  window.addEventListener("click", unlockAudioTap, { passive: true });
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

    fillCareerTeams();
    syncTeamsFromMode();
  }

  // ===== CAREER HELPERS =====

  function mgmtOn() {
    return !!(champ && champ.mgmt);
  }
  function viewCareer() {
    return mpSession.role === "guest" ? netCareer : champ;
  }
  function mySide() {
    return mpSession.role === "guest" ? "guest" : "host";
  }
  function curExtras() {
    if (mpSession.role === "guest") return mpSession.extrasNet || quickExtras;
    return champ ? champ.extras : quickExtras;
  }
  function ruleOn(id) {
    return FMRules.rule(champ, curExtras(), id);
  }
  // Difficulty: Easy = the engineer suggests plans, tires and stops. Normal = only facts and open questions.
  function easyMode() {
    return curExtras().easy === true;
  }
  function cannonMode() {
    return curExtras().cannon || "off";
  }
  // Which human runs this car: "host", "guest" or null for the AI
  function sideOfCar(c) {
    if (!c) return null;
    if (c.teamId === selectedTeamId) return mpSession.role !== "none" && mpSession.mpMode === "coop" && c.driverIdx === 1 ? "guest" : "host";
    return mpSession.role !== "none" && mpSession.mpMode !== "coop" && c.teamId === mpSession.guestTeamId ? "guest" : null;
  }
  // With management shells are bought; without it each player gets two per race (one each in co-op)
  function ammoOf(side) {
    if (!side || cannonMode() === "off") return 0;
    if (mgmtOn()) return champ.accounts[side] ? champ.accounts[side].t34Ammo : 0;
    return state && state.ammo ? state.ammo[side] : 0;
  }
  function spendAmmo(side) {
    if (mgmtOn()) champ.accounts[side].t34Ammo--;
    else state.ammo[side]--;
  }
  function isLastRound() {
    return !!(champ && champ.roundIdx >= champ.calendarIds.length - 1);
  }
  function pointsMult() {
    let m = champ && isLastRound() && ruleOn("doubleFinale") ? 2 : 1;
    if (ruleOn("sprintBonus")) m *= 1.35;
    return m;
  }
  function pointsFor(c, idx, mult) {
    if (c.dnf) return 0;
    return Math.round(((POINTS_SYSTEM[idx] || 0) + (idx < 10 && state.fastestLap.code === c.code ? 1 : 0)) * mult);
  }
  function teamNameOf(saved) {
    const id = saved.selectedTeamId;
    if (id === "myteam_p1" && saved.myTeamConfig) return saved.myTeamConfig.name;
    const t = BASE_TEAMS.find((x) => x.id === id);
    return t ? t.name : id;
  }
  function modeLabel(c = viewCareer()) {
    if (gameMode === "single" || !c) return gameMode === "single" ? "Carrera rápida" : "Modo Carrera";
    const p = FMRules.PRESETS.find((x) => x.id === c.preset);
    return `Carrera ${p ? p.name : ""}`.trim();
  }

  function getActiveCalendarCircuits() {
    if (gameMode !== "career") return CIRCUITS;
    const c = viewCareer();
    const ids = c ? c.calendarIds : (BINOTTO_CALENDARS[newCfg.len] || BINOTTO_CALENDARS[12]);
    const list = ids.map((id) => CIRCUITS.find((x) => x.id === id)).filter(Boolean);
    return list.length ? list : CIRCUITS;
  }

  function syncTeamsFromMode() {
    const c = viewCareer();
    const dev = gameMode === "career" && c && c.mgmt ? c.teamsDev : null;
    TEAMS.forEach((t) => {
      const src = (dev && dev[t.id]) || BASE_TEAMS.find((b) => b.id === t.id) || t._baseStats;
      if (!src) return;
      t.carPerf = src.carPerf;
      t.reliability = src.reliability ?? 85;
      t.pitSkill = src.pitSkill;
      t.strategyIQ = src.strategyIQ;
    });
  }

  // A My Team created later still needs its entries in the running career
  function fillCareerTeams() {
    if (!champ) return;
    TEAMS.forEach((t) => {
      if (!champ.teamsDev[t.id]) {
        champ.teamsDev[t.id] = { carPerf: t.carPerf, reliability: t.reliability ?? 85, pitSkill: t.pitSkill, strategyIQ: t.strategyIQ, greyPartId: null };
      }
      if (champ.teamPts[t.id] === undefined) champ.teamPts[t.id] = 0;
      t.drivers.forEach((d) => { if (champ.driverPts[d.code] === undefined) champ.driverPts[d.code] = 0; });
    });
  }

  function syncAccounts() {
    if (!champ) return;
    fillCareerTeams();
    const twoP = mpSession.role === "host";
    const coop = twoP && mpSession.mpMode === "coop";
    // The rival's team comes from the room, never from a stale default: a wrong id would drop his account
    if (twoP && !coop) {
      const snap = lobby.core && lobby.core.snap();
      const kept = champ.mgmt && champ.mp === "rivals" && champ.accounts.guest ? champ.accounts.guest.teamId : null;
      mpSession.guestTeamId = (snap && snap.guest.teamId) || kept;
    }
    FMRules.ensureAccounts(champ, {
      hostTeamId: selectedTeamId,
      guestTeamId: twoP && !coop ? mpSession.guestTeamId : null,
      mp: twoP ? (coop ? "coop" : "rivals") : null,
      teams: TEAMS,
    }, Math.random);
  }

  function createCareer(cfg) {
    gameMode = "career";
    champ = null;
    syncTeamsFromMode();
    champ = FMRules.newCareer({
      config: cfg,
      teams: TEAMS,
      seasonLen: cfg.len,
      calendarIds: [...(BINOTTO_CALENDARS[cfg.len] || BINOTTO_CALENDARS[12])],
    });
    syncAccounts();
    syncTeamsFromMode();
    if (careerSlot) delete saveStamps[careerKey(careerSlot)]; // a new career may replace the stored one
    fmLog("event", "CAREER_INIT", null, { preset: champ.preset, mgmt: champ.mgmt, shady: champ.shady, extras: { ...champ.extras }, teamId: selectedTeamId, seasonLen: cfg.len, mp: champ.mp });
    updateBudgetHud();
  }

  function updateBudgetHud() {
    const c = viewCareer();
    const acc = c && c.mgmt ? c.accounts[mySide()] : null;
    if (btnFactoryTop) btnFactoryTop.classList.toggle("hidden", !acc);
    if (!acc || !hudBudgetPill) return;
    const ammo = c.extras.cannon !== "off" ? ` · 🎯${acc.t34Ammo}` : "";
    hudBudgetPill.textContent = `${FMMenus.money(acc.budgetM)}${ammo}`;
  }

  // ===== PURCHASES (the host applies every account; the guest only asks) =====
  let manageTab = "factory";
  let managePrevPaused = null;
  const pendingActs = new Map(); // guest: id -> { act, at, tries }
  const facAcks = new Map(); // host: id -> ack already given, kept across reloads
  try { (JSON.parse(sessionStorage.getItem("fm26_facacks")) || []).forEach((a) => facAcks.set(a.id, a)); } catch (_) {}
  let careerSeq = Date.now();
  let lastCareerSyncAt = 0;

  function canBuyNow() {
    return mpSession.role === "guest" ? netCanBuy : !raceInProgress();
  }

  function applyCareerAct(side, act) {
    const before = champ && champ.accounts[side] ? champ.accounts[side].budgetM : null;
    const res = raceInProgress() || !champ
      ? { ok: false, reason: "race", costM: 0 }
      : FMRules.apply(champ, side, act, Math.random);
    fmLog("event", res.ok ? "FACTORY_ACTION" : "FACTORY_REJECTED", null, {
      side, action: act, reason: res.reason || null, note: res.note || null, costM: res.costM || 0,
      budgetBefore: before, budgetAfter: champ && champ.accounts[side] ? champ.accounts[side].budgetM : null,
    });
    if (res.ok) afterCareerChange(act);
    return res;
  }

  function afterCareerChange(act = "") {
    syncTeamsFromMode();
    if (/^(strategyIQ|staff-strat|unstaff-strat|market-)/.test(act)) refreshRadars();
    saveCareer();
    sendCareerSync();
    renderCareerViews();
  }

  function refreshRadars() {
    if (raceInProgress() || !champ || champ.gpDone || champ.seasonOver) return;
    if (mpSession.role === "host" && lobby.core) lobby.core.refreshForecast();
    else if (mpSession.role === "none") refreshForecastAndPlans(currentCircuit, true);
  }

  function buyAct(act) {
    if (!viewCareer()) return;
    if (mpSession.role === "guest") {
      if ([...pendingActs.values()].some((p) => p.act === act)) return;
      const id = "f" + Math.random().toString(36).slice(2, 12);
      pendingActs.set(id, { act, at: Date.now(), tries: 1 });
      FMNet2P.send({ type: "FAC_CMD", id, act });
      renderCareerViews();
      return;
    }
    notifyBuy(applyCareerAct("host", act), act);
  }

  function notifyBuy(res, act) {
    const c = viewCareer();
    if (!res.ok) lobbyToast(res.reason === "race" ? "Hay un GP en curso" : FMMenus.reasonText(res.reason, res.costM, c && c.accounts[mySide()]), "warn");
    else if (res.note === "scam") lobbyToast("Era una estafa: perdiste el dinero", "warn");
    else if (res.note === "next") lobbyToast("La mejora llega después del próximo GP", "ok");
    else if (!/^(vote-|sponsor-)/.test(act || "")) lobbyToast(FMMenus.actText(c, act, mySide()), "ok");
  }

  function sendCareerSync(ack = null) {
    if (mpSession.role !== "host" || !lobbyConnected()) return;
    lastCareerSyncAt = Date.now();
    const rawCareer = champ ? { ...champ, wx: null } : null;
    const safeCareer = rawCareer && typeof FMRules.redactForRival === "function"
      ? FMRules.redactForRival(rawCareer, "guest")
      : rawCareer;
    FMNet2P.send({ type: "CAREER_SYNC", n: ++careerSeq, canBuy: !raceInProgress(), seasonEnd: !!seasonEnd, career: safeCareer, ack });
  }

  function onFacCmd(msg) {
    let ack = facAcks.get(msg.id);
    if (!ack) {
      const snap = lobby.core && lobby.core.snap();
      const res = snap && snap.stage === "grid" ? { ok: false, reason: "race", costM: 0 } : applyCareerAct("guest", msg.act);
      ack = { id: msg.id, ok: !!res.ok, reason: res.reason || null, note: res.note || null, act: msg.act, costM: res.costM || 0 };
      facAcks.set(msg.id, ack);
      if (facAcks.size > 60) facAcks.delete(facAcks.keys().next().value);
      try { sessionStorage.setItem("fm26_facacks", JSON.stringify([...facAcks.values()])); } catch (_) {}
      // In Rivals mode, teams are strictly secret — ONLY notify teammate purchases in Co-op!
      if (ack.ok && mpSession.mpMode === "coop" && !/^(vote-|sponsor-)/.test(msg.act)) {
        lobbyToast(`Tu compañero: ${FMMenus.actText(champ, msg.act, "guest")}`, "info");
      }
    }
    sendCareerSync(ack);
  }

  function onCareerSync(msg) {
    if (msg.n <= careerSeqSeen) return;
    careerSeqSeen = msg.n;
    netCareer = msg.career;
    netCanBuy = msg.canBuy;
    netSeasonEnd = msg.seasonEnd;
    if (netCareer) {
      try { localStorage.setItem("fm26_mp_guest_backup", JSON.stringify({ career: netCareer, savedAt: Date.now() })); } catch (_) {}
    }
    if (msg.ack && pendingActs.delete(msg.ack.id)) notifyBuy(msg.ack, msg.ack.act);
    syncTeamsFromMode();
    updateBudgetHud();
    renderCareerViews();
    renderResultsReport();
    renderLobby();
  }
  let careerSeqSeen = 0;

  function careerNetTick() {
    const now = Date.now();
    if (mpSession.role === "host") {
      if (champ && !raceInProgress() && now - lastCareerSyncAt > 2500) sendCareerSync();
    } else if (mpSession.role === "guest") {
      pendingActs.forEach((p, id) => {
        if (now - p.at < 1500) return;
        if (p.tries >= 8) {
          pendingActs.delete(id);
          lobbyToast("La compra no llegó al anfitrión. Inténtalo de nuevo.", "warn");
          renderCareerViews();
          return;
        }
        p.at = now;
        p.tries++;
        FMNet2P.send({ type: "FAC_CMD", id, act: p.act });
      });
    } else if (pendingActs.size) pendingActs.clear();
  }

  // ===== CAREER VIEWS (same component for host and guest) =====
  function careerModel() {
    const raw = viewCareer();
    const side = mySide();
    const career = raw && typeof FMRules.redactForRival === "function"
      ? FMRules.redactForRival(raw, side)
      : raw;
    return {
      career,
      who: side,
      canBuy: canBuyNow(),
      teams: TEAMS,
      pending: new Set([...pendingActs.values()].map((p) => p.act)),
      twoP: mpSession.role !== "none",
      otherLabel: mpSession.mpMode === "coop" ? "Compañero" : "Rival",
      teamName: getLocalTeam().name,
    };
  }

  function renderCareerViews() {
    const c = viewCareer();
    updateBudgetHud();
    ["career-hub", "lb-hub"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.classList.toggle("hidden", !c);
      if (c) FMMenus.hub(el, careerModel());
    });
    if (!factoryModal.classList.contains("hidden")) {
      if (c && c.mgmt) FMMenus.manage(document.getElementById("factory-body"), { ...careerModel(), tab: manageTab });
      else closeFactoryModal();
    }
    renderCouncil();
  }

  function openFactoryModal(tab) {
    const c = viewCareer();
    if (!c || !c.mgmt || !c.accounts[mySide()]) return;
    if (typeof tab === "string") manageTab = tab;
    if (mpSession.role !== "guest" && state && state.phase !== "FINISHED" && managePrevPaused === null) {
      managePrevPaused = state.paused;
      state.paused = true;
    }
    factoryModal.classList.remove("hidden");
    renderCareerViews();
  }
  function closeFactoryModal() {
    factoryModal.classList.add("hidden");
    if (managePrevPaused !== null) {
      if (state && state.phase !== "FINISHED") state.paused = managePrevPaused;
      managePrevPaused = null;
    }
  }
  if (btnFactoryTop) btnFactoryTop.onclick = () => openFactoryModal();
  document.getElementById("btn-close-factory").onclick = closeFactoryModal;
  document.getElementById("btn-factory-end").onclick = () => openFactoryModal("factory");

  // ===== END OF SEASON (#fia-vote-modal): champions, goal, FIA votes, extras, job offers =====
  function seasonRng() {
    let s = (champ.season * 7919 + champ.calendarIds.length * 31 + (champ.teamPts[selectedTeamId] || 0)) >>> 0;
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function openSeasonEnd() {
    if (!champ) return;
    if (champ.mgmt && !champ.council) {
      FMRules.openCouncil(champ, TEAMS, Math.random, { session: mpSession.role === "none" ? null : "mp" });
      fmLog("event", "SEASON_END", null, { season: champ.season, wcc: champ.council ? champ.council.wcc : null });
    }
    const mine = champ.council && champ.council.wcc.host;
    seasonEnd = {
      offers: mine && mine.fired ? FMRules.jobOffers(champ, TEAMS, seasonRng()) : null,
      jobId: null,
      extras: { ...champ.extras },
    };
    saveCareer();
    sendCareerSync();
    fiaVoteModal.classList.remove("hidden");
    renderCareerViews();
  }

  // A career saved after its last GP goes straight to the end of season
  function resumeSeasonOver() {
    if (!champ || !champ.seasonOver) return false;
    setupModal.classList.add("hidden");
    lobbyClose();
    openSeasonEnd();
    return true;
  }

  function renderCouncil() {
    const isGuest = mpSession.role === "guest";
    const c = viewCareer();
    if (isGuest) {
      const show = !!(c && (c.council || netSeasonEnd) && (c.gpDone || c.seasonOver) && !raceInProgress());
      const wasOpen = !fiaVoteModal.classList.contains("hidden");
      fiaVoteModal.classList.toggle("hidden", !show);
      if (show) resultsModal.classList.add("hidden");
      if (!show) {
        if (wasOpen && !raceInProgress()) { // the host started the next season
          if (state) lobby.dismissedEp = state.syncEpoch;
          openSetup(false);
          lobbyOpen();
        }
        return;
      }
    }
    if (!c || fiaVoteModal.classList.contains("hidden")) return;
    document.getElementById("fia-vote-title").textContent = `Fin de la temporada ${c.season}`;
    FMMenus.council(document.getElementById("fia-vote-body"), {
      ...careerModel(),
      isHost: !isGuest,
      offers: seasonEnd && !isGuest ? seasonEnd.offers : null,
      jobId: seasonEnd ? seasonEnd.jobId : null,
      canEditExtras: false,
      extras: c.extras,
    });
    const btn = document.getElementById("btn-next-season");
    btn.disabled = isGuest || !!(seasonEnd && seasonEnd.offers && !seasonEnd.jobId);
    btn.textContent = isGuest ? "Esperando al anfitrión…" : "Empezar la siguiente temporada";
  }

  document.getElementById("btn-next-season").onclick = () => {
    if (mpSession.role === "guest" || !champ || !seasonEnd || (!champ.gpDone && !champ.seasonOver)) return;
    if (seasonEnd.offers) {
      if (!seasonEnd.jobId) return;
      FMRules.switchTeam(champ, seasonEnd.jobId, TEAMS, Math.random);
      fmLog("event", "TEAM_SWITCH", null, { from: selectedTeamId, to: seasonEnd.jobId });
      selectedTeamId = seasonEnd.jobId;
    }
    const base = TEAMS.map((t) => ({ id: t.id, ...(BASE_TEAMS.find((b) => b.id === t.id) || t._baseStats) }));
    FMRules.nextSeason(champ, base, Math.random, seasonEnd.extras);
    fmLog("event", "SEASON_START", null, { season: champ.season, activeRules: { ...champ.activeRules }, extras: { ...champ.extras } });
    seasonEnd = null;
    saveCareer();
    fiaVoteModal.classList.add("hidden");
    openSetup(true);
  };

  function clearQualyTimers() {
    if (qualyInterval) { clearInterval(qualyInterval); qualyInterval = null; }
    if (qualyAutoLaunchTimeout) { clearTimeout(qualyAutoLaunchTimeout); qualyAutoLaunchTimeout = null; }
  }

  // ===== MENU SCREENS (home, quick race, new career, grand prix) =====
  let screen = "home"; // home | quick | new | gp

  // Real weather plus what this team's radar shows. "Lluvia loca": it always rains, nobody knows when
  function makeForecast(circuit, team, actual) {
    const crazy = ruleOn("crazyRain");
    const plan = FMPlanner.buildWeatherCurve(crazy ? { ...circuit, rainChance: 1 } : circuit, team, actual);
    if (crazy) {
      if (!plan.startsWet) plan.forecast = plan.forecast.map((v, i) => (i ? 0.24 : v));
      plan.forecastPct = 95;
      plan.accuracyPct = 50;
      plan.summary = plan.startsWet ? "🌧️ Salida en mojado · nadie sabe cuánto dura" : "🌧️ Lloverá seguro · nadie sabe cuándo";
    }
    return plan;
  }

  // Team as its radar sees the weather (staff and one-race intel included)
  function radarTeam(teamId, driverIdx = 0) {
    const team = TEAMS.find((t) => t.id === teamId) || TEAMS[0];
    const eff = mgmtOn() ? FMRules.effective(champ, team.id, driverIdx) : null;
    return eff ? { ...team, strategyIQ: eff.strategyIQ } : team;
  }

  // Forecast of one team for this circuit. The real weather is shared and cached; a career also
  // stores it for its round (persist), so a reload does not re-roll it.
  function radarFor(circuit, team, persist) {
    if (cachedCircuitWeather.circuitId !== circuit.id || !cachedCircuitWeather.actual) {
      cachedCircuitWeather = { circuitId: circuit.id, actual: null, radars: {} };
    }
    const cache = cachedCircuitWeather;
    cache.radars = cache.radars || {};
    const key = `${team.id}:${team.strategyIQ}:${ruleOn("crazyRain") ? 1 : 0}`;
    const wx = champ ? champ.wx : null;
    const wxMatch = wx && wx.round === champ.roundIdx && wx.season === champ.season && wx.circuitId === circuit.id;
    const wxPlan = wxMatch && typeof wx.key === "string" ? FMLobbyCore.sanitizeWeatherPlan(wx.plan) : null;
    if (wxPlan) {
      cache.actual = wxPlan.actual;
      cache.radars[wx.key] = wxPlan;
    }
    const plan = cache.radars[key] || makeForecast(circuit, team, cache.actual);
    cache.radars[key] = plan;
    if (!cache.actual) cache.actual = plan.actual;
    if (persist && champ && !champ.gpDone && !(wxPlan && wx.key === key)) {
      champ.wx = { round: champ.roundIdx, season: champ.season, circuitId: circuit.id, key, plan };
      saveCareer();
    }
    return plan;
  }

  // One-click pit plan (Seguro / Equilibrado / Agresivo) from the race forecast
  function presetFor(circuit, wp, kind) {
    return FMRace.presetPlan(kind, {
      tires: TIRES,
      L: circuit.totalLaps,
      wear: circuit.wearFactor,
      startsWet: !!wp.startsWet,
      heavy: !!wp.startsWet && wp.forecast[1] >= 0.58,
      forecast: wp.forecast || [],
    });
  }
  const PRESET_LABEL = { safe: "Seguro", balanced: "Equilibrado", push: "Agresivo" };
  // What a driver starts with: the suggested plan in Easy, just a start tire in Normal
  function startPlanFor(circuit, wp) {
    return easyMode() ? presetFor(circuit, wp, "balanced") : FMPlanner.buildDefaultPlan(circuit, wp);
  }
  function samePlan(a, b) {
    const norm = (p) => JSON.stringify({ s: p.startTire, t: p.stops.map((x) => [x.lap, x.tire]) });
    return norm(a) === norm(b);
  }

  function refreshForecastAndPlans(circuit, keepPlans = false) {
    pendingForecast = radarFor(circuit, radarTeam(getLocalTeam().id), true);
    if (!keepPlans) {
      driverPlans = [startPlanFor(circuit, pendingForecast), startPlanFor(circuit, pendingForecast)];
    }
    if (screen === "gp") renderGpScreen();
  }

  function goScreen(name) {
    screen = name;
    setupModal.dataset.screen = name;
    ["home", "quick", "new", "gp"].forEach((n) => document.getElementById(`scr-${n}`).classList.toggle("active", n === name));
    const stage = setupModal.querySelector(".wiz-stage");
    if (stage) stage.scrollTop = 0;
    if (name === "quick") {
      gameMode = "single";
      champ = null;
      restoreMyTeam();
      rebuildActiveTeamsGrid();
      syncTeamsFromMode();
    } else if (name === "new") {
      gameMode = "career";
      champ = null;
      restoreMyTeam();
      rebuildActiveTeamsGrid();
      syncTeamsFromMode();
    } else if (name === "gp") {
      const cal = getActiveCalendarCircuits();
      setCircuit(champ ? cal[champ.roundIdx] || CIRCUITS[0] : cal[selectedCircuitIdx] || CIRCUITS[0]);
      refreshForecastAndPlans(currentCircuit);
    }
    renderScreen();
  }

  function savesModel() {
    const list = CAREER_SLOTS.map((slot) => {
      const saved = loadCareerSlot(slot);
      if (!saved) return null;
      const c = saved.career;
      const cir = CIRCUITS.find((x) => x.id === c.calendarIds[c.roundIdx]) || CIRCUITS[0];
      const base = BASE_TEAMS.find((t) => t.id === saved.selectedTeamId);
      return {
        slot,
        presetId: c.preset,
        teamName: teamNameOf(saved),
        teamColor: base ? base.color : (saved.myTeamConfig && saved.myTeamConfig.color) || "#8a95ad",
        season: c.season,
        round: c.roundIdx + 1,
        total: c.calendarIds.length,
        gpName: cir.gpName,
        flag: cir.flag,
        budgetM: c.accounts.host ? c.accounts.host.budgetM : null,
        inRace: validSavedRace(saved, c, c.calendarIds),
        seasonOver: c.seasonOver,
        latest: false,
        savedAt: saved.savedAt,
      };
    });
    const latest = list.filter(Boolean).sort((a, b) => b.savedAt - a.savedAt)[0];
    if (latest) latest.latest = true;
    return list;
  }

  function newCareerModel() {
    const team = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    const goal = FMRules.goalFor({ teamsDev: Object.fromEntries(TEAMS.map((t) => [t.id, t])) }, team.id);
    return {
      config: newCfg,
      teams: TEAMS,
      teamId: team.id,
      slotsFree: CAREER_SLOTS.filter(slotIsEmpty).length,
      budgetM: team.baseBudget || 9,
      goalText: `Terminar P${goal} o mejor en constructores`,
    };
  }

  function renderScreen() {
    if (screen === "home") {
      FMMenus.home(document.getElementById("scr-home"), {
        saves: savesModel(),
        canInstall: !!deferredInstallPrompt,
        sound: !!(window.FMAudio && !FMAudio.isMuted()),
      });
    } else if (screen === "quick") {
      FMMenus.quick(document.getElementById("scr-quick"), {
        circuits: CIRCUITS, circuitId: (CIRCUITS[selectedCircuitIdx] || CIRCUITS[0]).id, teams: TEAMS, teamId: selectedTeamId, extras: quickExtras,
      });
    } else if (screen === "new") {
      FMMenus.newCareer(document.getElementById("scr-new"), newCareerModel());
    } else {
      renderGpScreen();
    }
    renderMenuFrame();
  }

  function renderMenuFrame() {
    const team = getLocalTeam();
    document.documentElement.style.setProperty("--team-accent", team.color);
    const crumb = { home: "", quick: "Carrera rápida", new: "Nueva carrera", gp: champ ? modeLabel(champ) : "Carrera rápida › Estrategia" }[screen];
    document.getElementById("wiz-crumb").textContent = crumb;
    const pill = document.getElementById("wiz-round-pill");
    pill.classList.toggle("hidden", !champ);
    if (champ) pill.textContent = `TEMPORADA ${champ.season} · GP ${champ.roundIdx + 1} / ${champ.calendarIds.length}`;
    const back = document.getElementById("btn-wiz-back");
    back.textContent = champ ? "← Guardar y salir" : "← Atrás";
    setupModal.querySelector(".wiz-footer").classList.toggle("hidden", screen === "home");
    const next = document.getElementById("btn-wiz-next");
    next.classList.toggle("hidden", screen !== "quick" && screen !== "new");
    next.textContent = screen === "new" ? "Empezar temporada →" : "Estrategia →";
    const launch = document.getElementById("btn-start-race");
    launch.classList.toggle("hidden", screen !== "gp");
    launch.textContent = ruleOn("qualy") ? "⏱️ Ir a la clasificación" : "🚦 Ir a la parrilla";
    const cir = screen === "new" ? null : currentCircuit;
    document.getElementById("wiz-footer-summary").textContent = screen === "home" ? "" : `${cir ? `${cir.flag} ${cir.name} · ` : ""}${team.name}`;
  }

  function refreshMenu() {
    if (!setupModal.classList.contains("hidden")) renderScreen();
  }

  function openSetup(continueChamp = false) {
    if (raceInProgress()) parkRace();
    if (logSessionReady) fmLog("endSession", continueChamp ? "next_round" : "back_to_menu");
    logSessionReady = true;
    if (lightsInterval) { clearInterval(lightsInterval); lightsInterval = null; }
    if (lightsTimeout) { clearTimeout(lightsTimeout); lightsTimeout = null; }
    clearQualyTimers();
    if (qualyModal) qualyModal.classList.add("hidden");
    closeFactoryModal();
    if (mpSession.role !== "guest") fiaVoteModal.classList.add("hidden");
    lightsOverlay.classList.add("hidden");
    if (window.FMAudio) FMAudio.stopDrone();
    cachedCircuitWeather = { circuitId: null, actual: null };
    const going = continueChamp && !!champ;
    if (!going) {
      champ = null;
      careerSlot = null;
      careerMeta = null;
      if (mpSession.role === "none") {
        gameMode = "single";
        guestMyTeamConfig = null;
        restoreMyTeam();
        rebuildActiveTeamsGrid();
      }
    } else {
      syncAccounts();
    }
    syncTeamsFromMode();
    btnStandings.classList.toggle("hidden", !going);
    setupModal.classList.remove("hidden");
    goScreen(going ? "gp" : "home");
    updateBudgetHud();
    if (mpSession.role === "host" && lobby.core && lobby.core.snap()) {
      const stageNow = lobby.core.snap().stage;
      if (going || stageNow === "race" || stageNow === "results") {
        const gAcc = going && champ.mp === "rivals" ? champ.accounts.guest : null;
        lobby.core.returnTo(going ? "strategy" : (lobby.target || "circuit"), {
          round: champ ? { n: champ.roundIdx + 1, total: champ.calendarIds.length, season: champ.season } : null,
          teamsLocked: going,
          circuitId: currentCircuit.id,
          gameMode,
          cfg: lobbyCfg(),
          hostTeamId: selectedTeamId,
          guestTeamId: gAcc ? gAcc.teamId : undefined,
          guestMyTeam: gAcc && gAcc.teamId === "myteam_p2" ? guestMyTeamConfig : undefined,
        });
        lobby.target = null;
        lobbyOpen();
      }
    }
  }

  function renderGpScreen() {
    renderCareerViews();
    const circuit = currentCircuit;
    const team = getLocalTeam();
    if (!pendingForecast) return;
    document.getElementById("wiz-gp-summary").textContent = `${circuit.flag} ${circuit.gpName}`;
    document.getElementById("wiz-context-chips").innerHTML = `
      <span class="w-chip">${circuit.name} · ${circuit.totalLaps} vueltas</span>
      <span class="w-chip w-team">${esc(team.name)}</span>
      <button type="button" class="w-chip rules-chip" data-m="rules">📖 Reglas</button>
    `;
    const easy = easyMode();
    document.getElementById("gp-diff").innerHTML = FMMenus.difficultyHtml(easy, { locked: mpSession.role !== "none" });
    document.getElementById("gp-plan-hint").textContent = easy ? "Bosquejo inicial — tú decides en vivo" : FMMenus.PLAN_HINT;
    {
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
        ${easy ? `<div class="plan-presets" role="group" aria-label="Planes de un clic">
          ${Object.keys(PRESET_LABEL).map((k) => `<button type="button" data-pk="${k}" class="${samePlan(plan, presetFor(circuit, pendingForecast, k)) ? "is-on" : ""}">${PRESET_LABEL[k]}</button>`).join("")}
        </div>` : ""}
        <div class="stint-bar">
          ${stints.map((s) => `<div class="stint-seg" style="flex:${s.len};background:${TIRES[s.tire].color}">${s.tire} (V${s.from}-${s.to})</div>`).join("")}
        </div>
        <p class="plan-warn">${FMRace.planWarning(TIRES, stints, circuit.wearFactor)}</p>
        <div class="plan-stops" id="st-stops-${idx}"></div>
      `;
      planWrap.appendChild(card);

      card.querySelectorAll(".plan-presets button").forEach((b) => {
        b.onclick = () => { driverPlans[idx] = presetFor(circuit, pendingForecast, b.dataset.pk); renderGpScreen(); };
      });

      const stPick = card.querySelector(`#st-start-${idx}`);
      startOpts.forEach((c) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = c;
        if (plan.startTire === c) b.className = `sel-${c}`;
        b.onclick = () => { plan.startTire = c; renderGpScreen(); };
        stPick.appendChild(b);
      });

      const addBtn = card.querySelector(`#st-add-${idx}`);
      if (addBtn) {
        addBtn.onclick = () => {
          const lastLap = plan.stops.length ? plan.stops[plan.stops.length - 1].lap : 2;
          const newLap = Math.min(L - 1, Math.max(3, lastLap + 3));
          plan.stops.push({ lap: newLap, tire: plan.startTire === "S" ? "M" : "S" });
          renderGpScreen();
        };
      }

      const stopsEl = card.querySelector(`#st-stops-${idx}`);
      if (plan.stops.length === 0) {
        stopsEl.innerHTML = `<span style="font-size:10.5px;color:#8a95ad">Sin paradas planeadas</span>`;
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
          chip.querySelector('[data-act="minus"]').onclick = () => { st.lap = Math.max(2, st.lap - 1); renderGpScreen(); };
          chip.querySelector('[data-act="plus"]').onclick = () => { st.lap = Math.min(L - 1, st.lap + 1); renderGpScreen(); };
          chip.querySelector('[data-act="tire"]').onclick = () => {
            st.tire = allCompounds[(allCompounds.indexOf(st.tire) + 1) % allCompounds.length];
            renderGpScreen();
          };
          chip.querySelector('[data-act="del"]').onclick = () => { plan.stops.splice(sIdx, 1); renderGpScreen(); };
          stopsEl.appendChild(chip);
        });
      }
    });

    document.getElementById("weather-chart-title").textContent =
      `Radar · precisión ~${pendingForecast.accuracyPct}%`;
    const fc = document.getElementById("forecast-card");
    const temp = pendingForecast.startsWet ? circuit.tempWet : circuit.tempDry;
    fc.innerHTML = `
      <div class="f-main">${pendingForecast.summary}</div>
      <div class="f-meta">${circuit.flag} ${circuit.country} · Prob. lluvia: <strong>${pendingForecast.forecastPct}%</strong> · ${temp}°C · Box ~${circuit.pitNetLossEst}s</div>
    `;
    requestAnimationFrame(() => FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, circuit.totalLaps, 0, false));
    }
  }

  function pickTeamSolo(id) {
    const t = TEAMS.find((x) => x.id === id);
    if (!t) return;
    selectedTeamId = id;
    renderScreen();
  }

  function continueSlot(slot) {
    if (mpSession.role === "guest") return;
    const saved = loadCareerSlot(slot);
    if (!saved) return;
    const c = saved.career;
    if (mpSession.role === "host" && validSavedRace(saved, c, c.calendarIds)) {
      lobbyToast("Termina primero la carrera guardada en solitario", "warn");
      return;
    }
    if (saved.myTeamConfig) {
      myTeamConfig = saved.myTeamConfig; // in memory only: the own team stays saved
    }
    if (mpSession.role === "none") guestMyTeamConfig = saved.guestMyTeamConfig;
    else if (c.accounts.guest && c.accounts.guest.teamId === "myteam_p2") guestMyTeamConfig = saved.guestMyTeamConfig;
    saveStamps[careerKey(slot)] = saved.savedAt;
    careerSlot = slot;
    champ = c;
    champ.active = true;
    gameMode = "career";
    selectedTeamId = saved.selectedTeamId;
    fmLog("event", "CAREER_RESUMED", null, { slot, round: c.roundIdx + 1, season: c.season, preset: c.preset });
    rebuildActiveTeamsGrid();
    if (!TEAMS.some((t) => t.id === selectedTeamId)) selectedTeamId = TEAMS[0].id;
    btnStandings.classList.remove("hidden");
    if (resumeSavedRace(saved, champ)) return;
    if (!resumeSeasonOver()) openSetup(true);
  }

  function startNewCareer() {
    const slot = pickSlotForNew();
    if (!slot) return;
    careerSlot = slot;
    guestMyTeamConfig = null;
    prefs.cfg = newCfg;
    prefs.teamId = selectedTeamId;
    savePrefs();
    createCareer(newCfg);
    saveCareer();
    openSetup(true);
  }

  // One change to a mode configuration: preset, layer, season length or extra
  function patchConfig(cfg, act, d) {
    if (act === "preset") {
      const p = FMRules.PRESETS.find((x) => x.id === d.id);
      return p ? FMRules.sanitizeConfig({ ...p, preset: p.id, extras: { ...p.extras, easy: cfg.extras.easy } }) : cfg; // a preset keeps the difficulty
    }
    if (act === "layer") {
      const on = d.val === "1";
      const next = { ...cfg, [d.id]: on };
      if (d.id === "mgmt" && !on) next.shady = false;
      return FMRules.sanitizeConfig(next);
    }
    if (act === "len") return FMRules.sanitizeConfig({ ...cfg, len: Number(d.val) });
    if (act === "extra") return FMRules.sanitizeConfig({ ...cfg, extras: patchExtras(cfg.extras, d) });
    return cfg;
  }
  function patchExtras(extras, d) {
    return FMRules.sanitizeExtras({ ...extras, [d.id]: d.id === "cannon" ? d.val : d.val === "1" || d.val === "true" });
  }

  // Everything about to be played or being played, for the rules window (host, guest and solo)
  function rulesModel() {
    const guest = mpSession.role === "guest";
    const snap = lobby.core ? lobby.core.snap() : null;
    return {
      circuit: currentCircuit,
      gameMode,
      cfg: guest ? { ...newCfg, extras: curExtras() } : lobbyCfg(),
      // Rules voted by the FIA council only exist once a season is running
      career: snap && !snap.teamsLocked ? null : viewCareer(),
    };
  }
  // In solo the race waits while the rules are open; in 2P it goes on
  function openRules() {
    const st = setupModal.classList.contains("hidden") && mpSession.role === "none" ? state : null;
    const wasPaused = st ? st.paused : false;
    if (st) st.paused = true;
    FMMenus.openRules({ model: rulesModel(), onClose: () => { if (st && st === state) st.paused = wasPaused; } });
  }
  ["btn-race-rules", "mob-rules", "btn-pause-rules"].forEach((id) => { document.getElementById(id).onclick = openRules; });

  // Solo: the difficulty can change before any GP. Plans the player edited by hand are kept.
  function setDifficulty(easy) {
    if (mpSession.role !== "none" || easyMode() === easy) return;
    const auto = driverPlans.map((p) => samePlan(p, startPlanFor(currentCircuit, pendingForecast)));
    if (champ) {
      champ.extras.easy = easy;
      saveCareer();
    } else {
      quickExtras = { ...quickExtras, easy };
      prefs.extras = quickExtras;
      savePrefs();
    }
    driverPlans = driverPlans.map((p, i) => (auto[i] ? startPlanFor(currentCircuit, pendingForecast) : p));
    renderGpScreen();
  }

  function showInfo(kind) {
    const body = document.getElementById("info-body");
    document.getElementById("info-title").textContent = kind === "help" ? "Cómo se juega" : "Ajustes";
    if (kind === "help") FMMenus.help(body);
    else FMMenus.settings(body, {
      sound: !!(window.FMAudio && !FMAudio.isMuted()),
      view: viewMode,
      startSpeed: prefs.startSpeed,
      volume: window.FMAudio ? FMAudio.getVolume() * 100 : 100,
      engineVolume: window.FMAudio ? FMAudio.getEngineVolume() * 100 : 100,
    });
    document.getElementById("info-modal").classList.remove("hidden");
  }
  document.getElementById("btn-info-close").onclick = () => document.getElementById("info-modal").classList.add("hidden");

  function onMenuAct(act, d, el) {
    if (el && el.closest("#lobby-modal") && onLobbyMenuAct(act, d)) return undefined;
    if (act === "buy") return buyAct(d.act);
    if (act === "manage") return openFactoryModal(d.tab);
    if (act === "tab") { manageTab = d.id; return renderCareerViews(); }
    if (act === "standings") return showStandingsModal();
    if (act === "rules") return openRules();
    if (act === "job" && seasonEnd) { seasonEnd.jobId = d.id; return renderCouncil(); }
    if (act === "extra" && seasonEnd && el.closest("#fia-vote-modal")) {
      seasonEnd.extras = FMRules.sanitizeConfig({ ...champ, extras: patchExtras(seasonEnd.extras, d) }).extras;
      return renderCouncil();
    }
    if (act === "go") return goScreen(d.to);
    if (act === "continue") return continueSlot(Number(d.slot));
    if (act === "delete") {
      if (!window.confirm("¿Borrar esta partida guardada? No se puede deshacer.")) return undefined;
      clearCareerSlot(Number(d.slot));
      return renderScreen();
    }
    if (act === "mp") return lobbyOpen();
    if (act === "logs") return document.getElementById("btn-wiz-logs").click();
    if (act === "help" || act === "settings") return showInfo(act);
    if (act === "install") return triggerPwaInstall();
    if (act === "myteam") return openMyTeamModal(false);
    if (act === "team") return pickTeamSolo(d.id);
    if (act === "circuit" || act === "random") {
      const idx = act === "random" ? Math.floor(Math.random() * CIRCUITS.length) : CIRCUITS.findIndex((c) => c.id === d.id);
      if (idx < 0) return undefined;
      selectedCircuitIdx = idx;
      cachedCircuitWeather = { circuitId: null, actual: null };
      setCircuit(CIRCUITS[idx]);
      return renderScreen();
    }
    if (screen === "gp" && act === "extra" && d.id === "easy") return setDifficulty(d.val === "1");
    if (screen === "quick" && act === "extra") {
      quickExtras = patchExtras(quickExtras, d);
      cachedCircuitWeather = { circuitId: null, actual: null };
      return renderScreen();
    }
    if (screen === "new" && ["preset", "layer", "len", "extra"].includes(act)) {
      newCfg = patchConfig(newCfg, act, d);
      return renderScreen();
    }
    if (act === "set") {
      if (d.id === "sound" && btnAudioToggle) btnAudioToggle.click();
      else if (d.id === "view") setViewMode(d.val === "2d" ? "2d" : "3d");
      else if (d.id === "startSpeed" && [1, 2, 4, 8].includes(Number(d.val))) {
        prefs.startSpeed = Number(d.val);
        savePrefs();
      }
      return showInfo("settings");
    }
    return undefined;
  }

  document.getElementById("btn-wiz-back").onclick = () => {
    if (screen === "gp" && !champ) goScreen("quick");
    else openSetup(false);
  };
  document.getElementById("btn-wiz-next").onclick = () => {
    if (screen === "new") startNewCareer();
    else if (screen === "quick") {
      prefs.circuitId = currentCircuit.id;
      prefs.teamId = selectedTeamId;
      prefs.extras = quickExtras;
      savePrefs();
      goScreen("gp");
    }
  };
  document.getElementById("btn-start-race").onclick = () => {
    if (mpSession.role !== "none") lobbyOpen();
    else launchRace();
  };

  function launchRace() {
    if (champ) {
      syncAccounts();
      setCircuit(getActiveCalendarCircuits()[champ.roundIdx] || CIRCUITS[0]);
    } else {
      gameMode = "single";
    }
    btnStandings.classList.toggle("hidden", !champ);
    setupModal.classList.add("hidden");
    resultsModal.classList.add("hidden");
    document.querySelector(`#speed-controls button[data-speed="${prefs.startSpeed}"]`).click();
    initRace(ruleOn("qualy"));
    sendCareerSync();
  }


  // Pause Menu (prevents accidental race/championship reset)
  let pausePrevPaused = false;
  let standingsFromPause = false;
  function closeStandings() {
    standingsModal.classList.add("hidden");
    if (standingsFromPause) pauseModal.classList.remove("hidden");
    standingsFromPause = false;
  }
  function openPauseMenu() {
    if (!state || state.phase === "FINISHED") {
      openSetup(false);
      return;
    }
    pausePrevPaused = state.paused;
    state.paused = true;
    document.getElementById("pause-title").textContent = mpSession.role === "guest"
      ? "Menú (la carrera sigue)"
      : `${currentCircuit.flag} ${currentCircuit.gpName} — Vuelta ${Math.min(currentCircuit.totalLaps, Math.max(1, Math.floor(getLeaderProgress()) + 1))}/${currentCircuit.totalLaps}`;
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
      else if (!standingsModal.classList.contains("hidden")) closeStandings();
      else if (!pauseModal.classList.contains("hidden")) closePauseMenu();
      else if (!liveStrategyModal.classList.contains("hidden")) document.getElementById("btn-live-strat-close").click();
      else openPauseMenu();
    }
  });

  document.getElementById("btn-standings").onclick = () => showStandingsModal();
  document.getElementById("btn-view-champ-end").onclick = () => showStandingsModal();
  document.getElementById("btn-close-standings").onclick = closeStandings;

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

  function setPlaySpeed(nextSpeed) {
    speedMult = Number(nextSpeed);
    if (speedMult > 0) lastPlaySpeed = speedMult;
    document.querySelectorAll("#speed-controls button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.speed) === speedMult);
    });
  }

  document.querySelectorAll("#speed-controls button").forEach((btn) => {
    btn.onclick = () => {
      if (mpSession.role === "guest") {
        addRadio("2J ONLINE", "Velocidad y pausa sincronizadas con el Host.", "pit", true);
        return;
      }
      setPlaySpeed(btn.dataset.speed);
    };
  });

  const btnGapMode = document.getElementById("btn-gap-mode");
  function syncGapToggleLabel() {
    btnGapMode.textContent = gapMode === "interval" ? "Intervalo" : "Al líder";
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
      c.tireHeat = HEAT_START;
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
      c.tireHeat = HEAT_START;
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
    raceBoldness = {};
    if (window.FMMobile) FMMobile.resetView();
    const cir = currentCircuit;
    const pTeam = TEAMS.find((t) => t.id === selectedTeamId) || TEAMS[0];
    const localTeam = getLocalTeam();
    const wp = pendingForecast || FMPlanner.buildWeatherCurve(cir, pTeam);
    const activeCal = getActiveCalendarCircuits();
    const equal = ruleOn("equalCars");
    const cannon = cannonMode();
    const roundTag = champ ? `T${champ.season} · Ronda ${champ.roundIdx + 1}/${activeCal.length} · ` : "";
    elGpTitle.textContent = `${cir.flag} ${cir.gpName} — ${cir.name.toUpperCase()}`;

    const cars = [];
    TEAMS.forEach((team) => {
      team.drivers.forEach((drv, dIdx) => {
        const isPlayer = isLocalControlledCar({ teamId: team.id, driverIdx: dIdx });
        const isRemoteHuman = isRemoteHumanCar({ teamId: team.id, driverIdx: dIdx });
        // Same source of upgrades for the host, the guest and the AI teams
        const eff = mgmtOn() ? FMRules.effective(champ, team.id, dIdx) : null;
        const puBonus = mgmtOn() && typeof FMRules.circuitPuBonus === "function"
          ? FMRules.circuitPuBonus(champ, team.id, cir)
          : { perfDelta: 0, ersRegenMult: 1, ersAttackMult: 1, tireWearMult: 1, mechRiskMult: 1 };
        const src = eff || team;
        const carPerf = equal ? 88 : Math.min(105, src.carPerf + (puBonus.perfDelta || 0));
        const reliability = equal ? 88 : (src.reliability ?? 85);
        const morale = eff ? eff.morale : 80;
        const puSet = mgmtOn() ? FMRules.puOf(champ, team.id, dIdx) : null;
        const armedAi = !sideOfCar({ teamId: team.id, driverIdx: dIdx }) &&
          (cannon === "total" || (cannon === "normal" && carPerf >= 92 && Math.random() < 0.16));
        let tire = "M";
        if (isPlayer) {
          tire = driverPlans[dIdx] ? driverPlans[dIdx].startTire : "M";
        } else if (isRemoteHuman) {
          const gPlan = guestPlansNet[dIdx];
          tire = gPlan ? gPlan.startTire : (wp.startsWet ? (wp.startWeather >= WET_HEAVY ? "W" : "I") : "M");
        } else if (wp.startsWet) {
          tire = wp.startWeather >= WET_HEAVY ? "W" : "I";
        } else {
          // Track-aware AI starting compound selection (high wear/hot tracks favor M & H long runs; cool/street favor S & M)
          const hotAbrasive = (cir.wearFactor >= 1.05 || (cir.tempDry || 24) >= 27);
          const coolStreet = (cir.wearFactor <= 0.88 && (cir.tempDry || 24) <= 23);
          const isUnderdog = carPerf < 87;
          const r = Math.random();
          if (hotAbrasive) {
            tire = r < (isUnderdog ? 0.16 : 0.26) ? "S" : r < (isUnderdog ? 0.62 : 0.76) ? "M" : "H";
          } else if (coolStreet) {
            tire = r < 0.56 ? "S" : r < 0.90 ? "M" : "H";
          } else {
            tire = r < (isUnderdog ? 0.25 : 0.38) ? "S" : r < (isUnderdog ? 0.68 : 0.80) ? "M" : "H";
          }
        }
        const softPit = Math.max(3, Math.round(cir.totalLaps * 0.36));
        const medPit = Math.max(4, Math.round(cir.totalLaps * 0.54));
        const hardPit = Math.max(5, Math.min(cir.totalLaps - 3, Math.round(cir.totalLaps * 0.68)));
        cars.push({
          id: `${team.id}_${drv.code}`,
          teamId: team.id,
          teamName: team.name,
          color: team.color,
          secondaryColor: team.secondaryColor || null,
          carPerf,
          reliability,
          pitSkill: equal ? 88 : src.pitSkill,
          strategyIQ: src.strategyIQ,
          wearMult: (eff ? eff.wearMult : 1) * (puBonus.tireWearMult || 1),
          puErsRegen: puBonus.ersRegenMult || 1,
          puErsAttack: puBonus.ersAttackMult || 1,
          puMechRisk: puBonus.mechRiskMult || 1,
          managed: !!(eff && eff.managed), // only a managed team has morale effects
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
          aiT34Ammo: armedAi ? 1 : 0,
          fiaTimePenalty: 0,
          dsq: false,
          twoStopPenalty: false,
          gridPos: 1,
          qualiScore: 0, // set below, once the power unit exists
          progress: 0,
          lap: 1,
          lapStartTime: 0,
          lastLapTime: 0,
          bestLapTime: Infinity,
          tire,
          usedCompounds: new Set([tire]),
          tireLife: 100,
          tireHeat: HEAT_START,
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
          boldness: boldnessOf(team.id),
          aiPitLap: Math.min(cir.totalLaps - 3, Math.min((tire === "S" ? softPit : tire === "H" ? hardPit : medPit) + Math.floor(Math.random() * 2), Math.max(3, Math.floor(74 / (TIRES[tire].wearBase * cir.wearFactor))))),
          lastAiDecisionLap: 0,
          ...newCarFields(),
          pu: puSet ? { h: [...puSet.h], s: [...puSet.h], mode: "std" } : null,
          gpen: puSet ? FMRules.puPlaces(puSet.pen) : 0,
        });
      });
    });

    cars.forEach((c) => {
      c.qualiScore = qualyScore(c);
      c._qU1 = Math.random(); // error roll
      c._qU2 = Math.random(); // error size and AI risk roll
      c.qRisk = "normal";
      c._qErr = false;
    });
    cars.sort((a, b) => b.qualiScore - a.qualiScore);
    if (!startWithQualy && ruleOn("reverseTop8")) cars.splice(0, 8, ...cars.slice(0, 8).reverse());
    if (!startWithQualy) applyGridPens(cars);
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

    state = {
      debris: Math.random() < 0.18 ? 0.008 : 0.0008,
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
      ammo: mpSession.role !== "none" && mpSession.mpMode === "coop" ? { host: 1, guest: 1 } : { host: 2, guest: 2 },
      log: { events: [], lapSnapshots: [] },
      ...newStateFields(),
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

    if (!ckpt && !startWithQualy) announceGridPens(cars);
    addRadio(cir.flag, `Parrilla en ${cir.name} (${cir.totalLaps}v · 25%). Pronóstico: ${wp.summary} (${wp.forecastPct}%).`);
    if (window.FMView3D) FMView3D.resetCars();
    document.querySelectorAll("#cam-pills .c-pill").forEach((x) => x.classList.toggle("active", x.dataset.cam === "orbit"));
    buildDriverCards();
    updateTimingUI();
    updateBudgetHud();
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
      startExpressQualy(false); // pick first (host), then the reveal
    } else {
      sendRaceStartSync();
      showLightsSequence();
    }
    saveRaceCheckpoint();
  }

  // ===== MINI-QUALY EXPRESS Q3 (#qualy-modal) =====
  // Qualifying order score: pace and car, minus power unit losses and ERS cap, plus some luck.
  function qualyScore(c) {
    const puLossNow = c.pu ? FMRules.puLoss(c.pu.h) : 0;
    const effPace = c.paceStat + (c.managed ? ((c.morale - 70) / 30) * 2 : 0);
    return (c.carPerf - puLossNow) * 0.62 + effPace * 0.38 - (100 - FMRace.ersCap(c.pu ? c.pu.h : null)) * 0.01 + (Math.random() - 0.5) * 4.8;
  }
  function rollExpressQualyTimes(cars, cir) {
    const rawS1 = [], rawS2 = [], rawS3 = [];
    const wet = !!state && state.weather >= WET_LIGHT;
    cars.forEach((c) => {
      if (typeof c._qU1 !== "number") c._qU1 = Math.random();
      if (typeof c._qU2 !== "number") c._qU2 = Math.random();
      const human = c.isPlayer || c.isRemoteHuman;
      const risk = human ? (c.qRisk || "normal") : FMRace.aiQualyRisk(c.riskAppetite, (c._qU2 * 7.31) % 1);
      c.qRisk = risk;
      const error = c._qU1 < FMRace.qualyErr(c, risk, wet);
      const qTime = cir.baseLapSec * 0.965 + (98 - c.qualiScore) * 0.14 + FMRace.QRISK[risk].sec + (error ? 0.5 + c._qU2 * 0.7 : 0);
      c._qErr = error;
      if (c.pu) for (let i = 0; i < 6; i++) c.pu.h[i] = Math.max(1, c.pu.h[i] - puRate(i) * FMRace.QRISK[risk].wear);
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

  const qGridEl = () => document.getElementById("qualy-grid-list");
  const QPICK_RISKS = ["safe", "normal", "limit"];
  const QPICK_LABEL = { safe: "Segura", normal: "Normal", limit: "Al límite" };
  // Host: opens the pick (12 s) and tells the guest through RACE_START_SYNC with qPick
  function openQualyPick() {
    state.phase = "QUALY";
    state.qPick = { left: 12, host: false, guest: !state.cars.some((c) => c.isRemoteHuman) };
    sendRaceStartSync();
    startQualyPick();
  }
  function startQualyPick() {
    clearQualyTimers();
    const el = document.getElementById("qualy-pick");
    const qTitle = document.getElementById("qualy-title");
    if (!el) return;
    if (qTitle && currentCircuit) qTitle.textContent = `${currentCircuit.flag} ${currentCircuit.gpName}`;
    const qGrid = qGridEl();
    if (qGrid) qGrid.classList.add("hidden");
    const btnSkip = document.getElementById("btn-qualy-skip");
    if (btnSkip) btnSkip.classList.add("hidden");
    const btnLaunch = document.getElementById("btn-qualy-launch");
    if (btnLaunch) btnLaunch.classList.add("hidden");
    el.classList.remove("hidden");
    el.onclick = onQualyPickClick;
    qualyModal.classList.remove("hidden");
    renderQualyPick();
    qualyInterval = setInterval(() => {
      const q = state && state.qPick;
      if (!q || state.phase !== "QUALY") { clearQualyTimers(); return; }
      q.endsAt ||= performance.now() + q.left * 1000;
      q.left = Math.max(0, (q.endsAt - performance.now()) / 1000);
      if (mpSession.role !== "guest") {
        if (!state.cars.some((c) => c.isRemoteHuman)) q.guest = true; // guest left: counts as ready
        if (q.left <= 0 || (q.host && q.guest)) { lockQualy(); return; }
      }
      // Only the seconds change here: a full redraw would lose clicks and focus
      const go = el.querySelector(".qp-go");
      if (go) go.textContent = qualyGoText(q);
    }, 250);
  }
  const qualyLeaveBtn = document.getElementById("btn-qualy-leave");
  new MutationObserver(() => qualyLeaveBtn.classList.toggle("hidden", mpSession.role !== "guest"))
    .observe(qualyModal, { attributes: true, attributeFilter: ["class"] });
  qualyLeaveBtn.onclick = () => {
    clearQualyTimers();
    qualyModal.classList.add("hidden");
    leaveRoom(true);
  };
  const qualyGoText = (q) => `A pista (${Math.ceil(q.left)})`;
  function renderQualyPick() {
    const el = document.getElementById("qualy-pick");
    const q = state && state.qPick;
    if (!el || !q) return;
    const isGuest = mpSession.role === "guest";
    const ready = isGuest ? q.sent : q.host;
    const wet = state.weather >= WET_LIGHT;
    const rows = state.cars.filter((c) => c.isPlayer).map((c) => {
      const chips = [];
      if (c.managed) chips.push(`<span class="qp-chip">Moral ${Math.round(c.morale)}</span>`);
      if (c.pu) chips.push(`<span class="qp-chip">Piezas ${Math.round(Math.min(...c.pu.h))}%</span>`);
      const risks = QPICK_RISKS.map((r) => {
        const err = Math.round(FMRace.qualyErr(c, r, wet) * 100);
        const sec = FMRace.QRISK[r].sec;
        const secTxt = r === "normal" ? "" : `${sec > 0 ? "+" : ""}${sec.toFixed(1).replace(".", ",")} s · `;
        const sel = (c.qRisk || "normal") === r;
        return `<button type="button" class="qp-risk qp-${r}${sel ? " is-sel" : ""}" data-car="${esc(c.id)}" data-risk="${r}" aria-pressed="${sel}"${ready ? " disabled" : ""}><b>${QPICK_LABEL[r]}</b><small>${secTxt}fallo ${err}%</small></button>`;
      }).join("");
      return `<div class="qp-row${c.isPlayer ? " is-player" : ""}">
        <span class="q-bar" style="background:${esc(c.color)}"></span>
        <div class="qp-info"><strong>${esc(c.code)}</strong> <small>${esc(c.name)}</small><div class="qp-chips">${chips.join("")}</div></div>
        <div class="qp-risks">${risks}</div>
      </div>`;
    }).join("");
    const waiting = ready && !(isGuest ? q.host : q.guest) ? "Esperando al otro jugador…" : "Elige la vuelta";
    const status = document.getElementById("qualy-status-pill");
    if (status) status.textContent = waiting;
    const act = el.contains(document.activeElement) ? document.activeElement : null;
    const focused = act && act.dataset.risk ? `[data-car="${CSS.escape(act.dataset.car)}"][data-risk="${act.dataset.risk}"]` : null;
    el.innerHTML = `${rows}<div class="qp-foot"><button type="button" class="btn-primary qp-go" data-go="1"${ready ? " disabled" : ""}>${qualyGoText(q)}</button></div>`;
    if (focused) {
      const again = el.querySelector(focused);
      if (again) again.focus();
    }
  }
  function onQualyPickClick(e) {
    const q = state && state.qPick;
    if (!q) return;
    const isGuest = mpSession.role === "guest";
    const ready = isGuest ? q.sent : q.host;
    if (ready) return;
    const riskBtn = e.target.closest("[data-risk]");
    if (riskBtn) {
      const car = state.cars.find((c) => c.id === riskBtn.dataset.car && c.isPlayer);
      const risk = riskBtn.dataset.risk;
      if (!car || !QPICK_RISKS.includes(risk)) return;
      car.qRisk = risk;
      if (isGuest) sendGuestPlayerCmd(car, "qrisk", risk);
      renderQualyPick();
      return;
    }
    if (e.target.closest("[data-go]")) {
      if (isGuest) {
        q.sent = true;
        sendGuestPlayerCmd(state.cars.find((c) => c.isPlayer), "qgo", null);
        renderQualyPick();
      } else {
        q.host = true;
        if (q.guest) lockQualy();
        else renderQualyPick();
      }
    }
  }
  // Host: the pick is over. Roll the laps and send the reveal to the guest.
  function lockQualy() {
    if (!state || !state.qPick) return;
    state.qPick = null;
    clearQualyTimers();
    rollExpressQualyTimes(state.cars, currentCircuit);
    state.cars.filter((c) => c.isPlayer || c.isRemoteHuman).forEach((c) => {
      logEvent("QUALY_RISK", c.code, { risk: c.qRisk, error: !!c._qErr });
    });
    saveRaceCheckpoint();
    sendRaceStartSync();
    startExpressQualy(false);
  }

  function startExpressQualy(fromNet = false) {
    if (!state) return;
    const cir = currentCircuit;
    const cars = state.cars;
    const isGuest = mpSession.role === "guest";
    const hasTimes = cars.length > 0 && typeof cars[0]._qualyTime === "number";
    if (!qualyModal) {
      if (!isGuest) {
        if (!hasTimes) rollExpressQualyTimes(cars, cir);
        state.phase = "LIGHTS";
        sendRaceStartSync();
        showLightsSequence();
      }
      return;
    }
    clearQualyTimers();
    if (!isGuest && !fromNet && !hasTimes) { openQualyPick(); return; }
    if (isGuest && state.qPick) { startQualyPick(); return; }

    const qPickEl = document.getElementById("qualy-pick");
    if (qPickEl) qPickEl.classList.add("hidden");
    if (qGridEl()) qGridEl().classList.remove("hidden");
    const qTitle = document.getElementById("qualy-title");
    const qStatus = document.getElementById("qualy-status-pill");
    const qRuleBanner = document.getElementById("qualy-rule-banner");
    const qGrid = document.getElementById("qualy-grid-list");
    const btnSkip = document.getElementById("btn-qualy-skip");
    const btnLaunch = document.getElementById("btn-qualy-launch");

    if (qTitle) qTitle.textContent = `${cir.flag} ${cir.gpName}`;
    if (qStatus) qStatus.textContent = isGuest ? "En curso · 0%" : "En curso · 0%";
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

      const revTop8 = !!(state._reverseTop8 || ruleOn("reverseTop8"));
      if (revTop8 && cars.length >= 8) {
        const top8 = cars.slice(0, 8).reverse();
        cars.splice(0, 8, ...top8);
        if (qRuleBanner) {
          qRuleBanner.textContent = "🔄 REGLA FIA ACTIVA: ¡Parrilla Invertida en el Top 8! (P1 ↔ P8)";
          qRuleBanner.classList.remove("hidden");
        }
      }

      applyGridPens(cars);
      announceGridPens(cars);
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
            <span class="q-driver"><strong>${esc(c.code)}</strong> <small>${esc(c.teamName)}</small>${c._qErr ? ` <em class="q-tag q-tag-err">Error</em>` : ""}${c.gpen > 0 ? ` <em class="q-tag q-tag-pen">${c.gpen >= 99 ? "Al fondo" : `-${c.gpen} puestos`}</em>` : ""}</span>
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
      qualyAutoLaunchTimeout = setTimeout(launchFromQualy, 2200);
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
      if (qStatus) qStatus.textContent = `En curso · ${Math.round((tick / TOTAL_TICKS) * 100)}%`;
      renderQualyTick(false);
      if (tick >= TOTAL_TICKS) {
        finishExpressQualy(false);
      }
    }, 300);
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


  // Captures the race setup once per race session (host and guest). Called after state is built.
  function startLogSession() {
    try {
      if (!state) return;
      const cir = currentCircuit;
      const isGuest = mpSession.role === "guest";
      // The guest only reports the race; the career belongs to the host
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
          modeLabel: modeLabel(),
          round: liveChamp ? liveChamp.roundIdx + 1 : null,
          roundsTotal: liveChamp ? activeCal.length : null,
          season: liveChamp ? liveChamp.season : null,
          extras: { ...curExtras() },
          localTeam: localTeam ? { id: localTeam.id, name: localTeam.name } : null,
          hostTeam: hostTeam ? { id: hostTeam.id, name: hostTeam.name } : null,
          playerDrivers: state.cars.filter((c) => c.isPlayer).map((c) => c.code),
          distanceLabel: "25%",
          carsCount: state.cars.length,
          activeRules: liveChamp ? { ...liveChamp.activeRules } : null,
          t34Enabled: cannonMode() !== "off",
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
          pu: c.pu ? c.pu.h.map(Math.round) : null,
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
      const mult = isGuest ? (state._ptsMult || 1) : pointsMult();
      const leader = sorted[0];
      const round3 = (v) => (Number.isFinite(v) ? Number(v.toFixed(3)) : null);
      const fl = state.fastestLap;
      const results = sorted.map((c, i) => {
        const pts = pointsFor(c, i, mult);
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
        economy: !isGuest && mgmtOn() ? {
          host: { ...champ.lastGp.host, budgetM: champ.accounts.host.budgetM },
          guest: champ.accounts.guest ? { ...champ.lastGp.guest, budgetM: champ.accounts.guest.budgetM } : null,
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
        if (mpSession.role !== "guest") addRadio("🚦", `¡SE APAGAN LOS SEMÁFOROS! ¡Arranca el ${currentCircuit.gpName}!`);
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
      holdBtn.textContent = c.holdPosition ? "Sin atacar" : "No atacar";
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
    const acc = mgmtOn() ? champ.accounts[sideOfCar(c)] : null;
    const isBin = !!(c.managed && acc);
    const boss = champ && champ.preset === "binotto" ? "Mattia" : "jefe";
    const isJealousBehindSpec = !!(c.traits && c.traits.includes("jealous") && mate && c.carPerf < mate.carPerf);
    if (isBin) {
      obeyProb += ((c.morale - 70) / 100) * 0.55;
      if (isJealousBehindSpec) obeyProb -= 0.28;
      obeyProb = Math.max(0.05, Math.min(0.96, obeyProb));
      c.morale = Math.max(5, Math.round(c.morale - (c.traits && c.traits.includes("jealous") ? 13 : 6)));
      acc.morale[c.driverIdx] = c.morale;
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
          ? `"¡${boss}, primero dame el mismo coche que a ${mate.code}! ¡No pienso apartarme!"`
          : `"¡Ni hablar, ${boss}! Con este trato en el garaje no regalo ni una décima."`;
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
    chaosAim(c);
  }

  function executeBoxOrder(c, forcedVal = null) {
    if (!state || c.dnf || c.finished || c.pitState !== "TRACK") return;
    c.pitQueued = typeof forcedVal === "boolean" ? forcedVal : !c.pitQueued;
    if (!c.pitQueued) c.pirated = false;
    const boxBtn = document.getElementById(`box-${c.id}`);
    if (boxBtn) {
      boxBtn.classList.toggle("queued", c.pitQueued);
      setBoxText(boxBtn, c.pitQueued ? `BOX (${c.nextTire}) ✓` : "BOXES", `sales P${estRejoinPos(c)}`);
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
    } else if (cmd === "trick" && FMCaos.TRICKS.some((t) => t.id === val)) {
      chaosUse(car, val);
    } else if (cmd === "defend") {
      executeDefend(car);
    } else if (cmd === "oil") {
      executeOil(car);
    } else if (cmd === "dec") {
      const ans = FMRace.parseAnswer(val);
      if (ans) answerDecision(humanSide(car), ans.id, ans.opt, car);
    } else if (cmd === "engine" && car.pu && (val === "save" || val === "std" || val === "max")) {
      car.pu.mode = val;
      state._ckptDirty = true;
    } else if (cmd === "qrisk" && state.phase === "QUALY" && state.qPick && car.isRemoteHuman && ["safe", "normal", "limit"].includes(val)) {
      car.qRisk = val;
    } else if (cmd === "qgo" && state.phase === "QUALY" && state.qPick && car.isRemoteHuman) {
      state.qPick.guest = true;
    } else if (cmd === "retire") {
      executeRetire(car, typeof val === "boolean" ? val : null);
    }
  }

  // Status of a car for the tower and cards: host uses its own state, guest the snapshot
  function fxOf(c) { return mpSession.role === "guest" ? (c.fx | 0) : carFx(c); }
  function driverCars() { return state.cars.filter((c) => c.isPlayer); }
  function recTire(c) {
    try { return bestTire(c); } catch (_) { return c.tire; }
  }
  function gapLabel(o, c, ahead) {
    if (!o) return "-";
    if (o.pitState !== "TRACK") return `${o.code} BOX`;
    const sec = Math.abs(o.progress - c.progress) * currentCircuit.baseLapSec;
    if (sec > currentCircuit.baseLapSec * 0.92) return `${o.code} +1 V`;
    return `${o.code} ${ahead ? "+" : ""}${sec.toFixed(1)} s`;
  }
  function defendText(c) {
    if (c.defendLeft > 0) return "Activa";
    if (c.defendCd > 0) return `Espera ${Math.ceil(c.defendCd)} v`;
    return "Defender";
  }

  // Six part health bars (manual engine mode removed: engine deployment now follows driver Pace: Ahorrar / Neutro / Atacar)
  function puRowHtml(c) {
    const info = FMRules.PART_INFO;
    const cells = c.pu.h.map((v, i) => {
      const r = Math.round(v);
      const cls = r >= 60 ? "pu-ok" : r >= 35 ? "pu-mid" : "pu-low";
      return `<span class="pu-i ${cls}" id="pui-${c.id}-${i}" title="${info[i].name}: ${r}%"><i style="height:${r}%"></i><b>${info[i].short}</b></span>`;
    }).join("");
    return `<div class="d-pu" id="pu-${c.id}">${cells}</div>`;
  }
  // ----- Chaos UI: card row, tricks sheet and aim alert (rules live in caos.js and PHASE 4) -----
  const CAOS_REASON = {
    rule_off: "Regla apagada", car_unavailable: "Ahora no se puede", early: `Se abre en la vuelta ${CH.LOCK_START + 1}`,
    late: `Cerrado las ${CH.LOCK_END} últimas vueltas`, neutral: "Cerrado con Safety Car", no_bar: "Falta barra",
    no_ammo: "Sin obús", no_target: "Nadie a tiro", smoke: "Hay humo delante", active: "Ya está activo", busy: "Espera",
    no_car: "No disponible", no_kind: "No disponible", paused: "En pausa", stopped: "Carrera detenida",
  };
  const CAOS_TRICK_TAGS = { smoke: "HUMO", armor: "BLIND", magnet: "IMÁN" };
  let caosSheetCarId = null;
  let caosAlertKey = "";
  const caosSheetEl = document.getElementById("caos-sheet");
  const caosAlertEl = document.getElementById("caos-alert");
  const caosSheetGrid = document.getElementById("caos-sheet-grid");
  const caosSheetRefs = [];
  // Shot on a local car that lands first
  const myAim = () => (state && state.chaos ? state.chaos.aims : []).reduce((best, x) => {
    const t = carById(x.to);
    return t && t.isPlayer && (!best || x.left < best.left) ? x : best;
  }, null);
  const caosAlertCar = () => {
    const a = myAim();
    return a ? carById(a.to) : null;
  };
  const isMobHtml = () => document.documentElement.classList.contains("mob");
  // The sheet lives in .track-panel on desktop and inside the car card on phones
  function placeCaosSheet() {
    if (!caosSheetEl) return;
    const card = caosSheetCarId && isMobHtml() ? document.getElementById(`tac-${caosSheetCarId}`) : null;
    if (card) {
      caosSheetEl.classList.add("in-card");
      if (caosSheetEl.previousElementSibling !== card) card.after(caosSheetEl);
    } else {
      caosSheetEl.classList.remove("in-card");
      const home = document.querySelector(".track-panel");
      if (home && caosSheetEl.parentElement !== home) home.appendChild(caosSheetEl);
    }
  }
  function caosTrick(c, id) {
    logCmd(c, "trick", id, mpSession.role === "guest" ? "guest_local" : "local");
    if (mpSession.role === "guest") sendGuestPlayerCmd(c, "trick", id);
    else chaosUse(c, id);
  }
  function closeCaosSheet() {
    caosSheetCarId = null;
    if (caosSheetEl) caosSheetEl.classList.add("hidden");
    placeCaosSheet();
  }
  function openCaosSheet(c) {
    if (!caosSheetEl || !caosSheetGrid) return;
    caosSheetCarId = c.id;
    caosSheetGrid.innerHTML = "";
    caosSheetRefs.length = 0;
    FMCaos.TRICKS.forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cs-trick";
      btn.dataset.trick = t.id;
      btn.innerHTML = `<span class="cs-top"><span class="cs-ic">${t.icon}</span><span class="cs-name">${t.name}</span><span class="cs-cost">${FMCaos.COST[t.id]}</span></span><span class="cs-line"></span>`;
      btn.onclick = () => {
        const car = carById(caosSheetCarId);
        if (!car || btn.disabled) return;
        caosTrick(car, t.id);
        closeCaosSheet();
      };
      caosSheetGrid.appendChild(btn);
      caosSheetRefs.push({ t, btn, line: btn.querySelector(".cs-line") });
    });
    caosSheetEl.classList.remove("hidden");
    placeCaosSheet();
    renderCaosSheet();
    if (isMobHtml()) caosSheetEl.scrollIntoView({ block: "nearest" });
  }
  // Refreshes texts and disabled state only; the buttons are built once per open
  function renderCaosSheet() {
    if (caosSheetCarId === null || !caosSheetEl) return;
    const c = carById(caosSheetCarId);
    if (!c || !c.isPlayer || !state || state.phase !== "RACING" || c.dnf || c.finished || c.pitState !== "TRACK" || !ruleOn("tricks")) {
      closeCaosSheet();
      return;
    }
    placeCaosSheet(); // follows a change between phone and desktop layout
    const title = document.getElementById("caos-sheet-title");
    if (title) title.textContent = `Trucos · ${c.code}`;
    const uses = state.chaos.uses[c.teamId] || 0;
    const friend = chaosFriend(c.teamId);
    const risks = [];
    caosSheetRefs.forEach(({ t, btn, line }) => {
      const why = chaosBlock(c, t.id);
      const target = why === null && (t.id === "radio" || t.id === "sabotage") ? chaosRival(c, t.id) : null;
      if (btn.disabled !== (why !== null)) btn.disabled = why !== null;
      const text = why !== null ? (CAOS_REASON[why] || "No disponible") : target ? `→ ${target.code}` : t.desc;
      if (line.textContent !== text) line.textContent = text;
      btn.classList.toggle("is-off", why !== null);
      const r = FMCaos.fiaRisk(t.id, uses, friend);
      if (r > 0) risks.push(r);
    });
    const foot = document.getElementById("caos-sheet-foot");
    if (foot) {
      const txt = risks.length
        ? `Riesgo FIA ahora: ${Math.round(Math.min(...risks) * 100)}%–${Math.round(Math.max(...risks) * 100)}%`
        : "Riesgo FIA ahora: 0%";
      if (foot.textContent !== txt) foot.textContent = txt;
    }
  }
  document.getElementById("caos-sheet-close").onclick = () => closeCaosSheet();
  document.getElementById("caos-alert-def").onclick = () => {
    const t = caosAlertCar();
    const b = t ? document.getElementById(`def-${t.id}`) : null;
    if (b && !b.disabled) b.click();
  };
  ["caos-alert-armor", "caos-alert-smoke"].forEach((id) => {
    const kind = id === "caos-alert-armor" ? "armor" : "smoke";
    document.getElementById(id).onclick = () => {
      const t = caosAlertCar();
      if (t && !document.getElementById(id).disabled) caosTrick(t, kind);
    };
  });
  // Aim alert: shown while one of the local cars is being aimed at (the T-34 hits in AIM_SEC)
  function renderChaosAlert() {
    if (!caosAlertEl || !state || !state.chaos) return;
    const ch = state.chaos;
    const aim = myAim();
    const stale = mpSession.role === "guest" &&
      (!(window.FMNet2P && FMNet2P.getState().connected) || performance.now() - (state._snapAt || 0) > 3000);
    if (!aim || stale || state.phase !== "RACING") {
      if (!caosAlertEl.classList.contains("hidden")) caosAlertEl.classList.add("hidden");
      caosAlertKey = "";
      return;
    }
    const t = carById(aim.to);
    const f = carById(aim.from);
    const key = `${aim.from}>${aim.to}`;
    const left = Math.max(0, Math.min(CH.AIM_SEC, aim.left));
    caosAlertEl.classList.remove("hidden");
    if (key !== caosAlertKey) {
      caosAlertKey = key;
      if (window.FMAudio && typeof FMAudio.playAim === "function") FMAudio.playAim();
    }
    const line = document.getElementById("caos-alert-line");
    const txt = `${f ? f.code : "?"} → ${t.code} · ${left.toFixed(1)} s`;
    if (line && line.textContent !== txt) line.textContent = txt;
    const fill = document.getElementById("caos-alert-fill");
    if (fill) fill.style.width = `${(left / CH.AIM_SEC) * 100}%`;

    const defEl = document.getElementById("caos-alert-def");
    const defBtn = document.getElementById(`def-${t.id}`);
    if (defEl) defEl.disabled = !defBtn || defBtn.disabled;
    const tricksOn = ruleOn("tricks");
    [["caos-alert-armor", "armor", "Blindaje", t.armorLeft > 0], ["caos-alert-smoke", "smoke", "Humo", t.smokeLeft > 0]].forEach(([id, kind, label, active]) => {
      const b = document.getElementById(id);
      if (!b) return;
      b.classList.toggle("hidden", !tricksOn);
      const why = tricksOn ? chaosBlock(t, kind) : "rule_off";
      const txt = active ? `✓ ${label}` : `${label} · ${FMCaos.COST[kind]}`;
      if (b.textContent !== txt) b.textContent = txt;
      b.disabled = why !== null;
      b.title = why !== null ? (CAOS_REASON[why] || "No disponible") : "";
    });
  }
  function buildDriverCards() {
    document.getElementById("btn-race-rules").textContent = `📖 Reglas · ${easyMode() ? "Fácil" : "Normal"}`;
    closeCaosSheet(); // gives the sheet node back to .track-panel before innerHTML wipes the cards
    elDriverCards.innerHTML = "";
    const career = viewCareer();
    const showMorale = !!(career && career.mgmt);
    driverCars().forEach((c) => {
      const showT34 = cannonMode() !== "off";
      const showOil = ruleOn("oil");
      const chOn = chaosOn();
      const showTricks = chOn && ruleOn("tricks");
      const mVal = Math.round(c.morale ?? 82);
      const mEmoji = mVal >= 70 ? "😊" : mVal >= 40 ? "😐" : "😡";
      const mCls = mVal >= 70 ? "high" : mVal >= 40 ? "mid" : "low";
      const card = document.createElement("div");
      card.className = "d-card";
      card.id = `card-${c.id}`;
      card.style.borderLeftColor = c.color;
      card.innerHTML = `
        <div class="d-top">
          <span class="d-pos-tag" id="pos-${c.id}">P-</span>
          <span class="d-name">${esc(c.name)} ${formatTraitBadges(c.traits)}</span>
          ${showMorale ? `<span class="morale-pill ${mCls}" id="morale-${c.id}">${mEmoji} ${mVal}%</span>` : ""}
          <span class="tire-badge tire-${c.tire}" id="tbadge-${c.id}">${c.tire}</span>
        </div>
        <div class="d-sub">
          <div class="d-gap" id="gap-${c.id}"></div>
          <div class="pit-window-alert" id="pwin-${c.id}"></div>
        </div>
        <div class="d-telemetry">
          <div class="bar-wrap">
            <div class="bar-label"><span id="tname-${c.id}">GOMA (${TIRES[c.tire].name})</span><span id="tlife-${c.id}">100%</span></div>
            <div class="bar-track tire-track"><div class="bar-fill" id="tbar-${c.id}" style="width:100%;background:${TIRES[c.tire].color}"></div></div>
            <div class="tinfo" id="tinfo-${c.id}"></div>
          </div>
          <div class="bar-wrap">
            <div class="bar-label"><span>BATERÍA ERS</span><span id="ers-${c.id}">75%</span></div>
            <div class="bar-track"><div class="bar-fill" id="ersbar-${c.id}" style="width:75%;background:#b56bff"></div></div>
          </div>
        </div>
        ${c.pu ? puRowHtml(c) : ""}
        <div class="ctrl-pair">
          <div class="ctrl-col">
          <span class="ctrl-label">INSTRUCCIÓN PILOTO</span>
          <div class="seg-group" data-driver="${c.id}" data-kind="pace">
            <button data-val="save" class="${c.paceMode === "save" ? "active save" : ""}" title="Ahorrar (Q): cuida gomas, enfría temperatura y protege el motor">Ahorrar</button>
            <button data-val="normal" class="${c.paceMode === "normal" ? "active" : ""}" title="Neutro (W): ritmo equilibrado y sostenible">Neutro</button>
            <button data-val="push" class="${c.paceMode === "push" ? "active push" : ""}" title="Atacar (E): despliega motor al máximo y busca el límite (más rápido según habilidad del piloto; aumenta desgaste y leve riesgo de error si se abusa)">Atacar</button>
          </div>
          </div>
          <div class="ctrl-col">
          <span class="ctrl-label">ERS</span>
          <div class="seg-group" data-driver="${c.id}" data-kind="ers">
            <button data-val="harvest" class="${c.ersMode === "harvest" ? "active save" : ""}" title="Recarga rápido, pierde ritmo">Cargar</button>
            <button data-val="neutral" class="${c.ersMode === "neutral" ? "active" : ""}" title="Automático: el piloto gasta batería en las rectas y la recarga al frenar. Los mejores la aprovechan más.">Auto</button>
            <button data-val="attack" class="${c.ersMode === "attack" ? "active attack" : ""}" title="Gasta la batería para pasar o defender">Atacar</button>
          </div>
          </div>
        </div>
        ${chOn ? `<div class="d-caos" id="caos-row-${c.id}" title="Barra de caos de la escudería: se llena al adelantar, defender y parar bien">
          <span class="d-caos-lab">⚡ Caos</span>
          <div class="bar-track"><div class="bar-fill" id="caosbar-${c.id}" style="width:0%;background:#ffd166"></div></div>
          <span class="d-caos-val" id="caosval-${c.id}">0</span>
          <span class="d-caos-chips" id="caoschips-${c.id}"></span>
        </div>` : ""}
        <div class="tac-bar" id="tac-${c.id}">
          <div class="tac-group" id="tacg-team-${c.id}">
            <button type="button" class="tac-trigger" id="tact-team-${c.id}" aria-expanded="false">
              <span id="tacl-team-${c.id}">🛡️ Maniobras y Equipo</span><i class="tac-caret">▾</i>
            </button>
            <div class="tac-menu d-tactics">
              <button class="btn-tac btn-def" id="def-${c.id}" title="Defender (T/G): cierra la puerta una vuelta. Cuesta ritmo y goma, luego hay que esperar 2 vueltas.">🛡️ Defender</button>
              <button class="btn-hold" id="hold-${c.id}" title="No atacar a tu compañero (mantiene posición sin pelear ni perder tiempo)">🤝 No atacar compañero</button>
              <button class="btn-order" id="order-${c.id}" title="Orden de equipo: pedir que deje pasar a su compañero">⇄ Ceder posición</button>
              <button class="btn-tac btn-ret" id="ret-${c.id}" title="Retirar el auto: entra a boxes y abandona. Guarda las piezas que quedan.">🏳️ Retirar auto</button>
            </div>
          </div>
          ${(showT34 || showOil || showTricks) ? `
          <div class="tac-group" id="tacg-ars-${c.id}">
            <button type="button" class="tac-trigger" id="tact-ars-${c.id}" aria-expanded="false">
              <span id="tacl-ars-${c.id}">🎯 Arsenal y Trucos</span><i class="tac-caret">▾</i>
            </button>
            <div class="tac-menu d-tactics">
              ${showT34 ? `<button class="btn-t34" id="t34-${c.id}" title="Disparar cañón T-34 85mm al coche directamente adelante (&lt;1.25 s)">🪖 Cañón T-34</button>` : ""}
              ${showOil ? `<button class="btn-tac btn-oil" id="oil-${c.id}" title="Suelta aceite: quien lo pise patina. Una vez por escudería. A veces la FIA multa.">🛢️ Soltar aceite</button>` : ""}
              ${showTricks ? `<button class="btn-tac btn-caos" id="caos-${c.id}" title="Trucos: humo, blindaje, imán, radio, sabotaje y nube">🃏 Menú de trucos</button>` : ""}
            </div>
          </div>` : ""}
        </div>
        <div class="pit-row">
          <div class="tire-pick" data-driver="${c.id}">
            ${["S", "M", "H", "I", "W"].map((t) => `<button data-tire="${t}" class="${c.nextTire === t ? "sel-" + t : ""}">${t}</button>`).join("")}
          </div>
          <button class="btn-box" id="box-${c.id}"><span class="bx-main"></span><span class="bx-sub"></span></button>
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

      // HOLD POSITION ("No atacar") toggle
      const holdBtn = document.getElementById(`hold-${c.id}`);
      holdBtn.onclick = () => {
        if (!state || c.dnf || c.finished) return;
        logCmd(c, "hold", !c.holdPosition, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          c.holdPosition = !c.holdPosition;
          sendGuestPlayerCmd(c, "hold", c.holdPosition);
          return;
        }
        executeHoldOrder(c);
      };

      // TEAM ORDER ("Dejar pasar") with ego-based personality response
      document.getElementById(`order-${c.id}`).onclick = () => {
        if (!state || state.phase !== "RACING" || c.dnf || c.finished || c.pitState !== "TRACK") return;
        logCmd(c, "order", true, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          sendGuestPlayerCmd(c, "order", true);
          return;
        }
        executeTeamOrder(c);
      };

      document.getElementById(`def-${c.id}`).onclick = () => {
        logCmd(c, "defend", true, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") sendGuestPlayerCmd(c, "defend", null);
        else executeDefend(c);
      };

      // Retire: two steps, the first click arms it for 3 s
      const retBtn = document.getElementById(`ret-${c.id}`);
      let armTimer = null;
      retBtn.onclick = () => {
        if (!state || state.phase !== "RACING" || c.dnf || c.finished) return;
        if (!c.retireQ && retBtn.dataset.armed !== "1") {
          retBtn.dataset.armed = "1";
          retBtn.dataset.armedAt = String(performance.now());
          retBtn.classList.add("is-armed");
          retBtn.textContent = "¿Seguro?";
          clearTimeout(armTimer);
          armTimer = setTimeout(() => { delete retBtn.dataset.armed; retBtn.classList.remove("is-armed"); retBtn.textContent = c.retireQ ? "Cancelar" : "Retirar"; }, 3000);
          return;
        }
        if (!c.retireQ && performance.now() - Number(retBtn.dataset.armedAt || 0) < 500) return;
        clearTimeout(armTimer);
        delete retBtn.dataset.armed;
        retBtn.classList.remove("is-armed");
        const val = !c.retireQ;
        logCmd(c, "retire", val, mpSession.role === "guest" ? "guest_local" : "local");
        if (mpSession.role === "guest") {
          c.retireQ = val;
          sendGuestPlayerCmd(c, "retire", val);
        } else executeRetire(c, val);
      };

      // Specialized dropdown toggles on each card
      ["team", "ars"].forEach((kind) => {
        const grp = document.getElementById(`tacg-${kind}-${c.id}`);
        const trig = document.getElementById(`tact-${kind}-${c.id}`);
        if (!grp || !trig) return;
        trig.onclick = (ev) => {
          ev.stopPropagation();
          const willOpen = !grp.classList.contains("is-open");
          document.querySelectorAll(".tac-group.is-open").forEach((g) => {
            g.classList.remove("is-open");
            const bt = g.querySelector(".tac-trigger");
            if (bt) bt.setAttribute("aria-expanded", "false");
          });
          if (willOpen) {
            grp.classList.add("is-open");
            trig.setAttribute("aria-expanded", "true");
          }
        };
      });

      const oilBtn = document.getElementById(`oil-${c.id}`);
      if (oilBtn) {
        oilBtn.onclick = () => {
          logCmd(c, "oil", true, mpSession.role === "guest" ? "guest_local" : "local");
          if (mpSession.role === "guest") sendGuestPlayerCmd(c, "oil", null);
          else executeOil(c);
        };
      }

      const caosBtn = document.getElementById(`caos-${c.id}`);
      if (caosBtn) {
        caosBtn.onclick = () => {
          if (caosSheetCarId === c.id) closeCaosSheet();
          else if (state && state.phase === "RACING" && !c.dnf && !c.finished) openCaosSheet(c);
        };
      }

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
          sendGuestPlayerCmd(c, "box", c.pitQueued);
          return;
        }
        executeBoxOrder(c);
      };
    });
  }

  function setBoxText(btn, main, sub) {
    btn.querySelector(".bx-main").textContent = main;
    btn.querySelector(".bx-sub").textContent = sub;
  }

  function updateDriverCards() {
    const order = getSortedCars();
    const cir = currentCircuit;
    driverCars().forEach((c) => {
      const idx = order.indexOf(c);
      const pos = idx + 1;
      const posEl = document.getElementById(`pos-${c.id}`);
      if (!posEl) return;
      posEl.textContent = c.dnf ? (c.dsq ? "DSQ" : "DNF") : `P${pos}`;

      const moraleEl = document.getElementById(`morale-${c.id}`);
      if (moraleEl) {
        const mVal = Math.round(c.morale ?? 82);
        const mEmoji = mVal >= 70 ? "😊" : mVal >= 40 ? "😐" : "😡";
        const mCls = mVal >= 70 ? "high" : mVal >= 40 ? "mid" : "low";
        moraleEl.textContent = `${mEmoji} ${mVal}%`;
        moraleEl.className = `morale-pill ${mCls}`;
      }

      const ahead = idx > 0 ? order[idx - 1] : null;
      const behind = idx < order.length - 1 ? order[idx + 1] : null;
      document.getElementById(`gap-${c.id}`).textContent = c.dnf ? "" : `▲ ${gapLabel(ahead, c, true)} · ▼ ${gapLabel(behind, c, false)}`;

      // Chaos row: team bar (same value on both cards), lock text, trick chips
      const chRow = document.getElementById(`caos-row-${c.id}`);
      if (chRow) {
        const lock = chaosLock();
        const lockTxt = lock === "early" ? `🔒 V${CH.LOCK_START + 1}` : lock === "neutral" ? "🔒 SC" : lock === "late" ? "🔒 fin" : lock ? "🔒" : "";
        chRow.classList.toggle("is-locked", !!lock);
        const bar = chaosBar(c.teamId);
        const fill = document.getElementById(`caosbar-${c.id}`);
        if (fill) fill.style.width = `${(bar / CH.MAX) * 100}%`;
        const val = document.getElementById(`caosval-${c.id}`);
        const valTxt = lockTxt || String(Math.floor(bar));
        if (val && val.textContent !== valTxt) val.textContent = valTxt;
        const chips = [];
        const running = !c.dnf && !c.finished;
        if (running && c.smokeLeft > 0) chips.push(`<span class="d-caos-chip" title="Cortina de humo activa">💨</span>`);
        if (running && c.armorLeft > 0) chips.push(`<span class="d-caos-chip" title="Blindaje activo">🛡️</span>`);
        if (running && c.magLeft > 0) chips.push(`<span class="d-caos-chip" title="Imán activo">🧲</span>`);
        if (running && c.sabLeft > 0) chips.push(`<span class="d-caos-chip" title="Parada lenta durante ${c.sabLeft.toFixed(1)} vueltas más">🔧</span>`);
        const chipsEl = document.getElementById(`caoschips-${c.id}`);
        const chipsHtml = chips.join("");
        if (chipsEl && chipsEl.dataset.k !== chipsHtml) { chipsEl.dataset.k = chipsHtml; chipsEl.innerHTML = chipsHtml; }
        const caosBtn = document.getElementById(`caos-${c.id}`);
        if (caosBtn) caosBtn.disabled = c.dnf || c.finished || state.phase !== "RACING";
      }

      const t34Btn = document.getElementById(`t34-${c.id}`);
      if (t34Btn) {
        const why = chaosBlock(c, "cannon");
        const aiming = state.chaos.aims.some((a) => a.from === c.id);
        t34Btn.disabled = why !== null;
        t34Btn.classList.toggle("armed", why === null);
        t34Btn.textContent = aiming ? "Apuntando" : why === null ? "¡Fuego!" : why === "no_ammo" ? "Sin obús" : `T-34 · ${FMCaos.COST.cannon}`;
        t34Btn.title = aiming ? "Ya estás apuntando" : why === null ? "Dispara al coche de delante (<1.25 s)" : (CAOS_REASON[why] || "No disponible");
      }

      // Tactical row: defend, hold, order, oil
      const defBtn = document.getElementById(`def-${c.id}`);
      const defOk = !c.dnf && !c.finished && c.pitState === "TRACK" && state.phase === "RACING" && !state.safetyCar && !state.vsc;
      defBtn.disabled = !defOk || c.defendLeft > 0 || c.defendCd > 0;
      defBtn.classList.toggle("active", c.defendLeft > 0);
      defBtn.textContent = defendText(c);

      const oilBtn = document.getElementById(`oil-${c.id}`);
      if (oilBtn) {
        const oilWhy = chaosBlock(c, "oil");
        oilBtn.disabled = oilWhy !== null;
        oilBtn.title = oilWhy !== null ? (CAOS_REASON[oilWhy] || "No disponible") : "Suelta aceite si tienes a alguien a menos de 1.5 s detrás. Cuesta barra de caos. A veces la FIA multa.";
        oilBtn.textContent = oilWhy === null ? "Aceite" : `Aceite · ${FMCaos.COST.oil}`;
      }

      // Planned pit window alert, always reserves its line
      const winEl = document.getElementById(`pwin-${c.id}`);
      const nextStop = c.plan && c.plan.stops[c.pitCount];
      if (!c.dnf && !c.finished && c.punctured) {
        winEl.className = "pit-window-alert is-alert";
        winEl.textContent = "💥 ¡Pinchazo! Box ya";
      } else if (!c.dnf && !c.finished && nextStop && Math.abs(c.lap - nextStop.lap) <= 1 && c.pitState === "TRACK") {
        winEl.className = "pit-window-alert";
        winEl.textContent = c.pitQueued ? "Box pedido" : `Plan V${nextStop.lap} · ${TIRES[nextStop.tire].name}`;
      } else {
        winEl.className = "pit-window-alert is-empty";
        winEl.textContent = "";
      }

      const tBadge = document.getElementById(`tbadge-${c.id}`);
      tBadge.textContent = c.tire;
      tBadge.className = `tire-badge tire-${c.tire}`;

      const life = Math.max(0, Math.round(c.tireLife));
      document.getElementById(`tlife-${c.id}`).textContent = `${life}%`;
      const tbar = document.getElementById(`tbar-${c.id}`);
      tbar.style.width = `${life}%`;
      tbar.style.background = life < 25 ? "#ff3b30" : TIRES[c.tire].color;
      tbar.classList.toggle("critical", life < 25);
      const heat = Math.round(c.tireHeat ?? HEAT_START);
      const hot = heat >= HEAT_SOFT;
      const tnameEl = document.getElementById(`tname-${c.id}`);
      tnameEl.textContent = `${TIRES[c.tire].name} · ${heat}°${hot ? " ¡caliente!" : ""}`;
      tnameEl.classList.toggle("tire-hot", hot);
      tnameEl.title = "Temperatura de la goma. Empujar la sube; desde 70° empujar rinde cada vez menos y gasta más. Normal y Ahorrar la enfrían.";
      const tinfo = document.getElementById(`tinfo-${c.id}`);
      const tl = tireLapsLeft(c);
      const faltan = Math.max(0, cir.totalLaps - c.lap);
      if (c.dnf) tinfo.textContent = "";
      else {
        tinfo.textContent = `Dura ~${Math.floor(tl)} v · faltan ${faltan}`;
        tinfo.classList.toggle("is-warn", tl < faltan);
      }

      const ers = Math.round(c.ers);
      const ersArrow = c.ersFlow < 0 ? " ▼" : c.ersFlow > 0 ? " ▲" : "";
      document.getElementById(`ers-${c.id}`).textContent = `${ers}%${ersArrow}`;
      document.getElementById(`ersbar-${c.id}`).style.width = `${ers}%`;

      const boxBtn = document.getElementById(`box-${c.id}`);
      boxBtn.disabled = c.dnf || c.finished;
      const orderBtn = document.getElementById(`order-${c.id}`);
      if (orderBtn) {
        const mate = state.cars.find((x) => x.teamId === c.teamId && x !== c && !x.dnf && !x.finished);
        const isAheadOfMate = mate && c.progress > mate.progress && !c.dnf && !c.finished;
        orderBtn.disabled = !isAheadOfMate || c.orderCooldown > 0;
        orderBtn.classList.toggle("active", c.lettingPassTimer > 0);
        orderBtn.textContent = c.lettingPassTimer > 0 ? "Cediendo" : "Ceder";
      }
      const holdBtn = document.getElementById(`hold-${c.id}`);
      if (holdBtn) {
        holdBtn.disabled = c.dnf || c.finished;
        holdBtn.classList.toggle("active", c.holdPosition);
        holdBtn.textContent = c.holdPosition ? "Sin atacar" : "No atacar";
      }

      // Recommended tire marker (Easy only)
      const rec = easyMode() ? recTire(c) : null;
      const card = document.getElementById(`card-${c.id}`);
      card.querySelectorAll(".tire-pick button").forEach((b) => {
        const isRec = b.dataset.tire === rec;
        b.classList.toggle("is-rec", isRec);
        b.title = isRec ? "Recomendada" : `Montar ${TIRES[b.dataset.tire].name}`;
        b.classList.toggle("sel-" + b.dataset.tire, c.nextTire === b.dataset.tire);
      });

      // Update specialized dropdown summary pills
      const teamTrig = document.getElementById(`tact-team-${c.id}`);
      const teamLbl = document.getElementById(`tacl-team-${c.id}`);
      if (teamTrig && teamLbl) {
        const activeTeamTag = c.defendLeft > 0 ? "🛡️ Defendiendo" : c.lettingPassTimer > 0 ? "⇄ Cediendo" : c.holdPosition ? "🤝 Sin atacar" : c.retireQ ? "🏳️ Retirada" : "🛡️ Maniobras";
        if (teamLbl.textContent !== activeTeamTag) teamLbl.textContent = activeTeamTag;
        teamTrig.classList.toggle("has-active", c.defendLeft > 0 || c.lettingPassTimer > 0 || c.holdPosition || !!c.retireQ);
      }
      const arsTrig = document.getElementById(`tact-ars-${c.id}`);
      const arsLbl = document.getElementById(`tacl-ars-${c.id}`);
      if (arsTrig && arsLbl) {
        const t34Ready = t34Btn && !t34Btn.disabled;
        const oilReady = oilBtn && !oilBtn.disabled;
        const arsTxt = t34Ready ? "🪖 ¡T-34 a tiro!" : oilReady ? "🛢️ Aceite listo" : "🎯 Arsenal";
        if (arsLbl.textContent !== arsTxt) arsLbl.textContent = arsTxt;
        arsTrig.classList.toggle("has-armed", !!(t34Ready || oilReady));
      }

      // Power unit bars: redraw only the cells whose rounded value changed
      const puWrap = document.getElementById(`pu-${c.id}`);
      if (puWrap && c.pu) {
        c.pu.h.forEach((v, i) => {
          const r = Math.round(v);
          const cell = document.getElementById(`pui-${c.id}-${i}`);
          if (!cell || cell.dataset.v === String(r)) return;
          cell.dataset.v = String(r);
          cell.title = `${FMRules.PART_INFO[i].name}: ${r}%`;
          cell.className = `pu-i ${r >= 60 ? "pu-ok" : r >= 35 ? "pu-mid" : "pu-low"}`;
          cell.querySelector("i").style.height = `${r}%`;
        });
      }
      const retBtn = document.getElementById(`ret-${c.id}`);
      if (retBtn) {
        retBtn.disabled = c.dnf || c.finished || state.phase !== "RACING";
        if (retBtn.dataset.armed !== "1") retBtn.textContent = c.retireQ ? "Cancelar" : "Retirar";
        retBtn.classList.toggle("is-queued", !!c.retireQ);
      }

      // Box button: main line and what the stop would cost
      const estLossSec = pitLossNow();
      const estPos = estRejoinPos(c);
      if (c.dnf) {
        setBoxText(boxBtn, "Abandono", c.dnfReason);
        boxBtn.classList.remove("queued");
      } else if (c.pitState === "PIT_BOX") {
        setBoxText(boxBtn, `EN BOX (${c.pitTimer.toFixed(1)} s)`, "");
        boxBtn.classList.add("queued");
      } else if (c.doubleStacked) {
        setBoxText(boxBtn, "DOUBLE STACK...", "");
        boxBtn.classList.add("queued");
      } else if (c.pitState === "PIT_IN" || c.pitState === "PIT_OUT") {
        setBoxText(boxBtn, "PIT LANE...", "");
        boxBtn.classList.add("queued");
      } else if (c.pitQueued) {
        setBoxText(boxBtn, `BOX (${c.nextTire}) ✓`, `sales P${estPos}`);
        boxBtn.classList.add("queued");
      } else {
        setBoxText(boxBtn, "BOXES", `sales P${estPos} · -${Math.round(estLossSec)} s`);
        boxBtn.classList.remove("queued");
      }
    });
    // Compact driver tabs on mobile
    if (window.FMMobile && FMMobile.on) {
      FMMobile.sync(driverCars().map((c) => ({
        code: c.code,
        pos: c.dnf ? "DNF" : `P${order.indexOf(c) + 1}`,
        tire: c.tire,
        alert: !!document.getElementById(`pwin-${c.id}`)?.classList.contains("is-alert"),
        out: !!c.dnf,
      })));
    }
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
    if (state && state.chaos) chaosClearAims();
    if (state && state.dec) ["host", "guest"].forEach((side) => closeDecision(side, "void"));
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
    document.getElementById("redflag-reason").textContent = `${reason} · gomas gratis`;
    const wrap = document.getElementById("redflag-tires");
    const easy = easyMode();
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
    const lapsToGo = Math.max(0, currentCircuit.totalLaps - Math.max(...state.cars.map((c) => c.lap)));
    document.getElementById("redflag-hint").textContent = `Quedan ${lapsToGo} ${lapsToGo === 1 ? "vuelta" : "vueltas"}. Elige las gomas para el relanzamiento. No pierdes tiempo.`;
    pCars.forEach((c, idx) => {
      // Normal: keep the compound on the car (or the first one offered); the player picks
      redFlagChoice[idx] = easy ? bestTire(c) : opts.includes(c.tire) ? c.tire : opts[0];
      if (isGuest) sendGuestPlayerCmd(c, "rfTire", redFlagChoice[idx]);
      const row = document.createElement("div");
      row.className = "st-row";
      row.innerHTML = `<span>#${c.num} ${esc(c.name)} (actual: ${c.tire} ${Math.round(c.tireLife)}%)</span>`;
      const picks = document.createElement("div");
      picks.className = "tire-pick";
      const recTyre = easy ? recTire(c) : null;
      opts.forEach((t) => {
        const b = document.createElement("button");
        b.textContent = t;
        b.title = `${t === recTyre ? "Recomendada · " : ""}${TIRES[t].name}: dura ~${Math.floor(FMRace.lapsLeft(TIRES, t, 100, currentCircuit.wearFactor))} v`;
        if (t === recTyre) b.dataset.rec = "1";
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
      state._scAuto1xDone = false;
      state.scTotalDuration = cir.baseLapSec * (1.75 + Math.random() * 0.30);
      state.scTimer = state.scTotalDuration;
      logEvent("SAFETY_CAR_DEPLOYED", causeCar.code, { cause: causeCar.code, reason: causeCar.dnfReason, durationSec: Math.round(state.scTimer) });
      addRadio("SAFETY CAR", `Sale el Safety Car (~2 vueltas) por el incidente de ${causeCar.name}. ¡El pelotón se reagrupa!`, "warn");
    } else if (!state.vscUsed) {
      state.vsc = true;
      state.vscUsed = true;
      state._scAuto1xDone = false;
      state.scTimer = 38 + Math.random() * 14;
      logEvent("VSC_DEPLOYED", causeCar.code, { cause: causeCar.code, reason: causeCar.dnfReason, durationSec: Math.round(state.scTimer) });
      addRadio("VSC", `Virtual Safety Car (~${Math.round(state.scTimer)}s) para retirar el auto de ${causeCar.name}.`, "warn");
    }
  }

  function fireT34Cannon(shooter, target) {
    if (!state || state.phase !== "RACING" || !shooter || !target || shooter.dnf || target.dnf || target.finished) return;
    const side = shooter.isPlayer || shooter.isRemoteHuman ? sideOfCar(shooter) : null;
    if (side) {
      if (ammoOf(side) <= 0) return;
      spendAmmo(side);
      updateBudgetHud();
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

    const blocked = target.armorLeft > 0;
    if (blocked) {
      target.armorLeft = 0;
      state._ckptDirty = true;
      logEvent("CHAOS_BLOCKED", target.code, { kind: "cannon" });
      addRadio("🛡️ BLINDAJE", `¡El blindaje aguanta el cañonazo!`, "warn");
    }
    const hit = !blocked && chaosRoll(shooter.teamId, "hit:" + target.id) < (target.defendLeft > 0 || target.smokeLeft > 0 ? CH.HIT_DEF : CH.HIT);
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
      if (!blocked) addRadio("💨 CAÑÓN T-34", `💨 ¡${shooter.code} dispara el 85mm y falla por centímetros! ¡${target.code} esquiva el cráter!`, "warn");
    }

    chaosFine(shooter, "cannon");
    updateDriverCards();
  }

  // ===== PACE & TIRE THERMAL MODEL (same rules for players and AI) =====
  // Attacking ("push") deploys full engine power + driver attack: gain scales with driver skill!
  // Tire heating rate is realistic (~15°C/lap), wet tires overheat fast on dry asphalt, and rain cools tires!
  const HEAT_START = 35;
  const HEAT_SOFT = 72;
  const HEAT_PER_LAP = { push: 15, normal: -11, save: -24 };
  const HEAT_FLOOR = { push: 0, normal: 32, save: 16 };
  const HEAT_TIRE = { S: 1.15, M: 1.0, H: 0.84, I: 0.9, W: 0.85 };
  const PACE_WEAR = { push: 1.32, normal: 1.0, save: 0.68 };

  function heatOver(c) {
    return Math.max(0, Math.min(1, ((c.tireHeat ?? HEAT_START) - HEAT_SOFT) / 28));
  }

  function driverAttackSkill(c) {
    const raw = (c.paceStat || 85) * 0.5 + (c.racecraft || 85) * 0.3 + (c.experience || 75) * 0.2;
    return Math.max(0.25, Math.min(1.18, (raw - 74) / 22));
  }

  function paceSpeedMult(c, isAggressive) {
    const over = heatOver(c);
    const cold = Math.max(0, (28 - (c.tireHeat ?? HEAT_START)) / 18); // cold tires out of pits without blankets
    if (c.paceMode === "push") {
      const skillGain = 0.0135 + 0.0085 * driverAttackSkill(c) + (isAggressive ? 0.0025 : 0);
      return 1 + skillGain * (1 - over * 0.68) - over * 0.0035 - cold * 0.008;
    }
    if (c.paceMode === "save") {
      return 0.988 - over * 0.002 - cold * 0.006;
    }
    return 1 - over * 0.003 - cold * 0.007;
  }

  // Power unit wear per step: engine load follows paceMode directly (Atacar = full power, Ahorrar = engine conservation)
  function puRate(i) {
    if (!state._puRates) state._puRates = {};
    if (!(i in state._puRates)) state._puRates[i] = FMRules.puWearRate(i, currentCircuit.id, champ.seasonLen);
    return state._puRates[i];
  }
  function stepPuWear(c, deltaProg, neutral) {
    if (!c.pu || !champ) return;
    c.pu.mode = c.paceMode === "push" ? "max" : c.paceMode === "save" ? "save" : "std";
    const cir = currentCircuit;
    const paceLoad = neutral ? RK.PU_SC : (c.paceMode === "push" ? 1.34 : c.paceMode === "save" ? 0.64 : 1.0);
    const human = c.isPlayer || c.isRemoteHuman;
    for (let i = 0; i < 6; i++) {
      const before = c.pu.h[i];
      const attack = (i === 2 || i === 3) && c.ersMode === "attack" ? RK.PU_ATTACK : 1;
      const rate = (puRate(i) / cir.totalLaps) * paceLoad * attack;
      const now = Math.max(1, before - rate * deltaProg);
      c.pu.h[i] = now;
      if (!human) continue;
      const name = FMRace.PART_NAME[i];
      for (const line of [35, 15]) {
        if (before > line && now <= line) {
          carRadio(c, "MOTOR " + c.code, now <= 15 ? `"${name} al ${Math.round(now)}%: se puede romper."` : `"${name} al ${Math.round(now)}%: perdemos ritmo y sube el riesgo."`, "warn");
        }
      }
    }
  }
  function stepTireHeat(c, deltaProg, neutralized, isAggressive, wx = 0) {
    const h = c.tireHeat ?? HEAT_START;
    const isWetTire = c.tire === "I" || c.tire === "W";
    // Wet tires on dry track (<0.18 rain) blister and overheat very fast; rain cools all tires proportionally!
    if (!neutralized && isWetTire && wx < 0.18) {
      const dryBlisterRate = c.tire === "W" ? 38 : 28;
      c.tireHeat = Math.min(100, Math.max(h, h + dryBlisterRate * deltaProg));
      return;
    }
    const mode = neutralized || c.easeLeft > 0 ? "save" : c.paceMode;
    const cirHotMod = !isWetTire && c.tire === "S" && ((currentCircuit.tempDry || 24) >= 27 || currentCircuit.wearFactor >= 1.05) ? 1.22 : 1.0;
    let rate = HEAT_PER_LAP[mode] ?? 0;
    if (rate > 0) rate *= (HEAT_TIRE[c.tire] ?? 1) * cirHotMod * (isAggressive ? 1.12 : 1);
    if (wx >= 0.18) {
      rate -= 20 * wx; // rainwater actively cools the tread
    }
    const floor = Math.max(14, (HEAT_FLOOR[mode] ?? 28) - Math.round(wx * 14));
    if (rate <= 0 && h <= floor) return;
    c.tireHeat = Math.max(floor, Math.min(100, h + rate * deltaProg));
  }

  // AI: pushes in bursts to attack, to defend and at the end, and lets the tyres cool in between
  function aiPaceMode(c, gapAhead, gapBehind, lapsRem) {
    const h = c.tireHeat ?? HEAT_START;
    if (c.tireLife < 30 && lapsRem > 1) return "save";
    const fight = (gapAhead < 1.2 || gapBehind < 0.7) && c.tireLife > 45;
    const wants = fight || lapsRem <= 2 || (h < 32 && c.tireLife > 70);
    const limit = lapsRem <= 1 ? 92 : c.paceMode === "push" ? HEAT_SOFT + 4 : HEAT_SOFT - 18;
    return wants && h < limit ? "push" : "normal";
  }

  // ===== PHASE 3: RADIO DECISIONS, DEFEND, OIL SLICKS, INCIDENTS (host decides, guest mirrors) =====
  let raceBoldness = {};
  function boldnessOf(teamId) {
    return (raceBoldness[teamId] ??= Math.round((0.3 + Math.random() * 1.9) * 100) / 100);
  }
  function newCarFields() {
    return { defendLeft: 0, defendCd: 0, slipLeft: 0, easeLeft: 0, limpLeft: 0, evEng: false, evLim: false, asked: [], stuckT: 0, retireQ: false, retired: false, pu: null, gpen: 0, ersFlow: 0, smokeLeft: 0, armorLeft: 0, magLeft: 0, sabLeft: 0, pirCd: 0, defPress: 0, sabKnow: false, pirated: false };
  }
  // Grid penalties: a car with gpen > 0 drops that many places (99 = back of the grid). In place, stable.
  function applyGridPens(cars) {
    if (!cars.some((c) => c.gpen > 0)) return;
    const keyed = cars.map((c, i) => ({ c, i, k: i + (c.gpen > 0 ? c.gpen + 0.5 : 0) }));
    keyed.sort((a, b) => a.k - b.k || a.i - b.i);
    keyed.forEach((x, idx) => { cars[idx] = x.c; });
  }
  function announceGridPens(cars) {
    cars.forEach((c) => {
      if (!c.gpen) return;
      if (mpSession.role !== "guest") logEvent("GRID_PENALTY", c.code, { places: c.gpen });
      if (c.isPlayer || c.isRemoteHuman) addRadio("FIA", `${c.name} sale ${c.gpen >= 99 ? "desde el fondo" : `${c.gpen} puestos más atrás`} por usar piezas de más.`);
    });
  }
  function newStateFields() {
    return { dec: { host: null, guest: null }, decSeq: 0, decGap: { host: 0, guest: 0 }, oil: [], chaos: FMCaos.fresh(Math.floor(Math.random() * 4294967296)), tail: false, tailT: 0, skipTail: false };
  }
  function humanSide(c) { return c.isPlayer ? "host" : c.isRemoteHuman ? "guest" : null; }
  // An open radio decision forces real time (1x) so the player can answer
  function simSpeed() {
    if (speedMult > 1 && state && state.dec && (state.dec.host || state.dec.guest)) return 1;
    if (speedMult > 1 && state && state.chaos && state.chaos.aims.some((a) => { const t = carById(a.to); return !!t && (t.isPlayer || t.isRemoteHuman); })) return 1;
    return speedMult;
  }
  function pitLossNow() {
    const cir = currentCircuit;
    return state.safetyCar ? cir.pitNetLossEst * 0.54 : state.vsc ? cir.pitNetLossEst * 0.64 : cir.pitNetLossEst;
  }
  // Position the car would rejoin in if it boxed now
  function estRejoinPos(c) {
    const projProg = c.progress - pitLossNow() / currentCircuit.baseLapSec;
    let pos = 1;
    for (const other of state.cars) if (other !== c && !other.dnf && other.progress > projProg) pos++;
    return pos;
  }
  function wearNow(c, mode = c.paceMode) {
    const traits = c.traits || [];
    const traitMult = (traits.includes("tireWhisperer") ? 0.84 : 1) * (traits.includes("aggressive") ? 1.14 : 1);
    const dryWetMult = state.weather < 0.2 ? (c.tire === "W" ? 2.8 : c.tire === "I" ? 2.1 : 1) : 1;
    return (PACE_WEAR[mode] ?? 1) * traitMult * (c.wearMult || 1) * (1.12 - ((c.tireMgmt || 0) / 100) * 0.22) * dryWetMult;
  }
  // Life a dry tire loses per lap for this car at normal pace
  function tireWearPerLap(c, t) {
    const traits = c.traits || [];
    const traitMult = (traits.includes("tireWhisperer") ? 0.84 : 1) * (traits.includes("aggressive") ? 1.14 : 1);
    return TIRES[t].wearBase * currentCircuit.wearFactor * traitMult * (c.wearMult || 1) * (1.12 - ((c.tireMgmt || 0) / 100) * 0.22);
  }
  // Softest dry compound that still has life after `laps`; the hardest one if none does
  function dryTireFor(c, laps) {
    const needsOther = c.usedCompounds.size < 2 && !state.hadRain;
    const open = ["S", "M", "H"].filter((t) => !needsOther || !c.usedCompounds.has(t));
    const fits = open.filter((t) => 100 - laps * tireWearPerLap(c, t) >= 12);
    return fits[0] || open[open.length - 1];
  }
  function tireLapsLeft(c) {
    return FMRace.lapsLeft(TIRES, c.tire, c.tireLife, currentCircuit.wearFactor, wearNow(c));
  }
  function bestTire(c) {
    return FMRace.suggestTire({
      tires: TIRES,
      weather: state.weather,
      wear: currentCircuit.wearFactor,
      lapsRem: currentCircuit.totalLaps - c.lap,
      used: [...c.usedCompounds],
      hadRain: state.hadRain,
    });
  }
  function carFx(c) {
    if (c.slipLeft > 0) return 3;
    if (c.limpLeft > 0) return 2;
    if (c.easeLeft > 0) return 1;
    return 0;
  }
  // Radio line for one car: local for the host and AI, straight to the guest for a remote human
  function carRadio(c, tag, text, type = "") {
    if (c.isRemoteHuman && !c.isPlayer) {
      if (window.FMNet2P && FMNet2P.getState().connected) FMNet2P.send({ type: "RADIO_SYNC", tag, text, msgType: type });
    } else addRadio(tag, text, type);
  }

  function openDecision(c, d) {
    const side = humanSide(c);
    if (!side || state.dec[side]) return false;
    const dec = { id: ++state.decSeq, carId: c.id, why: "", tire: "M", pos: 1, loss: 0, n: 0, other: "", left: RK.DEC_SEC, ...d };
    if (dec.kind === "box") {
      dec.pos = estRejoinPos(c);
      dec.loss = Math.round(pitLossNow());
    }
    state.dec[side] = dec;
    state._ckptDirty = true;
    logEvent("DECISION_OPEN", c.code, { kind: dec.kind, why: dec.why, tire: dec.tire });
    if (side === "host" && window.FMAudio && typeof FMAudio.playRadioChirp === "function") FMAudio.playRadioChirp("warn");
    return true;
  }
  function closeDecision(side, how) {
    const d = state.dec[side];
    if (!d) return;
    const c = state.cars.find((x) => x.id === d.carId);
    logEvent("DECISION_CLOSED", c ? c.code : null, { kind: d.kind, why: d.why, choice: how });
    state.dec[side] = null;
    state.decGap[side] = RK.DEC_GAP_LAPS * currentCircuit.baseLapSec;
    state._ckptDirty = true;
  }
  // AI power unit: pick the engine mode for the next lap and maybe queue a retirement
  function aiPuLap(c, completedLap, rank, sorted, gapA) {
    const cir = currentCircuit;
    const L = cir.totalLaps;
    const lapsRem = L - completedLap;
    const behindC = sorted[rank + 1];
    const gapB = behindC ? (c.progress - behindC.progress) * cir.baseLapSec : 99;
    const w = Math.min(c.pu.h[0], c.pu.h[1], c.pu.h[5]);
    if (w < 22 || (rank >= 14 && gapA > 4 && gapB > 4)) c.pu.mode = "save";
    else if (lapsRem <= 3 && w > 40 && (gapA < 1.5 || gapB < 1.5)) c.pu.mode = "max";
    else c.pu.mode = "std";
    if (c.retireQ && rank < 10) c.retireQ = false;
    const p10 = sorted[9];
    if (!c.retireQ && completedLap >= 0.6 * L && lapsRem >= 2 && Math.min(...c.pu.h) < 22 && rank >= 13
      && p10 && (p10.progress - c.progress) * cir.baseLapSec > 25 && Math.random() < 0.35) {
      c.retireQ = true;
      state._ckptDirty = true;
      logEvent("RETIRE_ORDER", c.code, { queued: true, ai: true });
    }
  }
  // The car goes to the pit lane at the next entry and stops for the rest of the race
  function executeRetire(c, forced = null) {
    if (!state || !c || state.phase !== "RACING" || c.dnf || c.finished) return rejectCmd(c, "retire", "not_allowed");
    c.retireQ = typeof forced === "boolean" ? forced : !c.retireQ;
    state._ckptDirty = true;
    logEvent("RETIRE_ORDER", c.code, { queued: c.retireQ });
    if (humanSide(c)) carRadio(c, "BOX " + c.code, c.retireQ ? `"Entendido, entro a boxes y paramos el auto."` : `"Seguimos en carrera."`);
    if (c.retireQ && c.pitState !== "TRACK") retireCar(c); // already in the pit lane
    return undefined;
  }
  function retireCar(c) {
    c.dnf = true;
    c.retired = true;
    c.retireQ = false;
    c.pitQueued = false;
    c.dnfReason = "Retirado";
    c.targetLateral = 16;
    state._ckptDirty = true;
    _frameSorted = null;
    logEvent("RETIRED", c.code, { lap: c.lap, pu: c.pu ? c.pu.h.map(Math.round) : null });
    addRadio("RETIRADA " + c.code, `${c.name} para el auto en boxes para guardar piezas.`);
  }
  function resolveDecision(c, d, opt) {
    if (d.kind === "retire") {
      if (opt === "a") executeRetire(c, true);
    } else if (d.kind === "box") {
      if (opt === "a") {
        if (easyMode() || d.why === "plan") c.nextTire = d.tire; // else the tire the player has selected
        if (!c.pitQueued && c.pitState === "TRACK") executeBoxOrder(c, true);
      }
    } else if (d.kind === "swap") {
      if (opt === "a") executeTeamOrder(c);
    } else if (d.kind === "pirate") {
      if (opt === "a") {
        if (c.pitState === "TRACK") { c.nextTire = d.tire; executeBoxOrder(c, true); c.pirated = true; }
      } else carRadio(c, "RADIO " + c.code, `"Esa orden no era nuestra. Seguimos fuera."`);
    } else {
      runIncident(c, d.kind, opt === "b");
    }
  }
  function answerDecision(side, id, opt, car) {
    const d = side ? state.dec[side] : null;
    const ok = state.phase === "RACING" && d && d.id === id && car && d.carId === car.id && !car.dnf && !car.finished;
    if (!ok) {
      rejectCmd(car, "dec", "no_decision");
      return false;
    }
    resolveDecision(car, d, opt);
    closeDecision(side, opt);
    return true;
  }
  function runIncident(c, kind, risk) {
    const human = !!humanSide(c);
    let bad = false;
    if (kind === "engine") {
      if (!risk) c.easeLeft = RK.ENG_EASE;
      else if (Math.random() < RK.ENG_RISK * (c.pu ? RK.PU_MODE[c.pu.mode].risk : 1)) {
        c.limpLeft = RK.ENG_LIMP;
        bad = true;
        if (c.pu) { const w = FMRules.puWorst(c.pu.h); c.pu.h[w] = Math.max(1, c.pu.h[w] - 10); }
      }
    } else if (!risk) {
      c.easeLeft = RK.LIM_EASE;
    } else if (Math.random() < RK.LIM_RISK) {
      const limSec = ruleOn("strictLimits") ? RK.LIM_PEN * 2 : RK.LIM_PEN;
      c.fiaTimePenalty = (c.fiaTimePenalty || 0) + limSec;
      bad = true;
    }
    state._ckptDirty = true;
    logEvent("INCIDENT", c.code, { kind, risk: !!risk, bad, totalFiaPen: c.fiaTimePenalty || 0 });
    if (!risk) {
      if (human) carRadio(c, "RADIO " + c.code, `"Copiado, aflojo una vuelta."`);
    } else if (bad) {
      const limSec = ruleOn("strictLimits") ? RK.LIM_PEN * 2 : RK.LIM_PEN;
      if (kind === "engine") addRadio("MOTOR " + c.code, `¡${c.name} pierde potencia!`, "warn");
      else addRadio("FIA", `+${limSec} s a ${c.name} por límites de pista (acumulado: +${c.fiaTimePenalty} s).`, "warn");
    } else if (human) {
      carRadio(c, "RADIO " + c.code, `"Todo en orden, seguimos."`);
    }
  }
  // Runs once per step with real dt; voids, or resolves on timeout, any open decision
  function stepDecisions(dt, simDt) {
    ["host", "guest"].forEach((side) => {
      const d = state.dec[side];
      if (!d) {
        state.decGap[side] = Math.max(0, state.decGap[side] - simDt);
        return;
      }
      const c = state.cars.find((x) => x.id === d.carId);
      const mate = c && d.kind === "swap" ? state.cars.find((x) => x.teamId === c.teamId && x !== c) : null;
      const gone = !c || c.dnf || c.finished || (d.kind === "retire" && c.retireQ)
        || ((d.kind === "box" || d.kind === "pirate") && (c.pitQueued || c.pitState !== "TRACK"))
        || (mate && mate.progress > c.progress)
        || (side === "guest" && !state.cars.some((x) => x.isRemoteHuman));
      if (gone) { closeDecision(side, "void"); return; }
      if (d.kind === "box") {
        d.pos = estRejoinPos(c);
        d.loss = Math.round(pitLossNow());
        if (d.why !== "plan" && !easyMode()) d.tire = c.nextTire;
      }
      d.left -= dt;
      if (d.left > 0) return;
      resolveDecision(c, d, d.kind === "engine" || d.kind === "limits" ? "a" : "b");
      closeDecision(side, "timeout");
    });
  }
  // Candidate for the retire offer (kept separate so the order is only computed when it can apply)
  function retireCand(c, lapsRem) {
    const cir = currentCircuit;
    const order = c.pu && !c.retireQ && lapsRem >= 2 && c.lap >= cir.totalLaps * 0.4 ? getSortedCars() : null;
    const pos = order ? order.indexOf(c) + 1 : 0;
    const p10 = order ? order[9] : null;
    const worst = c.pu ? FMRules.puWorst(c.pu.h) : 0;
    return {
      key: "retire:0",
      ok: !!p10 && pos >= 15 && (p10.progress - c.progress) * cir.baseLapSec > 30 && Math.min(...c.pu.h) < 45,
      kind: "retire",
      pos,
      part: worst,
      n: c.pu ? c.pu.h[worst] : 0,
    };
  }
  // Opens at most one radio decision for a human car, by priority; each reason is asked once
  function checkDecisions(c, ctx) {
    const side = humanSide(c);
    if (!side || state.dec[side] || state.decGap[side] > 0) return;
    if (c.dnf || c.finished || c.punctured || c.pitState !== "TRACK" || c.progress <= 0.3) return;
    const cir = currentCircuit;
    const { ahead, lapsRem } = ctx;
    const pit = c.pitCount;
    const radarSrc = side === "guest" && guestForecast && mpSession.mpMode !== "coop" ? guestForecast : state.weatherPlan;
    const radarAt = (k) => (radarSrc && radarSrc.forecast && radarSrc.forecast[Math.min(cir.totalLaps, k)]) || 0;
    const dryTire = c.tire === "S" || c.tire === "M" || c.tire === "H";
    const wetTire = c.tire === "I" || c.tire === "W";
    const stop = c.plan ? c.plan.stops[pit] : null;
    const mate = state.cars.find((x) => x.teamId === c.teamId && x !== c);
    const mateBehind = !!mate && !mate.dnf && !mate.finished && mate.pitState === "TRACK"
      && mate.progress < c.progress && (c.progress - mate.progress) * cir.baseLapSec < 1.25;
    const easy = easyMode();
    const best = easy ? bestTire(c) : c.nextTire;
    // Normal only asks about things already happening on track or in the player's own plan, whether or
    // not a stop pays off. The undercut and the coming rain are left for the player to spot.
    const cands = !easy ? [
      { key: `rainNow:${pit}`, ok: !c.pitQueued && lapsRem >= 1 && state.weather >= WET_LIGHT && dryTire, why: "rainNow", tire: best },
      { key: `dry:${pit}`, ok: !c.pitQueued && lapsRem >= 1 && state.weather < 0.2 && wetTire, why: "dry", tire: best },
      { key: state.safetyCar ? "neutral:sc" : "neutral:vsc", ok: !c.pitQueued && lapsRem >= 2 && (state.safetyCar || state.vsc), why: state.safetyCar ? "sc" : "vsc", tire: best },
      { key: `worn:${pit}`, ok: !c.pitQueued && lapsRem >= 2 && c.tireLife < 26, why: "worn", tire: best },
      { key: `plan:${pit}`, ok: !c.pitQueued && !!stop && c.lap === stop.lap && !c.alertedStops.has(pit), why: "plan", tire: stop ? stop.tire : "M", n: stop ? stop.lap : 0 },
      { key: "swap:0", ok: mateBehind && c.orderCooldown <= 0, kind: "swap", other: mate ? mate.code : "" },
      retireCand(c, lapsRem),
    ] : [
      { key: `rainNow:${pit}`, ok: !c.pitQueued && lapsRem >= 1 && state.weather >= WET_LIGHT && dryTire, why: "rainNow", tire: best },
      { key: `dry:${pit}`, ok: !c.pitQueued && lapsRem >= 1 && state.weather < 0.2 && wetTire && radarAt(c.lap + 1) < WET_LIGHT, why: "dry", tire: best },
      { key: state.safetyCar ? "neutral:sc" : "neutral:vsc", ok: !c.pitQueued && lapsRem >= 3 && (state.safetyCar || state.vsc) && c.lap >= 3
        && (pit === 0 || c.tireLife < 55) && (pit === 0 || tireLapsLeft(c) < lapsRem), why: state.safetyCar ? "sc" : "vsc", tire: best },
      { key: `worn:${pit}`, ok: !c.pitQueued && lapsRem >= 2 && c.tireLife < 26, why: "worn", tire: best },
      { key: `plan:${pit}`, ok: !c.pitQueued && !!stop && c.lap === stop.lap && !c.alertedStops.has(pit), why: "plan", tire: stop ? stop.tire : "M" },
      { key: `rainSoon:${pit}`, ok: !c.pitQueued && lapsRem >= 2 && state.weather < WET_LIGHT && dryTire
        && (radarAt(c.lap + 1) >= WET_LIGHT || radarAt(c.lap + 2) >= WET_LIGHT), why: "rainSoon", tire: "I" },
      { key: "undercut:0", ok: !c.pitQueued && lapsRem >= 3 && pit === 0 && c.lap >= 3 && state.weather < WET_LIGHT && c.tireLife < 62
        && c.stuckT > 0.5 * cir.baseLapSec && !!ahead, why: "undercut", tire: best, other: ahead ? ahead.code : "" },
      { key: `swap:${Math.floor(c.lap / 4)}`, ok: mateBehind && c.orderCooldown <= 0
        && (mate.tireLife > c.tireLife + 8 || mate.paceStat > c.paceStat + 3), kind: "swap", other: mate ? mate.code : "" },
      // Retirement offer: last in line, only for a car out of the points with a worn power unit
      retireCand(c, lapsRem),
    ];
    for (const k of cands) {
      if (!k.ok || c.asked.includes(k.key)) continue;
      // Do not ask about a box that changes nothing
      if (easy && !k.kind && k.why !== "plan" && k.tire === c.tire && c.tireLife > 70) continue;
      c.asked.push(k.key);
      if (c.asked.length > 40) c.asked.shift();
      if (k.why === "plan") {
        c.alertedStops.add(pit);
        logEvent("PIT_WINDOW_ALERT", c.code, { plannedLap: stop.lap, plannedTire: stop.tire });
      }
      if (k.kind === "swap") openDecision(c, { kind: "swap", other: k.other });
      else if (k.kind === "retire") openDecision(c, { kind: "retire", pos: k.pos, part: k.part, n: k.n });
      else openDecision(c, { kind: "box", why: k.why, tire: k.tire, other: k.other || "", n: k.n || 0 });
      return;
    }
  }
  // One roll per lap for a clean car: engine trouble, or repeatable track-limits warnings/penalties when attacking
  function rollIncident(c, gapAhead, gapBehind) {
    if ((c.limCd || 0) > 0) c.limCd--;
    const r = Math.random();
    let kind = null;
    const engP = RK.ENG_P * (c.pu ? Math.min(4, Math.max(0.6, FMRules.puRisk(c.pu.h))) : 1);
    const limChance = RK.LIM_P * (ruleOn("strictLimits") ? 1.35 : 1);
    if (r < engP && !c.evEng) kind = "engine";
    else if (r < engP + limChance && (c.pushT || 0) > 0.35 * currentCircuit.baseLapSec && (c.limCd || 0) <= 0) kind = "limits";
    c.pushT = 0;
    if (!kind) return;
    if (kind === "engine") c.evEng = true;
    else c.limCd = 2; // 2-lap cooldown so multiple track-limits penalties can accumulate over a race!
    if (humanSide(c)) {
      const extra = kind === "engine" && c.pu ? { part: FMRules.puWorst(c.pu.h), n: c.pu.h[FMRules.puWorst(c.pu.h)] } : {};
      if (!openDecision(c, { kind, ...extra })) {
        if (kind === "engine") c.evEng = false;
        else c.limCd = 0;
      }
      return;
    }
    runIncident(c, kind, FMRace.aiRisk(kind, { gapAhead, gapBehind, risk: c.riskAppetite }, Math.random));
  }

  // ===== PHASE 4: CHAOS BAR (tricks, T-34 and oil are paid from a per-team bar; pure rules in caos.js) =====
  // Every random outcome goes through chaosRoll (seeded per race), so the guest can mirror the bar.
  function chaosOn() { return FMCaos.on(curExtras()); }
  function carById(id) { return state.cars.find((x) => x.id === id) || null; }
  function aheadOf(c) { const o = getSortedCars(); const i = o.indexOf(c); return i > 0 ? o[i - 1] : null; }
  function leaderLapNow() {
    return Math.min(currentCircuit.totalLaps, Math.floor(Math.max(0, getLeaderProgress())) + 1);
  }
  function chaosLock() {
    if (state.tail) return "late";
    if (state.phase !== "RACING") return "stopped";
    return FMCaos.lock(leaderLapNow(), currentCircuit.totalLaps, !!(state.safetyCar || state.vsc));
  }
  // Workshop level and FIA contact of a team (host management only; the guest mirrors the bar instead)
  function chaosLvl(teamId) {
    if (!mgmtOn()) return 0;
    return ["host", "guest"].reduce((m, s) => { const a = champ.accounts[s]; return a && a.teamId === teamId ? Math.max(m, a.chaosLv || 0) : m; }, 0);
  }
  function chaosFriend(teamId) {
    if (mpSession.role === "guest") return !!state.chaos.friend;
    if (!mgmtOn()) return false;
    return ["host", "guest"].some((s) => { const a = champ.accounts[s]; return !!a && a.teamId === teamId && !!a.chaosFia; });
  }
  function chaosBar(teamId) { return Math.max(0, Math.min(CH.MAX, state.chaos.bar[teamId] || 0)); }
  function chaosRoll(teamId, tag) {
    const ch = state.chaos;
    const n = ch.ctr[teamId] || 0;
    ch.ctr[teamId] = n + 1;
    state._ckptDirty = true;
    return FMCaos.roll(ch.seed, teamId + tag, n);
  }
  function chaosRefund(teamId, amount) {
    state.chaos.bar[teamId] = Math.min(CH.MAX, chaosBar(teamId) + amount);
    state._ckptDirty = true;
  }
  function chaosAdd(c, kind) {
    const pos = getSortedCars().indexOf(c) + 1;
    const amount = FMCaos.gain(kind, pos, state.cars.length, chaosLvl(c.teamId));
    state.chaos.bar[c.teamId] = Math.min(CH.MAX, chaosBar(c.teamId) + amount);
    state._ckptDirty = true;
    if (humanSide(c)) logEvent("CHAOS_GAIN", c.code, { kind, amount, bar: state.chaos.bar[c.teamId] });
  }
  function chaosSpend(c, kind, target) {
    const ch = state.chaos;
    const cost = FMCaos.COST[kind];
    ch.bar[c.teamId] = Math.max(0, chaosBar(c.teamId) - cost);
    if (kind !== "armor") ch.uses[c.teamId] = (ch.uses[c.teamId] || 0) + 1; // armor is legal: it does not raise the FIA risk
    state._ckptDirty = true;
    logEvent("CHAOS_USE", c.code, { kind, cost, bar: ch.bar[c.teamId], target: target ? target.code : null, uses: ch.uses[c.teamId] });
  }
  // FIA roll for a dirty action. Always called after chaosSpend, so the previous uses are uses - 1.
  function chaosFine(c, kind) {
    const uses = Math.max(0, (state.chaos.uses[c.teamId] || 0) - 1);
    const risk = FMCaos.fiaRisk(kind, uses, chaosFriend(c.teamId));
    if (risk <= 0 || chaosRoll(c.teamId, "fia:" + kind) >= risk) return;
    const sec = kind === "cannon" ? CH.FIA_CANNON_SEC : CH.FIA_SEC;
    c.fiaTimePenalty = (c.fiaTimePenalty || 0) + sec;
    logEvent("CHAOS_FIA", c.code, { kind, penaltySec: sec, risk: Number(risk.toFixed(3)) });
    addRadio("FIA", `+${sec} s a ${c.name} por juego sucio.`, "warn");
  }
  // Nearest car ahead on another team that a radio or sabotage may target (ahead first, then behind)
  function chaosRival(c, kind) {
    const cir = currentCircuit;
    const order = getSortedCars();
    const idx = order.indexOf(c);
    const fits = (t) => {
      if (!t || t.teamId === c.teamId || t.pitState !== "TRACK" || t.dnf || t.finished) return false;
      if (kind === "radio") return !(t.pitQueued || t.retireQ || (t.pirCd || 0) > 0 || cir.totalLaps - t.lap < 2);
      if (kind === "sabotage") return !((t.sabLeft || 0) > 0);
      return true;
    };
    const near = (t) => Math.abs(c.progress - t.progress) * cir.baseLapSec <= CH.TARGET_GAP;
    const ahead = idx > 0 ? order[idx - 1] : null;
    const behind = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null;
    if (fits(ahead) && near(ahead)) return ahead;
    if (fits(behind) && near(behind)) return behind;
    return null;
  }
  // Reason why the car cannot use this action now, or null when it can
  function chaosBlock(c, kind) {
    if (!state || !c) return "no_car";
    if (kind === "cannon" ? cannonMode() === "off" : kind === "oil" ? !ruleOn("oil") : !ruleOn("tricks")) return "rule_off";
    if (c.dnf || c.finished || c.pitState !== "TRACK") return "car_unavailable";
    const lock = chaosLock();
    if (lock) return lock;
    if (humanSide(c) && (state.paused || (mpSession.role !== "guest" && speedMult === 0))) return "paused";
    if (chaosBar(c.teamId) < FMCaos.COST[kind]) return "no_bar";
    const ch = state.chaos;
    const ahead = aheadOf(c);
    const gap = ahead ? (ahead.progress - c.progress) * currentCircuit.baseLapSec : 99;
    const rival = !!ahead && ahead.teamId !== c.teamId && ahead.pitState === "TRACK" && !ahead.dnf && !ahead.finished;
    switch (kind) {
      case "cannon": {
        const human = c.isPlayer || c.isRemoteHuman;
        const ammo = human ? (mpSession.role === "guest" ? (mpSession.guestT34Ammo || 0) : ammoOf(sideOfCar(c))) : (c.aiT34Ammo || 0);
        if (ammo <= 0) return "no_ammo";
        if (ch.aims.some((a) => { const s = carById(a.from); return !!s && s.teamId === c.teamId; })) return "busy";
        if (!rival || gap <= 0 || gap > CH.AIM_RANGE) return "no_target";
        if (ahead.smokeLeft > 0) return "smoke";
        return null;
      }
      case "oil": return state.oil.some((o) => o.teamId === c.teamId) || (mpSession.role === "guest" && c.oilLive) ? "active" : oilTarget(c) ? null : "no_target";
      case "smoke": return c.smokeLeft > 0 ? "active" : null;
      case "armor": return c.armorLeft > 0 ? "active" : null;
      case "magnet":
        if (c.magLeft > 0) return "active";
        if (!rival || gap < 0 || gap > CH.MAG_RANGE) return "no_target";
        if (ahead.smokeLeft > 0) return "smoke";
        return null;
      case "radio":
      case "sabotage": return chaosRival(c, kind) ? null : "no_target";
      case "cloud": return ch.cloud ? "active" : null;
      default: return "no_kind";
    }
  }
  // Applies a trick. Called by the AI, by the host's own buttons and by a guest command ("trick").
  function chaosUse(c, kind) {
    const why = chaosBlock(c, kind);
    if (why) return rejectCmd(c, kind, why);
    const t = kind === "radio" || kind === "sabotage" ? chaosRival(c, kind) : null;
    const tSide = t ? humanSide(t) : null;
    if (kind === "radio" && tSide && state.dec[tSide]) {
      if (humanSide(c)) carRadio(c, "📻 " + c.code, `"Su radio está ocupada. Prueba en un momento."`);
      return rejectCmd(c, kind, "busy");
    }
    chaosSpend(c, kind, t);
    chaosFine(c, kind);
    const human = !!humanSide(c);
    const cir = currentCircuit;
    const frac = ((c.progress % 1) + 1) % 1;
    if (kind === "smoke") {
      c.smokeLeft = CH.SMOKE_LAPS;
      addRadio("💨 " + c.code, `¡${c.name} despliega una cortina de humo!`, "warn");
    } else if (kind === "armor") {
      c.armorLeft = CH.ARMOR_LAPS;
      if (human) carRadio(c, "🛡️ " + c.code, `"Blindaje activado. Aguantamos el próximo ataque."`);
    } else if (kind === "magnet") {
      c.magLeft = CH.MAG_LAPS;
      const a = aheadOf(c);
      addRadio("🧲 " + c.code, `¡${c.name} se pega a la estela de ${a ? a.code : "delante"}!`, "warn");
    } else if (kind === "oil") {
      if (state.oil.length >= 14) state.oil.shift();
      state.oil.push({ id: "o" + (++state.decSeq), teamId: c.teamId, prog: c.progress, lat: Math.round((c.lateral || 0) * 10) / 10, until: state.raceTime + RK.OIL_LIFE_LAPS * cir.baseLapSec, hit: [c.id], slips: 0 });
      logEvent("OIL_DROP", c.code, { team: c.teamName });
      addRadio("🛢️ ACEITE", `¡${c.name} suelta aceite en la pista!`, "warn");
    } else if (kind === "cloud") {
      state.chaos.cloud = { sec: (FMCaos.sectorOf(frac) + 2) % 3, until: state.raceTime + CH.CLOUD_LAPS * cir.baseLapSec, by: c.teamId };
      addRadio("☁️ " + c.code, `¡Nube artificial de ${c.name}! Llueve en el sector ${state.chaos.cloud.sec + 1}.`, "warn");
    } else if (kind === "sabotage") {
      t.sabLeft = CH.SAB_LAPS;
      t.sabKnow = tSide ? true : chaosRoll(c.teamId, "know:" + t.id) < ((t.strategyIQ || 0) / 100) * 0.7;
      if (tSide) carRadio(t, "🔧 BOX " + t.code, "Alguien tocó nuestras pistolas. Si paras pronto, la parada será lenta.", "warn");
      if (human) carRadio(c, "🔧 " + c.code, `"Hecho: sabotaje a ${t.code}."`);
    } else if (kind === "radio") {
      let fell = false;
      if (tSide) openDecision(t, { kind: "pirate", tire: t.nextTire });
      else {
        fell = chaosRoll(c.teamId, "radio:" + t.id) < Math.min(0.4, Math.max(0.1, 0.62 - (t.strategyIQ || 0) / 200));
        if (fell) { t.pitQueued = true; t.nextTire = bestTire(t); t.pirated = true; }
      }
      t.pirCd = CH.PIR_CD;
      logEvent("CHAOS_RADIO", t.code, { fell, human: !!tSide });
      if (human) carRadio(c, "📻 " + c.code, `"Hecho: orden falsa a ${t.code}."`);
    }
    state._ckptDirty = true;
  }
  // Cannon: pays now, fires after AIM_SEC (plus the network grace of a remote target)
  function chaosAim(c) {
    const why = chaosBlock(c, "cannon");
    if (why) return rejectCmd(c, "t34", why);
    const target = aheadOf(c);
    chaosSpend(c, "cannon", target);
    const ping = window.FMNet2P ? (FMNet2P.getState().pingMs || 0) : 0;
    const grace = target.isRemoteHuman ? Math.min(1, ping / 1000) : 0;
    state.chaos.aims.push({ from: c.id, to: target.id, left: CH.AIM_SEC, grace });
    logEvent("CHAOS_AIM", c.code, { target: target.code, grace: Number(grace.toFixed(2)) });
    if (target.isPlayer || target.isRemoteHuman) {
      carRadio(target, "🎯 " + target.code, `¡${c.name} te está apuntando!`, "warn");
    } else if (ruleOn("tricks") && chaosBlock(target, "armor") === null && chaosRoll(target.teamId, "armor:" + c.id) < 0.5) {
      chaosUse(target, "armor");
    } else if ((target.defendLeft || 0) <= 0 && (target.defendCd || 0) <= 0 && chaosRoll(target.teamId, "def:" + c.id) < 0.5) {
      executeDefend(target);
    }
  }
  function chaosVoidShot(s) {
    if (!s) return;
    chaosRefund(s.teamId, FMCaos.COST.cannon);
    state.chaos.uses[s.teamId] = Math.max(0, (state.chaos.uses[s.teamId] || 0) - 1);
  }
  function chaosClearAims() {
    const ch = state.chaos;
    ch.aims.forEach((a) => chaosVoidShot(carById(a.from)));
    ch.aims = [];
    state._ckptDirty = true;
  }
  // Runs every step: aims count down (grace first); a shot that is still on target fires, the rest lose half the cost
  function stepAims(dt) {
    const ch = state.chaos;
    if (!ch.aims.length) return;
    if (state.safetyCar || state.vsc) { chaosClearAims(); return; }
    const step = dt * simSpeed();
    ch.aims.forEach((a) => {
      const g = Math.min(a.grace, step);
      a.grace -= g;
      a.left -= step - g;
    });
    const due = ch.aims.filter((a) => a.left <= 0);
    if (!due.length) return;
    ch.aims = ch.aims.filter((a) => a.left > 0);
    state._ckptDirty = true;
    for (const a of due) {
      const sh = carById(a.from), tg = carById(a.to);
      if (state.phase !== "RACING") { chaosVoidShot(sh); continue; } // an earlier shot of this step stopped the race
      const live = !!sh && !!tg && !sh.dnf && !sh.finished && sh.pitState === "TRACK" && !tg.dnf && !tg.finished && tg.pitState === "TRACK";
      const gap = live ? (tg.progress - sh.progress) * currentCircuit.baseLapSec : 0;
      if (live && gap > 0 && gap <= CH.AIM_SLACK) {
        if (state.safetyCar || state.vsc) { chaosVoidShot(sh); continue; } // a shot just before this one
        fireT34Cannon(sh, tg);
      } else {
        if (sh) chaosRefund(sh.teamId, FMCaos.COST.cannon / 2);
        logEvent("CHAOS_AIM_LOST", sh ? sh.code : null, { target: tg ? tg.code : null });
        if (sh && humanSide(sh)) carRadio(sh, "🎯 " + sh.code, `"Se escapó del tiro."`);
      }
    }
  }
  // Bar gains that need the race to run: passing a rival and holding one off (defend)
  function chaosGains(simDt) {
    const ch = state.chaos;
    const cir = currentCircuit;
    if (state.safetyCar || state.vsc) { state.cars.forEach((c) => { c._chA = null; }); return; }
    ch.t += simDt;
    if (ch.t < 1) return;
    const el = ch.t;
    ch.t = 0;
    const lead = leaderLapNow();
    const order = getSortedCars();
    for (let rank = 0; rank < order.length; rank++) {
      const c = order[rank];
      if (c.dnf || c.finished || c.pitState !== "TRACK") { c._chA = null; continue; }
      if (c._chA) {
        const x = carById(c._chA);
        const xOk = !!x && !x.dnf && !x.finished && x.pitState === "TRACK";
        const g = xOk ? (c.progress - x.progress) * cir.baseLapSec : -1;
        if (g >= 0 && g < 0.2) continue;
        if (g >= 0.2) {
          const key = `${c.id}>${x.id}`;
          if (lead >= CH.GAIN_FROM && !ch.got[key] && !x.punctured && !(x.slipLeft > 0) && !(x.limpLeft > 0) && !(x.lettingPassTimer > 0)) {
            ch.got[key] = 1;
            chaosAdd(c, "pass");
          }
          c._chA = null;
          continue;
        }
        c._chA = null;
      }
      for (let i = rank - 1; i >= 0; i--) {
        const r = order[i];
        if (r.teamId === c.teamId || r.dnf || r.finished || r.pitState !== "TRACK") continue;
        if ((r.progress - c.progress) * cir.baseLapSec <= 3) c._chA = r.id;
        break;
      }
      if (c.defendLeft > 0) {
        for (let i = rank + 1; i < order.length; i++) {
          const r = order[i];
          if (r.teamId === c.teamId || r.dnf || r.finished || r.pitState !== "TRACK") continue;
          if ((c.progress - r.progress) * cir.baseLapSec < 1.0) { c.defPress = (c.defPress || 0) + el; ch.defBy[c.id] = r.id; }
          break;
        }
      }
    }
  }
  // A defence that ran out: counts only if the chaser is still behind and pressed long enough
  function chaosDefended(c) {
    const ch = state.chaos;
    const pressed = (c.defPress || 0) >= 0.35 * currentCircuit.baseLapSec;
    const by = ch.defBy[c.id] ? carById(ch.defBy[c.id]) : null;
    c.defPress = 0;
    if (!pressed || !by || by.dnf || by.finished || by.pitState !== "TRACK" || by.progress >= c.progress) return;
    const key = `${c.id}>${by.id}`;
    if (leaderLapNow() < CH.GAIN_FROM || (ch.defN[key] || 0) >= CH.DEF_MAX) return;
    ch.defN[key] = (ch.defN[key] || 0) + 1;
    chaosAdd(c, "defend");
  }
  // Bits for the snapshot: 1 smoke, 2 armor, 4 magnet, 8 sabotage, 16 radio cooldown, 32 own slick on track
  function chaosBits(c) {
    return (c.smokeLeft > 0 ? 1 : 0) | (c.armorLeft > 0 ? 2 : 0) | (c.magLeft > 0 ? 4 : 0) | (c.sabLeft > 0 ? 8 : 0) |
      (c.pirCd > 0 ? 16 : 0) | (state.oil.some((o) => o.teamId === c.teamId) ? 32 : 0);
  }
  // AI side: a random roll decides WHEN it acts; the choice is uniform among the allowed options
  function aiChaos(c, { ahead, gapSec, gapBehind, rank }, simDt) {
    if (Math.random() >= simDt * CH.AI_RATE * (0.5 + c.riskAppetite)) return;
    if (chaosLock()) return;
    const bar = chaosBar(c.teamId);
    if ((c.aiT34Ammo || 0) > 0 && ahead && ahead.teamId !== c.teamId && gapSec >= 0 && gapSec <= 0.9 && chaosBlock(c, "cannon") === null) { chaosAim(c); return; }
    // An armed team saves the bar for its shot (in total war only the bold ones do)
    if ((c.boldness > 1.1 || cannonMode() === "normal") && bar < FMCaos.COST.cannon && state.cars.some((x) => x.teamId === c.teamId && !x.dnf && (x.aiT34Ammo || 0) > 0)) return;
    const cands = [];
    if (gapBehind < 0.9 && chaosBlock(c, "oil") === null) cands.push("oil");
    if (gapBehind < 1 && chaosBlock(c, "smoke") === null) cands.push("smoke");
    if (gapSec >= 0.8 && gapSec <= 2.5 && c.tireLife > 45 && !c.pitQueued && chaosBlock(c, "magnet") === null) cands.push("magnet");
    if (chaosBlock(c, "sabotage") === null) cands.push("sabotage");
    if (chaosBlock(c, "radio") === null) cands.push("radio");
    if (state.weather < WET_LIGHT && ((c.traits || []).includes("rainMaster") || rank >= 8) && chaosBlock(c, "cloud") === null) cands.push("cloud");
    if (!cands.length) return;
    chaosUse(c, cands[Math.floor(Math.random() * cands.length)]);
  }

  function executeDefend(c) {
    if (!state || !c || state.phase !== "RACING" || c.dnf || c.finished || c.pitState !== "TRACK"
      || state.safetyCar || state.vsc || c.defendLeft > 0 || c.defendCd > 0) {
      return rejectCmd(c, "defend", "not_allowed");
    }
    c.defendLeft = RK.DEFEND_LAPS;
    c.defPress = 0;
    c.defendCd = RK.DEFEND_LAPS + RK.DEFEND_CD;
    state._ckptDirty = true;
    logEvent("DEFEND", c.code, {});
    if (humanSide(c)) carRadio(c, "RADIO " + c.code, `"Cierro la puerta una vuelta."`);
  }

  // True when a car moved past the absolute track position pos during this step
  function oilCrossed(prevProg, prog, pos) {
    return pos + Math.floor(prog - pos) > prevProg;
  }
  function executeOil(c) {
    if (!state || !c) return undefined;
    return chaosUse(c, "oil");
  }

  function oilTarget(c) {
    return state.cars.some((x) => {
      if (x === c || x.dnf || x.finished || x.pitState !== "TRACK") return false;
      const gap = (c.progress - x.progress) * currentCircuit.baseLapSec;
      return gap >= 0 && gap < RK.OIL_GAP;
    });
  }

  // True when no human car is still racing (the pit wall can skip to the end)
  function humansOut() {
    return !state.cars.some((c) => (c.isPlayer || c.isRemoteHuman) && !c.finished && !c.dnf);
  }
  // Podium is done (or no human car is left): run the rest of the race at once
  function executeSkipTail() {
    if (!state || mpSession.role === "guest") return;
    if (!state.tail && !humansOut()) return;
    if (state.cars.some((c) => c.isRemoteHuman && !c.finished && !c.dnf)) return;
    state._ckptDirty = true;
    const wasPaused = state.paused;
    const wasSpeed = speedMult;
    const fast = !state.tail;
    state.paused = false;
    speedMult = fast ? 8 : (wasSpeed || 1);
    const running = () => state.phase === "RACING" && (fast || state.cars.some((c) => (c.isPlayer || c.isRemoteHuman) && !c.finished && !c.dnf));
    for (let i = 0; i < 20000 && running(); i++) stepSimulation(0.05);
    state.paused = wasPaused;
    speedMult = wasSpeed;
  }

  // Guest side: the decision shown to this player and the local answer
  function myDecision() {
    if (!state || !state.dec) return null;
    const d = mpSession.role === "guest" ? state.dec.guest : state.dec.host;
    if (!d) return null;
    const ign = state._decIgnore;
    if (ign && ign.id === d.id && performance.now() < ign.until) return null;
    return d;
  }
  function localAnswer(opt) {
    const d = myDecision();
    if (!d || !state || (opt !== "a" && opt !== "b")) return false;
    const car = state.cars.find((x) => x.id === d.carId);
    const val = `${d.id}-${opt}`;
    if (mpSession.role === "guest") {
      logCmd(car, "dec", val, "guest_local");
      sendGuestPlayerCmd(car, "dec", val);
      state.dec.guest = null;
      state._decIgnore = { id: d.id, until: performance.now() + 1500 };
      return true;
    }
    logCmd(car, "dec", val, "local");
    return answerDecision("host", d.id, opt, car);
  }

  function stepSimulation(dt) {
    if (!state || state.phase !== "RACING" || state.paused || speedMult === 0) return;
    _frameSorted = null;
    const chOn = chaosOn();

    const cir = currentCircuit;
    const simDt = dt * simSpeed() * 2.4;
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
      addRadio("🌧️ CLIMA", `¡Empieza a llover en ${cir.country}!${easyMode() ? " Los Intermedios (I) ya ganan tiempo." : ""}`, "rain");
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

    // Neutralization timers + Auto-return to 1x speed 5s before SC/VSC restart!
    if ((state.vsc || state.safetyCar) && !state._scAuto1xDone && state.scTimer > 0 && state.scTimer <= 5.0) {
      state._scAuto1xDone = true;
      if (mpSession.role !== "guest" && speedMult > 1) {
        setPlaySpeed(1);
        addRadio("🟢 RELANZAMIENTO", "Quedan 5s de neutralización: velocidad ajustada a 1x para la resalida.", "pit");
      }
    }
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

    stepDecisions(dt, simDt);
    if (chOn) {
      stepAims(dt);
      if (state.phase !== "RACING") return;
      if (state.chaos.cloud && state.raceTime >= state.chaos.cloud.until) { state.chaos.cloud = null; state._ckptDirty = true; }
    }
    const sorted = getSortedCars();

    // Gaps use the positions at the start of the step, so racing works the same at 1x and 8x
    for (const c of sorted) c._p0 = c.progress;
    for (let rank = 0; rank < sorted.length; rank++) {
      const c = sorted[rank];
      if (c.finished || c.dnf) continue;

      const ahead = rank > 0 ? sorted[rank - 1] : null;
      const gapLaps = ahead ? (ahead._p0 - c.progress) : 99;
      const gapSec = gapLaps * cir.baseLapSec;
      if (ahead && ahead.pitState === "TRACK" && gapSec > 0 && gapSec < 1.2 && !state.safetyCar && !state.vsc) c.stuckT += simDt;
      else c.stuckT = Math.max(0, c.stuckT - simDt * 2);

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
              if (chOn && c.sabLeft > 0) {
                stopTime += CH.SAB_SEC;
                c.sabLeft = 0;
                botched = true;
                logEvent("CHAOS_SABOTAGE_HIT", c.code, { extraSec: CH.SAB_SEC });
                addRadio("⚠️ BOX " + c.code, `¡Pistola saboteada en ${c.teamName}! Parada lenta de ${stopTime.toFixed(1)}s.`, "warn");
              }
              c._pitGood = !botched && stopTime <= Math.max(2.0, 3.85 - (c.pitSkill - 74) * 0.072);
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
            c.tireHeat = ruleOn("coldTires") ? 20 : HEAT_START;
            c.stintLaps = 0;
            c.punctured = false;
            c.warnedTire = false;
            c.pitCount++;
            c.pitState = "PIT_OUT";
            c.pitTimer = 0;
            logEvent("PIT_STOP", c.code, { oldTire, oldLife, newTire: c.tire, stopDurationSec: Number(c.pitStopDuration.toFixed(2)), botched: !!c.pitBotched });
            if (chOn && c._pitGood && leaderLapNow() >= CH.GAIN_FROM && (state.chaos.pitN[c.id] || 0) < CH.PIT_MAX) { state.chaos.pitN[c.id] = (state.chaos.pitN[c.id] || 0) + 1; chaosAdd(c, "pit"); }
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

        // Evaluate pit call once per lap (NEVER pit blindly in last 2 laps just because tire icon turned red!)
        const lapsToFlag = Math.max(0, cir.totalLaps - c.progress);
        const weatherMismatch = (isWetTrack && c.tire !== "I" && c.tire !== "W") || (!isWetTrack && (c.tire === "I" || c.tire === "W"));
        const canEvalLap = c.progress > 0.55 && (weatherMismatch || c.lap >= 3);
        const emergencyLatePit = (c.punctured && lapsToFlag > 1.15) || (weatherMismatch && lapsToFlag >= 2.05) || (c.tireLife < 5 && lapsToFlag >= 2.05);
        if (!c.pitQueued && canEvalLap && (lapsToFlag >= 2.35 || emergencyLatePit) && c.lap > c.lastAiDecisionLap && (((c.progress % 1) + 1) % 1) > 0.55) {
          c.lastAiDecisionLap = c.lap;
          const pitCostSec = state.safetyCar ? cir.pitNetLossEst * 0.54 : state.vsc ? cir.pitNetLossEst * 0.64 : cir.pitNetLossEst;

          let idealTire = isWetTrack ? (isHeavyWet ? "W" : "I") : dryTireFor(c, lapsToFlag);
          if (!isWetTrack && idealTire !== "S" && lapsToFlag <= 6.5 && Math.random() < ((100 - c.strategyIQ) / 100) * c.riskAppetite * 0.55 * (c.boldness || 1)) {
            idealTire = idealTire === "H" ? "M" : "S";
          }
          // Projected end-of-race tire life if staying out to the checkered flag
          const projEndLife = c.tireLife - tireWearPerLap(c, c.tire) * lapsToFlag;
          const burstRiskSoon = !isWetTrack && projEndLife < 5 && lapsToFlag >= 2.35;
          const curT = TIRES[c.tire];
          const newT = TIRES[idealTire];
          const wBlend = state.weather >= WET_LIGHT ? Math.min(1, (state.weather - 0.2) / 0.45) : 0;
          // Evaluate true net time gain over remaining laps (capped at 8-lap horizon)
          const horizonLaps = weatherMismatch ? lapsToFlag : Math.min(lapsToFlag, 8);
          const avgCurWearLoss = Math.min(45, curT.wearBase * cir.wearFactor * horizonLaps * 0.5);
          const avgNewWearLoss = Math.min(35, newT.wearBase * cir.wearFactor * horizonLaps * 0.5);
          const projCurLife = Math.max(3, c.tireLife - avgCurWearLoss);
          const projNewLife = Math.max(15, 100 - avgNewWearLoss);
          const curWearPen = projCurLife < 24 ? ((24 - projCurLife) / 24) * 0.082 : ((100 - projCurLife) / 100) * 0.024;
          const newWearPen = projNewLife < 24 ? ((24 - projNewLife) / 24) * 0.082 : ((100 - projNewLife) / 100) * 0.024;
          const curGripNow = (curT.grip * (1 - wBlend) + curT.wetGrip * wBlend) - curWearPen;
          const newGripNow = (newT.grip * (1 - wBlend) + newT.wetGrip * wBlend) - newWearPen;
          const estGainTotalSec = (newGripNow - curGripNow) * cir.baseLapSec * horizonLaps + (c.punctured ? 38 * horizonLaps : 0);

          const iqNoiseRange = ((100 - c.strategyIQ) / 100) * 16;
          const perceivedGain = estGainTotalSec + (Math.random() - 0.5) * 2 * iqNoiseRange;

          const needsMandatoryDryStop = !isWetTrack && !state.hadRain && c.usedCompounds.size < 2;
          const isTwoStopDry = ruleOn("twoStopsDry") && !isWetTrack;
          const targetLap1 = Math.max(3, Math.round(cir.totalLaps * 0.35));
          const targetLap2 = Math.max(targetLap1 + 2, Math.round(cir.totalLaps * 0.68));
          const twoStopDue = isTwoStopDry && ((c.pitCount === 0 && c.lap >= targetLap1) || (c.pitCount === 1 && c.lap >= targetLap2 && lapsToFlag >= 2.5));
          const mustFulfillRule = (needsMandatoryDryStop && (c.lap >= c.aiPitLap || lapsRem <= 3)) || twoStopDue;
          const scOpportunity = (state.safetyCar || state.vsc) && lapsToFlag >= 3.2 && c.lap >= 3 && (needsMandatoryDryStop || twoStopDue || (c.tireLife < 52 && estGainTotalSec > pitCostSec * 0.72));

          let shouldPit = false;
          let callReason = "optimal";

          if (c.punctured && lapsToFlag > 1.15) {
            shouldPit = true;
            callReason = "puncture_emergency";
          } else if (perceivedGain > pitCostSec + 1.8) {
            shouldPit = true;
            callReason = estGainTotalSec > pitCostSec ? "optimal" : "blunder_early_pit";
          } else if (mustFulfillRule && lapsToFlag >= 2.1) {
            shouldPit = true;
            callReason = "mandatory_compound_stop";
          } else if (scOpportunity) {
            shouldPit = true;
            callReason = "safety_car_stop";
          } else if (burstRiskSoon && (lapsToFlag >= 3.4 || Math.random() > c.riskAppetite * 0.65)) {
            // Smart gamble: bold teams with <= 3 laps left will often nurse worn tires to the flag instead of losing 22s!
            shouldPit = true;
            callReason = "tire_wont_last";
          } else if (Math.random() < c.riskAppetite * 0.10 * (c.boldness || 1) && c.lap >= 4 && lapsToFlag >= 4.2 && c.pitCount < 2 && c.tireLife < 58) {
            shouldPit = true;
            callReason = "team_gamble";
            const nextLapForecast = (wp.forecast && wp.forecast[Math.min(cir.totalLaps, c.lap + 1)]) || 0;
            if (!isWetTrack && nextLapForecast >= WET_LIGHT) idealTire = "I";
          }

          if (shouldPit && c.sabLeft > 0 && c.sabKnow && !c.punctured && c.tireLife > 20 && !weatherMismatch && !mustFulfillRule) {
            shouldPit = false;
            logEvent("AI_STRATEGY_CALL", c.code, { team: c.teamName, decision: "WAIT_SABOTAGE", lapsRem, tire: c.tire, tireLife: Math.round(c.tireLife) });
          }
          if (shouldPit && !c.punctured && !mustFulfillRule && Math.random() < ((100 - c.strategyIQ) / 100) * 0.20) {
            shouldPit = false;
            logEvent("AI_STRATEGY_CALL", c.code, { team: c.teamName, decision: "STAY_OUT_GAMBLE", lapsRem, tire: c.tire, tireLife: Math.round(c.tireLife), estGainSec: Number(estGainTotalSec.toFixed(1)), pitCostSec: Number(pitCostSec.toFixed(1)) });
          } else if (shouldPit) {
            c.pitQueued = true;
            c.nextTire = idealTire;
            logEvent("AI_STRATEGY_CALL", c.code, { team: c.teamName, decision: "BOX", reason: callReason, lapsRem, oldTire: c.tire, newTire: idealTire, estGainSec: Number(estGainTotalSec.toFixed(1)), pitCostSec: Number(pitCostSec.toFixed(1)) });
          }
        }
        const behind = sorted[rank + 1];
        const gapBehind = behind && !behind.dnf && behind.pitState === "TRACK" ? (c.progress - behind.progress) * cir.baseLapSec : 99;
        c.paceMode = aiPaceMode(c, ahead && ahead.pitState === "TRACK" ? gapSec : 99, gapBehind, cir.totalLaps - c.lap);
        c.ersMode = gapSec > 0 && gapSec < 1.0 && c.ers > (c.ersMode === "attack" ? 18 : 45) ? "attack" : "neutral";
        if (gapBehind < 0.9 && c.defendCd <= 0 && !state.safetyCar && !state.vsc && c.lap >= 2 && Math.random() < simDt * RK.DEFEND_AI_RATE * (0.5 + c.riskAppetite)) executeDefend(c);
        if (chOn) aiChaos(c, { ahead, gapSec, gapBehind, rank }, simDt);
      }

      if (c.isPlayer || c.isRemoteHuman) checkDecisions(c, { ahead, lapsRem: cir.totalLaps - c.lap });

      // Physics, Driver Traits & Track Evolution
      const lapFrac = ((c.progress % 1) + 1) % 1;
      const inCloud = chOn && !!state.chaos.cloud && FMCaos.sectorOf(lapFrac) === state.chaos.cloud.sec;
      const wx = inCloud ? Math.max(state.weather, CH.CLOUD_WX) : state.weather;
      const tInfo = TIRES[c.tire];
      let grip = tInfo.grip;
      const isRainMaster = c.traits && c.traits.includes("rainMaster");
      const isTireWhisperer = c.traits && c.traits.includes("tireWhisperer");
      const isAggressive = c.traits && c.traits.includes("aggressive");

      if (wx >= 0.25) {
        const wBlend = Math.min(1, (wx - 0.2) / 0.45);
        grip = grip * (1 - wBlend) + tInfo.wetGrip * wBlend;
        if (isRainMaster) grip += 0.018 * wBlend; // Rain Master shines in the wet!
      }
      // Track evolution grip bonus (green 0.980 -> fully rubbered 1.016)
      const trackEvoMult = 0.980 + (state.trackRubber / 100) * 0.036;
      grip *= trackEvoMult;

      // Compound-specific degradation & circuit thermal suitability (Soft peaks fast then grains on hot/abrasive tracks; Hard holds flat pace on long runs!)
      const hotTrack = ((cir.tempDry || 24) >= 27 || cir.wearFactor >= 1.05);
      const coolTrack = ((cir.tempDry || 24) <= 22 && cir.wearFactor <= 0.90);
      if (wx < 0.25) {
        if (c.tire === "S") {
          if (c.tireLife > 84) grip += 0.004; // fresh Soft qualifying/launch bite
          if (hotTrack) grip -= 0.0045;       // thermal graining on hot/abrasive circuits
          else if (coolTrack) grip += 0.003;  // Soft thrives on cool/street asphalt
        } else if (c.tire === "M") {
          if (hotTrack) grip += 0.002;
        } else if (c.tire === "H") {
          if (c.tireLife > 91 && !hotTrack) grip -= 0.0045; // Hard needs ~1.2 laps to reach window on cool tracks
          else if (hotTrack) grip += 0.0055;                // Hard shines on hot/high-energy circuits!
          else grip += 0.002;
        }
      }

      if (c.tireLife < 24) {
        grip -= ((24 - c.tireLife) / 24) * 0.082;
      } else if (c.tire === "S") {
        // Soft loses pace noticeably past 55% life, opening undercut/overcut windows for Medium & Hard!
        const softDrop = c.tireLife < 55 ? 0.011 + ((55 - c.tireLife) / 31) * 0.022 : ((100 - c.tireLife) / 45) * 0.011;
        grip -= softDrop;
      } else if (c.tire === "H") {
        // Hard holds remarkably flat pace throughout a long stint
        grip -= ((100 - c.tireLife) / 100) * 0.012;
      } else {
        grip -= ((100 - c.tireLife) / 100) * 0.020;
      }

      const overheat = heatOver(c);
      const paceMult = paceSpeedMult(c, isAggressive);
      const traitWearMult = (isTireWhisperer ? 0.84 : 1.0) * (isAggressive ? 1.14 : 1.0);
      // Wet tires overheat & shred fast on dry asphalt; Soft grains faster on hot tracks, Hard resists heat
      const dryWetWearMult = wx < 0.20
        ? (c.tire === "W" ? 3.1 : c.tire === "I" ? 2.3 : (hotTrack && c.tire === "S" ? 1.14 : hotTrack && c.tire === "H" ? 0.90 : 1.0))
        : 1.0;
      const scWearMult = (state.safetyCar || state.vsc) ? 0.35 : 1.0;
      const wearMult = (PACE_WEAR[c.paceMode] ?? 1) * (1 + overheat * 0.45) * traitWearMult * dryWetWearMult * scWearMult * (c.wearMult || 1) * (c.defendLeft > 0 ? RK.DEFEND_WEAR : 1) * (c.magLeft > 0 ? CH.MAG_WEAR : 1);

      if (c.paceMode === "push" && !state.safetyCar && !state.vsc) c.pushT = (c.pushT || 0) + simDt;

      const cornerFactor = cornerSpeedFactor(lapFrac);
      // ERS: battery cap, regen and attack power scale with MGU-K and Battery R&D levels
      const ersPu = c.pu ? c.pu.h : null;
      const ersCapNow = FMRace.ersCap(ersPu);
      const ersRegenNow = FMRace.ersRegen(ersPu) * (c.puErsRegen || 1);
      const ersBefore = c.ers;
      let ersMult = 1.0;
      if (state.safetyCar || state.vsc) {
        c.ers = Math.min(ersCapNow, c.ers + simDt * 0.35);
      } else if (c.ersMode === "attack" && c.ers > 2) {
        ersMult = 1 + 0.016 * (c.puErsAttack || 1);
        c.ers = Math.max(0, c.ers - simDt * (1.45 / Math.sqrt(c.puErsAttack || 1)));
      } else if (c.ersMode === "harvest") {
        ersMult = 0.992;
        c.ers = Math.min(ersCapNow, c.ers + simDt * 1.1 * ersRegenNow);
      } else {
        // Automatic: recharge while braking, spend on straights (more in a fight)
        const behindC = sorted[rank + 1];
        const behindFight = !!behindC && !behindC.dnf && behindC.pitState === "TRACK" && (c._p0 - behindC._p0) * cir.baseLapSec < 1.0;
        const aheadFight = !!ahead && ahead.pitState === "TRACK" && gapSec < 1.2;
        const auto = FMRace.ersAuto({ ers: c.ers, corner: cornerFactor, skill: FMRace.ersSkill(c), fight: aheadFight || behindFight, lapsRem: cir.totalLaps - c.lap, regen: ersRegenNow });
        ersMult = auto.mult;
        c.ers += simDt * auto.rate;
      }
      c.ers = Math.min(ersCapNow, Math.max(0, c.ers));
      const ersDelta = c.ers - ersBefore;
      c.ersFlow = Math.abs(ersDelta) < 1e-4 ? 0 : ersDelta > 0 ? 1 : -1;

      const noDrsRule = ruleOn("noDRS");
      const drsAllowed = !noDrsRule && !state.safetyCar && !state.vsc && wx < 0.3 && c.lap >= 2;
      c.drsActive = drsAllowed && inDRSZone(lapFrac) && ahead && ahead.pitState === "TRACK" && gapSec > 0 && gapSec < 1.05 && !(ahead && ahead.smokeLeft > 0);
      const drsMult = c.drsActive ? (1 + 0.03 * cir.overtakeEase) : 1.0;

      const effPace = c.paceStat + (c.managed ? ((c.morale - 70) / 30) * 2.0 : 0);
      // Power unit: worn parts cost pace; full deployment is integrated directly into driver Pace (Atacar / Neutro / Ahorrar)
      const perfNow = c.carPerf - (c.pu ? FMRules.puLoss(c.pu.h) : 0);
      const skillFactor = 0.96 + ((perfNow * 0.65 + effPace * 0.35) - 80) * 0.0024;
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

      // Debris: a small chance per car and lap, much higher on some race days
      if (!c.punctured && c.lap >= 2 && !state.safetyCar && !state.vsc && Math.random() < (simDt / cir.baseLapSec) * (state.debris ?? 0.0008)) {
        c.punctured = true;
        logEvent("PUNCTURE", c.code, { team: c.teamName, tire: c.tire, tireLife: Math.round(c.tireLife), cause: "debris" });
        carRadio(c, "💥 " + c.code, `"¡Pinchazo! Había restos en la pista. Necesito boxes."`, "warn");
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

      // 1. REAL INCREMENTAL CRASH RISK (depends on driver skill/experience, sustained Atacar fatigue, weather & tire wear)
      if (!state.safetyCar && !state.vsc && c.lap >= 1 && c.progress > 0.08 && c.lap < cir.totalLaps) {
        const skillScore = (c.experience || 75) * 0.55 + (c.racecraft || 80) * 0.45;
        const expRisk = Math.max(0.14, Math.pow((107 - skillScore) / 52, 1.45));
        const onSlicksInRain = state.weather >= WET_LIGHT && c.tire !== "I" && c.tire !== "W";
        const weatherRisk = onSlicksInRain ? 3.8 : (state.weather >= WET_LIGHT ? 1.80 : 1.0);
        const wearRisk = c.tireLife < 25 ? (1 + ((25 - c.tireLife) / 25) * 1.4) : 1.0;
        const sustainedAttack = c.paceMode === "push" ? (1 + Math.min(2.1, Math.max(0, (c.attackLoad || 0) - 1.5) * 0.34)) : 1.0;
        const pushRisk = (c.paceMode === "push" ? 1.38 * sustainedAttack : (c.paceMode === "save" ? 0.62 : 1.0)) * (1 + overheat * 1.05);
        const traitRisk = isAggressive ? 1.22 : 1.0;
        const crashRatePerSec = 0.000046 * cir.scChance * expRisk * weatherRisk * wearRisk * pushRisk * traitRisk * (inCloud ? CH.CLOUD_CRASH : 1);
        if (Math.random() < simDt * crashRatePerSec) {
          c.dnf = true;
          c.dnfReason = onSlicksInRain ? "Aquaplaning / Muro" : (c.paceMode === "push" && (c.attackLoad || 0) > 2.5 ? "Error al límite" : "Choque");
          state._ckptDirty = true;
          c.targetLateral = 17;
          logEvent("DNF_CRASH", c.code, {
            team: c.teamName,
            experience: c.experience,
            paceMode: c.paceMode,
            attackLaps: Number((c.attackLoad || 0).toFixed(2)),
            weather: Number(state.weather.toFixed(2)),
            tire: c.tire,
            tireLife: Math.round(c.tireLife),
            reason: c.dnfReason,
          });
          addRadio("CHOQUE " + c.code, `¡${c.name} (${c.teamName}) pierde el control (${c.dnfReason})!`, "warn");
          deployNeutralization(c, true);
          if (state.redFlag) return;
          continue;
        }
      }

      // 2. REAL MECHANICAL FAILURE (DNF) — depends on team reliability, ECU R&D, and driver attack load
      const paceMechRisk = c.paceMode === "push" ? 1.38 : c.paceMode === "save" ? 0.62 : 1.0;
      const mechProb = ((104 - (c.reliability ?? c.carPerf)) / 100) * 0.000085 * (c.puMechRisk || 1) * (ruleOn("mechChaos") ? 4 : 1) * (c.pu ? FMRules.puRisk(c.pu.h) * paceMechRisk : paceMechRisk);
      if (c.lap >= 2 && c.lap < cir.totalLaps && Math.random() < simDt * mechProb) {
        c.dnf = true;
        c.dnfReason = Math.random() < 0.65 ? "Motor" : "Hidráulico";
        if (c.pu) {
          const pi = FMRules.puFailPart(c.pu.h, Math.random);
          c.dnfReason = FMRace.PART_NAME[pi];
          c.pu.h[pi] = 0;
        }
        state._ckptDirty = true;
        c.targetLateral = 16;
        logEvent("DNF_MECHANICAL", c.code, { team: c.teamName, reason: c.dnfReason, lap: c.lap });
        addRadio("ABANDONO " + c.code, `¡${c.name} (${c.teamName}) abandona por fallo de ${c.dnfReason}!`, "warn");
        deployNeutralization(c, false);
        if (state.redFlag) return;
        continue;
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
      const defendDragMult = c._battleDrag ? 0.9925 : 1.0; // wheel-to-wheel battle (<0.5s) costs defensive line time to car ahead too!
      c._battleDrag = false;
      let lapSpeed = (1 / cir.baseLapSec) * skillFactor * grip * paceMult * ersMult * drsMult * scFactor * punctureMult * yieldMult * defendDragMult
        * (c.defendLeft > 0 ? RK.DEFEND_SPEED : 1) * (c.easeLeft > 0 ? RK.EASE_SPEED : 1) * (c.limpLeft > 0 ? RK.LIMP_SPEED : 1) * (c.slipLeft > 0 ? RK.SLIP_SPEED : 1);

      // Chaos magnet: slipstream pull toward the car ahead (not under SC/VSC, not into smoke)
      if (c.magLeft > 0 && ahead && ahead.pitState === "TRACK" && gapSec > 0.35 && gapSec < 3 && !state.safetyCar && !state.vsc && !(ahead.smokeLeft > 0)) lapSpeed *= CH.MAG_SPEED;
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
        // Close wheel-to-wheel battle within 0.5s compromises lines & loses time for BOTH battling cars!
        const closeFight = gapSec <= 0.52 && ahead.lettingPassTimer <= 0;
        if (closeFight) ahead._battleDrag = true;
        const fightDrag = closeFight ? (0.963 + 0.007 * cir.overtakeEase) : (0.974 + 0.007 * cir.overtakeEase);
        const aggrBonus = isAggressive ? 0.22 : 0;
        const attack = (c.racecraft > ahead.racecraft ? 0.1 : 0) + (c.paceMode === "push" ? 0.15 * (1 - overheat) : 0) + (c.drsActive ? 0.2 : 0) + aggrBonus * 0.5;
        if (ahead.defendLeft > 0 && Math.random() < (simDt / cir.baseLapSec) * (RK.DEFEND_BREAK + attack)) { ahead.defendLeft = 0; ahead.defPress = 0; }
        const guarded = ahead.defendLeft > 0 && lapSpeed < (ahead._lastLapSpeed || 0) * RK.DEFEND_EDGE;
        const passChance = (c.racecraft > ahead.racecraft ? 0.35 + aggrBonus : 0) + (c.paceMode === "push" ? 0.3 * (1 - overheat) : 0);
        if (guarded && ahead.lettingPassTimer <= 0) {
          lapSpeed = Math.min(lapSpeed * fightDrag, ahead._lastLapSpeed * (gapSec < 0.45 ? 0.982 : 0.996));
        } else if (c.drsActive || ahead.lettingPassTimer > 0 || Math.random() < passChance * cir.overtakeEase) {
          c.targetLateral = ahead.lateral > 0 ? -7 : 7;
          if (closeFight) lapSpeed *= 0.994; // side-by-side apex compromise even while overtaking
        } else {
          lapSpeed *= fightDrag;
        }
      } else {
        c.targetLateral = 0;
      }
      c.lateral += (c.targetLateral - c.lateral) * Math.min(1, dt * 4);

      c._lastLapSpeed = lapSpeed;
      const prevProg = c.progress;
      const deltaProg = lapSpeed * (cornerFactor / 0.84) * simDt;
      c.progress += deltaProg;
      const dlBefore = c.defendLeft;
      c.defendLeft = Math.max(0, c.defendLeft - deltaProg);
      if (chOn && dlBefore > 0 && c.defendLeft === 0) chaosDefended(c);
      c.smokeLeft = Math.max(0, (c.smokeLeft || 0) - deltaProg);
      c.armorLeft = Math.max(0, (c.armorLeft || 0) - deltaProg);
      c.magLeft = Math.max(0, (c.magLeft || 0) - deltaProg);
      c.sabLeft = Math.max(0, (c.sabLeft || 0) - deltaProg);
      c.pirCd = Math.max(0, (c.pirCd || 0) - deltaProg);
      c.defendCd = Math.max(0, c.defendCd - deltaProg);
      c.easeLeft = Math.max(0, c.easeLeft - deltaProg);
      c.limpLeft = Math.max(0, c.limpLeft - deltaProg);
      c.slipLeft = Math.max(0, c.slipLeft - simDt);

      // Hard physical no-pass barrier under SC/VSC (impossible to overtake car ahead on track)
      if ((state.safetyCar || state.vsc) && ahead && ahead.pitState === "TRACK" && !ahead.dnf && !ahead.finished) {
        const maxProg = ahead.progress - 0.0045;
        if (c.progress > maxProg) c.progress = Math.max(prevProg, maxProg);
      }

      const mgmtFactor = 1.12 - (c.tireMgmt / 100) * 0.22;
      if (c.paceMode === "push" && !state.safetyCar && !state.vsc) {
        c.attackLoad = (c.attackLoad || 0) + deltaProg;
      } else {
        c.attackLoad = Math.max(0, (c.attackLoad || 0) - deltaProg * 1.6);
      }
      stepTireHeat(c, deltaProg, state.safetyCar || state.vsc, isAggressive, wx);
      stepPuWear(c, deltaProg, state.safetyCar || state.vsc);
      c.tireLife = Math.max(0, c.tireLife - deltaProg * tInfo.wearBase * cir.wearFactor * wearMult * mgmtFactor);

      if (c.isPlayer && !c.warnedTire && c.tireLife < 24 && c.lap < cir.totalLaps) {
        c.warnedTire = true;
        addRadio("📻 " + c.code, `"¡Mis gomas ${TIRES[c.tire].name} están muertas (${Math.round(c.tireLife)}%)!${easyMode() ? " Necesito boxes." : ""}"`, "warn");
      }

      const prevFrac = ((prevProg % 1) + 1) % 1;
      const newFrac = ((c.progress % 1) + 1) % 1;
      if ((c.pitQueued || c.retireQ) && c.progress > 0.5 && prevFrac < cir.pitEntryFrac && newFrac >= cir.pitEntryFrac) {
        if (c.retireQ) { retireCar(c); continue; }
        c.pitState = "PIT_IN";
        c.pitTimer = 0;
        c.pitEnterTime = state.raceTime;
        c.pitEnterPos = rank + 1;
        c.pitEnterGap = Number(((getLeaderProgress() - c.progress) * cir.baseLapSec).toFixed(2));
        if (c.pirated) {
          if (humanSide(c)) carRadio(c, "⚠️ BOX " + c.code, `"¡Nadie pidió esta parada! La orden era falsa."`, "warn");
          c.pirated = false;
        }
        logEvent("PIT_ENTER", c.code, { posBefore: c.pitEnterPos, gapBeforeSec: c.pitEnterGap, tire: c.tire, tireLife: Math.round(c.tireLife), nextTire: c.nextTire });
        continue;
      }

      // Oil slicks: a car crossing one may slide (not under SC/VSC)
      if (state.oil.length && c.pitState === "TRACK") {
        for (const o of state.oil) {
          if (state.raceTime > o.until || o.hit.includes(c.id) || !oilCrossed(prevProg, c.progress, o.prog)) continue;
          if (o.hit.length < 30) o.hit.push(c.id);
          state._ckptDirty = true;
          if (state.safetyCar || state.vsc) continue;
          let slipP = wx >= WET_LIGHT ? RK.OIL_SLIP_WET : RK.OIL_SLIP_P;
          if (c.traits && c.traits.includes("rainMaster")) slipP *= 0.6;
          if (chaosRoll(o.teamId, "slip:" + c.id) < slipP) {
            if (c.armorLeft > 0) {
              c.armorLeft = 0;
              logEvent("CHAOS_BLOCKED", c.code, { kind: "oil" });
              continue;
            }
            c.slipLeft = RK.OIL_SEC;
            if (++o.slips >= RK.OIL_MAX_SLIPS) o.until = 0; // cleaned by the cars that slid on it
            c.tireLife = Math.max(1, c.tireLife - RK.OIL_WEAR);
            logEvent("OIL_SLIP", c.code, { team: c.teamName });
            // Only news worth reading: the podium fight and the human cars
            if (rank < 3 || humanSide(c)) addRadio("⚠️ ACEITE", `¡${c.name} patina en el aceite!`, "warn");
          }
        }
      }

      if (Math.floor(c.progress) > Math.floor(prevProg) && c.progress >= 1) {
        const completedLap = Math.floor(c.progress);
        if (!state.safetyCar && !state.vsc && completedLap >= 2 && completedLap < cir.totalLaps - 1) {
          const behindC = sorted[rank + 1];
          rollIncident(c, gapSec, behindC ? (c.progress - behindC.progress) * cir.baseLapSec : 99);
        }
        if (c.pu && !c.isPlayer && !c.isRemoteHuman) aiPuLap(c, completedLap, rank, sorted, gapSec);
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

    if (state.oil.length) state.oil = state.oil.filter((o) => state.raceTime <= o.until);
    if (chOn) chaosGains(simDt);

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
    // Podium (top 3) crossed: the human cars keep racing; the rest is simulated only when they finish or time runs out
    if (finishedCount >= Math.min(3, activeCount)) {
      const humansLeft = state.cars.some((c) => (c.isPlayer || c.isRemoteHuman) && !c.finished && !c.dnf);
      if (!state.tail) {
        state.tail = true;
        state.tailT = state.raceTime;
        state._ckptDirty = true;
        if (humansLeft) addRadio("🏁", "Podio completo. La carrera sigue hasta que crucen tus autos.");
      }
      if (humansLeft && !state.skipTail && state.raceTime <= state.tailT + RK.TAIL_LAPS * cir.baseLapSec) return;
      const projectedTime = (c) => {
        let speed = Math.max(1 / (cir.baseLapSec * 1.35), c._lastLapSpeed || (1 / cir.baseLapSec));
        if (c.punctured) speed = Math.min(speed, 1 / (cir.baseLapSec * 1.6));
        const pit = c.pitState === "TRACK" ? (c.punctured ? cir.pitNetLossEst : 0) : cir.pitNetLossEst;
        return state.raceTime + Math.max(0.002, cir.totalLaps - c.progress) / speed + pit;
      };
      const remaining = state.cars
        .filter((c) => !c.finished && !c.dnf)
        .sort((a, b) => projectedTime(a) - projectedTime(b));
      let prevFinish = Math.max(state.raceTime, ...state.cars.filter((c) => c.finished).map((c) => c.finishTime));
      remaining.forEach((c) => {
        if ((c.pitState === "PIT_IN" || c.pitState === "PIT_BOX") && c.nextTire) {
          c.usedCompounds.add(c.nextTire);
        }
        const projected = projectedTime(c);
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
      if (!state.hadRain && ruleOn("twoStopsDry")) {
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

      let inspections = {};
      if (mgmtOn()) {
        inspections = inspectCareerGp(finalSorted);
        _frameSorted = null;
        finalSorted = getSortedCars();
      }

      recordLapSnapshot(cir.totalLaps + 1);
      logEvent("RACE_FINISH", finalSorted[0].code, { winner: finalSorted[0].name, team: finalSorted[0].teamName, simulatedTail: remaining.length });

      if (champ) {
        applyCareerPoints(finalSorted);
        if (mgmtOn()) {
          settleCareerGp(finalSorted, inspections);
          state.cars.forEach((c) => { if (c.pu) FMRules.puFinish(champ, c.teamId, c.driverIdx, c.pu.h); });
        }
        champ.gpDone = true; // reloading must not run this GP again
        if (mgmtOn() && !isLastRound()) {
          const done = FMRules.maintainAI(champ, [selectedTeamId, mpSession.role !== "none" && mpSession.mpMode !== "coop" ? mpSession.guestTeamId : null].filter(Boolean));
          logEvent("AI_COMPONENTS", null, { cars: done.length });
        }
        saveCareer();
      }

      if (window.FMAudio) {
        FMAudio.stopDrone();
        FMAudio.playVictory();
      }
      updateTimingUI();
      updateBudgetHud();
      sendRaceFinishSync(finalSorted);
      sendCareerSync();
      showResultsModal(finalSorted);
    }
  }

  // ===== END OF A CAREER GP =====
  function disqualify(cars) {
    cars.forEach((c) => {
      c.dnf = true;
      c.dsq = true;
      c.dnfReason = "DSQ FIA (Pieza Ilegal)";
    });
  }

  function inspectionText(ins, codes) {
    const gp = GREY_PARTS_CATALOG.find((x) => x.id === ins.partId);
    const part = gp ? gp.name : "pieza ilegal";
    if (ins.kind === "fine") return `🚨 FIA: multa de $${ins.amountM}M y ${part} retirada`;
    if (ins.kind === "confiscate") return `🚨 FIA: ${part} confiscada y multa de $${ins.amountM}M`;
    return `⛔ DSQ FIA: ${codes || "el equipo"} fuera por ${part}`;
  }

  // Same GP, same luck: reloading must not reroll an inspection
  function gpRng(tag) {
    let h = 2166136261;
    for (const ch of `${champ.seed}|${champ.season}|${champ.roundIdx}|${tag}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Technical inspection of both players, AI teams, and Official FIA Protests!
  function inspectCareerGp(sorted) {
    const out = {};
    // Resolve official FIA protests first (player vs player, player vs AI, AI vs high-suspicion player)
    if (typeof FMRules.resolveProtests === "function") {
      const dirtyTeams = new Set(Object.keys((state && state.chaos && state.chaos.uses) || {}).filter((id) => state.chaos.uses[id] > 0));
      const protests = FMRules.resolveProtests(champ, dirtyTeams, gpRng("protests"));
      protests.forEach((pr) => {
        const byName = (TEAMS.find((x) => x.id === pr.byTeamId) || {}).name || pr.byTeamId;
        const tgName = (TEAMS.find((x) => x.id === pr.targetTeamId) || {}).name || pr.targetTeamId;
        logEvent("FIA_PROTEST", pr.targetTeamId, pr);
        if (pr.upheld) {
          const tCars = sorted.filter((c) => c.teamId === pr.targetTeamId && !c.dnf);
          if (tCars[0]) {
            tCars[0].fiaTimePenalty = (tCars[0].fiaTimePenalty || 0) + (pr.penaltySec || 25);
            tCars[0].finishTime += (pr.penaltySec || 25);
          }
          addRadio("⚖️ PROTESTA FIA", `¡Protesta de ${byName} contra ${tgName} ACEPTADA! Pieza/trampa sancionada: +${pr.penaltySec || 25}s en carrera, −${pr.pointsLost || 12} pts WCC y multa.`, "warn");
        } else if (pr.abusivePenalty) {
          addRadio("⚖️ SANCIÓN FIA", `¡Protesta falsa reiterada de ${byName} contra ${tgName}! La FIA sanciona a ${byName} con −$1.8M, −8 pts WCC y pérdida de protestas.`, "warn");
        } else {
          addRadio("⚖️ FIA", `Protesta de ${byName} contra ${tgName} desestimada: auto legal. Reprensión oficial (${pr.reprimands || 1}/2) para ${byName}.`, "pit");
        }
      });
    }
    FMRules.applyTips(champ);
    ["host", "guest"].forEach((side) => {
      const acc = champ.accounts[side];
      if (!acc) return;
      const ins = FMRules.inspect(champ, side, gpRng(side));
      out[side] = ins;
      if (ins.kind === "none") return;
      const own = sorted.filter((c) => c.teamId === acc.teamId && acc.cars.includes(c.driverIdx) && !c.dnf);
      const hit = ins.dsqCars === "all" ? own : ins.dsqCars === "best" ? own.slice(0, 1) : [];
      disqualify(hit);
      logEvent("FIA_INSPECTION", acc.teamId, { side, caught: ins.kind !== "clean", kind: ins.kind, amountM: ins.amountM, partId: ins.partId });
      if (ins.kind !== "clean") addRadio("🕵️ FIA", inspectionText(ins, hit.map((c) => c.code).join(" y ")), "warn");
    });
    FMRules.inspectAI(champ, gpRng("ai")).forEach((teamId) => {
      disqualify(sorted.filter((c) => c.teamId === teamId && !c.dnf));
      const t = TEAMS.find((x) => x.id === teamId);
      logEvent("FIA_INSPECTION", teamId, { caught: true, kind: "dsq_ai" });
      addRadio("🕵️ FIA", `DSQ para ${t ? t.name : teamId} por pieza ilegal`, "warn");
    });
    return out;
  }

  function applyCareerPoints(sorted) {
    const mult = pointsMult();
    sorted.forEach((c, i) => {
      const pts = pointsFor(c, i, mult);
      if (!pts) return;
      champ.driverPts[c.code] = (champ.driverPts[c.code] || 0) + pts;
      champ.teamPts[c.teamId] = (champ.teamPts[c.teamId] || 0) + pts;
    });
  }

  // Money, morale and deliveries of each player, then the AI teams develop
  function settleCareerGp(sorted, inspections) {
    const mult = pointsMult();
    ["host", "guest"].forEach((side) => {
      const acc = champ.accounts[side];
      if (!acc) return;
      const entries = [];
      sorted.forEach((c, i) => {
        if (c.teamId !== acc.teamId) return;
        entries.push({
          driverIdx: c.driverIdx, pos: i + 1, dnf: !!c.dnf, gridPos: c.gridPos || i + 1,
          points: pointsFor(c, i, mult), jealous: !!(c.traits && c.traits.includes("jealous")),
          retired: !!c.retired, half: c.progress >= currentCircuit.totalLaps / 2,
          penSec: (c.fiaTimePenalty || 0) + (c.dryCompoundPenalty ? 15 : 0) + (c.twoStopPenalty ? 20 : 0),
          pu: c.pu ? { start: [...c.pu.s], end: [...c.pu.h] } : undefined,
        });
      });
      const report = FMRules.settle(champ, side, { entries }, inspections[side], Math.random);
      logEvent("GP_ECONOMY", acc.teamId, { side, ...report, budgetM: acc.budgetM, carBonus: [...acc.carBonus], morale: [...acc.morale] });
    });
    FMRules.developAI(champ, GREY_PARTS_CATALOG, TEAMS, Math.random);
    syncTeamsFromMode();
  }

  // ===== TIMING, RESULTS & STANDINGS UI =====
  function ensureTimingRows(count) {
    if (timingRowRefs.length === count && elTiming.childElementCount === count) return;
    elTiming.textContent = "";
    elTiming.style.setProperty("--rows", String(Math.ceil(count / 2))); // two columns on mobile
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
      const teamText = document.createElement("span");
      teamText.className = "t-team";
      const drsPill = document.createElement("span");
      drsPill.className = "pill-drs hidden";
      drsPill.textContent = "DRS";
      const flPill = document.createElement("span");
      flPill.className = "pill-fl hidden";
      flPill.textContent = "FL";
      const tag = document.createElement("span");
      tag.className = "t-tag hidden";
      meta.append(teamText, tag, drsPill, flPill);
      const delta = document.createElement("span");
      delta.className = "t-delta";

      const gap = document.createElement("span");
      gap.className = "t-gap";

      const ring = document.createElement("span");
      ring.className = "tire-ring";
      const ringInner = document.createElement("span");
      ringInner.className = "tire-inner";
      ring.appendChild(ringInner);

      row.append(pos, delta, bar, code, meta, gap, ring);
      frag.appendChild(row);
      timingRowRefs.push({ row, pos, delta, bar, code, teamText, tag, drsPill, flPill, gap, ring, ringInner });
    }
    elTiming.appendChild(frag);
  }

  // ===== RACE UI: radio decision, tail, hints, oil, keys, pause (blocks D, E, F) =====
  const raceUi = {
    rd: document.getElementById("race-decision"),
    rdTitle: document.getElementById("rd-title"),
    rdText: document.getElementById("rd-text"),
    rdFill: document.getElementById("rd-bar-fill"),
    rdA: document.getElementById("rd-a"),
    rdB: document.getElementById("rd-b"),
    rdNote: document.getElementById("rd-note"),
    hint: document.getElementById("race-hint"),
    skip: document.getElementById("btn-skip-tail"),
    oil: document.getElementById("hud-oil"),
    oilN: document.getElementById("hud-oil-n"),
    cloud: document.getElementById("hud-cloud"),
  };
  let rdShownId = 0;
  let lastPlaySpeed = 1;
  function raceSpeedNow() {
    if (mpSession.role === "guest") return state.paused ? 0 : (state._netSpeedMult || 1);
    return speedMult;
  }
  function renderDecision() {
    if (!state || !raceUi.rd) return;
    const d = myDecision();
    const c = d ? state.cars.find((x) => x.id === d.carId) : null;
    const spd = raceSpeedNow();
    const shown = !!(d && c && state.phase === "RACING");
    raceUi.rd.classList.toggle("hidden", !shown);
    if (shown) {
      if (rdShownId !== d.id) {
        rdShownId = d.id;
        if (mpSession.role === "guest") {
          if (!standingsModal.classList.contains("hidden")) closeStandings();
          if (!pauseModal.classList.contains("hidden")) closePauseMenu();
          if (!liveStrategyModal.classList.contains("hidden")) document.getElementById("btn-live-strat-close").click();
        }
        if (mpSession.role !== "none") FMMenus.closeRules();
        raceUi.rd.classList.toggle("is-open", !easyMode()); // open question: no button stands out
      }
      // The pit estimate (Easy) and the selected tire (Normal) change while it is open
      const t = FMRace.decisionText(d, c.code, !easyMode());
      [[raceUi.rdTitle, t.title], [raceUi.rdText, t.text], [raceUi.rdA.querySelector(".rd-label"), t.a], [raceUi.rdB.querySelector(".rd-label"), t.b]]
        .forEach(([el, s]) => { if (el.textContent !== s) el.textContent = s; });
      raceUi.rdFill.style.width = `${Math.max(0, Math.min(100, (d.left / RK.DEC_SEC) * 100))}%`;
      raceUi.rdNote.textContent = "La carrera baja a 1x mientras decides";
      raceUi.rdNote.classList.toggle("hidden", !(spd > 1));
    } else rdShownId = 0;

    // Hint line: what the rest of the pit wall is doing
    const other = mpSession.role === "guest" ? null : state.dec.guest;
    const remoteRunning = state.cars.some((x) => x.isRemoteHuman && !x.finished && !x.dnf);
    const canSkip = mpSession.role !== "guest" && (!!state.tail || (state.phase === "RACING" && humansOut())) && !state.skipTail && !remoteRunning && state.phase !== "FINISHED";
    let hint = "";
    if (!shown && other && spd > 1) hint = mpSession.mpMode === "coop" ? "La carrera va a 1x: tu compañero responde a su radio" : "La carrera va a 1x: tu rival responde a su radio";
    else if (mpSession.role === "guest" && state.tail) hint = "Podio completo";
    raceUi.hint.textContent = hint;
    raceUi.hint.classList.toggle("hidden", !hint);
    raceUi.skip.classList.toggle("hidden", !canSkip);

    const oilCount = mpSession.role === "guest" ? (state.oilN || 0) : state.oil.length;
    raceUi.oilN.textContent = String(oilCount);
    raceUi.oil.classList.toggle("hidden", !(oilCount > 0));
  }
  raceUi.rdA.onclick = () => { localAnswer("a"); renderDecision(); };
  raceUi.rdB.onclick = () => { localAnswer("b"); renderDecision(); };
  raceUi.skip.onclick = () => { executeSkipTail(); renderDecision(); };

  function togglePauseKey() {
    const cur = raceSpeedNow();
    const target = cur === 0 ? lastPlaySpeed : 0;
    const b = document.querySelector(`#speed-controls button[data-speed="${target}"]`);
    if (b) b.click();
  }
  function stepSpeedKey(dir) {
    const seq = [1, 2, 4, 8];
    const cur = raceSpeedNow();
    const i = seq.indexOf(cur);
    let next = -1;
    if (dir > 0) next = i < 0 ? (cur === 0 ? 0 : -1) : Math.min(seq.length - 1, i + 1);
    else if (i > 0) next = i - 1;
    if (next < 0) return;
    const b = document.querySelector(`#speed-controls button[data-speed="${seq[next]}"]`);
    if (b) b.click();
  }
  const RACE_PACE = { q: "save", w: "normal", e: "push", a: "save", s: "normal", d: "push" };
  // One listener for the race keys; ignored while typing or with a modal open
  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!state || state.phase !== "RACING") return;
    const tgt = e.target;
    if (tgt && tgt.closest && tgt.closest("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector(".modal-backdrop:not(.hidden)")) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const cars = driverCars();
    const act = (fn) => { e.preventDefault(); fn(); };
    const click = (sel) => { const b = document.querySelector(sel); if (b && !b.disabled) b.click(); };
    const c1 = cars[0], c2 = cars[1];
    if (k === " " || k === "Spacebar") {
      e.preventDefault();
      if (document.activeElement && document.activeElement.tagName === "BUTTON") document.activeElement.blur();
      togglePauseKey();
    } else if (k === "1" || k === "2") {
      if (!myDecision()) return;
      act(() => { localAnswer(k === "1" ? "a" : "b"); renderDecision(); });
    } else if (k === "+" || k === "=") act(() => stepSpeedKey(1));
    else if (k === "-" || k === "_") act(() => stepSpeedKey(-1));
    else if (RACE_PACE[k]) {
      const car = "qwe".includes(k) ? c1 : c2;
      if (car) act(() => click(`#card-${car.id} .seg-group[data-kind="pace"] button[data-val="${RACE_PACE[k]}"]`));
    } else if (k === "r" || k === "f") {
      const car = k === "r" ? c1 : c2;
      if (car) act(() => click(`#box-${car.id}`));
    } else if (k === "t" || k === "g") {
      const car = k === "t" ? c1 : c2;
      if (car) act(() => click(`#def-${car.id}`));
    } else if (k === "c" || k === "v") {
      const car = k === "c" ? c1 : c2;
      if (car) act(() => click(`#caos-${car.id}`));
    } else if (k === "b") {
      if (caosAlertEl && !caosAlertEl.classList.contains("hidden")) act(() => click("#caos-alert-armor"));
    } else if (k === "p") act(() => document.getElementById("btn-live-strategy").click());
  });
  const pauseKeysEl = document.getElementById("pause-keys");
  if (pauseKeysEl && window.FMRace) {
    FMRace.KEYS.forEach(({ keys, text }) => {
      const li = document.createElement("li");
      const kb = document.createElement("kbd");
      kb.textContent = keys;
      const sp = document.createElement("span");
      sp.textContent = text;
      li.append(kb, sp);
      pauseKeysEl.appendChild(li);
    });
  }

  function updateTimingUI() {
    if (!state) return;
    const cir = currentCircuit;
    const sorted = getSortedCars();
    const leader = sorted[0];
    const lapNow = Math.min(cir.totalLaps, Math.max(1, leader.lap));
    elLap.textContent = `${lapNow} / ${cir.totalLaps}`;
    renderCaosSheet();
    if (raceUi.cloud) {
      const cl = state.chaos && state.chaos.cloud;
      raceUi.cloud.classList.toggle("hidden", !cl);
      const cloudTxt = cl ? `☁️ Nube en sector ${cl.sec + 1}` : "";
      if (cl && raceUi.cloud.textContent !== cloudTxt) raceUi.cloud.textContent = cloudTxt;
    }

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
      const gained = (c.gridPos || idx + 1) - (idx + 1);
      const dTxt = gained > 0 ? `▲${gained}` : gained < 0 ? `▼${-gained}` : "";
      if (ref.delta.textContent !== dTxt) ref.delta.textContent = dTxt;
      ref.delta.className = "t-delta " + (gained > 0 ? "up" : gained < 0 ? "down" : "");
      const fx = fxOf(c);
      const trickTag = c.smokeLeft > 0 ? CAOS_TRICK_TAGS.smoke : c.armorLeft > 0 ? CAOS_TRICK_TAGS.armor : c.magLeft > 0 ? CAOS_TRICK_TAGS.magnet : "";
      const tagTxt = fx === 3 ? "ACEITE" : fx === 2 ? "LENTO" : c.defendLeft > 0 ? "DEF" : c.fiaTimePenalty > 0 ? `+${Math.round(c.fiaTimePenalty)}s` : trickTag;
      if (ref.tag.textContent !== tagTxt) ref.tag.textContent = tagTxt;
      const tagCls = "t-tag" + (tagTxt ? "" : " hidden") + (fx === 3 ? " tg-oil" : fx === 2 ? " tg-limp" : c.defendLeft > 0 || (trickTag && tagTxt === trickTag) ? " tg-def" : " tg-pen");
      if (ref.tag.className !== tagCls) ref.tag.className = tagCls;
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
    renderDecision();
  }

  function showResultsModal(sorted) {
    finishLogSession(sorted);
    if (window.FMLobbyUI) FMLobbyUI.resultsNote(null);
    if (mpSession.role === "guest") lobby.resultsEp = state.syncEpoch;
    if (mpSession.role === "host" && lobby.core) lobby.core.raceFinished();
    const cir = currentCircuit;
    const leaderTime = sorted[0].finishTime;
    const activeCal = getActiveCalendarCircuits();
    const isFinalChampRace = isLastRound();
    // The guest gets the host's multiplier in the finish message
    const mult = mpSession.role === "guest" ? (state._ptsMult || 1) : pointsMult();

    document.getElementById("results-badge").textContent = isFinalChampRace
      ? `🏆 FIN DE LA TEMPORADA ${champ.season}`
      : `🏁 Bandera a cuadros · ${cir.flag} ${cir.gpName}${mult > 1 ? " (×2 PTS)" : ""}`;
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
      const flBonus = !c.dnf && i < 10 && state.fastestLap.code === c.code;
      const pts = pointsFor(c, i, mult);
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

    renderResultsReport();

    const btnChampEnd = document.getElementById("btn-view-champ-end");
    const btnNext = document.getElementById("btn-next-race");
    const btnLobbyChange = document.getElementById("btn-lobby-change");
    if (mpSession.role === "guest") {
      btnChampEnd.classList.toggle("hidden", !netCareer);
      if (btnLobbyChange) btnLobbyChange.classList.add("hidden");
      const guestSingle = gameMode === "single";
      btnNext.textContent = guestSingle ? "🔁 Revancha" : "➡️ Listo para seguir";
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
        btnNext.textContent = `➡️ Siguiente GP (${champ.roundIdx + 2}/${activeCal.length}): ${nextCir.flag} ${nextCir.gpName}`;
        btnNext.onclick = () => {
          if (!champ || !champ.gpDone) return; // a double click must not skip a round
          champ.gpDone = false;
          champ.roundIdx++;
          saveCareer();
          resultsModal.classList.add("hidden");
          openSetup(true);
        };
      } else {
        btnNext.textContent = "🏆 Cerrar la temporada";
        btnNext.onclick = () => {
          resultsModal.classList.add("hidden");
          openSeasonEnd();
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
      btnNext.textContent = "🔁 Correr otra vez";
      btnNext.onclick = () => {
        resultsModal.classList.add("hidden");
        openSetup(false);
        goScreen("gp");
      };
      if (btnLobbyChange) {
        btnLobbyChange.classList.remove("hidden");
        btnLobbyChange.onclick = () => {
          resultsModal.classList.add("hidden");
          openSetup(false);
          goScreen("quick");
        };
      }
    }

    // Reset results tab to table first
    document.querySelectorAll(".results-tabs .rtab").forEach((b) => b.classList.toggle("active", b.dataset.rtab === "table"));
    document.getElementById("results-tab-table").classList.remove("hidden");
    document.getElementById("results-tab-chart").classList.add("hidden");
    resultsModal.classList.remove("hidden");
  }

  // Money strip of the results modal; on the guest it fills in when the host's career arrives
  function renderResultsReport() {
    const box = document.getElementById("postrace-box");
    const c = viewCareer();
    const report = c && c.mgmt && (c.gpDone || c.seasonOver) ? c.lastGp[mySide()] : null;
    const show = !!(report && state && state.phase === "FINISHED");
    box.classList.toggle("hidden", !show);
    document.getElementById("btn-factory-end").classList.toggle("hidden", !show);
    if (!show) return;
    const mult = mpSession.role === "guest" ? (state._ptsMult || 1) : pointsMult();
    const entries = [];
    getSortedCars().forEach((x, i) => {
      if (x.isPlayer) entries.push({ driverIdx: x.driverIdx, pos: i + 1, dnf: !!x.dnf, retired: !!x.retired, gridPos: x.gridPos, points: pointsFor(x, i, mult) });
    });
    FMMenus.report(box, { ...careerModel(), report, entries });
  }

  function showStandingsModal() {
    const career = viewCareer();
    if (!career) return;
    const activeCal = getActiveCalendarCircuits();
    const allDrivers = [];
    TEAMS.forEach((t) => t.drivers.forEach((d) => allDrivers.push({ ...d, teamName: t.name, teamId: t.id, color: t.color, pts: career.driverPts[d.code] || 0 })));
    allDrivers.sort((a, b) => b.pts - a.pts);

    const allTeams = TEAMS.map((t) => ({ ...t, pts: career.teamPts[t.id] || 0 })).sort((a, b) => b.pts - a.pts);

    const seasonPrefix = `Temporada ${career.season} · `;
    const raced = career.gpDone || career.seasonOver ? career.roundIdx + 1 : career.roundIdx;
    const roundStatus = raceInProgress()
      ? `${seasonPrefix}Ronda ${career.roundIdx + 1} de ${activeCal.length} (en curso)`
      : `${seasonPrefix}Tras ${raced} de ${activeCal.length} GP`;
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

    if (!pauseModal.classList.contains("hidden")) {
      standingsFromPause = true;
      pauseModal.classList.add("hidden");
    }
    standingsModal.classList.remove("hidden");
  }

  // ===== 2.5D CACHED TRACK & TOP-DOWN F1 CAR RENDERER =====
  // Backing-store density: capped at 2 on mobile to keep the 2D map light
  const canvasDpr = () => (window.FMMobile && FMMobile.dpr(2)) || window.devicePixelRatio || 1;
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = canvasDpr();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    staticCacheKey = "";
    if (state) state._lastLiveRadarKey = "";
    if (!setupModal.classList.contains("hidden") && screen === "gp" && pendingForecast) {
      FMPlanner.drawWeatherChart(setupWeatherCanvas, pendingForecast, currentCircuit.totalLaps, 0, false);
    }
    if (viewMode === "3d" && window.FMView3D) FMView3D.resize();
  }
  window.addEventListener("resize", resizeCanvas);

  // Fit of the real circuit bounding box (track + pit lane) to the canvas, cached per circuit and size
  let viewFit = null;
  function getViewFit(w, h) {
    const mob = !!(window.FMMobile && FMMobile.on);
    if (viewFit && viewFit.id === currentCircuit.id && viewFit.w === w && viewFit.h === h && viewFit.m === mob) return viewFit;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const pts = trackLUT.raw.concat(currentCircuit.pitPoints);
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const availW = Math.max(60, w - (mob ? 32 : 80));
    const availH = Math.max(60, h - (mob ? 28 + 26 : 62 + 52));
    const fitK = () => Math.max(0.01, Math.min(availW / Math.max(1e-6, maxX - minX), availH / Math.max(1e-6, (maxY - minY) * 0.88)));
    let k = fitK();
    // Widen the box so corner label pills (about 5.6 px per character) stay inside the sides padding
    for (const l of currentCircuit.labels) {
      const hw = (l.name.length * 5.6 + 10) / 2 / k;
      minX = Math.min(minX, l.x - hw);
      maxX = Math.max(maxX, l.x + hw);
    }
    k = fitK();
    const bw = Math.max(1e-6, maxX - minX);
    const bh = Math.max(1e-6, (maxY - minY) * 0.88);
    const drawW = bw * k, drawH = bh * k;
    const size = Math.max(drawW, drawH);
    viewFit = {
      id: currentCircuit.id, w, h, m: mob, minX, minY, k,
      ox: (mob ? 16 : 40) + (availW - drawW) / 2,
      oy: (mob ? 28 : 62) + (availH - drawH) / 2,
      rs: mob ? Math.max(0.72, Math.min(1.45, size / 520)) : Math.min(1.45, Math.max(1, size / 520)),
    };
    return viewFit;
  }

  function toScreen(nx, ny, w, h) {
    const f = getViewFit(w, h);
    return [f.ox + (nx - f.minX) * f.k, f.oy + (ny - f.minY) * f.k * 0.88];
  }

  // Deterministic PRNG from a string (scenery placement, same map every time)
  function seededRng(str) {
    let seed = 2166136261;
    for (let i = 0; i < str.length; i++) { seed ^= str.charCodeAt(i); seed = Math.imul(seed, 16777619); }
    return () => {
      seed += 0x6d2b79f5;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Pre-rendered oil puddle with a violet/teal sheen (16x10 logical px)
  let oilSpriteCanvas = null;
  function getOilSprite() {
    if (oilSpriteCanvas) return oilSpriteCanvas;
    const c = document.createElement("canvas");
    c.width = 64; c.height = 40;
    const g = c.getContext("2d");
    g.scale(4, 4);
    g.beginPath();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rr = 0.86 + 0.14 * Math.sin(i * 2.7 + 1.3);
      const px = 8 + Math.cos(a) * 7 * rr;
      const py = 5 + Math.sin(a) * 4.2 * rr;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
    g.fillStyle = "rgba(6, 8, 14, 0.86)";
    g.fill();
    const sheen = g.createLinearGradient(3, 2, 13, 8);
    sheen.addColorStop(0, "rgba(150, 110, 255, 0.55)");
    sheen.addColorStop(0.5, "rgba(60, 220, 200, 0.35)");
    sheen.addColorStop(1, "rgba(150, 110, 255, 0)");
    g.fillStyle = sheen;
    g.beginPath();
    g.ellipse(7, 4, 4.2, 1.8, -0.2, 0, Math.PI * 2);
    g.fill();
    oilSpriteCanvas = c;
    return c;
  }

  // Pre-rendered spray wake behind a car (car space x -22..-6, y -6..6)
  let spraySpriteCanvas = null;
  function getSpraySprite() {
    if (spraySpriteCanvas) return spraySpriteCanvas;
    const c = document.createElement("canvas");
    c.width = 64; c.height = 48;
    const g = c.getContext("2d");
    g.scale(4, 4);
    const grad = g.createLinearGradient(0, 0, 16, 0);
    grad.addColorStop(0, "rgba(170, 215, 255, 0)");
    grad.addColorStop(1, "rgba(170, 215, 255, 0.38)");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(16, 3); g.lineTo(0, 0); g.lineTo(0, 12); g.lineTo(16, 9);
    g.closePath();
    g.fill();
    spraySpriteCanvas = c;
    return c;
  }

  function rebuildStaticTrack(w, h, isWet) {
    let dpr = canvasDpr();
    // While zoomed on mobile, render the static map sharper (total capped at 3)
    if (window.FMMobile && FMMobile.on) dpr = Math.min(3, dpr * (FMMobile.view2d.q || 1));
    staticTrackCanvas.width = Math.max(1, Math.floor(w * dpr));
    staticTrackCanvas.height = Math.max(1, Math.floor(h * dpr));
    const sctx = staticTrackCanvas.getContext("2d");
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.clearRect(0, 0, w, h);
    const rs = getViewFit(w, h).rs;

    // 0. Grass background with mowing bands
    const bg = sctx.createLinearGradient(0, 0, w, h);
    if (isWet) { bg.addColorStop(0, "#12302e"); bg.addColorStop(1, "#0b1f24"); }
    else { bg.addColorStop(0, "#17301f"); bg.addColorStop(1, "#0d1c14"); }
    sctx.fillStyle = bg;
    sctx.fillRect(0, 0, w, h);
    sctx.fillStyle = "rgba(255, 255, 255, 0.018)";
    for (let x = 0; x < w; x += 96) sctx.fillRect(x, 0, 48, h);

    // Scenery: tufts and trees placed away from the track, from a hash of the circuit id
    const rnd = seededRng(String(currentCircuit.id));
    const ref = [];
    for (let i = 0; i < trackLUT.raw.length; i += 6) {
      const [rx, ry] = toScreen(trackLUT.raw[i][0], trackLUT.raw[i][1], w, h);
      ref.push([rx, ry]);
    }
    for (let k = 0; k <= 20; k++) {
      const pp = samplePitLane(k / 20);
      ref.push(toScreen(pp.x, pp.y, w, h));
    }
    const minD2 = (34 * rs) * (34 * rs);
    let placed = 0;
    for (let tries = 0; tries < 900 && placed < 90; tries++) {
      const x = rnd() * w, y = rnd() * h;
      let ok = true;
      for (let j = 0; j < ref.length; j++) {
        const dx = ref[j][0] - x, dy = ref[j][1] - y;
        if (dx * dx + dy * dy < minD2) { ok = false; break; }
      }
      if (!ok) continue;
      const r = (3.5 + rnd() * 3.5) * rs;
      const pick = rnd();
      sctx.fillStyle = "rgba(0, 0, 0, 0.35)";
      sctx.beginPath();
      sctx.arc(x + 2 * rs, y + 2.5 * rs, r, 0, Math.PI * 2);
      sctx.fill();
      sctx.fillStyle = pick < 0.4 ? "#1f4a2c" : pick < 0.75 ? "#24553a" : "#193d27";
      sctx.beginPath();
      sctx.arc(x, y, r, 0, Math.PI * 2);
      sctx.fill();
      placed++;
    }

    const tracePath = (offY = 0) => {
      sctx.beginPath();
      trackLUT.raw.forEach(([tx, ty], i) => {
        const [sx, sy] = toScreen(tx, ty, w, h);
        if (i === 0) sctx.moveTo(sx, sy + offY);
        else sctx.lineTo(sx, sy + offY);
      });
      sctx.closePath();
    };

    // 1. Drop shadow extrusion under track
    tracePath(6 * rs);
    sctx.strokeStyle = "rgba(3, 4, 7, 0.5)";
    sctx.lineWidth = 24 * rs;
    sctx.lineJoin = "round";
    sctx.stroke();

    // 2. Sand-coloured gravel strip along the slow zones (corner runoff)
    currentCircuit.slowZones.forEach((z) => {
      sctx.beginPath();
      for (let i = 0; i <= 16; i++) {
        const u = z.t - z.width * 1.5 + (3 * z.width * i) / 16;
        const p = sampleTrack(u);
        const [gx, gy] = toScreen(p.x, p.y, w, h);
        if (i === 0) sctx.moveTo(gx, gy); else sctx.lineTo(gx, gy);
      }
      sctx.strokeStyle = isWet ? "rgba(120, 130, 120, 0.5)" : "rgba(176, 160, 120, 0.5)";
      sctx.lineWidth = 21 * rs;
      sctx.lineCap = "round";
      sctx.stroke();
    });

    // 3. Pit lane: thin white borders around the asphalt, amber guide kept
    sctx.beginPath();
    currentCircuit.pitPoints.forEach(([px, py], i) => {
      const [sx, sy] = toScreen(px, py, w, h);
      if (i === 0) sctx.moveTo(sx, sy);
      else sctx.lineTo(sx, sy);
    });
    sctx.lineCap = "round";
    sctx.lineJoin = "round";
    sctx.strokeStyle = "rgba(226, 232, 242, 0.55)";
    sctx.lineWidth = 11.5 * rs;
    sctx.stroke();
    sctx.strokeStyle = "#1f2636";
    sctx.lineWidth = 8.6 * rs;
    sctx.stroke();
    sctx.strokeStyle = "rgba(255, 159, 28, 0.7)";
    sctx.lineWidth = 1.8 * rs;
    sctx.setLineDash([5 * rs, 5 * rs]);
    sctx.stroke();
    sctx.setLineDash([]);

    // 4. Thin white edge lines and main asphalt
    tracePath(0);
    sctx.strokeStyle = "rgba(235, 240, 248, 0.5)";
    sctx.lineWidth = 15.6 * rs;
    sctx.stroke();
    tracePath(0);
    sctx.strokeStyle = isWet ? "#1c2c40" : "#262d3d";
    sctx.lineWidth = 13.5 * rs;
    sctx.stroke();

    // 5. Softer two-tone kerbs on slowZones (apexes)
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
          sctx.moveTo(x0 + p0.nx * 8.2 * rs * side, y0 + p0.ny * 8.2 * rs * side);
          sctx.lineTo(x1 + p1.nx * 8.2 * rs * side, y1 + p1.ny * 8.2 * rs * side);
          sctx.strokeStyle = i % 2 === 0 ? "#c4322b" : "#dfe5ee";
          sctx.lineWidth = 3.6 * rs;
          sctx.stroke();
        }
      }
    });

    // 6. Lighter centre of the racing surface and dark rubbered line
    tracePath(0);
    sctx.strokeStyle = isWet ? "rgba(70, 110, 150, 0.35)" : "rgba(60, 68, 86, 0.55)";
    sctx.lineWidth = 6 * rs;
    sctx.stroke();
    tracePath(0);
    sctx.strokeStyle = isWet ? "rgba(120,190,255,0.18)" : "rgba(10,12,16,0.4)";
    sctx.lineWidth = 3.4 * rs;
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
      sctx.lineWidth = 3 * rs;
      sctx.stroke();
      for (let k = 1; k <= 4; k++) {
        const pt = sampleTrack(a + (b - a) * (k / 5));
        const [cx, cy] = toScreen(pt.x, pt.y, w, h);
        sctx.save();
        sctx.translate(cx, cy);
        sctx.rotate(pt.angle);
        sctx.strokeStyle = "#00e5a0";
        sctx.lineWidth = 1.6 * rs;
        sctx.beginPath();
        sctx.moveTo(-3 * rs, -3.5 * rs); sctx.lineTo(2 * rs, 0); sctx.lineTo(-3 * rs, 3.5 * rs);
        sctx.stroke();
        sctx.restore();
      }
    });

    // 8. Checkered start/finish line
    const sf = sampleTrack(0);
    const [sfx, sfy] = toScreen(sf.x, sf.y, w, h);
    sctx.save();
    sctx.translate(sfx, sfy);
    sctx.rotate(sf.angle);
    for (let r = 0; r < 6; r++) {
      for (let col = 0; col < 2; col++) {
        sctx.fillStyle = (r + col) % 2 === 0 ? "#ffffff" : "#0b0d12";
        sctx.fillRect((-3 + col * 3) * rs, (-9 + r * 3) * rs, 3 * rs, 3 * rs);
      }
    }
    sctx.restore();

    // 9. Ten grid slots (5 rows, 2 columns) before the start line
    for (let r = 0; r < 5; r++) {
      const gp = sampleTrack(-0.0025 - r * 0.0022);
      const [gx, gy] = toScreen(gp.x, gp.y, w, h);
      for (const side of [-1, 1]) {
        sctx.save();
        sctx.translate(gx + gp.nx * side * 3.4 * rs, gy + gp.ny * side * 3.4 * rs);
        sctx.rotate(gp.angle);
        sctx.fillStyle = "rgba(235, 240, 248, 0.6)";
        sctx.fillRect(-2.2 * rs, -0.9 * rs, 4.4 * rs, 1.8 * rs);
        sctx.restore();
      }
    }

    // 10. Small grandstand on the main straight, opposite side of the pit lane
    {
      const gs = sampleTrack(-0.012);
      const [gx, gy] = toScreen(gs.x, gs.y, w, h);
      let near = null, nearD = Infinity;
      for (let k = 0; k <= 40; k++) {
        const pp = samplePitLane(k / 40);
        const [px, py] = toScreen(pp.x, pp.y, w, h);
        const d = (px - gx) * (px - gx) + (py - gy) * (py - gy);
        if (d < nearD) { nearD = d; near = [px, py]; }
      }
      const pitSide = near && ((near[0] - gx) * gs.nx + (near[1] - gy) * gs.ny) > 0 ? 1 : -1;
      const cx = gx - gs.nx * pitSide * 24 * rs;
      const cy = gy - gs.ny * pitSide * 24 * rs;
      sctx.save();
      sctx.translate(cx, cy);
      sctx.rotate(gs.angle);
      sctx.fillStyle = "#3a4150";
      sctx.fillRect(-30 * rs, -5 * rs, 60 * rs, 10 * rs);
      const palette = ["#6b7fa0", "#a55b5b", "#c9a64a", "#5b8f6b", "#7d6aa8"];
      for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 14; i++) {
          sctx.fillStyle = palette[(i + row * 2) % palette.length];
          sctx.beginPath();
          sctx.arc((-27 + i * 4.4) * rs, (-3.4 + row * 2.8) * rs, 1.1 * rs, 0, Math.PI * 2);
          sctx.fill();
        }
      }
      sctx.restore();
    }

    // 11. Corner labels inside dark translucent pills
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

  // Draws every oil puddle (state.oilSpots, set before each frame) on top of the static layer
  function drawOilSpots(w, h, rs) {
    if (!state || !state.oilSpots || !state.oilSpots.length) return;
    const sprite = getOilSprite();
    for (const o of state.oilSpots) {
      const pt = sampleTrack(o.u);
      const [bx, by] = toScreen(pt.x, pt.y, w, h);
      ctx.save();
      ctx.translate(bx + pt.nx * o.l * rs, by + pt.ny * o.l * rs);
      ctx.rotate(pt.angle);
      ctx.drawImage(sprite, -7.5 * rs, -4.5 * rs, 15 * rs, 9 * rs);
      ctx.restore();
    }
  }

  // CAOS effects on the 2D track. Screen positions of the cars on track, shared by both layers
  function chaosScreenPos(state, w, h, rs) {
    const screen = new Map();
    for (const c of state.cars) {
      if (c.retired || c.dnf || c.pitState !== "TRACK") continue;
      const pt = sampleTrack(c.progress);
      const [bx, by] = toScreen(pt.x, pt.y, w, h);
      screen.set(c.id, { x: bx + pt.nx * c.lateral * rs, y: by + pt.ny * c.lateral * rs, ang: pt.angle, car: c });
    }
    return screen;
  }

  // Under the cars: cloud band with rain, smoke screen, armor ring, magnet line to the car ahead
  function drawChaosFx(state, w, h, rs) {
    const chaos = state && state.chaos;
    if (!chaos || !state.cars) return;
    if (!chaos.cloud && !state.cars.some((c) => c.smokeLeft > 0 || c.armorLeft > 0 || c.magLeft > 0)) return;
    const now = performance.now();
    const screen = chaosScreenPos(state, w, h, rs);
    ctx.save();
    const cloud = chaos.cloud;
    if (cloud) {
      const sec = Math.max(0, Math.min(2, cloud.sec | 0));
      const u0 = sec / 3, u1 = (sec + 1) / 3;
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(120, 175, 245, 0.38)";
      ctx.lineWidth = 16 * rs;
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const pt = sampleTrack(u0 + (u1 - u0) * (i / 40));
        const [x, y] = toScreen(pt.x, pt.y, w, h);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = "rgba(190, 220, 255, 0.7)";
      ctx.lineWidth = 1 * rs;
      for (let k = 0; k < 18; k++) {
        const t = (now * 0.0007 + k / 18) % 1;
        const pt = sampleTrack(u0 + (u1 - u0) * ((k * 0.618) % 1));
        const [bx, by] = toScreen(pt.x, pt.y, w, h);
        const lat = (((k * 0.382) % 1) * 2 - 1) * 5;
        const x = bx + pt.nx * lat * rs;
        const y = by + pt.ny * lat * rs - (1 - t) * 12 * rs;
        ctx.globalAlpha = t;
        ctx.beginPath();
        ctx.moveTo(x, y - 3 * rs);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    for (const s of screen.values()) {
      const c = s.car;
      if (c.smokeLeft > 0) {
        const ca = Math.cos(s.ang), sa = Math.sin(s.ang);
        for (let i = 0; i < 5; i++) {
          const t = (now * 0.0011 + i / 5) % 1;
          const d = (8 + t * 16) * rs;
          const wob = Math.sin(i * 2.3 + now * 0.003) * 2.5 * rs;
          const x = s.x - ca * d - sa * wob;
          const y = s.y - sa * d + ca * wob;
          ctx.fillStyle = `rgba(215, 220, 228, ${(0.42 * (1 - t)).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, (2.5 + t * 4.5) * rs, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (c.armorLeft > 0) {
        ctx.strokeStyle = "rgba(74, 163, 255, 0.85)";
        ctx.lineWidth = 1.2 * rs;
        ctx.beginPath();
        ctx.ellipse(s.x, s.y, 13 * rs, 7.5 * rs, s.ang, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (c.magLeft > 0) {
        let ahead = null;
        let best = Infinity;
        for (const o of screen.values()) {
          const gap = o.car.progress - c.progress;
          if (o.car !== c && gap > 0 && gap < best) {
            best = gap;
            ahead = o;
          }
        }
        if (ahead) {
          ctx.setLineDash([4 * rs, 3 * rs]);
          ctx.strokeStyle = "rgba(170, 110, 255, 0.85)";
          ctx.lineWidth = 1 * rs;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(ahead.x, ahead.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
    ctx.restore();
  }

  // Over the cars: red aim reticle on each car that is targeted
  function drawAimReticles(state, w, h, rs) {
    const chaos = state && state.chaos;
    if (!chaos || !Array.isArray(chaos.aims) || !chaos.aims.length) return;
    const screen = chaosScreenPos(state, w, h, rs);
    ctx.save();
    ctx.strokeStyle = "rgba(255, 50, 50, 0.95)";
    ctx.lineWidth = 1.6 * rs;
    for (const a of chaos.aims) {
      const s = a && screen.get(a.to);
      if (!s) continue;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 9 * rs, 0, Math.PI * 2);
      ctx.moveTo(s.x, s.y - 5 * rs);
      ctx.lineTo(s.x, s.y - 13 * rs);
      ctx.moveTo(s.x, s.y + 5 * rs);
      ctx.lineTo(s.x, s.y + 13 * rs);
      ctx.moveTo(s.x - 5 * rs, s.y);
      ctx.lineTo(s.x - 13 * rs, s.y);
      ctx.moveTo(s.x + 5 * rs, s.y);
      ctx.lineTo(s.x + 13 * rs, s.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawF1Car(sx, sy, angle, color, isPlayer, drsActive, isDnf, isWet, secondaryColor, fx, rs) {
    const now = performance.now();
    // Slipping cars wobble in yaw
    const yaw = fx === 3 && !isDnf ? Math.sin(now * 0.009) * 0.25 : 0;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle + yaw);
    const s = (isPlayer ? 1.18 : 0.96) * rs;
    ctx.scale(s, s);

    // Rain spray wake behind car (pre-rendered)
    if (isWet && !isDnf) ctx.drawImage(getSpraySprite(), -22, -6, 16, 12);

    // Limping / slipping: three light-grey puffs drifting behind
    if ((fx === 2 || fx === 3) && !isDnf) {
      for (let i = 0; i < 3; i++) {
        const t = (now * 0.0012 + i / 3) % 1;
        ctx.fillStyle = `rgba(205, 210, 220, ${(0.34 * (1 - t)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(-10 - t * 16, Math.sin(i * 2.1 + now * 0.004) * 1.2, 1.8 + t * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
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

    // Tapered F1 chassis + sidepods, with a thin dark outline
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
    ctx.strokeStyle = "rgba(5, 7, 12, 0.9)";
    ctx.lineWidth = 0.9;
    ctx.stroke();
    if (isPlayer) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Cockpit and helmet dot in the secondary livery colour
    ctx.fillStyle = "#0b0e15";
    ctx.beginPath();
    ctx.ellipse(-0.6, 0, 2.2, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isDnf ? "#4b5563" : (secondaryColor || "#e5e7eb");
    ctx.beginPath();
    ctx.arc(-0.6, 0, 0.95, 0, Math.PI * 2);
    ctx.fill();

    // Rear wing (translucent green glow when DRS open; secondary livery color when closed)
    ctx.fillStyle = drsActive ? "#00e5a0" : (isDnf ? "#ff5b57" : (secondaryColor || "#111622"));
    ctx.fillRect(-8.6, -3.8, 1.8, 7.6);
    if (drsActive) {
      ctx.fillStyle = "rgba(0, 229, 160, 0.35)";
      ctx.fillRect(-10.2, -5.2, 3.6, 10.4);
    }

    ctx.restore();
  }

  // Oil spots for the 2D/3D views: host and solo read state.oil, guest reads the snapshot copy
  function oilSpotsNow() {
    if (!state) return [];
    if (mpSession.role === "guest") return (state.oilP || []).map(([u, l]) => ({ u, l }));
    return state.oil.map((o) => ({ u: ((o.prog % 1) + 1) % 1, l: o.lat || 0 }));
  }

  function renderTrack() {
    if (state) state.oilSpots = oilSpotsNow();
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    const isWet = !!(state && state.weather >= 0.25);
    const mobQ = window.FMMobile && FMMobile.on ? (FMMobile.view2d.q || 1) : 1;
    const cacheKey = `${currentCircuit.id}_${isWet ? 1 : 0}_${Math.round(w)}_${Math.round(h)}_${mobQ}`;
    if (cacheKey !== staticCacheKey) {
      staticCacheKey = cacheKey;
      rebuildStaticTrack(w, h, isWet);
    }

    const rs = getViewFit(w, h).rs;
    ctx.clearRect(0, 0, w, h);
    // Mobile pinch zoom: map, cars and oil zoom; the perimeter pulse and rain stay on screen
    const vz = window.FMMobile && FMMobile.on ? FMMobile.view2d : null;
    const zoomed = !!vz && vz.z > 1;
    let zoomOpen = false;
    const zoomIn = () => {
      if (!zoomed || zoomOpen) return;
      ctx.save();
      ctx.translate(vz.x, vz.y);
      ctx.scale(vz.z, vz.z);
      zoomOpen = true;
    };
    const zoomOut = () => {
      if (!zoomOpen) return;
      ctx.restore();
      zoomOpen = false;
    };
    zoomIn();
    ctx.drawImage(staticTrackCanvas, 0, 0, w, h);
    drawOilSpots(w, h, rs);
    drawChaosFx(state, w, h, rs);
    zoomOut();

    // Safety Car / VSC / Red Flag subtle perimeter pulse
    if (state && (state.safetyCar || state.vsc || state.redFlag)) {
      const pulse = 0.22 + 0.18 * Math.sin(performance.now() * 0.006);
      ctx.strokeStyle = state.redFlag ? `rgba(255,59,48,${pulse + 0.25})` : `rgba(255,209,102,${pulse + 0.15})`;
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
    }

    zoomIn();
    if (state) {
      const sorted = getSortedCars();

      // Draw physical Safety Car ahead of P1 when Full SC is active
      if (state.safetyCar && sorted[0] && !sorted[0].dnf) {
        const scPt = sampleTrack(sorted[0].progress + 0.013);
        const [scx, scy] = toScreen(scPt.x, scPt.y, w, h);
        ctx.save();
        ctx.translate(scx, scy);
        ctx.rotate(scPt.angle);
        ctx.scale(rs, rs);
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
        if (c.retired) return;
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
          sx = bx + pt.nx * c.lateral * rs;
          sy = by + pt.ny * c.lateral * rs;
          ang = pt.angle;
        }

        drawF1Car(sx, sy, ang, c.color, c.isPlayer, c.drsActive, c.dnf, isWet, c.secondaryColor, fxOf(c), rs);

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
      drawAimReticles(state, w, h, rs);

      // 2.5D expanding T-34 explosion fireballs
      if (state.explosions2D && state.explosions2D.length) {
        const nowMs = performance.now();
        state.explosions2D = state.explosions2D.filter((ex) => nowMs - ex.bornAt < ex.durationMs);
        state.explosions2D.forEach((ex) => {
          const t = Math.min(1, (nowMs - ex.bornAt) / ex.durationMs);
          const pt = sampleTrack(ex.progress);
          const [bx, by] = toScreen(pt.x, pt.y, w, h);
          const exX = bx + pt.nx * ex.lateral * rs;
          const exY = by + pt.ny * ex.lateral * rs;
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

      // 2-layer parallax rain overlay (screen space)
      zoomOut();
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
    zoomOut();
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
          <div class="mte-desc">${eng.desc.replace(/\s*\([^)]*\)/g, "")}</div>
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
        <span>💰 Caja inicial: <strong style="color:#00e5a0">$${netBudget.toFixed(1)}M</strong></span>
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
        ? "Mi escudería"
        : "Mi escudería";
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
        const team = getLocalTeam();
        if (team) document.documentElement.style.setProperty("--team-accent", team.color);
        refreshMenu();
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
        refreshMenu();
      }
      if (myTeamModal) myTeamModal.classList.add("hidden");
    };
  }

  // ===== 2-PLAYER ONLINE (lobby controller: lobby-core.js state machine, lobby-ui.js DOM, net2p.js transport) =====
  const btnMpTop = document.getElementById("btn-mp-top");
  const hudMpStatus = document.getElementById("hud-mp-status");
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
      reverseTop8: ruleOn("reverseTop8"),
      qPick: state.qPick ? Math.ceil(state.qPick.left) : 0,
      extras: curExtras(),
      circuitId: currentCircuit.id,
      gameMode,
      mpMode: mpSession.mpMode,
      hostTeamId: selectedTeamId,
      guestTeamId: mpSession.guestTeamId,
      t34Enabled: cannonMode() !== "off",
      guestT34Ammo: ammoOf("guest"),
      myTeamConfig: myTeamConfig && myTeamConfig.enabled ? myTeamConfig : null,
      guestMyTeamConfig: guestMyTeamConfig && guestMyTeamConfig.enabled ? guestMyTeamConfig : null,
      // In rivals each player reads the same weather with its own radar
      weatherPlan: guestForecast && mpSession.mpMode !== "coop" ? guestForecast : state.weatherPlan,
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
        wearMult: c.wearMult,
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
        gpen: c.gpen || 0,
        pu: c.isRemoteHuman && c.pu ? { h: c.pu.h.map((x) => Math.round(x)), mode: c.pu.mode } : null,
        retired: !!c.retired,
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
        qRisk: c.qRisk || "normal",
        _qErr: !!c._qErr,
      })),
    });
  }

  function sendStateSnap() {
    if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
    const gTeam = mpSession.mpMode === "coop" ? selectedTeamId : mpSession.guestTeamId;
    FMNet2P.send({
      type: "STATE_SNAP",
      n: ++snapSeq,
      ep: state.syncEpoch || 1,
      raceTime: +(state.raceTime || 0).toFixed(2),
      phase: state.phase,
      lightsStep: state.lightsStep || 0,
      paused: !!(state.paused || speedMult === 0),
      speedMult: simSpeed(),
      weather: +(state.weather || 0).toFixed(3),
      trackRubber: Math.round(state.trackRubber || 0),
      safetyCar: !!state.safetyCar,
      vsc: !!state.vsc,
      scTimer: +(state.scTimer || 0).toFixed(1),
      redFlag: !!state.redFlag,
      fastestLap: serializeFastestLap(state.fastestLap),
      guestT34Ammo: ammoOf("guest"),
      gdec: FMRace.sanitizeDecision(state.dec.guest),
      pu: state.cars.filter((c) => c.isRemoteHuman && c.pu).map((c) => [c.id, c.pu.mode, c.retireQ ? 1 : 0, ...c.pu.h.map((x) => Math.round(x))]),
      rq: state.cars.filter((c) => c.isRemoteHuman && c.retireQ).map((c) => c.id),
      ch: chaosOn() ? {
        b: Math.floor(chaosBar(gTeam)),
        u: state.chaos.uses[gTeam] || 0,
        f: chaosFriend(gTeam) ? 1 : 0,
        a: state.chaos.aims.map((a) => [a.from, a.to, +a.left.toFixed(2)]),
        c: state.chaos.cloud ? [state.chaos.cloud.sec, +Math.max(0, state.chaos.cloud.until - state.raceTime).toFixed(2)] : null,
        t: state.cars.filter((c) => c.isRemoteHuman).map((c) => [c.id, +(c.smokeLeft || 0).toFixed(2), +(c.armorLeft || 0).toFixed(2), +(c.magLeft || 0).toFixed(2), +(c.sabLeft || 0).toFixed(2)]),
      } : null,
      oilN: Math.min(14, state.oil.length),
      oilP: state.oil.slice(0, 14).map((o) => [+(((o.prog % 1) + 1) % 1).toFixed(4), Math.round((o.lat || 0) * 10) / 10]),
      tail: !!state.tail,
      hadRain: !!state.hadRain,
      used: state.cars.filter((c) => c.isPlayer || c.isRemoteHuman).map((c) => [c.id, [...c.usedCompounds]]),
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
        Math.round(c.tireHeat ?? HEAT_START),
        +(c.defendLeft || 0).toFixed(2),
        +(c.defendCd || 0).toFixed(2),
        carFx(c),
        Math.round(c.fiaTimePenalty || 0),
        c.ersFlow || 0,
        chaosBits(c),
      ]),
    });
  }

  function sendRaceFinishSync(finalSorted) {
    if (mpSession.role !== "host" || !window.FMNet2P || !FMNet2P.getState().connected || !state) return;
    FMNet2P.send({
      type: "RACE_FINISH_SYNC",
      n: snapSeq,
      ptsMult: pointsMult(),
      ep: state.syncEpoch || 1,
      fastestLap: serializeFastestLap(state.fastestLap),
      results: finalSorted.map((c) => ({
        id: c.id,
        dnf: !!c.dnf,
        dsq: !!c.dsq,
        dnfReason: c.dnfReason || "",
        retired: !!c.retired,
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

    const guestOnly = ["CAREER_SYNC", "RACE_START_SYNC", "REDFLAG_RESUME_SYNC", "RADIO_SYNC", "EXPLOSION_SYNC", "RACE_FINISH_SYNC"];
    if (guestOnly.indexOf(msg.type) !== -1 && mpSession.role !== "guest") return;

    if (msg.type === "NEED_FULL_SYNC" && mpSession.role === "host") {
      syncActiveSessionToGuestIfRunning();
      sendCareerSync();
    } else if (msg.type === "FAC_CMD") {
      if (mpSession.role === "host") onFacCmd(msg);
    } else if (msg.type === "CAREER_SYNC") {
      onCareerSync(msg);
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
      mpSession.mpMode = msg.mpMode === "coop" ? "coop" : "rivals";
      selectedTeamId = msg.hostTeamId || selectedTeamId;
      mpSession.guestTeamId = msg.guestTeamId || mpSession.guestTeamId;
      mpSession.extrasNet = msg.extras;
      closeFactoryModal();
      fiaVoteModal.classList.add("hidden");
      mpSession.guestT34Ammo = msg.guestT34Ammo ?? 0;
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
          ...newCarFields(),
          pu: ci.pu || null,
          gpen: ci.gpen || 0,
          retired: !!ci.retired,
          wearMult: Math.min(2, Math.max(0.3, Number(ci.wearMult) || 1)),
        };
      });

      elGpTitle.textContent = `${cir.flag} ${cir.gpName} — ${cir.name.toUpperCase()}`;
      elGpSub.textContent = `2J Online · Distancia 25% (${cir.totalLaps}v) · ${cars.length} Monoplazas · ${cir.lengthKm}`;
      elTeamTitle.textContent = `${localTeam ? localTeam.name.toUpperCase() : "MURO"} · MURO`;
      elRadio.innerHTML = "";
      elFL.classList.add("hidden");

      const wp = msg.weatherPlan || FMPlanner.buildWeatherCurve(cir, localTeam);
      const targetPhase = msg.phase || "LIGHTS";
      const guestPick = targetPhase === "QUALY" && msg.qPick > 0 ? { left: msg.qPick, host: false, sent: false } : null;
      state = {
        syncEpoch: msg.syncEpoch || 1,
        _reverseTop8: !!msg.reverseTop8,
        _snapN: msg.n || 0,
        qPick: guestPick,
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
        ...newStateFields(),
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
      state._snapAt = performance.now();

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
      state.dec = { host: null, guest: msg.gdec || null };
      state.oilN = msg.oilN || 0;
      state.oilP = msg.oilP || [];
      state.tail = !!msg.tail;
      state.hadRain = !!msg.hadRain;
      // Chaos bar mirror: own team's bar and uses, aims and cloud; the *Left timers come from the bits and exact values
      const scN = FMCaos.sanitizeNet(msg.ch);
      const myCarN = state.cars.find((x) => x.isPlayer);
      const myTeamN = myCarN ? myCarN.teamId : null;
      if (scN && myTeamN) {
        state.chaos = {
          ...FMCaos.fresh(0),
          bar: { [myTeamN]: scN.b },
          uses: { [myTeamN]: scN.u },
          friend: !!scN.f,
          aims: scN.a.map(([from, to, left]) => ({ from, to, left, grace: 0 })),
          cloud: scN.c ? { sec: Math.min(2, Math.max(0, Math.round(scN.c[0]))), until: state.raceTime + scN.c[1] } : null,
        };
      } else {
        state.chaos = { ...FMCaos.fresh(0), friend: false };
      }
      // Power unit: own cars keep the optimistic values for a moment after a command
      (msg.pu || []).forEach(([id, mode, , ...h]) => {
        const car = state.cars.find((c) => c.id === id);
        if (!car) return;
        const hh = h.slice(0, 6);
        if (car.pu && car._optimisticUntil && performance.now() < car._optimisticUntil) car.pu.h = hh;
        else car.pu = { h: hh, s: hh.slice(), mode: ["save", "std", "max"].includes(mode) ? mode : "std" };
      });
      const rq = msg.rq || [];
      state.cars.forEach((car) => {
        if (car.isPlayer && !(car._optimisticUntil && performance.now() < car._optimisticUntil)) car.retireQ = rq.includes(car.id);
      });
      (msg.used || []).forEach(([id, tires]) => {
        const car = state.cars.find((c) => c.id === id);
        if (car) car.usedCompounds = new Set(tires);
      });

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
          pitQueued, holdPosition, lettingPassTimer, lastLapSpeed, tireHeat,
          defendLeft, defendCd, fxCode, fiaPen, ersFlow,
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
        c.tireHeat = tireHeat;
        c.ers = ers;
        c.pitState = pitState;
        c.pitTimer = pitTimer;
        c.pitCount = pitCount;
        c.drsActive = !!drsActive;
        c.dnf = !!dnf;
        c.dnfReason = dnfReason || "";
        c.lettingPassTimer = lettingPassTimer || 0;
        c._netSpeed = lastLapSpeed || 0;
        c.defendLeft = defendLeft || 0;
        c.defendCd = defendCd || 0;
        c.fx = fxCode | 0;
        c.fiaTimePenalty = fiaPen || 0;
        c.ersFlow = ersFlow || 0;
        const cb = tuple[26] | 0;
        c.smokeLeft = cb & 1 ? 0.01 : 0;
        c.armorLeft = cb & 2 ? 0.01 : 0;
        c.magLeft = cb & 4 ? 0.01 : 0;
        c.sabLeft = cb & 8 ? 0.01 : 0;
        c.pirCd = cb & 16 ? 0.01 : 0;
        c.oilLive = !!(cb & 32);

        if (!c.isPlayer || !c._optimisticUntil || nowMs > c._optimisticUntil) {
          c.paceMode = paceMode;
          c.ersMode = ersMode;
          c.nextTire = nextTire;
          c.pitQueued = !!pitQueued;
          c.holdPosition = !!holdPosition;
        }
      });
      (scN ? scN.t : []).forEach(([id, sm, ar, mg, sb]) => {
        const car = state.cars.find((x) => x.id === id);
        if (!car) return;
        car.smokeLeft = sm;
        car.armorLeft = ar;
        car.magLeft = mg;
        car.sabLeft = sb;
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
      const known = ["pace", "ers", "nextTire", "box", "hold", "order", "t34", "rfTire", "defend", "oil", "dec", "engine", "retire", "qrisk", "qgo", "trick"].includes(msg.cmd);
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
        c.retired = res.retired === true;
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
    FMMenus.closeRules();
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

  // Room format as the lobby protocol sends it
  function lobbyCfg() {
    if (gameMode !== "career") return FMRules.sanitizeConfig({ preset: "casual", mgmt: false, extras: quickExtras, len: newCfg.len });
    return champ
      ? FMRules.sanitizeConfig({ preset: champ.preset, mgmt: champ.mgmt, shady: champ.shady, extras: champ.extras, len: champ.seasonLen })
      : newCfg;
  }

  // Host, on entering strategy: career ready for these two teams, and one radar per player
  // (same real weather; in co-op both read the better one)
  function lobbyMakeForecast() {
    const s = lobby.core ? lobby.core.snap() : null;
    if (s) mpSession.guestTeamId = s.guest.teamId || null;
    const coop = mpSession.mpMode === "coop";
    if (gameMode === "career") {
      if (mpSession.role === "host" && !careerSlot) {
        careerSlot = CAREER_SLOTS.find(slotIsEmpty) || CAREER_SLOTS[0];
      }
      const meta = JSON.stringify([selectedTeamId, coop ? "coop" : mpSession.guestTeamId, newCfg, myTeamConfig, guestMyTeamConfig]);
      if (!champ || (careerMeta !== null && careerMeta !== meta)) {
        createCareer(newCfg); // not started yet: other teams or format mean another career
        careerMeta = meta;
        saveCareer();
      } else {
        syncAccounts();
      }
      syncTeamsFromMode();
    }
    const cal = getActiveCalendarCircuits();
    const circuit = champ ? cal[champ.roundIdx] || CIRCUITS[0] : cal[selectedCircuitIdx] || CIRCUITS[0];
    setCircuit(circuit);
    let mine = radarTeam(selectedTeamId, 0);
    if (coop) {
      const mate = radarTeam(selectedTeamId, 1);
      if (mate.strategyIQ > mine.strategyIQ) mine = mate;
    }
    pendingForecast = radarFor(circuit, mine, true);
    const rival = !coop && mpSession.guestTeamId && mpSession.guestTeamId !== selectedTeamId;
    guestForecast = rival ? radarFor(circuit, radarTeam(mpSession.guestTeamId), false) : null;
    sendCareerSync();
    return { ...pendingForecast, guestView: guestForecast };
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
        data.core = lobby.core.serialize();
        data.stage = snap ? snap.stage : "room";
        data.gameMode = gameMode;
        data.cfg = newCfg;
        data.extras = quickExtras;
        data.slot = champ ? careerSlot : null; // the career itself lives in its save slot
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
    if (why === "version") {
      lobbyToast("Tu amigo tiene otra versión del juego. Recarguen la página los dos.", "warn");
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
    } else if (mpSession.role === "guest") {
      const before = JSON.stringify([remoteHostMyTeamConfig, guestMyTeamConfig]);
      gameMode = snap.gameMode || gameMode;
      mpSession.mpMode = snap.mpMode;
      if (snap.cfg) {
        newCfg = snap.cfg;
        if (!raceInProgress()) mpSession.extrasNet = snap.cfg.extras;
      }
      if (gameMode === "single") netCareer = null;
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
    renderCareerViews();
  }

  // Host: race started from the lobby countdown
  function startLobbyRace() {
    if (!lobby.core || mpSession.role !== "host" || !lobbyConnected()) return;
    const full = lobby.core.full();
    const snap = lobby.core.snap();
    driverPlans = JSON.parse(JSON.stringify(full.host.plans || [null, null]));
    guestPlansNet = JSON.parse(JSON.stringify((snap && snap.guest.plans) || [null, null]));
    lobbyClose();
    careerMeta = null; // from here on the career is running
    launchRace();
    lobby.core.raceStarted(state.syncEpoch);
  }

  function raceInProgress() {
    return !!(state && ["RACING", "LIGHTS", "QUALY", "RED_FLAG"].includes(state.phase));
  }

  // ===== RACE CHECKPOINT (stored in the career save, so a reload resumes the GP) =====
  const CKPT_STATE_NUM = ["debris", "raceTime", "weather", "trackRubber", "scTimer", "scTotalDuration", "lastNeutralEndTime", "lastLoggedLap", "tailT"];
  const CKPT_STATE_BOOL = ["hadRain", "safetyCar", "vsc", "scUnlapped", "scUsed", "vscUsed", "redFlag", "redFlagUsed", "tail"];
  const CKPT_NUM = ["boldness", "gridPos", "qualiScore", "progress", "lap", "lapStartTime", "lastLapTime", "bestLapTime", "tireLife", "tireHeat", "ers", "pitTimer", "pitStopDuration", "pitCount", "lateral", "targetLateral", "finishTime", "lettingPassTimer", "orderCooldown", "complainCooldown", "aiPitLap", "lastAiDecisionLap", "fiaTimePenalty", "aiT34Ammo", "morale", "pitEnterTime", "pitEnterPos", "pitEnterGap", "_lastLapSpeed", "_qualyTime", "_qS1", "_qS2", "_qS3", "_qRevealTick", "_qU1", "_qU2", "defendLeft", "defendCd", "slipLeft", "easeLeft", "limpLeft", "stuckT", "smokeLeft", "armorLeft", "magLeft", "sabLeft", "pirCd", "defPress"];
  const CKPT_BOOL = ["pitQueued", "wasPitOutLap", "doubleStacked", "pitBotched", "finished", "dnf", "dsq", "punctured", "warnedTire", "holdPosition", "evEng", "evLim", "retireQ", "retired", "_qErr", "sabKnow", "pirated", "_pitGood"];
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
      o.qRisk = c.qRisk || "normal";
      o.pitState = c.pitState;
      o.dnfReason = c.dnfReason || "";
      o.used = Array.from(c.usedCompounds || []);
      ["_qCls1", "_qCls2", "_qCls3"].forEach((k) => { if (c[k]) o[k] = c[k]; });
      if (c.isPlayer && c.plan) o.plan = c.plan;
      o.asked = (c.asked || []).slice(-40);
      if (c.pu) o.pu = { h: [...c.pu.h], s: [...c.pu.s], mode: c.pu.mode };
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
      ammo: { ...state.ammo },
      dec: { host: state.dec.host ? FMRace.sanitizeDecision(state.dec.host) : null },
      decSeq: state.decSeq,
      decGap: { ...state.decGap },
      chaos: JSON.parse(JSON.stringify(state.chaos)),
      oil: state.oil.map((o) => ({ ...o, hit: [...o.hit] })),
      cars,
    };
  }

  function saveRaceCheckpoint() {
    if (champ && raceInProgress() && mpSession.role !== "guest") saveCareer();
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
    syncAccounts();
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
    ["host", "guest"].forEach((side) => {
      const n = ckpt.ammo && ckpt.ammo[side];
      if (Number.isInteger(n) && n >= 0 && n <= 2) state.ammo[side] = n;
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
      if (c.pu && o.pu) { const p = FMRace.sanitizePuLive(o.pu); if (p) c.pu = p; }
      if (isTireKey(o.tire)) c.tire = o.tire;
      if (isTireKey(o.nextTire)) c.nextTire = o.nextTire;
      if (Array.isArray(o.used)) c.usedCompounds = new Set(o.used.filter(isTireKey));
      if (CKPT_PACE.includes(o.paceMode)) c.paceMode = o.paceMode;
      if (CKPT_ERS.includes(o.ersMode)) c.ersMode = o.ersMode;
      if (["safe", "normal", "limit"].includes(o.qRisk)) c.qRisk = o.qRisk;
      if (CKPT_PIT.includes(o.pitState)) c.pitState = o.pitState;
      if (typeof o.dnfReason === "string" && core) c.dnfReason = core.cleanText(o.dnfReason, 60);
      ["_qCls1", "_qCls2", "_qCls3"].forEach((k) => { if (CKPT_QCLS.includes(o[k])) c[k] = o[k]; });
      if (c.isPlayer && o.plan && core) c.plan = core.sanitizePlans([o.plan, null], cir.totalLaps, !!(state.weatherPlan && state.weatherPlan.startsWet))[0];
      if (Array.isArray(o.asked)) c.asked = o.asked.filter((k) => typeof k === "string" && /^[A-Za-z0-9:_]{1,24}$/.test(k)).slice(0, 40);
    });
    const dh = ckpt.dec && ckpt.dec.host ? FMRace.sanitizeDecision(ckpt.dec.host) : null;
    if (dh && state.cars.some((c) => c.id === dh.carId && c.isPlayer)) state.dec.host = dh;
    if (Number.isInteger(ckpt.decSeq) && ckpt.decSeq >= 0) state.decSeq = ckpt.decSeq;
    ["host", "guest"].forEach((side) => {
      const v = ckpt.decGap && ckpt.decGap[side];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) state.decGap[side] = Math.min(60, v);
    });
    const chaosS = FMCaos.sanitize(ckpt.chaos, [...new Set(state.cars.map((c) => c.teamId))], state.cars.map((c) => c.id));
    if (chaosS) state.chaos = chaosS;
    state.oil = FMRace.sanitizeOil(ckpt.oil);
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
    lobby.prev = { gameMode, selectedTeamId, newCfg };
    netCareer = null;
    careerSeqSeen = 0;
    pendingActs.clear();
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
      const calIdx = getActiveCalendarCircuits().indexOf(currentCircuit);
      if (gameMode === "single" && calIdx >= 0) selectedCircuitIdx = calIdx;
      lobby.core.setMpMode(mpSession.mpMode);
      lobby.core.setFormat({
        gameMode,
        cfg: lobbyCfg(),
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
    lobby.prev = { gameMode, selectedTeamId, newCfg };
    netCareer = null;
    careerSeqSeen = 0;
    pendingActs.clear();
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
    netCareer = null;
    netCanBuy = false;
    netSeasonEnd = false;
    careerMeta = null;
    guestForecast = null;
    mpSession.extrasNet = null;
    pendingActs.clear();
    facAcks.clear();
    if (lobby.prev) {
      gameMode = lobby.prev.gameMode;
      selectedTeamId = lobby.prev.selectedTeamId;
      newCfg = lobby.prev.newCfg;
    }
    abandonRace();
    lobby.prev = null;
    lobby.target = null;
    lobby.lines = [];
    lobby.dismissedEp = null;
    lobby.resultsEp = null;
    guestFollowSince = 0;
    guestResultsSince = 0;
    rebuildActiveTeamsGrid();
    openSetup(false);
    lobbyClose();
    updateMpHud();
  }

  // Format of the room, host only; a career that has not started is dropped and created again
  function lobbyApplyFormat(patch) {
    if (mpSession.role !== "host" || !lobby.core || !patch) return;
    const snap = lobby.core.snap();
    if (!snap) return;
    if (snap.teamsLocked) {
      if (patch.act === "extra" && patch.d.id === "easy" && champ && lobby.core.setEasy(patch.d.val === "1")) {
        champ.extras.easy = patch.d.val === "1";
        saveCareer();
      }
      return;
    }
    if (!["room", "circuit"].includes(snap.stage)) return;
    if (patch.gameMode === "single" || patch.gameMode === "career") gameMode = patch.gameMode;
    if (patch.act) {
      if (gameMode === "career") newCfg = patchConfig(newCfg, patch.act, patch.d);
      else if (patch.act === "extra") quickExtras = patchExtras(quickExtras, patch.d);
    }
    champ = null;
    careerMeta = null;
    cachedCircuitWeather = { circuitId: null, actual: null };
    syncTeamsFromMode();
    const cal = getActiveCalendarCircuits();
    setCircuit((gameMode === "career" ? cal[0] : cal[selectedCircuitIdx]) || CIRCUITS[0]);
    lobby.core.setFormat({ gameMode, cfg: lobbyCfg(), circuitId: currentCircuit.id });
  }

  // Menu actions inside the lobby; true when handled here (the rest is shared with the solo menus)
  function onLobbyMenuAct(act, d) {
    if (["preset", "layer", "len", "extra"].includes(act)) lobbyApplyFormat({ act, d });
    else if (act === "team") lobbyActions.pickTeam(d.id);
    else if (act === "myteam") lobbyActions.openMyTeam();
    else if (act === "continue") continueSlot(Number(d.slot));
    else return false;
    return true;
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
      if (mpSession.role === "host" && gameMode === "career" && !champ && !careerSlot) {
        careerSlot = pickSlotForNew();
        if (!careerSlot) return;
      }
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
        } else if (lobby.core.snap().guest.teamId === id) {
          lobbyToast("Esa escudería ya la tomó tu rival", "warn");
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
    saves: () => savesModel(),
    openFactory: () => openFactoryModal(),
    rulesModel: () => rulesModel(),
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

    const slot = CAREER_SLOTS.includes(data.slot) ? data.slot : null;
    const saved = data.gameMode === "career" && slot ? loadCareerSlot(slot) : null;
    if (saved && validSavedRace(saved, saved.career, saved.career.calendarIds)) {
      try { sessionStorage.removeItem(LOBBY_SESSION_KEY); } catch (_) {}
      window.alert("La carrera quedó guardada. Termínala en solitario y vuelve a crear la sala.");
      return;
    }

    if (["single", "career"].includes(data.gameMode)) gameMode = data.gameMode;
    newCfg = FMRules.sanitizeConfig(data.cfg);
    quickExtras = FMRules.sanitizeExtras(data.extras);
    if (typeof data.selectedTeamId === "string" && /^[A-Za-z0-9_\-]{1,40}$/.test(data.selectedTeamId)) {
      selectedTeamId = data.selectedTeamId;
    }
    const cir = CIRCUITS.find((c) => c.id === data.circuitId);
    if (cir) {
      setCircuit(cir);
      selectedCircuitIdx = gameMode === "single" ? Math.max(0, CIRCUITS.indexOf(cir)) : 0;
    }
    rebuildActiveTeamsGrid();
    pendingForecast = FMLobbyCore.sanitizeWeatherPlan(data.pendingForecast);
    createRoom(data.code, data);

    const stage = data.stage;
    if (lobby.core && saved) {
      continueSlot(slot);
      if (champ && champ.seasonOver) return; // the end of season is shown instead of the lobby
    } else if (lobby.core && ["strategy", "grid", "race", "results"].includes(stage)) {
      lobby.core.returnTo("strategy", { round: null, teamsLocked: false, circuitId: currentCircuit.id, gameMode, cfg: lobbyCfg(), hostTeamId: selectedTeamId });
    }
    lobbyOpen();
  }

  if (btnMpTop) btnMpTop.onclick = () => lobbyOpen();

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
    // One-shot cues for the player's car: wheel gun on entering the pit box, skid when slipping
    if (window.FMAudio && state && state.phase === "RACING") {
      for (const c of state.cars) {
        if (!c.isPlayer) continue;
        if (c.pitState === "PIT_BOX" && c._sndPit !== "PIT_BOX" && typeof FMAudio.playWheelGun === "function") FMAudio.playWheelGun();
        c._sndPit = c.pitState;
        const fxNow = fxOf(c);
        if (fxNow === 3 && c._sndFx !== 3 && typeof FMAudio.playSkid === "function") FMAudio.playSkid();
        c._sndFx = fxNow;
      }
    }
    // CAOS one-shots: rising edge of smoke, armor and magnet on any car (max one sound per type per frame)
    if (window.FMAudio && state && state.phase === "RACING" && state.cars) {
      let sndSmk = false;
      let sndArm = false;
      let sndMag = false;
      for (const c of state.cars) {
        const smk = c.smokeLeft > 0;
        const arm = c.armorLeft > 0;
        const mag = c.magLeft > 0;
        if (smk && !c._sndSmk && !sndSmk && typeof FMAudio.playSmoke === "function") { FMAudio.playSmoke(); sndSmk = true; }
        if (arm && !c._sndArm && !sndArm && typeof FMAudio.playArmor === "function") { FMAudio.playArmor(); sndArm = true; }
        if (mag && !c._sndMag && !sndMag && typeof FMAudio.playTrick === "function") { FMAudio.playTrick(); sndMag = true; }
        c._sndSmk = smk;
        c._sndArm = arm;
        c._sndMag = mag;
      }
      const cloudOn = !!(state.chaos && state.chaos.cloud);
      if (cloudOn && !state._sndCloud && typeof FMAudio.playAlert === "function") FMAudio.playAlert("rain");
      state._sndCloud = cloudOn;
    }
    renderChaosAlert();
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
            nearStraight: focusFrac > 0.94 || focusFrac < 0.05,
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
      if (state) state.oilSpots = oilSpotsNow();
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
    fmLog("tick", fmTickView(isGuest ? effSpeed : simSpeed(), isGuest));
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

  // Close open tactical dropdowns on outside click
  if (typeof document.addEventListener === "function") {
    document.addEventListener("click", (e) => {
      if (e.target && e.target.closest && e.target.closest(".tac-group")) return;
      document.querySelectorAll(".tac-group.is-open").forEach((g) => {
        g.classList.remove("is-open");
        const bt = g.querySelector(".tac-trigger");
        if (bt) bt.setAttribute("aria-expanded", "false");
      });
    });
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
        fmLog("tick", fmTickView(simSpeed(), false));
      } else if (state.phase === "LIGHTS" || state.phase === "RED_FLAG") {
        sendStateSnap();
      }
    } catch (e) { reportLoopError(e); }
  }, 100);

  rebuildActiveTeamsGrid();
  updateMpHud();
  resizeCanvas();
  setViewMode(window.THREE && window.FMView3D && !(window.FMMobile && FMMobile.on) ? "3d" : "2d");
  if (window.FMNet2P) fmLog("attachNet", window.FMNet2P);
  if (window.FMLobbyUI) FMLobbyUI.init(lobbyActions);
  FMMenus.init({
    on: onMenuAct,
    onInput: (id, val) => {
      if (!window.FMAudio) return;
      const lvl = Math.min(100, Math.max(0, val)) / 100;
      if (id === "general") FMAudio.setVolume(lvl);
      else if (id === "engine") FMAudio.setEngineVolume(lvl);
    },
  });
  loadPrefs();
  if (prefs.extras) quickExtras = prefs.extras;
  if (prefs.cfg) newCfg = prefs.cfg;
  if (TEAMS.some((t) => t.id === prefs.teamId)) selectedTeamId = prefs.teamId;
  selectedCircuitIdx = Math.max(0, CIRCUITS.findIndex((c) => c.id === prefs.circuitId));
  migrateOldSaves();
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
    careerNetTick();
  }, 250);
  requestAnimationFrame(loop);
})();
