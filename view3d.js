// Formula Manager 26 — Stylized 3D WebGL View (Three.js r160)
// Art of Rally / Motorsport Manager aesthetic at 60 FPS:
// - Solid extruded track deck with sloped embankments anchored into sculpted low-poly terrain
// - Zero z-fighting (procedural UV asphalt with baked white edge lines + polygonOffset overlays)
// - Smooth Catmull-Rom pit lane connected seamlessly to pitEntryFrac / pitExitFrac with coherent elevation
// - 22 detailed low-poly 2026 F1 cars (sharp nose, sculpted sidepods, curved halo, helmet,
//   live tire compound sidewall rings, blinking rain tail light, DRS green glow + wet spray wake)
// - Sculpted Safety Car with alternating amber lightbar
// - Circuit-specific atmospheric gradient sky domes, instanced pine/cypress trees, grandstands,
//   pit garages, checkered start/finish line + starting grid boxes, 3D sloped kerbs, rain streaks
// - Frame-rate independent smooth Orbit & Chase cameras (zero hairpin jitter)

window.FMView3D = (() => {
  const WORLD_SCALE = 150;
  const Z_SCALE = 0.88;
  const BASE_GROUND_Y = -4.2;
  const TRACK_SAMPLES = 280;
  const ROAD_HALF_WIDTH = 3.9;
  const DECK_TOP_HALF = 4.65;
  const DECK_APRON_HALF = 5.7;
  const DECK_SKIRT_HALF = 7.6;
  const PIT_HALF_WIDTH = 1.45;
  const LATERAL_SCALE = 0.30; // maps engine lateral (±5.6 grid, ±7.2 overtake, 9.5 yield, 17 DNF)
  const CAR_VISUAL_SCALE = 0.60;
  const GRID_ROW_GAP = 0.0110;
  const GRID_STAGGER = 0.0052;
  const GRID_LAT = 5.6;

  const FALLBACK_TIRES = {
    S: "#ff3b30",
    M: "#ffd60a",
    H: "#f2f4f8",
    I: "#30d158",
    W: "#0a84ff",
  };

  // Reusable biome templates + tailored overrides for all 24 official 2026 F1 circuits
  function makeTheme(base, over = {}) {
    return Object.assign({}, base, over);
  }
  const BIOME_FOREST = {
    skyZenith: 0x162b47, skyMid: 0x3b6080, skyHorizon: 0x99b3be,
    fogColor: 0x3a5469, fogDensity: 0.0023,
    grassLow: 0x1d4029, grassMid: 0x285434, grassHigh: 0x386640, rockColor: 0x455059,
    sunColor: 0xffe9c7, sunIntensity: 1.55, sunPos: [70, 95, 50],
    hemiSky: 0x9ec8eb, hemiGround: 0x1d2e22, rimColor: 0x6ec6ff,
    treeColors: [0x153c26, 0x1f4f32, 0x2b5f3d], treeStyle: "pine",
    accent: 0xe10600, standColor: 0x2a3342,
    water: false, night: false, stars: 0, hillAmp: 1.0,
    cityStyle: null, lampCount: 24, lampColor: 0xfff3d1,
  };
  const BIOME_DESERT = {
    skyZenith: 0x0a1026, skyMid: 0x1a2648, skyHorizon: 0x4c4054,
    fogColor: 0x1d243b, fogDensity: 0.0021,
    grassLow: 0x8a6d4b, grassMid: 0xa48158, grassHigh: 0xba9568, rockColor: 0x6e5138,
    sunColor: 0xfff1dc, sunIntensity: 0.85, sunPos: [-40, 88, 60],
    hemiSky: 0x6f82b8, hemiGround: 0x4d3a28, rimColor: 0x38bdf8,
    treeColors: [0x4c6239, 0x667844, 0x5c6e3b], treeStyle: "cypress",
    accent: 0xf59e0b, standColor: 0x2d3242,
    water: false, night: true, stars: 1.0, hillAmp: 0.72,
    cityStyle: null, lampCount: 54, lampColor: 0xfff6e5,
  };
  const BIOME_COASTAL = {
    skyZenith: 0x112a5e, skyMid: 0x37669e, skyHorizon: 0xf2ab88,
    fogColor: 0x4d6b8f, fogDensity: 0.0019,
    grassLow: 0x345b3e, grassMid: 0x45704c, grassHigh: 0x6e7863, rockColor: 0x9c9588,
    sunColor: 0xffe4bd, sunIntensity: 1.65, sunPos: [55, 82, 85],
    hemiSky: 0x9fd0ff, hemiGround: 0x334048, rimColor: 0x54d4ff,
    treeColors: [0x245e3d, 0x307049, 0x3c8256], treeStyle: "cypress",
    accent: 0xdc2626, standColor: 0xd8dce3,
    water: true, waterLevel: -1.75, waterColor: 0x0b6e99, waterSide: "south",
    night: false, stars: 0, hillAmp: 0.85,
    cityStyle: "coastal", lampCount: 28, lampColor: 0xfff3d1,
  };
  const BIOME_NIGHT_CITY = {
    skyZenith: 0x060a1a, skyMid: 0x141d3c, skyHorizon: 0x323056,
    fogColor: 0x12192e, fogDensity: 0.0022,
    grassLow: 0x1e2c36, grassMid: 0x283642, grassHigh: 0x344352, rockColor: 0x424a59,
    sunColor: 0xdbeafe, sunIntensity: 0.72, sunPos: [45, 95, 55],
    hemiSky: 0x7390cf, hemiGround: 0x1f2536, rimColor: 0x22d3ee,
    treeColors: [0x173e2f, 0x1f4f39, 0x285f42], treeStyle: "cypress",
    accent: 0x00e5a0, standColor: 0x232a3d,
    water: false, night: true, stars: 1.0, hillAmp: 0.35,
    cityStyle: "neon", lampCount: 64, lampColor: 0xf8fafc,
  };

  // All 24 official 2026 F1 circuit themes
  const CIRCUIT_THEMES = {
    melbourne: makeTheme(BIOME_COASTAL, {
      skyZenith: 0x1a4885, skyMid: 0x4c89c2, skyHorizon: 0xdce6e8, fogColor: 0x6c90ad,
      grassLow: 0x276233, grassMid: 0x38783e, grassHigh: 0x528b47,
      infieldLake: true, water: false, cityStyle: "skyline", accent: 0x0ea5e9, hillAmp: 0.52,
    }),
    shanghai: makeTheme(BIOME_FOREST, {
      skyZenith: 0x243b5c, skyMid: 0x587696, skyHorizon: 0xd9cbb8, fogColor: 0x657488,
      grassLow: 0x2b532f, grassMid: 0x3b6637, grassHigh: 0x567a42,
      accent: 0xdc2626, standColor: 0x323b4c, cityStyle: "skyline", hillAmp: 0.55,
    }),
    suzuka: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1b4578, skyMid: 0x5a8ec2, skyHorizon: 0xf3d4dc, fogColor: 0x768fa8,
      grassLow: 0x23522e, grassMid: 0x336638, grassHigh: 0x4c7a42,
      // Iconic subtle sakura cherry-blossom accent trees among Suzuka evergreens!
      treeColors: [0x1c4a2b, 0x275f37, 0x1d4d2c, 0xf2a7be, 0xe890ab],
      accent: 0xe10600, hillAmp: 1.05, bridgeZones: [[0.730, 0.826]],
    }),
    bahrain: makeTheme(BIOME_DESERT, {
      skyHorizon: 0x5c3e3a, accent: 0xdc2626, cityStyle: "desert",
    }),
    jeddah: makeTheme(BIOME_DESERT, {
      skyZenith: 0x070d21, skyMid: 0x15254a, skyHorizon: 0x2a4563, fogColor: 0x142238,
      grassLow: 0x7f6c52, grassMid: 0x947f62, grassHigh: 0x6f7378,
      water: true, waterLevel: -1.75, waterColor: 0x0b4c6e, waterSide: "south",
      accent: 0x10b981, cityStyle: "neon", lampCount: 62, hillAmp: 0.35,
    }),
    miami: makeTheme(BIOME_COASTAL, {
      skyZenith: 0x0f4c92, skyMid: 0x3795cc, skyHorizon: 0xaef0f5, fogColor: 0x5493b8,
      grassLow: 0x2f6c3c, grassMid: 0x3d8248, grassHigh: 0x589658,
      waterColor: 0x06b6d4, waterSide: "north", accent: 0x06b6d4,
      cityStyle: "coastal", hillAmp: 0.25,
    }),
    montreal: makeTheme(BIOME_COASTAL, {
      skyZenith: 0x1b467a, skyMid: 0x4f82b5, skyHorizon: 0xc9dbe6, fogColor: 0x62809e,
      grassLow: 0x25542e, grassMid: 0x346b3a, grassHigh: 0x4d7f44,
      waterColor: 0x145e85, waterSide: "ring", waterLevel: -1.85,
      treeStyle: "pine", accent: 0xdc2626, cityStyle: "skyline", hillAmp: 0.45,
    }),
    monaco: makeTheme(BIOME_COASTAL, {
      waterColor: 0x0b6e99, waterSide: "south", hillAmp: 1.25, cityStyle: "monaco",
    }),
    barcelona: makeTheme(BIOME_FOREST, {
      skyZenith: 0x194b8c, skyMid: 0x528bc4, skyHorizon: 0xf4cfa0, fogColor: 0x7c97b0,
      grassLow: 0x3e6130, grassMid: 0x537338, grassHigh: 0x788246, rockColor: 0x8f7e6a,
      treeStyle: "cypress", accent: 0xf59e0b, hillAmp: 0.92,
    }),
    austria: makeTheme(BIOME_FOREST, {
      skyZenith: 0x17457a, skyMid: 0x4a82b8, skyHorizon: 0xd6e6ee, fogColor: 0x5a7f9c,
      grassLow: 0x265c2e, grassMid: 0x367339, grassHigh: 0x568744, rockColor: 0x6e7880,
      accent: 0xe10600, hillAmp: 1.45,
    }),
    silverstone: makeTheme(BIOME_FOREST, {
      skyZenith: 0x223b59, skyMid: 0x5a7894, skyHorizon: 0xbcccd6, fogColor: 0x597084,
      grassLow: 0x29572f, grassMid: 0x366939, grassHigh: 0x4b7a42,
      sunColor: 0xf8f3e6, sunIntensity: 1.5, sunPos: [60, 105, -45],
      accent: 0x1d4ed8, standColor: 0x283244, hillAmp: 0.55,
    }),
    spa: makeTheme(BIOME_FOREST, {
      fogDensity: 0.0024, accent: 0xe10600, hillAmp: 1.15,
    }),
    hungary: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1f4f8a, skyMid: 0x6391bd, skyHorizon: 0xf5d6a4, fogColor: 0x8398ab,
      grassLow: 0x3a612e, grassMid: 0x4f7536, grassHigh: 0x768743,
      treeStyle: "pine", accent: 0x16a34a, hillAmp: 0.95,
    }),
    zandvoort: makeTheme(BIOME_COASTAL, {
      skyZenith: 0x1f446b, skyMid: 0x5e84a3, skyHorizon: 0xcad6de, fogColor: 0x6c8296,
      grassLow: 0x6c7548, grassMid: 0x998e62, grassHigh: 0xc7b181, rockColor: 0xb8a37a,
      waterColor: 0x1d5f7a, waterSide: "west", treeColors: [0x3d5c32, 0x536e3b, 0x4b6334],
      accent: 0xff6b00, cityStyle: null, hillAmp: 0.85,
    }),
    monza: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1d4f8c, skyMid: 0x5c8fc4, skyHorizon: 0xf4c892, fogColor: 0x809cb5,
      fogDensity: 0.0019, grassLow: 0x315e2a, grassMid: 0x427532, grassHigh: 0x61873c,
      rockColor: 0x6b675c, sunColor: 0xfff0cc, sunIntensity: 1.75, sunPos: [85, 88, 65],
      hemiSky: 0xc2dfff, hemiGround: 0x3b4426, rimColor: 0xffb36b,
      treeColors: [0x1e4d28, 0x2c6131, 0x3b6d37], treeStyle: "cypress",
      standColor: 0x353b4a, hillAmp: 0.65,
    }),
    madrid: makeTheme(BIOME_FOREST, {
      skyZenith: 0x213f78, skyMid: 0x5f7cb0, skyHorizon: 0xf5b982, fogColor: 0x7c7b91,
      grassLow: 0x475c35, grassMid: 0x616d3e, grassHigh: 0x8f7e56, rockColor: 0x8c7b6a,
      treeStyle: "cypress", accent: 0xef4444, standColor: 0xd1d5db,
      cityStyle: "skyline", hillAmp: 0.55,
    }),
    baku: makeTheme(BIOME_COASTAL, {
      skyZenith: 0x1a3668, skyMid: 0x486e9e, skyHorizon: 0xedb892, fogColor: 0x63768f,
      grassLow: 0x595749, grassMid: 0x736b59, grassHigh: 0x8f826c,
      waterColor: 0x135470, waterSide: "south",
      accent: 0x06b6d4, cityStyle: "coastal", hillAmp: 0.72,
    }),
    singapore: makeTheme(BIOME_NIGHT_CITY, {
      water: true, waterLevel: -1.75, waterColor: 0x092c47, waterSide: "south",
      accent: 0x00e5a0, cityStyle: "neon", lampCount: 66,
    }),
    austin: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1e3f78, skyMid: 0x5f82b0, skyHorizon: 0xf2b580, fogColor: 0x807e8c,
      grassLow: 0x3d5c32, grassMid: 0x5e6e3a, grassHigh: 0x916e4c, rockColor: 0x8f5b42,
      treeColors: [0x2b542b, 0x3c6334, 0x4d703b],
      accent: 0x2563eb, hillAmp: 1.05,
    }),
    mexico: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1e3a73, skyMid: 0x5872a8, skyHorizon: 0xebaa8a, fogColor: 0x736d85,
      grassLow: 0x2e5c31, grassMid: 0x406e3a, grassHigh: 0x5c8044,
      accent: 0x16a34a, standColor: 0x383d4f, cityStyle: "skyline", hillAmp: 0.85,
    }),
    interlagos: makeTheme(BIOME_FOREST, {
      skyZenith: 0x1f275c, skyMid: 0x5c4c7d, skyHorizon: 0xf49d6e, fogColor: 0x5b5875,
      fogDensity: 0.0021, grassLow: 0x27572c, grassMid: 0x366f34, grassHigh: 0x4e853c,
      rockColor: 0x735c4b, sunColor: 0xffd2a1, sunIntensity: 1.65, sunPos: [-75, 68, 65],
      hemiSky: 0xffcfa8, hemiGround: 0x263827, rimColor: 0x5ec8ff,
      treeColors: [0x1a4f2c, 0x256336, 0x347840],
      accent: 0x16a34a, standColor: 0x2f3a4d, infieldLake: true, hillAmp: 0.9,
    }),
    lasvegas: makeTheme(BIOME_NIGHT_CITY, {
      skyZenith: 0x070617, skyMid: 0x211538, skyHorizon: 0x542652, fogColor: 0x1b122b,
      grassLow: 0x2f2536, grassMid: 0x4a3b3b, grassHigh: 0x6b5244,
      rimColor: 0xf43f5e, accent: 0xec4899, cityStyle: "vegas", lampCount: 68,
    }),
    qatar: makeTheme(BIOME_DESERT, {
      skyZenith: 0x080c1f, skyMid: 0x1b1f3b, skyHorizon: 0x4d354f,
      accent: 0x8b1e4a, lampCount: 60,
    }),
    abudhabi: makeTheme(BIOME_DESERT, {
      // Iconic Abu Dhabi twilight-to-night dusk!
      skyZenith: 0x0c193d, skyMid: 0x2d3266, skyHorizon: 0xd97368, fogColor: 0x383454,
      water: true, waterLevel: -1.75, waterColor: 0x0c4a6e, waterSide: "south",
      sunIntensity: 1.05, accent: 0x0ea5e9, cityStyle: "coastal", lampCount: 56,
    }),
  };

  // Module state
  let container = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let skyMesh = null;
  let skyMat = null;
  let sunLight = null;
  let hemiLight = null;
  let rimLight = null;
  let envGroup = null;
  let trackGroup = null;
  let carsGroup = null;
  let explosionsGroup = null;
  let rainLines = null;
  let rainVel = null;
  let rainBasePos = null;
  let scMesh = null;
  let builtCircuitId = null;
  let lastWetBlend = -1;
  let wetBlend = 0;
  let lastFrameTs = 0;
  let pointersBound = false;

  // Dynamic materials / refs updated per frame
  let trackAsphaltMat = null;
  let pitAsphaltMat = null;
  let drsTex = null;
  let gantryLights = [];
  let circuitCenter = new THREE.Vector3(0, 0, 0);
  let activeTheme = CIRCUIT_THEMES.spa;
  let terrainFn = () => BASE_GROUND_Y;
  let trackFrameCache = null; // { samples, N, worldLen, bounds, sampleAt(u) }
  let pitCurveCache = null;   // { samples, N, worldLen, sampleAt(t) }
  let pmremGen = null;
  let envRT = null;
  let resizeObs = null;
  let maxAniso = 4;

  // Car meshes & shared assets
  const carMeshes = new Map();
  let sharedCarAssets = null;

  // T-34 explosion & lingering wreck smoke FX
  const activeExplosions = [];
  const smokingCars = new Map(); // carId -> { timeLeft, nextPuff }
  let sharedExpSphereGeo = null;
  let sharedExpRingGeo = null;
  let sharedTextures = {};
  const tagProjList = [];

  // Oil slicks, spark and brake-glow shared assets, driver cam FOV
  const OIL_POOL_MAX = 14;
  const CAM_BASE_FOV = 45;
  const oilSlicks = [];
  let oilGroup = null;
  let oilGeo = null;
  let oilMat = null;
  let oilKey = "";
  let sharedSparkGeo = null;
  let sharedBrakeGeo = null;
  let camFov = CAM_BASE_FOV;
  const _vSmk = new THREE.Vector3();

  // Camera state (smooth exponential damping)
  let camMode = "orbit"; // orbit | p1 | p2 | leader | driver
  let focusedCarId = null;
  let orbitYaw = 0.68;
  let orbitPitch = 0.62;
  let orbitDist = 114;
  let orbitYawTarget = 0.68;
  let orbitPitchTarget = 0.62;
  let orbitDistTarget = 114;
  let isDragging = false;
  let lastPointer = { x: 0, y: 0 };
  const camLookAt = new THREE.Vector3(0, 1, 0);
  const camTargetPos = new THREE.Vector3(0, 68, 95);
  const chaseHeading = new THREE.Vector3(1, 0, 0);
  let chaseInitialized = false;
  let prevCamMode = "orbit";
  let hasFramedOnce = false;
  let webglLost = false;

  // Scratch math objects (zero allocations in hot loop)
  const _vA = new THREE.Vector3();
  const _vB = new THREE.Vector3();
  const _vC = new THREE.Vector3();
  const _vD = new THREE.Vector3();
  const _vFwd = new THREE.Vector3();
  const _vRight = new THREE.Vector3();
  const _vUp = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _mBasis = new THREE.Matrix4();
  const _cA = new THREE.Color();
  const _cB = new THREE.Color();
  const _projV = new THREE.Vector3();
  const _chaseFwd = new THREE.Vector3(1, 0, 0);
  const _visualLatOff = new Map();
  const _onTrackVisual = [];

  // Deterministic pseudo-random helper for consistent circuit scenery
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function damp(curr, target, lambda, dt) {
    return curr + (target - curr) * (1 - Math.exp(-lambda * dt));
  }

  function dampAlpha(lambda, dt) {
    return 1 - Math.exp(-lambda * dt);
  }

  function getTireColorHex(code) {
    try {
      if (typeof TIRES !== "undefined" && TIRES[code] && TIRES[code].color) {
        return TIRES[code].color;
      }
    } catch (_) {}
    return FALLBACK_TIRES[code] || "#f2f4f8";
  }

  // Elevation function for all 24 official 2026 F1 circuits (returns world Y height for lap fraction u in 0..1)
  function getElevation(circuitId, u) {
    u = ((u % 1) + 1) % 1;
    const bell = (center, width, height) => {
      let d = Math.abs(u - center);
      if (d > 0.5) d = 1 - d;
      if (d >= width) return 0;
      const t = 1 - d / width;
      return height * (t * t * (3 - 2 * t));
    };
    switch (circuitId) {
      case "spa":
        // Eau Rouge -> Raidillon climb onto Kemmel Straight, dipping through Pouhon/Stavelot
        return bell(0.35, 0.22, 11.5) + bell(0.55, 0.16, 4.5) - bell(0.16, 0.08, 1.8);
      case "interlagos":
        // Classic climb up Subida dos Boxes & start straight, downhill through Senna S to Lake
        return bell(0.02, 0.20, 7.5) + bell(0.50, 0.18, 2.2) - bell(0.32, 0.14, 2.0);
      case "monaco":
        // Uphill to Casino Square, downhill through Hairpin to Tunnel/Harbor
        return bell(0.34, 0.20, 8.0) + bell(0.18, 0.12, 3.0);
      case "austria":
        // Steep Styrian Alps climb T1->T3 (Remus), sweeping downhill back to Rindt
        return bell(0.33, 0.24, 11.5) + bell(0.62, 0.16, 3.2);
      case "austin":
        // Signature steep climb into Turn 1 (+12.0!) and undulating Esses
        return bell(0.11, 0.11, 12.0) + bell(0.45, 0.18, 5.2) + bell(0.75, 0.14, 3.4);
      case "suzuka":
        // Rolling Esses/Degner + iconic Figure-8 overpass viaduct at u=0.778 crossing over u=0.444!
        return bell(0.778, 0.095, 9.0) + bell(0.24, 0.15, 4.2) + bell(0.60, 0.11, 2.5);
      case "baku":
        // Flat Caspian boulevard climbing steeply into Old City Castle section (T8)
        return bell(0.46, 0.18, 7.5) + bell(0.32, 0.12, 2.8);
      case "barcelona":
        // Climb up T3->Repsol T5, downhill to La Caixa
        return bell(0.36, 0.20, 6.2) + bell(0.66, 0.16, 2.4);
      case "hungary":
        // Natural amphitheater bowl hills around Hungaroring
        return bell(0.28, 0.20, 5.5) + bell(0.66, 0.18, 4.2) - bell(0.04, 0.12, 1.4);
      case "zandvoort":
        // Coastal dunes rise to Scheivlak & bowl through Hugenholtz
        return bell(0.44, 0.22, 5.4) + bell(0.72, 0.14, 2.6);
      case "madrid":
        // Urban IFEMA ramps & raised La Monumental banked curve
        return bell(0.58, 0.16, 4.4) + bell(0.30, 0.14, 2.0);
      case "shanghai":
        return bell(0.34, 0.18, 3.0) + bell(0.64, 0.14, 2.2);
      case "bahrain":
        return bell(0.48, 0.18, 3.2) + bell(0.24, 0.14, 1.6);
      case "silverstone":
        return bell(0.58, 0.20, 2.4) + bell(0.18, 0.16, 1.4);
      case "monza":
        return bell(0.55, 0.22, 1.6);
      case "melbourne":
        return bell(0.50, 0.24, 1.4);
      case "miami":
        return bell(0.56, 0.14, 2.0);
      case "montreal":
        return bell(0.48, 0.22, 1.2);
      case "mexico":
        return bell(0.55, 0.20, 1.3);
      case "jeddah":
      case "singapore":
      case "lasvegas":
      case "qatar":
      case "abudhabi":
      default:
        // Fast coastal / desert / night street circuits with very gentle realistic crown
        return bell(0.50, 0.25, 0.9);
    }
  }

  function toWorld(nx, ny, elev = 0, out = new THREE.Vector3()) {
    return out.set((nx - 0.5) * WORLD_SCALE, elev, (ny - 0.44) * WORLD_SCALE * Z_SCALE);
  }

  // ===== PROCEDURAL TEXTURES (Cached, crisp anisotropic filtering) =====
  function makeAsphaltTexture() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    const g = c.getContext("2d");
    // Base stylized charcoal asphalt
    g.fillStyle = "#2b313e";
    g.fillRect(0, 0, 512, 512);

    // Subtle rubbered racing line groove down the center
    const groove = g.createLinearGradient(0, 0, 512, 0);
    groove.addColorStop(0.0, "rgba(0,0,0,0.08)");
    groove.addColorStop(0.28, "rgba(10,12,18,0.18)");
    groove.addColorStop(0.5, "rgba(6,8,14,0.30)");
    groove.addColorStop(0.72, "rgba(10,12,18,0.18)");
    groove.addColorStop(1.0, "rgba(0,0,0,0.08)");
    g.fillStyle = groove;
    g.fillRect(0, 0, 512, 512);

    // Subtle fine aggregate noise (deterministic so tiling is seamless)
    const rand = mulberry32(4219);
    for (let i = 0; i < 6500; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const v = Math.floor(38 + rand() * 34);
      g.fillStyle = `rgba(${v},${v + 4},${v + 12},0.22)`;
      g.fillRect(x, y, 2, 2);
    }

    // Subtle center dashed seam wear
    g.fillStyle = "rgba(255,255,255,0.025)";
    for (let y = 0; y < 512; y += 64) {
      g.fillRect(254, y, 4, 28);
    }

    // Crisp painted white track-edge boundary lines baked RIGHT INTO asphalt (zero z-fighting!)
    g.fillStyle = "#dce3ed";
    g.fillRect(14, 0, 14, 512);
    g.fillRect(512 - 28, 0, 14, 512);

    // Slight dark outer rim outside white lines
    g.fillStyle = "#1c222d";
    g.fillRect(0, 0, 12, 512);
    g.fillRect(500, 0, 12, 512);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makePitAsphaltTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = "#2b2928";
    g.fillRect(0, 0, 256, 512);

    const rand = mulberry32(991);
    for (let i = 0; i < 2400; i++) {
      const v = Math.floor(36 + rand() * 28);
      g.fillStyle = `rgba(${v + 4},${v + 1},${v},0.22)`;
      g.fillRect(rand() * 256, rand() * 512, 2, 2);
    }

    // Crisp white edge lines
    g.fillStyle = "#d1d5db";
    g.fillRect(10, 0, 8, 512);
    g.fillRect(238, 0, 8, 512);

    // Amber dashed F1 pit lane guide line (matches legend!)
    g.fillStyle = "#ff9f1c";
    for (let y = 16; y < 512; y += 64) {
      g.fillRect(122, y, 12, 34);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makeCheckeredTexture() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 128;
    const g = c.getContext("2d");
    const cols = 16;
    const rows = 4;
    const cw = c.width / cols;
    const ch = c.height / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        g.fillStyle = (r + col) % 2 === 0 ? "#f8fafc" : "#0b0e14";
        g.fillRect(col * cw, r * ch, cw, ch);
      }
    }
    // Red/white shoulder framing bars
    g.fillStyle = "#e10600";
    g.fillRect(0, 0, 8, c.height);
    g.fillRect(c.width - 8, 0, 8, c.height);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makeDrsTexture() {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 256;
    const g = c.getContext("2d");
    g.clearRect(0, 0, 128, 256);

    // Subtle translucent base band
    const bg = g.createLinearGradient(0, 0, 128, 0);
    bg.addColorStop(0.0, "rgba(0,229,160,0)");
    bg.addColorStop(0.18, "rgba(0,229,160,0.34)");
    bg.addColorStop(0.5, "rgba(0,229,160,0.52)");
    bg.addColorStop(0.82, "rgba(0,229,160,0.34)");
    bg.addColorStop(1.0, "rgba(0,229,160,0)");
    g.fillStyle = bg;
    g.fillRect(0, 0, 128, 256);

    // Crisp bright edge rails
    g.fillStyle = "rgba(0, 229, 160, 0.82)";
    g.fillRect(14, 0, 5, 256);
    g.fillRect(109, 0, 5, 256);

    // Forward-pointing DRS chevrons (+V direction = forward)
    g.strokeStyle = "#a7ffdf";
    g.lineWidth = 10;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (let y = 48; y < 256; y += 85) {
      g.beginPath();
      g.moveTo(28, y + 26);
      g.lineTo(64, y - 14);
      g.lineTo(100, y + 26);
      g.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makeKerbTexture() {
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 256;
    const g = c.getContext("2d");
    const segs = 4;
    const sh = c.height / segs;
    for (let i = 0; i < segs; i++) {
      g.fillStyle = i % 2 === 0 ? "#e10600" : "#f1f5f9";
      g.fillRect(0, i * sh, 64, sh);
      // Slight bevel crease between painted blocks
      g.fillStyle = "rgba(0,0,0,0.18)";
      g.fillRect(0, i * sh, 64, 3);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makeCrowdTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#1e2430";
    g.fillRect(0, 0, 256, 128);
    const palette = ["#e10600", "#ff8000", "#ffd60a", "#f8fafc", "#38bdf8", "#27f4d2", "#ff87bc", "#229971", "#94a3b8"];
    const rand = mulberry32(7731);
    for (let row = 0; row < 8; row++) {
      const y = row * 16;
      // Bleacher step edge
      g.fillStyle = "#2f3747";
      g.fillRect(0, y, 256, 4);
      // Spectator heads/jackets
      for (let x = 2; x < 254; x += 6) {
        if (rand() < 0.14) continue;
        g.fillStyle = palette[Math.floor(rand() * palette.length)];
        g.fillRect(x + rand() * 1.5, y + 5 + rand() * 2, 4, 8);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeBannerTexture(label, accentHex) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 96;
    const g = c.getContext("2d");
    g.fillStyle = "#121722";
    g.fillRect(0, 0, 512, 96);
    g.fillStyle = accentHex;
    g.fillRect(0, 0, 512, 12);
    g.fillRect(0, 84, 512, 12);
    g.font = '900 44px "Barlow Condensed", "Arial Black", sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#f8fafc";
    g.fillText(label, 256, 50);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  function makeCarShadowTexture() {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 64;
    const g = c.getContext("2d");
    const rad = g.createRadialGradient(64, 32, 6, 64, 32, 58);
    rad.addColorStop(0.0, "rgba(0,0,0,0.68)");
    rad.addColorStop(0.65, "rgba(0,0,0,0.34)");
    rad.addColorStop(1.0, "rgba(0,0,0,0)");
    g.fillStyle = rad;
    g.fillRect(0, 0, 128, 64);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  function makeGlowTexture() {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d");
    const rad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    rad.addColorStop(0.0, "rgba(255,250,235,0.95)");
    rad.addColorStop(0.28, "rgba(255,232,190,0.42)");
    rad.addColorStop(0.65, "rgba(180,215,255,0.12)");
    rad.addColorStop(1.0, "rgba(0,0,0,0)");
    g.fillStyle = rad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  // Real relative luminance check for crisp black/white label text contrast
  function isLightColor(hexStr) {
    if (!hexStr || typeof hexStr !== "string") return false;
    let h = hexStr.trim().replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return false;
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.54;
  }

  // Zero-GLSL-shader equirectangular IBL generated on a 2D canvas (zero pow/NaN risks on Metal/ANGLE Firefox!)
  function rebuildEnvIBL(theme) {
    if (!pmremGen || !THREE.PMREMGenerator || !scene) return;
    if (envRT) {
      envRT.dispose();
      envRT = null;
    }
    scene.environment = null;
    try {
      const c = document.createElement("canvas");
      c.width = 256;
      c.height = 128;
      const g = c.getContext("2d");

      const zCol = "#" + (theme.skyZenith ?? 0x162b47).toString(16).padStart(6, "0");
      const mCol = "#" + (theme.skyMid ?? 0x3b6080).toString(16).padStart(6, "0");
      const hCol = "#" + (theme.skyHorizon ?? 0x99b3be).toString(16).padStart(6, "0");
      const gCol = "#" + (theme.hemiGround ?? 0x1d2e22).toString(16).padStart(6, "0");

      const grad = g.createLinearGradient(0, 0, 0, c.height);
      grad.addColorStop(0.0, zCol);
      grad.addColorStop(0.28, mCol);
      grad.addColorStop(0.50, hCol);
      grad.addColorStop(0.58, gCol);
      grad.addColorStop(1.0, theme.night ? "#0d111a" : gCol);
      g.fillStyle = grad;
      g.fillRect(0, 0, c.width, c.height);

      // Soft sun/moon key reflection lobe (kept gentle so matte surfaces never wash out)
      const sd = new THREE.Vector3(...(theme.sunPos || [60, 90, 50])).normalize();
      const az = Math.atan2(sd.z, sd.x); // -PI..PI
      const el = Math.asin(Math.max(-1, Math.min(1, sd.y))); // -PI/2..PI/2
      const sx = ((az / (Math.PI * 2)) + 0.5) * c.width;
      const sy = (0.5 - el / Math.PI) * c.height;
      const sunHex = "#" + (theme.sunColor ?? 0xffe9c7).toString(16).padStart(6, "0");
      const sRad = g.createRadialGradient(sx, sy, 2, sx, sy, 34);
      sRad.addColorStop(0.0, sunHex);
      sRad.addColorStop(0.35, "rgba(255,240,210,0.40)");
      sRad.addColorStop(1.0, "rgba(255,240,210,0)");
      g.globalAlpha = theme.night ? 0.55 : 0.72;
      g.fillStyle = sRad;
      g.fillRect(0, 0, c.width, c.height);
      g.globalAlpha = 1;

      const eqTex = new THREE.CanvasTexture(c);
      eqTex.colorSpace = THREE.SRGBColorSpace;
      if (THREE.EquirectangularReflectionMapping !== undefined) {
        eqTex.mapping = THREE.EquirectangularReflectionMapping;
      }
      envRT = pmremGen.fromEquirectangular(eqTex);
      eqTex.dispose();
      if (envRT && envRT.texture) {
        scene.environment = envRT.texture;
      }
    } catch (_) {
      // Safe fallback: 3-point lighting rig still looks crisp with scene.environment = null
      scene.environment = null;
      if (envRT) {
        envRT.dispose();
        envRT = null;
      }
    }
  }

  function bindResizeObserver(el) {
    if (typeof ResizeObserver === "undefined") return;
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
    resizeObs = new ResizeObserver(() => resize());
    resizeObs.observe(el);
  }

  // ===== SKY DOME SHADER (Smooth gradient + safe sun halo + zero pow(0) NaN) =====
  function createSkyDome() {
    const skyGeo = new THREE.SphereGeometry(520, 28, 18);
    skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color(0x162b47) },
        uMid: { value: new THREE.Color(0x3b6080) },
        uHorizon: { value: new THREE.Color(0x99b3be) },
        uSunDir: { value: new THREE.Vector3(0.55, 0.55, 0.4).normalize() },
        uSunColor: { value: new THREE.Color(0xffe9c7) },
        uSunGlow: { value: 0.7 },
        uStars: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunGlow;
        uniform float uStars;
        varying vec3 vWorldDir;
        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }
        void main() {
          vec3 d = normalize(vWorldDir);
          float up = max(0.0, d.y);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, up));
          col = mix(col, uZenith, smoothstep(0.22, 0.85, up));
          if (d.y < 0.0) {
            col = mix(uHorizon, uZenith * 0.45, clamp(-d.y * 2.5, 0.0, 1.0));
          }
          // Subtle starfield on night circuits
          if (uStars > 0.01 && d.y > 0.08) {
            vec3 cell = floor(d * 180.0);
            float h = hash31(cell);
            float star = step(0.9965, h) * smoothstep(0.08, 0.35, d.y) * uStars;
            col += vec3(0.9, 0.94, 1.0) * star * (0.65 + 0.35 * h);
          }
          // Safe sun / moon halo (avoids GLSL pow(0.0, y) NaN on Metal/ANGLE)
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          if (sunDot > 0.01) {
            float s2 = sunDot * sunDot;
            float s4 = s2 * s2;
            float s10 = s4 * s4 * s2;
            float s20 = s10 * s10;
            float s40 = s20 * s20;
            float s80 = s40 * s40;
            float s160 = s80 * s80;
            col += uSunColor * (s10 * 0.26 + s160 * 0.90) * uSunGlow;
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    skyMesh = new THREE.Mesh(skyGeo, skyMat);
    skyMesh.frustumCulled = false;
    scene.add(skyMesh);
  }

  // ===== INITIALIZATION =====
  function init(el) {
    if (renderer) {
      if (container !== el) {
        container = el;
        el.innerHTML = "";
        el.appendChild(renderer.domElement);
        bindResizeObserver(el);
      }
      return true;
    }
    if (!window.THREE) return false;
    container = el;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1f3348);
    scene.fog = new THREE.FogExp2(0x3a5469, 0.0024);

    const w = Math.max(1, el.clientWidth || 800);
    const h = Math.max(1, el.clientHeight || 600);
    camera = new THREE.PerspectiveCamera(45, w / h, 0.8, 1400);
    camera.position.set(0, 72, 95);

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
        alpha: false,
      });
    } catch (_) {
      renderer = null;
      return false;
    }
    renderer.setPixelRatio((window.FMMobile && FMMobile.dpr(1.5)) || Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
    maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);

    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      webglLost = true;
    });
    renderer.domElement.addEventListener("webglcontextrestored", () => {
      webglLost = false;
      rebuildEnvIBL(activeTheme);
      lastWetBlend = -1;
    });

    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    // Pre-build shared procedural textures once
    sharedTextures = {
      asphalt: makeAsphaltTexture(),
      pitAsphalt: makePitAsphaltTexture(),
      checkered: makeCheckeredTexture(),
      drs: makeDrsTexture(),
      kerb: makeKerbTexture(),
      crowd: makeCrowdTexture(),
      carShadow: makeCarShadowTexture(),
      glow: makeGlowTexture(),
    };
    drsTex = sharedTextures.drs;

    if (THREE.PMREMGenerator) {
      pmremGen = new THREE.PMREMGenerator(renderer);
      if (pmremGen.compileEquirectangularShader) pmremGen.compileEquirectangularShader();
    }

    createSkyDome();
    bindResizeObserver(el);

    // Lighting rig (warm stylized key sun + sky/ground fill + cool rim edge)
    hemiLight = new THREE.HemisphereLight(0x9ec8eb, 0x1d2e22, 0.92);
    scene.add(hemiLight);

    sunLight = new THREE.DirectionalLight(0xffe9c7, 1.55);
    sunLight.position.set(70, 95, 50);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -92;
    sunLight.shadow.camera.right = 92;
    sunLight.shadow.camera.top = 92;
    sunLight.shadow.camera.bottom = -92;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 280;
    sunLight.shadow.bias = -0.0006;
    sunLight.shadow.normalBias = 0.04;
    scene.add(sunLight);
    if (sunLight.target) scene.add(sunLight.target);

    rimLight = new THREE.DirectionalLight(0x6ec6ff, 0.48);
    rimLight.position.set(-70, 42, -65);
    scene.add(rimLight);

    envGroup = new THREE.Group();
    trackGroup = new THREE.Group();
    carsGroup = new THREE.Group();
    explosionsGroup = new THREE.Group();
    scene.add(envGroup);
    scene.add(trackGroup);
    scene.add(carsGroup);
    scene.add(explosionsGroup);

    // Slanted elongated 3D rain streaks (1 single LineSegments draw call!)
    initRainSystem();

    // Pointer controls (bind once)
    if (!pointersBound) {
      pointersBound = true;
      const dom = renderer.domElement;
      dom.style.cursor = "grab";
      dom.style.touchAction = "none";
      // Active touch pointers: two fingers zoom (pinch), one finger orbits
      const touchPts = new Map();
      let pinchD0 = 1;
      let pinchOrbit0 = orbitDistTarget;
      const pinchDist = () => {
        const [a, b] = [...touchPts.values()];
        return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      };
      dom.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch") {
          touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (touchPts.size === 2) {
            pinchD0 = pinchDist();
            pinchOrbit0 = orbitDistTarget;
            isDragging = false;
            return;
          }
        }
        isDragging = true;
        lastPointer = { x: e.clientX, y: e.clientY };
        dom.style.cursor = "grabbing";
      });
      const endPointer = (e) => {
        touchPts.delete(e.pointerId);
        if (touchPts.size === 1) {
          // Back to one finger: continue orbiting from its position without a jump
          const p = [...touchPts.values()][0];
          lastPointer = { x: p.x, y: p.y };
          isDragging = true;
        } else {
          isDragging = false;
        }
        if (renderer && renderer.domElement) renderer.domElement.style.cursor = "grab";
      };
      window.addEventListener("pointerup", endPointer);
      window.addEventListener("pointercancel", endPointer);
      window.addEventListener("pointermove", (e) => {
        if (touchPts.has(e.pointerId)) touchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchPts.size >= 2) {
          // Pinch: change the orbit distance by the ratio of finger distances, no rotation
          if (camMode === "orbit") orbitDistTarget = Math.max(30, Math.min(205, pinchOrbit0 * (pinchD0 / pinchDist())));
          return;
        }
        if (!isDragging || camMode !== "orbit") return;
        const dx = e.clientX - lastPointer.x;
        const dy = e.clientY - lastPointer.y;
        lastPointer = { x: e.clientX, y: e.clientY };
        orbitYawTarget -= dx * 0.0075;
        orbitPitchTarget = Math.max(0.20, Math.min(1.36, orbitPitchTarget + dy * 0.0062));
      });
      dom.addEventListener(
        "wheel",
        (e) => {
          if (camMode !== "orbit") return;
          e.preventDefault();
          orbitDistTarget = Math.max(30, Math.min(205, orbitDistTarget + e.deltaY * 0.085));
        },
        { passive: false }
      );
    }

    return true;
  }

  function initRainSystem() {
    const count = 650;
    const positions = new Float32Array(count * 6); // 2 vertices per streak
    rainBasePos = new Float32Array(count * 3);
    rainVel = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      rainBasePos[i * 3] = (Math.random() - 0.5) * 150;
      rainBasePos[i * 3 + 1] = Math.random() * 62;
      rainBasePos[i * 3 + 2] = (Math.random() - 0.5) * 150;
      rainVel[i] = 46 + Math.random() * 26;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xbfe0ff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    rainLines = new THREE.LineSegments(geo, mat);
    rainLines.visible = false;
    rainLines.frustumCulled = false;
    scene.add(rainLines);
  }

  function resize() {
    if (!renderer || !container) return;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw < 2 || ch < 2) return; // avoid collapsing WebGL buffer to 1x1 while hidden
    camera.aspect = cw / ch;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio((window.FMMobile && FMMobile.dpr(1.5)) || Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(cw, ch);
  }

  // Recursive GPU disposal for per-circuit groups (deduplicated with Sets; never disposes shared assets!)
  function disposeObject3D(obj, seen) {
    if (obj.userData && obj.userData.shared) return;
    if (obj.children && obj.children.length) {
      for (let i = obj.children.length - 1; i >= 0; i--) {
        disposeObject3D(obj.children[i], seen);
      }
    }
    if (obj.geometry && !obj.userData?.sharedGeo && !seen.geos.has(obj.geometry)) {
      seen.geos.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (obj.material && !obj.userData?.sharedMat) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (!m || m.userData?.shared || seen.mats.has(m)) return;
        seen.mats.add(m);
        if (m.map && !m.map.userData?.shared && !seen.tex.has(m.map)) {
          seen.tex.add(m.map);
          m.map.dispose();
        }
        m.dispose();
      });
    }
  }

  function clearGroup(grp) {
    const seen = { geos: new Set(), mats: new Set(), tex: new Set() };
    while (grp.children.length > 0) {
      const obj = grp.children[0];
      grp.remove(obj);
      disposeObject3D(obj, seen);
    }
  }

  // Mark shared textures so disposeObject3D never kills them
  function markSharedResources() {
    Object.values(sharedTextures).forEach((t) => {
      if (t) t.userData = { ...(t.userData || {}), shared: true };
    });
  }

  // ===== WORLD-SPACE TRACK & PIT FRAME CACHES =====
  function buildTrackFrameCache(circuit, sampleTrack) {
    const N = TRACK_SAMPLES;
    const positions = [];
    const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity };

    for (let i = 0; i < N; i++) {
      const u = i / N;
      const pt = sampleTrack(u);
      const y = getElevation(circuit.id, u);
      const p = toWorld(pt.x, pt.y, y);
      positions.push(p);
      if (p.x < bounds.minX) bounds.minX = p.x;
      if (p.x > bounds.maxX) bounds.maxX = p.x;
      if (p.z < bounds.minZ) bounds.minZ = p.z;
      if (p.z > bounds.maxZ) bounds.maxZ = p.z;
      if (p.y < bounds.minY) bounds.minY = p.y;
      if (p.y > bounds.maxY) bounds.maxY = p.y;
    }

    // Arc length accumulation + orthonormal 3D frames
    const cumLen = [0];
    let worldLen = 0;
    const samples = [];
    for (let i = 0; i < N; i++) {
      const prev = positions[(i - 1 + N) % N];
      const curr = positions[i];
      const next = positions[(i + 1) % N];
      if (i > 0) worldLen += curr.distanceTo(prev);
      cumLen.push(worldLen);

      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const flatTan = new THREE.Vector3(tangent.x, 0, tangent.z);
      if (flatTan.lengthSq() < 1e-6) flatTan.set(1, 0, 0);
      else flatTan.normalize();

      // Right vector: flatTan × worldUp (matches engine.js 2D normal direction!)
      const right = new THREE.Vector3().crossVectors(flatTan, _worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();
      samples.push({ pos: curr, tangent, flatTan, right, up, s: i > 0 ? cumLen[i] : 0 });
    }
    worldLen += positions[0].distanceTo(positions[N - 1]);
    cumLen[N] = worldLen;

    function sampleAt(u, outPos, outTan, outRight, outUp) {
      u = ((u % 1) + 1) % 1;
      const fIdx = u * N;
      const i0 = Math.floor(fIdx) % N;
      const i1 = (i0 + 1) % N;
      const f = fIdx - Math.floor(fIdx);
      const a = samples[i0];
      const b = samples[i1];
      outPos.lerpVectors(a.pos, b.pos, f);
      if (outTan) {
        outTan.lerpVectors(a.tangent, b.tangent, f).normalize();
      }
      if (outRight) {
        outRight.lerpVectors(a.right, b.right, f).normalize();
      }
      if (outUp) {
        outUp.lerpVectors(a.up, b.up, f).normalize();
      }
    }

    return { samples, N, worldLen, cumLen, bounds, sampleAt };
  }

  // Smooth Catmull-Rom pit lane connected cleanly to pitEntryFrac and pitExitFrac
  function buildPitCurveCache(circuit, trackCache) {
    const entryU = circuit.pitEntryFrac;
    const exitU = circuit.pitExitFrac;
    const span = ((exitU - entryU) + 1) % 1; // e.g., 0.18..0.20 wrapping across 0.0

    const entryPos = new THREE.Vector3();
    const exitPos = new THREE.Vector3();
    trackCache.sampleAt(entryU, entryPos);
    trackCache.sampleAt(exitU, exitPos);

    // Helper: estimate monotonic progress s ∈ [0,1] along pit entry..exit for an interior pitPoint
    const findTrackU = (wx, wz) => {
      let bestD = Infinity;
      let bestU = 0;
      const s = trackCache.samples;
      for (let i = 0; i < s.length; i += 2) {
        const dx = wx - s[i].pos.x;
        const dz = wz - s[i].pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD) {
          bestD = d2;
          bestU = i / s.length;
        }
      }
      return bestU;
    };

    const unwrapAlongSpan = (u) => {
      let rel = ((u - entryU) + 1) % 1;
      // Handle points slightly behind entryU or slightly ahead of exitU
      if (rel > 0.75) rel -= 1;
      return rel / span;
    };

    const rawPts = circuit.pitPoints.map(([px, py]) => toWorld(px, py, 0));

    // Trim outer pitPoints that overshoot past pitEntryFrac or pitExitFrac so entry/exit merge smoothly
    let startIdx = 0;
    let endIdx = rawPts.length - 1;
    while (startIdx <= endIdx && unwrapAlongSpan(findTrackU(rawPts[startIdx].x, rawPts[startIdx].z)) < 0.06) {
      startIdx++;
    }
    while (endIdx >= startIdx && unwrapAlongSpan(findTrackU(rawPts[endIdx].x, rawPts[endIdx].z)) > 0.90) {
      endIdx--;
    }

    // Build smooth control points anchored at exact track entry and track exit
    let ctrlXZ = [entryPos.clone(), ...rawPts.slice(startIdx, endIdx + 1), exitPos.clone()];

    // Measure sharpest angle; if circuit pitPoints fold back on themselves (e.g. Silverstone hairpin),
    // synthesize a clean sweeping bypass curve across the outer mouth between pitEntry and pitExit.
    let maxTurnDeg = 0;
    for (let i = 1; i < ctrlXZ.length - 1; i++) {
      const ax = ctrlXZ[i].x - ctrlXZ[i - 1].x;
      const az = ctrlXZ[i].z - ctrlXZ[i - 1].z;
      const bx = ctrlXZ[i + 1].x - ctrlXZ[i].x;
      const bz = ctrlXZ[i + 1].z - ctrlXZ[i].z;
      const denom = Math.hypot(ax, az) * Math.hypot(bx, bz) || 1;
      const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / denom));
      const deg = (Math.acos(dot) * 180) / Math.PI;
      if (deg > maxTurnDeg) maxTurnDeg = deg;
    }

    if (maxTurnDeg > 85 || ctrlXZ.length < 3) {
      const apexPos = new THREE.Vector3();
      trackCache.sampleAt(entryU + span * 0.5, apexPos);
      const midX = (entryPos.x + exitPos.x) * 0.5;
      const midZ = (entryPos.z + exitPos.z) * 0.5;
      let dirX = midX - apexPos.x;
      let dirZ = midZ - apexPos.z;
      const dLen = Math.hypot(dirX, dirZ) || 1;
      dirX /= dLen;
      dirZ /= dLen;
      ctrlXZ = [
        entryPos.clone(),
        new THREE.Vector3(midX + dirX * 4.6, 0, midZ + dirZ * 4.6),
        exitPos.clone(),
      ];
    }

    const ctrlPts = ctrlXZ.map((p, i) => {
      const frac = ctrlXZ.length > 1 ? i / (ctrlXZ.length - 1) : 0;
      const elev = getElevation(circuit.id, entryU + frac * span);
      const clearance = 0.025 * Math.sin(frac * Math.PI);
      return new THREE.Vector3(p.x, elev + clearance, p.z);
    });

    const curve = new THREE.CatmullRomCurve3(ctrlPts, false, "centripetal", 0.5);
    const N = 64;
    const spaced = curve.getSpacedPoints(N);

    // Re-enforce monotonic elevation blend at every station so centripetal spline never dips/overshoots Y
    let worldLen = 0;
    const samples = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const yExact = getElevation(circuit.id, entryU + t * span) + 0.025 * Math.sin(t * Math.PI);
      spaced[i].y = yExact;
      if (i > 0) worldLen += spaced[i].distanceTo(spaced[i - 1]);
    }

    for (let i = 0; i <= N; i++) {
      const prev = spaced[Math.max(0, i - 1)];
      const curr = spaced[i];
      const next = spaced[Math.min(N, i + 1)];
      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const flatTan = new THREE.Vector3(tangent.x, 0, tangent.z);
      if (flatTan.lengthSq() < 1e-6) flatTan.set(1, 0, 0);
      else flatTan.normalize();
      const right = new THREE.Vector3().crossVectors(flatTan, _worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();
      samples.push({ pos: curr, tangent, flatTan, right, up });
    }

    function sampleAt(t, outPos, outTan, outRight, outUp) {
      const ct = Math.max(0, Math.min(1, t));
      const fIdx = ct * N;
      const i0 = Math.min(N - 1, Math.floor(fIdx));
      const i1 = i0 + 1;
      const f = fIdx - i0;
      const a = samples[i0];
      const b = samples[i1];
      outPos.lerpVectors(a.pos, b.pos, f);
      if (outTan) outTan.lerpVectors(a.tangent, b.tangent, f).normalize();
      if (outRight) outRight.lerpVectors(a.right, b.right, f).normalize();
      if (outUp) outUp.lerpVectors(a.up, b.up, f).normalize();
    }

    return { samples, N, worldLen, sampleAt, entryU, exitU, span };
  }

  // ===== TERRAIN HEIGHTFIELD (Cradles track, forms rolling Art-of-Rally hills!) =====
  function buildTerrain(circuit, trackCache, pitCache, theme) {
    // Helper: fast distance squared to track centerline + nearest track Y
    const samples = trackCache.samples;
    const step = 3; // sample every 3rd station for blazing-fast terrain baking

    function queryTrackDist(x, z) {
      let minD2 = Infinity;
      let nearY = Infinity;
      for (let i = 0; i < samples.length; i += step) {
        const sp = samples[i].pos;
        const dx = x - sp.x;
        const dz = z - sp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) minD2 = d2;
        // Take the LOWEST track height within corridor so terrain clears underpasses (e.g. Suzuka Figure-8!)
        if (d2 < 196 && sp.y < nearY) nearY = sp.y;
      }
      for (let i = 0; i < pitCache.samples.length; i += 3) {
        const pp = pitCache.samples[i].pos;
        const dx = x - pp.x;
        const dz = z - pp.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) minD2 = d2;
        if (d2 < 144 && pp.y < nearY) nearY = pp.y;
      }
      if (!Number.isFinite(nearY)) nearY = 0;
      return { dist: Math.sqrt(minD2), nearY };
    }

    // Smooth layered trig hills (Art of Rally stylized topography)
    const hillNoise = (x, z) => {
      const n1 = Math.sin(x * 0.024 + 0.7) * Math.cos(z * 0.026 - 0.3);
      const n2 = Math.sin(x * 0.055 - z * 0.042 + 1.9) * 0.45;
      const n3 = Math.cos(x * 0.092 + z * 0.078) * 0.18;
      return n1 + n2 + n3;
    };

    const segX = 88;
    const segZ = 80;
    const sizeW = 420;
    const sizeD = 380;
    const geo = new THREE.PlaneGeometry(sizeW, sizeD, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const posAttr = geo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    const heights = new Float32Array(posAttr.count);
    const cLow = new THREE.Color(theme.grassLow);
    const cMid = new THREE.Color(theme.grassMid);
    const cHigh = new THREE.Color(theme.grassHigh);
    const cRock = new THREE.Color(theme.rockColor);
    const cTmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const { dist, nearY } = queryTrackDist(x, z);
      const cx = x - circuitCenter.x;
      const cz = z - circuitCenter.z;
      const rad = Math.hypot(cx, cz);

      // Gentle rolling basin close to circuit rising into dramatic scenic rim hills further out
      const outerFactor = Math.max(0, Math.min(1, (rad - 68) / 105));
      const baseHills = (hillNoise(x, z) * 0.5 + 0.5) * 14 * theme.hillAmp * outerFactor;
      const rimLift = outerFactor * outerFactor * 20 * theme.hillAmp;
      let y = BASE_GROUND_Y + baseHills + rimLift + hillNoise(x * 1.4, z * 1.4) * 0.9;

      // Circuit-specific land sculpting (coastal bays, island rings, cliffs & infield lakes)
      if (theme.water) {
        if (theme.waterSide === "ring") {
          // Montreal (Île Notre-Dame island surrounded by St. Lawrence River)
          const islandBlend = Math.max(0, Math.min(1, (dist - 12) / 14));
          y = y * (1 - islandBlend) + (theme.waterLevel - 2.3) * islandBlend;
        } else if (theme.waterSide === "west") {
          // Zandvoort North Sea coastline on west side
          if (x < -38 && dist > 11) {
            const b = Math.min(1, (-38 - x) / 22) * Math.min(1, (dist - 11) / 10);
            y = y * (1 - b) + (theme.waterLevel - 2.2) * b;
          }
        } else if (theme.waterSide === "north") {
          // Miami Marina / coastal bay on north side
          if (z < -18 && dist > 11) {
            const b = Math.min(1, (-18 - z) / 20) * Math.min(1, (dist - 11) / 10);
            y = y * (1 - b) + (theme.waterLevel - 2.2) * b;
          }
        } else {
          // Monaco / Baku / Singapore / Jeddah / Abu Dhabi harbor on south/east side
          if (theme.cityStyle === "monaco") {
            const northCliff = Math.max(0, (-28 - z) / 55);
            y += northCliff * northCliff * 32;
          }
          if (z > 14 && dist > 10) {
            const harborBlend = Math.min(1, (z - 14) / 22) * Math.min(1, (dist - 10) / 10);
            y = y * (1 - harborBlend) + (theme.waterLevel - 2.4) * harborBlend;
          }
        }
      }

      if (theme.infieldLake && dist > 12 && Math.hypot(x - 10, z + 6) < 21) {
        const lBlend = Math.max(0, 1 - Math.hypot(x - 10, z + 6) / 21);
        y -= lBlend * 2.6;
      }

      // Smoothly pin terrain just BELOW track embankment within corridor so zero clipping occurs!
      const corridorTarget = nearY - 2.15;
      if (dist < 22) {
        const t = Math.max(0, Math.min(1, (dist - 7.5) / 14.5));
        const smooth = t * t * (3 - 2 * t);
        // Never allow terrain to pop above track bed close to the road
        const safeY = Math.min(y, corridorTarget + (y - corridorTarget) * smooth);
        y = corridorTarget * (1 - smooth) + safeY * smooth;
        if (dist < 7.8) y = Math.min(y, nearY - 1.95);
      }

      posAttr.setY(i, y);
      heights[i] = y;

      // Stylish flat-shaded Art-of-Rally vertex color bands
      const relH = y - BASE_GROUND_Y;
      if (theme.water && y < theme.waterLevel + 0.45) {
        cTmp.setHex(theme.cityStyle === "coastal" || theme.cityStyle === "monaco" ? 0x6e6a61 : 0x7c7465); // harbor quay stone
      } else if (relH < 3.5) {
        cTmp.copy(cLow).lerp(cMid, Math.max(0, relH / 3.5));
      } else if (relH < 13) {
        cTmp.copy(cMid).lerp(cHigh, (relH - 3.5) / 9.5);
      } else {
        cTmp.copy(cHigh).lerp(cRock, Math.min(1, (relH - 13) / 14));
      }
      // Subtle spatial tint variation
      const tint = 0.94 + (hillNoise(x * 2.1, z * 2.1) * 0.06);
      cTmp.multiplyScalar(tint);
      colors[i * 3] = cTmp.r;
      colors[i * 3 + 1] = cTmp.g;
      colors[i * 3 + 2] = cTmp.b;
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    // Fast bilinear height lookup for planting trees/grandstands/cameras solidly on terrain
    terrainFn = (qx, qz) => {
      const fx = ((qx + sizeW / 2) / sizeW) * segX;
      const fz = ((qz + sizeD / 2) / sizeD) * segZ;
      const ix = Math.max(0, Math.min(segX - 1, Math.floor(fx)));
      const iz = Math.max(0, Math.min(segZ - 1, Math.floor(fz)));
      const tx = Math.max(0, Math.min(1, fx - ix));
      const tz = Math.max(0, Math.min(1, fz - iz));
      const stride = segX + 1;
      const h00 = heights[iz * stride + ix];
      const h10 = heights[iz * stride + ix + 1];
      const h01 = heights[(iz + 1) * stride + ix];
      const h11 = heights[(iz + 1) * stride + ix + 1];
      const h0 = h00 + (h10 - h00) * tx;
      const h1 = h01 + (h11 - h01) * tx;
      return h0 + (h1 - h0) * tz;
    };

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
      envMapIntensity: 0.16,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    envGroup.add(mesh);

    // Coastal / harbor water plane
    if (theme.water) {
      const waterGeo = new THREE.PlaneGeometry(460, 420);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMat = new THREE.MeshStandardMaterial({
        color: theme.waterColor,
        roughness: 0.20,
        metalness: 0.35,
        envMapIntensity: 0.55,
        transparent: true,
        opacity: 0.88,
      });
      const water = new THREE.Mesh(waterGeo, waterMat);
      water.position.y = theme.waterLevel;
      water.receiveShadow = true;
      envGroup.add(water);
    }

    // Interlagos / Melbourne subtle scenic infield lake
    if (theme.infieldLake) {
      const lakeGeo = new THREE.CircleGeometry(15.5, 22);
      lakeGeo.rotateX(-Math.PI / 2);
      const lakeMat = new THREE.MeshStandardMaterial({
        color: 0x166d8f,
        roughness: 0.22,
        metalness: 0.30,
        envMapIntensity: 0.50,
      });
      const lake = new THREE.Mesh(lakeGeo, lakeMat);
      lake.position.set(10, BASE_GROUND_Y - 0.15, -6);
      envGroup.add(lake);
    }
  }

  // ===== SOLID GEOMETRY BUILDERS (Guaranteed CCW Outward Normals & Zero Hairpin Folding!) =====
  // Computes per-station maximum safe inner offset on +right / -right sides so ribbons never fold backwards
  function computeSafeOffsets(samples, closed) {
    const n = samples.length;
    const segCount = closed ? n : Math.max(0, n - 1);
    const segMaxPos = new Array(n).fill(Infinity);
    const segMaxNeg = new Array(n).fill(Infinity);

    for (let i = 0; i < segCount; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1e-4) continue;
      const fx = dx / d;
      const fz = dz / d;
      const k = (b.right.x - a.right.x) * fx + (b.right.z - a.right.z) * fz;
      if (k < -1e-4) {
        segMaxPos[i] = (0.76 * d) / (-k);
      } else if (k > 1e-4) {
        segMaxNeg[i] = (0.76 * d) / k;
      }
    }

    const rawPos = new Array(n).fill(Infinity);
    const rawNeg = new Array(n).fill(Infinity);
    for (let i = 0; i < n; i++) {
      if (closed) {
        const prev = (i - 1 + n) % n;
        rawPos[i] = Math.min(segMaxPos[prev], segMaxPos[i]);
        rawNeg[i] = Math.min(segMaxNeg[prev], segMaxNeg[i]);
      } else {
        const p = i > 0 ? segMaxPos[i - 1] : Infinity;
        const c = i < segCount ? segMaxPos[i] : Infinity;
        rawPos[i] = Math.min(p, c);
        const pn = i > 0 ? segMaxNeg[i - 1] : Infinity;
        const cn = i < segCount ? segMaxNeg[i] : Infinity;
        rawNeg[i] = Math.min(pn, cn);
      }
    }

    // One-ring neighbor guard keeps transitions smooth around sharp hairpins
    const safePos = new Array(n);
    const safeNeg = new Array(n);
    for (let i = 0; i < n; i++) {
      const i0 = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
      const i1 = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
      safePos[i] = Math.max(0.18, Math.min(rawPos[i], Math.min(rawPos[i0], rawPos[i1]) * 1.15));
      safeNeg[i] = Math.max(0.18, Math.min(rawNeg[i], Math.min(rawNeg[i0], rawNeg[i1]) * 1.15));
    }
    return { safePos, safeNeg };
  }

  // Builds a flat UV-mapped ribbon along an array of frame samples {pos, right} with hairpin fold clamping
  function buildRibbonUVGeo(samples, halfWidth, closed, yOffset, uRepeatLen) {
    const count = samples.length;
    const rings = closed ? count + 1 : count;
    const { safePos, safeNeg } = computeSafeOffsets(samples, closed);
    const positions = [];
    const uvs = [];
    const indices = [];

    let accLen = 0;
    for (let i = 0; i < rings; i++) {
      const idx = i % count;
      const sp = samples[idx];
      if (i > 0) {
        const prev = samples[(i - 1) % count];
        accLen += sp.pos.distanceTo(prev.pos);
      }
      const v = accLen / uRepeatLen;
      const wL = Math.min(halfWidth, safeNeg[idx]);
      const wR = Math.min(halfWidth, safePos[idx]);
      const lx = sp.pos.x - sp.right.x * wL;
      const ly = sp.pos.y + yOffset;
      const lz = sp.pos.z - sp.right.z * wL;
      const rx = sp.pos.x + sp.right.x * wR;
      const ry = sp.pos.y + yOffset;
      const rz = sp.pos.z + sp.right.z * wR;

      positions.push(lx, ly, lz, rx, ry, rz);
      uvs.push(0, v, 1, v);
    }

    for (let i = 0; i < rings - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Verified CCW upward (+Y) normal: (b-a) x (c-a) = right x fwd = +UP
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // Builds a solid extruded roadbed with sloping side embankments (or thin viaduct slab on bridgeZones like Suzuka!)
  function buildSolidDeckGeo(samples, topHalf, apronHalf, skirtHalf, closed, deckOffset = -0.05, bridgeZones = null) {
    const count = samples.length;
    const rings = closed ? count + 1 : count;
    const { safePos, safeNeg } = computeSafeOffsets(samples, closed);
    const P = 6;
    const positions = [];
    const colors = [];
    const indices = [];

    const cSkirt = new THREE.Color(0x28303d);
    const cApron = new THREE.Color(0x3a4352);
    const cDeck = new THREE.Color(0x202632);
    const cBridge = new THREE.Color(0x64748b);

    const isBridgeU = (u) => {
      if (!bridgeZones) return false;
      for (let b = 0; b < bridgeZones.length; b++) {
        if (u >= bridgeZones[b][0] && u <= bridgeZones[b][1]) return true;
      }
      return false;
    };

    for (let i = 0; i < rings; i++) {
      const idx = i % count;
      const sp = samples[idx];
      const cx = sp.pos.x;
      const cy = sp.pos.y;
      const cz = sp.pos.z;
      const rx = sp.right.x;
      const rz = sp.right.z;

      const onBridge = closed && isBridgeU(idx / count);
      const sHalf = onBridge ? apronHalf + 0.15 : skirtHalf;

      // Clamp outer/inner offsets monotonically on tight hairpins so embankments become clean retaining walls instead of inverting!
      const oTopL = Math.min(topHalf, safeNeg[idx]);
      const oApronL = Math.max(oTopL, Math.min(apronHalf, safeNeg[idx]));
      const oSkirtL = Math.max(oApronL, Math.min(sHalf, safeNeg[idx]));

      const oTopR = Math.min(topHalf, safePos[idx]);
      const oApronR = Math.max(oTopR, Math.min(apronHalf, safePos[idx]));
      const oSkirtR = Math.max(oApronR, Math.min(sHalf, safePos[idx]));

      const lxS = cx - rx * oSkirtL, lzS = cz - rz * oSkirtL;
      const rxS = cx + rx * oSkirtR, rzS = cz + rz * oSkirtR;
      const yBottomL = onBridge ? cy - 0.95 : Math.min(cy - 2.8, terrainFn(lxS, lzS) - 2.4);
      const yBottomR = onBridge ? cy - 0.95 : Math.min(cy - 2.8, terrainFn(rxS, rzS) - 2.4);
      const skirtCol = onBridge ? cBridge : cSkirt;

      const verts = [
        [lxS, yBottomL, lzS, skirtCol],
        [cx - rx * oApronL, cy + deckOffset - 0.12, cz - rz * oApronL, cApron],
        [cx - rx * oTopL, cy + deckOffset, cz - rz * oTopL, cDeck],
        [cx + rx * oTopR, cy + deckOffset, cz + rz * oTopR, cDeck],
        [cx + rx * oApronR, cy + deckOffset - 0.12, cz + rz * oApronR, cApron],
        [rxS, yBottomR, rzS, skirtCol],
      ];

      for (let k = 0; k < P; k++) {
        positions.push(verts[k][0], verts[k][1], verts[k][2]);
        colors.push(verts[k][3].r, verts[k][3].g, verts[k][3].b);
      }
    }

    for (let i = 0; i < rings - 1; i++) {
      for (let k = 0; k < P - 1; k++) {
        const a = i * P + k;
        const b = a + 1;
        const c = (i + 1) * P + k;
        const d = c + 1;
        // Verified outward CCW normals for left skirt, top deck, and right skirt
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // Builds a continuous beveled 3D kerb strip hugging exact track curvature & elevation slope without hairpin folding
  function buildKerbStripGeo(trackCache, uStart, uEnd, side, innerOff, outerOff, height, steps = 20) {
    const kSamples = [];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const u = uStart + (uEnd - uStart) * f;
      const pPos = new THREE.Vector3();
      const pTan = new THREE.Vector3();
      const pRight = new THREE.Vector3();
      trackCache.sampleAt(u, pPos, pTan, pRight);
      kSamples.push({ pos: pPos, tangent: pTan, right: pRight, f });
    }
    const { safePos, safeNeg } = computeSafeOffsets(kSamples, false);

    const positions = [];
    const uvs = [];
    const indices = [];
    const P = 3; // inner edge (flush on road), raised crown, outer bevel (flush on apron)
    let acc = 0;
    for (let i = 0; i <= steps; i++) {
      const sp = kSamples[i];
      if (i > 0) acc += sp.pos.distanceTo(kSamples[i - 1].pos);

      const endFade = Math.min(1, Math.min(sp.f * 7, (1 - sp.f) * 7));
      const h = height * (0.25 + 0.75 * endFade);

      const safeLim = side > 0 ? safePos[i] : safeNeg[i];
      const effInner = Math.min(innerOff, safeLim * 0.90);
      const effOuter = Math.max(effInner + 0.05, Math.min(outerOff, safeLim));
      const midOff = effInner + (effOuter - effInner) * 0.55;
      const pts = side > 0
        ? [
            [effInner, 0.015],
            [midOff, h],
            [effOuter, -0.05],
          ]
        : [
            [-effOuter, -0.05],
            [-midOff, h],
            [-effInner, 0.015],
          ];

      const v = acc / 2.6;
      for (let k = 0; k < P; k++) {
        const off = pts[k][0];
        const dy = pts[k][1];
        positions.push(sp.pos.x + sp.right.x * off, sp.pos.y + dy, sp.pos.z + sp.right.z * off);
        uvs.push(k / (P - 1), v);
      }
    }

    for (let i = 0; i < steps; i++) {
      for (let k = 0; k < P - 1; k++) {
        const a = i * P + k;
        const b = a + 1;
        const c = (i + 1) * P + k;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // ===== BUILD FULL 3D CIRCUIT =====
  function buildTrack3D(circuit, trackLUT, sampleTrack) {
    clearGroup(trackGroup);
    clearGroup(envGroup);
    gantryLights = [];
    builtCircuitId = circuit.id;
    activeTheme = CIRCUIT_THEMES[circuit.id] || CIRCUIT_THEMES.spa;

    // 1. Update Sky Dome & Lighting Palette
    scene.background.setHex(activeTheme.fogColor);
    scene.fog.color.setHex(activeTheme.fogColor);
    scene.fog.density = activeTheme.fogDensity;
    skyMat.uniforms.uZenith.value.setHex(activeTheme.skyZenith);
    skyMat.uniforms.uMid.value.setHex(activeTheme.skyMid);
    skyMat.uniforms.uHorizon.value.setHex(activeTheme.skyHorizon);
    skyMat.uniforms.uSunColor.value.setHex(activeTheme.sunColor);
    skyMat.uniforms.uSunDir.value.set(...activeTheme.sunPos).normalize();
    skyMat.uniforms.uStars.value = activeTheme.stars || 0;
    sunLight.color.setHex(activeTheme.sunColor);
    sunLight.intensity = activeTheme.sunIntensity;
    sunLight.position.set(...activeTheme.sunPos);
    hemiLight.color.setHex(activeTheme.hemiSky);
    hemiLight.groundColor.setHex(activeTheme.hemiGround);
    hemiLight.intensity = activeTheme.night ? 1.15 : 0.92;
    rimLight.color.setHex(activeTheme.rimColor);
    rimLight.intensity = activeTheme.night ? 0.65 : 0.48;

    // Generate circuit-accented gantry banner texture (disposed automatically on circuit switch)
    const gpBannerTex = makeBannerTexture(circuit.gpName || "FM26 GRAND PRIX", "#" + activeTheme.accent.toString(16).padStart(6, "0"));

    // 2. Build exact world-space track & pit caches + dynamic framing & shadow frustum
    trackFrameCache = buildTrackFrameCache(circuit, sampleTrack);
    pitCurveCache = buildPitCurveCache(circuit, trackFrameCache);

    const b = trackFrameCache.bounds;
    circuitCenter.set((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.35, (b.minZ + b.maxZ) * 0.5);
    camLookAt.copy(circuitCenter);

    const halfSpanX = (b.maxX - b.minX) * 0.5;
    const halfSpanZ = (b.maxZ - b.minZ) * 0.5;
    const circuitRadius = Math.max(45, Math.hypot(halfSpanX, halfSpanZ));
    orbitDistTarget = Math.max(92, Math.min(158, circuitRadius * 1.40));
    if (!hasFramedOnce) {
      orbitDist = orbitDistTarget;
      hasFramedOnce = true;
    }

    // Fit directional shadow frustum tightly around this circuit's exact footprint
    const shHalf = Math.min(118, Math.max(66, Math.max(halfSpanX, halfSpanZ) + 18));
    sunLight.position.set(
      circuitCenter.x + activeTheme.sunPos[0],
      circuitCenter.y + activeTheme.sunPos[1],
      circuitCenter.z + activeTheme.sunPos[2]
    );
    if (sunLight.target) {
      sunLight.target.position.copy(circuitCenter);
      if (sunLight.target.updateMatrixWorld) sunLight.target.updateMatrixWorld();
    }
    sunLight.shadow.camera.left = -shHalf;
    sunLight.shadow.camera.right = shHalf;
    sunLight.shadow.camera.top = shHalf;
    sunLight.shadow.camera.bottom = -shHalf;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 320;
    if (sunLight.shadow.camera.updateProjectionMatrix) sunLight.shadow.camera.updateProjectionMatrix();

    // Generate procedural IBL environment matching this circuit's sky/biome
    rebuildEnvIBL(activeTheme);

    // 3. Build sculpted terrain heightfield (sits cleanly beneath track embankments)
    buildTerrain(circuit, trackFrameCache, pitCurveCache, activeTheme);

    // 4. Solid extruded track deck + taludes anchored into terrain (viaduct slab on Suzuka overpass!)
    const deckGeo = buildSolidDeckGeo(trackFrameCache.samples, DECK_TOP_HALF, DECK_APRON_HALF, DECK_SKIRT_HALF, true, -0.05, activeTheme.bridgeZones || null);
    const deckMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.05,
      envMapIntensity: 0.16,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.receiveShadow = true;
    deckMesh.castShadow = true;
    trackGroup.add(deckMesh);

    // 5. Main asphalt surface (baked white boundary lines & racing groove => ZERO z-fighting!)
    const roadGeo = buildRibbonUVGeo(trackFrameCache.samples, ROAD_HALF_WIDTH, true, 0.0, 9.0);
    trackAsphaltMat = new THREE.MeshStandardMaterial({
      map: sharedTextures.asphalt,
      color: 0xd9dde6,
      roughness: 0.80,
      metalness: 0.05,
      envMapIntensity: 0.18,
      polygonOffset: true,
      polygonOffsetFactor: 0,
      polygonOffsetUnits: 0,
    });
    trackAsphaltMat.map.userData = { shared: true };
    const roadMesh = new THREE.Mesh(roadGeo, trackAsphaltMat);
    roadMesh.receiveShadow = true;
    trackGroup.add(roadMesh);

    // 6. Smooth Pit Lane solid deck + asphalt with amber guide line
    const pitDeckGeo = buildSolidDeckGeo(pitCurveCache.samples, PIT_HALF_WIDTH + 0.42, PIT_HALF_WIDTH + 0.95, PIT_HALF_WIDTH + 2.35, false, -0.055);
    const pitDeckMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      envMapIntensity: 0.16,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 2,
    });
    const pitDeckMesh = new THREE.Mesh(pitDeckGeo, pitDeckMat);
    pitDeckMesh.receiveShadow = true;
    trackGroup.add(pitDeckMesh);

    const pitRoadGeo = buildRibbonUVGeo(pitCurveCache.samples, PIT_HALF_WIDTH, false, 0.0, 7.5);
    pitAsphaltMat = new THREE.MeshStandardMaterial({
      map: sharedTextures.pitAsphalt,
      color: 0xddd8d0,
      roughness: 0.80,
      metalness: 0.05,
      envMapIntensity: 0.18,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    pitAsphaltMat.map.userData = { shared: true };
    const pitRoadMesh = new THREE.Mesh(pitRoadGeo, pitAsphaltMat);
    pitRoadMesh.receiveShadow = true;
    trackGroup.add(pitRoadMesh);

    // 7. Continuous sloped 3D Red/White Kerbs along slowZones + outer guardrail barriers
    const kerbMat = new THREE.MeshStandardMaterial({
      map: sharedTextures.kerb,
      roughness: 0.56,
      metalness: 0.05,
      envMapIntensity: 0.22,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    kerbMat.map.userData = { shared: true };
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.5,
      metalness: 0.45,
      envMapIntensity: 0.35,
    });

    const isGuardPointClear = (px, pz, refU) => {
      for (let i = 0; i < trackFrameCache.samples.length; i += 2) {
        let du = Math.abs(i / trackFrameCache.samples.length - (((refU % 1) + 1) % 1));
        if (du > 0.5) du = 1 - du;
        if (du < 0.032) continue;
        const sp = trackFrameCache.samples[i].pos;
        const dx = px - sp.x, dz = pz - sp.z;
        const minT = ROAD_HALF_WIDTH + 0.85;
        if (dx * dx + dz * dz < minT * minT) return false;
      }
      for (let i = 0; i < pitCurveCache.samples.length; i += 2) {
        const pp = pitCurveCache.samples[i].pos;
        const dx = px - pp.x, dz = pz - pp.z;
        if (dx * dx + dz * dz < 9.0) return false;
      }
      return true;
    };

    circuit.slowZones.forEach((z) => {
      for (const side of [-1, 1]) {
        const kGeo = buildKerbStripGeo(trackFrameCache, z.t - z.width, z.t + z.width, side, ROAD_HALF_WIDTH - 0.08, ROAD_HALF_WIDTH + 0.68, 0.13, 18);
        const kMesh = new THREE.Mesh(kGeo, kerbMat);
        kMesh.receiveShadow = true;
        trackGroup.add(kMesh);
      }
      // Subtle low Armco guardrail along outer corner edge (split/skip if intersecting track or pit lane!)
      let guardPts = [];
      const flushGuard = () => {
        if (guardPts.length >= 3) {
          const gCurve = new THREE.CatmullRomCurve3(guardPts);
          const gGeo = new THREE.TubeGeometry(gCurve, Math.max(4, guardPts.length), 0.12, 4, false);
          const gMesh = new THREE.Mesh(gGeo, barrierMat);
          gMesh.castShadow = true;
          trackGroup.add(gMesh);
        }
        guardPts = [];
      };
      for (let s = 0; s <= 12; s++) {
        const u = z.t - z.width + (2 * z.width * s) / 12;
        const p = new THREE.Vector3(), r = new THREE.Vector3();
        trackFrameCache.sampleAt(u, p, null, r);
        const gx = p.x + r.x * (DECK_TOP_HALF + 0.55);
        const gz = p.z + r.z * (DECK_TOP_HALF + 0.55);
        if (isGuardPointClear(gx, gz, u)) {
          guardPts.push(new THREE.Vector3(gx, p.y + 0.32, gz));
        } else {
          flushGuard();
        }
      }
      flushGuard();
    });

    // 8. Crisp checkered Start/Finish Line decal + 22 Starting Grid slots
    buildStartFinishDecals(trackFrameCache);

    // 9. Animated glowing DRS chevron strips (polygonOffset -> zero z-fighting!)
    const drsMat = new THREE.MeshBasicMaterial({
      map: sharedTextures.drs,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -4,
    });
    drsMat.map.userData = { shared: true };

    circuit.drsZones.forEach(([a, b]) => {
      const drsSamples = [];
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const u = a + (b - a) * (i / steps);
        const p = new THREE.Vector3(), r = new THREE.Vector3();
        trackFrameCache.sampleAt(u, p, null, r);
        drsSamples.push({ pos: p, right: r });
      }
      const drsGeo = buildRibbonUVGeo(drsSamples, 0.72, false, 0.032, 6.2);
      trackGroup.add(new THREE.Mesh(drsGeo, drsMat));

      // Sleek DRS activation signboard on track edge
      const bp = new THREE.Vector3(), bt = new THREE.Vector3(), br = new THREE.Vector3(), bu = new THREE.Vector3();
      trackFrameCache.sampleAt(a, bp, bt, br, bu);
      const sign = new THREE.Group();
      sign.position.set(bp.x - br.x * (DECK_TOP_HALF + 0.35), bp.y, bp.z - br.z * (DECK_TOP_HALF + 0.35));
      _mBasis.makeBasis(bt, bu, br);
      sign.quaternion.setFromRotationMatrix(_mBasis);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.8, 0.14), new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6 }));
      pole.position.y = 0.9;
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.7, 1.25), new THREE.MeshBasicMaterial({ color: 0x00e5a0 }));
      board.position.y = 1.95;
      sign.add(pole, board);
      trackGroup.add(sign);
    });

    // 10. Start/Finish Gantry Arch with 5 Live Race Start Lights
    buildGantryAndBuildings(circuit, trackFrameCache, pitCurveCache, gpBannerTex, activeTheme);

    // 11. Instanced scenic pine/cypress trees & light poles safely cleared from track/pit/buildings
    buildSceneryProps(circuit, trackFrameCache, pitCurveCache, activeTheme);

    // Force wet-state material refresh on new track
    lastWetBlend = -1;
  }

  function buildStartFinishDecals(trackCache) {
    // Checkered finish strip spanning [-0.0045 .. +0.0045] around u = 0
    const sfSamples = [];
    for (let i = 0; i <= 6; i++) {
      const u = -0.0045 + (0.009 * i) / 6;
      const p = new THREE.Vector3(), r = new THREE.Vector3();
      trackCache.sampleAt(u, p, null, r);
      sfSamples.push({ pos: p, right: r });
    }
    const sfGeo = buildRibbonUVGeo(sfSamples, ROAD_HALF_WIDTH - 0.15, false, 0.024, 3.2);
    // Clamp V neatly across the full checkered strip
    const uvAttr = sfGeo.attributes.uv;
    for (let i = 0; i <= 6; i++) {
      uvAttr.setY(i * 2, i / 6);
      uvAttr.setY(i * 2 + 1, i / 6);
    }
    uvAttr.needsUpdate = true;
    const sfMat = new THREE.MeshBasicMaterial({
      map: sharedTextures.checkered,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -3,
    });
    sfMat.map.userData = { shared: true };
    trackGroup.add(new THREE.Mesh(sfGeo, sfMat));

    // Painted white F1 starting grid brackets for all 22 cars (matching engine.js initRace!)
    const gridMat = new THREE.MeshBasicMaterial({
      color: 0xe5e7eb,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -3,
    });
    const gs = CAR_VISUAL_SCALE / 0.84;
    const gridLineGeo = new THREE.BoxGeometry(0.14, 0.02, 1.35 * gs);
    const gridSideGeo = new THREE.BoxGeometry(0.95 * gs, 0.02, 0.10);

    const gridGroup = new THREE.Group();
    const gp = new THREE.Vector3(), gt = new THREE.Vector3(), gr = new THREE.Vector3(), gu = new THREE.Vector3();
    for (let idx = 0; idx < 26; idx++) {
      const row = Math.floor(idx / 2);
      const u = -0.008 - row * GRID_ROW_GAP - (idx % 2) * GRID_STAGGER;
      const lat = (idx % 2 === 0 ? -1 : 1) * GRID_LAT * LATERAL_SCALE;
      trackCache.sampleAt(u, gp, gt, gr, gu);
      const slot = new THREE.Group();
      slot.position.set(gp.x + gr.x * lat, gp.y + 0.022, gp.z + gr.z * lat);
      _mBasis.makeBasis(gt, gu, gr);
      slot.quaternion.setFromRotationMatrix(_mBasis);

      const front = new THREE.Mesh(gridLineGeo, gridMat);
      front.position.set(1.05 * gs, 0, 0);
      front.userData = { sharedGeo: true, sharedMat: true };
      const sideL = new THREE.Mesh(gridSideGeo, gridMat);
      sideL.position.set(0.55 * gs, 0, -0.62 * gs);
      sideL.userData = { sharedGeo: true, sharedMat: true };
      const sideR = new THREE.Mesh(gridSideGeo, gridMat);
      sideR.position.set(0.55 * gs, 0, 0.62 * gs);
      sideR.userData = { sharedGeo: true, sharedMat: true };
      slot.add(front, sideL, sideR);
      gridGroup.add(slot);
    }
    trackGroup.add(gridGroup);
  }

  function isAreaClear(x, z, minTrackDist, minPitDist, trackCache, pitCache) {
    const t2 = minTrackDist * minTrackDist;
    const p2 = minPitDist * minPitDist;
    for (let i = 0; i < trackCache.samples.length; i += 2) {
      const sp = trackCache.samples[i].pos;
      const dx = x - sp.x, dz = z - sp.z;
      if (dx * dx + dz * dz < t2) return false;
    }
    for (let i = 0; i < pitCache.samples.length; i += 2) {
      const pp = pitCache.samples[i].pos;
      const dx = x - pp.x, dz = z - pp.z;
      if (dx * dx + dz * dz < p2) return false;
    }
    return true;
  }

  function buildGrandstand(length, depth, height, theme) {
    const grp = new THREE.Group();
    const baseMat = new THREE.MeshStandardMaterial({ color: theme.standColor, roughness: 0.72, metalness: 0.15, envMapIntensity: 0.20 });
    const crowdMat = new THREE.MeshStandardMaterial({ map: sharedTextures.crowd, roughness: 0.85, envMapIntensity: 0.14 });
    crowdMat.map.userData = { shared: true };
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.45, metalness: 0.20, envMapIntensity: 0.28 });
    const accentMat = new THREE.MeshStandardMaterial({ color: theme.accent, roughness: 0.42, envMapIntensity: 0.22 });

    // Solid concrete base extending down cleanly into terrain
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(length, 4.5, depth), baseMat);
    plinth.position.set(0, -2.0, 0);
    grp.add(plinth);

    // Tiered sloped crowd seating face
    const crowdGeo = new THREE.BoxGeometry(length - 0.6, height, depth * 0.72);
    const seating = new THREE.Mesh(crowdGeo, crowdMat);
    seating.position.set(0, height * 0.5, 0.25);
    seating.rotation.x = 0.45;
    seating.castShadow = true;
    seating.receiveShadow = true;
    grp.add(seating);

    // Back wall
    const back = new THREE.Mesh(new THREE.BoxGeometry(length, height + 1.8, 0.7), baseMat);
    back.position.set(0, (height + 1.8) * 0.5, -depth * 0.45);
    back.castShadow = true;
    grp.add(back);

    // Cantilever canopy roof with accent fascia strip
    const roof = new THREE.Mesh(new THREE.BoxGeometry(length + 0.8, 0.35, depth + 1.4), roofMat);
    roof.position.set(0, height + 2.0, 0.35);
    roof.rotation.x = -0.1;
    roof.castShadow = true;
    grp.add(roof);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(length + 0.85, 0.5, 0.25), accentMat);
    fascia.position.set(0, height + 2.35, depth * 0.5 + 0.95);
    grp.add(fascia);

    return grp;
  }

  function buildGantryAndBuildings(circuit, trackCache, pitCache, bannerTex, theme) {
    // 1. Start / Finish Gantry Arch
    const sfP = new THREE.Vector3(), sfT = new THREE.Vector3(), sfR = new THREE.Vector3(), sfU = new THREE.Vector3();
    trackCache.sampleAt(0, sfP, sfT, sfR, sfU);
    const gantry = new THREE.Group();
    gantry.position.copy(sfP);
    _mBasis.makeBasis(sfT, sfU, sfR);
    gantry.quaternion.setFromRotationMatrix(_mBasis);

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e2636, metalness: 0.65, roughness: 0.38 });
    const pL = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7.6, 0.7), steelMat);
    pL.position.set(0, 2.2, -(DECK_TOP_HALF + 0.45));
    pL.castShadow = true;
    const pR = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7.6, 0.7), steelMat);
    pR.position.set(0, 2.2, DECK_TOP_HALF + 0.45);
    pR.castShadow = true;

    const barMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.42, metalness: 0.15 });
    // Box faces: +x, -x, +y, -y, +z, -z -> banner faces both oncoming (-x) and trailing (+x) views
    const gantryMats = [barMat, barMat, steelMat, steelMat, steelMat, steelMat];
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.45, (DECK_TOP_HALF + 0.45) * 2 + 0.9), gantryMats);
    bar.position.set(0, 5.45, 0);
    bar.castShadow = true;
    gantry.add(pL, pR, bar);

    // 5 Race Start Light Pods mounted beneath the gantry bar (centered so bulbs sit flush on both sides)
    gantryLights = [];
    const podMat = new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.4 });
    for (let i = 0; i < 5; i++) {
      const zOff = (i - 2) * 1.15;
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.9, 0.45), podMat);
      pod.position.set(0, 4.3, zOff);
      const bulbMat = new THREE.MeshBasicMaterial({ color: 0x260808 });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 8), bulbMat);
      bulb.position.set(-0.28, 4.22, zOff);
      const bulbBack = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 8), bulbMat);
      bulbBack.position.set(0.28, 4.22, zOff);
      gantry.add(pod, bulb, bulbBack);
      gantryLights.push(bulbMat);
    }
    trackGroup.add(gantry);

    // 2. Pit Garages Canopy along the mid-section of the Pit Lane (side farthest from main track!)
    const midP = new THREE.Vector3(), midT = new THREE.Vector3(), midR = new THREE.Vector3();
    pitCache.sampleAt(0.48, midP, midT, midR);
    // Test which side (+right or -right) is farther from main track
    const posSideX = midP.x + midR.x * 5.2, posSideZ = midP.z + midR.z * 5.2;
    const negSideX = midP.x - midR.x * 5.2, negSideZ = midP.z - midR.z * 5.2;
    const minDist = (px, pz) => {
      let d2 = Infinity;
      for (let i = 0; i < trackCache.samples.length; i += 3) {
        const sp = trackCache.samples[i].pos;
        const dd = (px - sp.x) ** 2 + (pz - sp.z) ** 2;
        if (dd < d2) d2 = dd;
      }
      return d2;
    };
    const pitBuildingSide = minDist(posSideX, posSideZ) >= minDist(negSideX, negSideZ) ? 1 : -1;
    const pbX = midP.x + midR.x * 4.4 * pitBuildingSide;
    const pbZ = midP.z + midR.z * 4.4 * pitBuildingSide;
    const garageBaseY = Math.min(midP.y, Math.max(terrainFn(pbX, pbZ) + 1.0, midP.y - 0.15));
    if (isAreaClear(pbX, pbZ, 4.8, 2.8, trackCache, pitCache)) {
      const garageGrp = new THREE.Group();
      garageGrp.position.set(pbX, garageBaseY, pbZ);
      const yawG = Math.atan2(-midT.z, midT.x);
      garageGrp.rotation.y = yawG + (pitBuildingSide > 0 ? Math.PI : 0);

      const gBody = new THREE.Mesh(
        new THREE.BoxGeometry(15.5, 4.6, 3.8),
        new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.55, metalness: 0.1 })
      );
      gBody.position.y = 0.9;
      gBody.castShadow = true;
      gBody.receiveShadow = true;

      const gRoof = new THREE.Mesh(
        new THREE.BoxGeometry(16.2, 0.45, 4.6),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.35 })
      );
      gRoof.position.y = 3.35;
      gRoof.castShadow = true;

      // Colorful team garage shutters
      const shutterColors = [0xff8000, 0xe8002d, 0x27f4d2, 0x3671c6, 0x229971, 0x1868db, 0xff87bc];
      for (let i = 0; i < shutterColors.length; i++) {
        const bay = new THREE.Mesh(
          new THREE.BoxGeometry(1.75, 1.8, 0.15),
          new THREE.MeshStandardMaterial({ color: shutterColors[i], roughness: 0.5 })
        );
        bay.position.set(-6.0 + i * 2.0, 0.95, 1.92);
        garageGrp.add(bay);
      }

      const gStripe = new THREE.Mesh(
        new THREE.BoxGeometry(16.0, 0.42, 0.2),
        new THREE.MeshStandardMaterial({ color: theme.accent, roughness: 0.4 })
      );
      gStripe.position.set(0, 2.55, 1.95);

      garageGrp.add(gBody, gRoof, gStripe);
      trackGroup.add(garageGrp);
    }

    // 3. Main Grandstand + Secondary Scenic Corner Grandstands (strictly cleared from track & pit!)
    const candidateStands = [
      { u: 0.0, side: 1, off: 9.5, len: 18, h: 4.0 },
      { u: 0.0, side: -1, off: 9.9, len: 16, h: 3.8 },
      { u: 0.25, side: 1, off: 9.5, len: 14, h: 3.4 },
      { u: 0.50, side: -1, off: 9.5, len: 14, h: 3.4 },
      { u: 0.72, side: 1, off: 9.7, len: 13, h: 3.2 },
    ];
    candidateStands.forEach((cs) => {
      const sp = new THREE.Vector3(), st = new THREE.Vector3(), sr = new THREE.Vector3();
      trackCache.sampleAt(cs.u, sp, st, sr);
      const sx = sp.x + sr.x * cs.off * cs.side;
      const sz = sp.z + sr.z * cs.off * cs.side;
      if (!isAreaClear(sx, sz, DECK_TOP_HALF + 3.2, 6.2, trackCache, pitCache)) return;
      if (theme.water && (theme.waterSide === "ring" || (theme.waterSide === "south" && sz > 18) || (theme.waterSide === "north" && sz < -20) || (theme.waterSide === "west" && sx < -40))) return;

      const stand = buildGrandstand(cs.len, 5.2, cs.h, theme);
      const sy = Math.max(terrainFn(sx, sz), sp.y - 0.6);
      stand.position.set(sx, sy, sz);
      // Orient seating face toward the track center
      const toTrack = Math.atan2(sp.x - sx, sp.z - sz);
      stand.rotation.y = toTrack;
      trackGroup.add(stand);
    });

    // 4. Biome-specific urban skyline / glowing night towers / desert grand buildings (1 InstancedMesh!)
    if (theme.cityStyle) {
      const seedB = circuit.id.split("").reduce((a, ch) => a * 17 + ch.charCodeAt(0), 1978);
      const rand = mulberry32(seedB);
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      let bCols = [0xf2ece1, 0xe8d9c5, 0xd8c3aa, 0xe6e8ed, 0xd4a58a];
      let bCount = 26;
      let isEmissive = false;
      if (theme.cityStyle === "neon") {
        bCols = [0x1e293b, 0x0f172a, 0x22d3ee, 0x3b82f6, 0x00e5a0, 0x334155];
        bCount = 36;
        isEmissive = true;
      } else if (theme.cityStyle === "vegas") {
        bCols = [0xec4899, 0x22d3ee, 0xa855f7, 0xfbbf24, 0x1e1b4b, 0xf43f5e];
        bCount = 40;
        isEmissive = true;
      } else if (theme.cityStyle === "skyline") {
        bCols = [0x94a3b8, 0x64748b, 0xcbd5e1, 0x475569, 0xe2e8f0];
        bCount = 24;
      } else if (theme.cityStyle === "coastal") {
        bCols = [0xf1f5f9, 0xdcebf7, 0xfce7d6, 0xc8e4f0, 0xe2e8f0];
        bCount = 28;
      } else if (theme.cityStyle === "desert") {
        bCols = [0xc8a47e, 0xb8926a, 0xd4b592, 0x9c7856];
        bCount = 16;
      }

      const bMat = isEmissive
        ? new THREE.MeshBasicMaterial({ color: 0xffffff })
        : new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.16, envMapIntensity: 0.20 });
      const bMesh = new THREE.InstancedMesh(bGeo, bMat, bCount);
      bMesh.frustumCulled = false;
      bMesh.castShadow = !isEmissive;
      bMesh.receiveShadow = !isEmissive;
      const dummy = new THREE.Object3D();
      let placed = 0;
      for (let t = 0; t < 240 && placed < bCount; t++) {
        let bx, bz;
        if (theme.cityStyle === "monaco") {
          bx = -72 + rand() * 144;
          bz = -68 + rand() * 34;
        } else {
          const ang = rand() * Math.PI * 2;
          const dist = 62 + rand() * 44;
          bx = circuitCenter.x + Math.cos(ang) * dist;
          bz = circuitCenter.z + Math.sin(ang) * dist * 0.85;
        }
        if (theme.water && ((theme.waterSide === "south" && bz > 22) || (theme.waterSide === "north" && bz < -24) || (theme.waterSide === "west" && bx < -44))) continue;
        if (!isAreaClear(bx, bz, 12.5, 10.5, trackCache, pitCache)) continue;
        const bw = 4.2 + rand() * 5.8;
        const bd = 4.0 + rand() * 4.8;
        const bh = (theme.cityStyle === "neon" || theme.cityStyle === "vegas") ? (9 + rand() * 24) : (6 + rand() * 14);
        const by = terrainFn(bx, bz);
        dummy.position.set(bx, by + bh * 0.44, bz);
        dummy.rotation.set(0, (rand() - 0.5) * 0.45, 0);
        dummy.scale.set(bw, bh, bd);
        dummy.updateMatrix();
        bMesh.setMatrixAt(placed, dummy.matrix);
        bMesh.setColorAt(placed, _cA.setHex(bCols[placed % bCols.length]));
        placed++;
      }
      bMesh.count = placed;
      bMesh.instanceMatrix.needsUpdate = true;
      if (bMesh.instanceColor) bMesh.instanceColor.needsUpdate = true;
      envGroup.add(bMesh);
    }
  }

  // Stylized low-poly trees & trackside floodlights using InstancedMesh (blazing fast 60 FPS!)
  function buildSceneryProps(circuit, trackCache, pitCache, theme) {
    const seed = circuit.id.split("").reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7);
    const rand = mulberry32(seed);
    const maxTrees = theme.cityStyle === "desert" || (theme.night && !theme.water) ? 45 : 240;

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.8, 5);
    const crown1Geo = theme.treeStyle === "cypress"
      ? new THREE.ConeGeometry(1.05, 4.6, 6)
      : new THREE.ConeGeometry(1.7, 3.2, 6);
    const crown2Geo = theme.treeStyle === "cypress"
      ? new THREE.ConeGeometry(0.75, 2.8, 6)
      : new THREE.ConeGeometry(1.22, 2.5, 6);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3526, roughness: 0.92, envMapIntensity: 0.14 });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.84, flatShading: true, envMapIntensity: 0.16 });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
    const crowns1 = new THREE.InstancedMesh(crown1Geo, leafMat, maxTrees);
    const crowns2 = new THREE.InstancedMesh(crown2Geo, leafMat, maxTrees);
    trunks.frustumCulled = false;
    crowns1.frustumCulled = false;
    crowns2.frustumCulled = false;
    crowns1.castShadow = true;
    crowns2.castShadow = true;
    crowns1.receiveShadow = true;

    const dummy = new THREE.Object3D();
    let count = 0;
    for (let attempt = 0; attempt < 950 && count < maxTrees; attempt++) {
      const tx = circuitCenter.x + (rand() - 0.5) * 240;
      const tz = circuitCenter.z + (rand() - 0.5) * 210;
      if (theme.water && ((theme.waterSide === "south" && tz > 14) || (theme.waterSide === "north" && tz < -18) || (theme.waterSide === "west" && tx < -38))) continue;
      if (theme.water && theme.waterSide === "ring" && !isAreaClear(tx, tz, 9.5, 8.0, trackCache, pitCache)) continue;
      if (theme.water && theme.waterSide === "ring" && terrainFn(tx, tz) < theme.waterLevel + 0.3) continue;
      if (theme.infieldLake && Math.hypot(tx - 10, tz + 6) < 18) continue;
      if (!isAreaClear(tx, tz, 9.8, 8.2, trackCache, pitCache)) continue;

      const ty = terrainFn(tx, tz);
      const sc = 0.78 + rand() * 0.92;
      const rotY = rand() * Math.PI * 2;
      const leafHex = theme.treeColors[Math.floor(rand() * theme.treeColors.length)];

      dummy.position.set(tx, ty + 0.75 * sc, tz);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      trunks.setMatrixAt(count, dummy.matrix);

      dummy.position.set(tx, ty + (theme.treeStyle === "cypress" ? 3.2 : 2.6) * sc, tz);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      crowns1.setMatrixAt(count, dummy.matrix);
      crowns1.setColorAt(count, _cA.setHex(leafHex));

      dummy.position.set(tx, ty + (theme.treeStyle === "cypress" ? 5.1 : 4.2) * sc, tz);
      dummy.rotation.set(0, rotY + 0.55, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      crowns2.setMatrixAt(count, dummy.matrix);
      crowns2.setColorAt(count, _cB.setHex(leafHex).offsetHSL(0, 0.02, 0.05));

      count++;
    }

    trunks.count = count;
    crowns1.count = count;
    crowns2.count = count;
    trunks.instanceMatrix.needsUpdate = true;
    crowns1.instanceMatrix.needsUpdate = true;
    crowns2.instanceMatrix.needsUpdate = true;
    if (crowns1.instanceColor) crowns1.instanceColor.needsUpdate = true;
    if (crowns2.instanceColor) crowns2.instanceColor.needsUpdate = true;
    envGroup.add(trunks, crowns1, crowns2);

    // Trackside lamp posts / Night stadium floodlights (InstancedMesh)
    const lampCount = theme.lampCount || 24;
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, theme.night ? 6.2 : 4.6, 5);
    const bulbGeo = new THREE.BoxGeometry(theme.night ? 1.15 : 0.55, theme.night ? 0.28 : 0.14, theme.night ? 0.55 : 0.25);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.42, envMapIntensity: 0.30 }), lampCount);
    const bulbs = new THREE.InstancedMesh(bulbGeo, new THREE.MeshBasicMaterial({ color: theme.lampColor || 0xfff3d1 }), lampCount);
    poles.frustumCulled = false;
    bulbs.frustumCulled = false;
    let haloMat = null;
    if (theme.night && sharedTextures.glow) {
      haloMat = new THREE.SpriteMaterial({
        map: sharedTextures.glow,
        color: theme.lampColor || 0xfff3d1,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        fog: true,
      });
      haloMat.map.userData = { shared: true };
    }
    let lPlaced = 0;
    const lp = new THREE.Vector3(), lt = new THREE.Vector3(), lr = new THREE.Vector3();
    for (let i = 0; i < lampCount; i++) {
      const u = i / lampCount;
      const side = i % 2 === 0 ? 1 : -1;
      trackCache.sampleAt(u, lp, lt, lr);
      const lx = lp.x + lr.x * (ROAD_HALF_WIDTH + 1.7) * side;
      const lz = lp.z + lr.z * (ROAD_HALF_WIDTH + 1.7) * side;
      if (!isAreaClear(lx, lz, ROAD_HALF_WIDTH + 1.1, 3.8, trackCache, pitCache)) continue;
      dummy.position.set(lx, lp.y + (theme.night ? 3.0 : 2.2), lz);
      dummy.rotation.set(0, Math.atan2(-lt.z, lt.x), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(lPlaced, dummy.matrix);

      const bx = lx - lr.x * 0.42 * side;
      const by = lp.y + (theme.night ? 6.1 : 4.48);
      const bz = lz - lr.z * 0.42 * side;
      dummy.position.set(bx, by, bz);
      dummy.updateMatrix();
      bulbs.setMatrixAt(lPlaced, dummy.matrix);

      if (haloMat) {
        const halo = new THREE.Sprite(haloMat);
        halo.position.set(bx, by, bz);
        halo.scale.set(3.6, 3.6, 1);
        envGroup.add(halo);
      }
      lPlaced++;
    }
    if (haloMat && lPlaced === 0) haloMat.dispose();
    poles.count = lPlaced;
    bulbs.count = lPlaced;
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    envGroup.add(poles, bulbs);
  }

  // ===== SHARED F1 CAR GEOMETRIES & ASSETS =====
  function mergeBufferGeos(parts) {
    const clones = [];
    let totalPosLen = 0;
    let totalNormLen = 0;
    for (let i = 0; i < parts.length; i++) {
      const { geo, x = 0, y = 0, z = 0, rz = 0 } = parts[i];
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (rz) g.rotateZ(rz);
      if (x || y || z) g.translate(x, y, z);
      if (!g.attributes.normal) g.computeVertexNormals();
      totalPosLen += g.attributes.position.array.length;
      totalNormLen += g.attributes.normal.array.length;
      clones.push(g);
    }
    const posArr = new Float32Array(totalPosLen);
    const normArr = new Float32Array(totalNormLen);
    let posOff = 0;
    let normOff = 0;
    for (let i = 0; i < clones.length; i++) {
      const g = clones[i];
      const p = g.attributes.position.array;
      const n = g.attributes.normal.array;
      posArr.set(p, posOff);
      normArr.set(n, normOff);
      posOff += p.length;
      normOff += n.length;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(normArr, 3));
    return merged;
  }

  function ensureSharedCarAssets() {
    if (sharedCarAssets) return sharedCarAssets;

    // 1. Sharp sculpted F1 nose + monocoque profile (Extrude along Z, centered)
    const hullShape = new THREE.Shape();
    hullShape.moveTo(2.05, 0.19);  // sharp front nose tip
    hullShape.lineTo(1.20, 0.30);  // sloped nose cone
    hullShape.lineTo(0.45, 0.56);  // cockpit bulkhead lip
    hullShape.lineTo(-0.35, 0.56); // cockpit opening rim
    hullShape.lineTo(-0.55, 0.88); // airbox peak
    hullShape.lineTo(-1.42, 0.72); // dorsal shark fin slope
    hullShape.lineTo(-1.68, 0.30); // rear crash structure
    hullShape.lineTo(-1.68, 0.16); // underfloor rear
    hullShape.lineTo(1.90, 0.14);  // nose underside
    hullShape.closePath();

    const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.56,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.05,
      bevelSegments: 2,
    });
    hullGeo.translate(0, 0, -0.28);

    // 2. Tapered sculpted nose fairing (sharper wedge in front)
    const noseConeGeo = new THREE.ConeGeometry(0.24, 1.35, 4);
    noseConeGeo.rotateZ(-Math.PI / 2);
    noseConeGeo.rotateX(Math.PI / 4);
    noseConeGeo.scale(1.0, 0.52, 0.95);

    // 3. Sculpted sidepod profile (swept-back coke-bottle shape)
    const podShape = new THREE.Shape();
    podShape.moveTo(0.58, 0.18);
    podShape.lineTo(0.52, 0.50);
    podShape.quadraticCurveTo(-0.15, 0.54, -0.95, 0.34);
    podShape.lineTo(-1.28, 0.22);
    podShape.lineTo(-1.28, 0.14);
    podShape.lineTo(0.58, 0.14);
    podShape.closePath();
    const podGeo = new THREE.ExtrudeGeometry(podShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.035,
      bevelSegments: 2,
    });
    podGeo.translate(0, 0, -0.17);

    // 4. Curved Halo arc (TorusGeometry oriented with apex pointing FORWARD +X over cockpit)
    const haloArcGeo = new THREE.TorusGeometry(0.31, 0.04, 6, 14, Math.PI * 1.15);
    haloArcGeo.rotateX(Math.PI / 2);
    haloArcGeo.rotateY(Math.PI * 0.575);

    // 5. Front & Rear wheels + compound sidewall rings + alloy rims
    const fTireGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.32, 14);
    fTireGeo.rotateX(Math.PI / 2);
    const rTireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.44, 14);
    rTireGeo.rotateX(Math.PI / 2);
    const fRingGeo = new THREE.TorusGeometry(0.245, 0.028, 6, 16);
    const rRingGeo = new THREE.TorusGeometry(0.265, 0.032, 6, 16);
    const fRimGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.34, 8);
    fRimGeo.rotateX(Math.PI / 2);
    const rRimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.46, 8);
    rRimGeo.rotateX(Math.PI / 2);

    // 6. Wings, floor, endplates, helmet, shadow quad, rain spray cone
    const floorGeo = new THREE.BoxGeometry(3.15, 0.07, 1.56);
    const fWingGeo = new THREE.BoxGeometry(0.46, 0.07, 1.94);
    const fEndplateGeo = new THREE.BoxGeometry(0.56, 0.24, 0.06);
    const rWingMainGeo = new THREE.BoxGeometry(0.34, 0.08, 1.38);
    const rWingFlapGeo = new THREE.BoxGeometry(0.28, 0.07, 1.36);
    const rEndplateGeo = new THREE.BoxGeometry(0.58, 0.56, 0.06);
    const rPillarGeo = new THREE.BoxGeometry(0.24, 0.52, 0.08);
    const haloPillarGeo = new THREE.BoxGeometry(0.08, 0.34, 0.06);
    const intakeGeo = new THREE.BoxGeometry(0.16, 0.22, 0.30);
    const helmetGeo = new THREE.SphereGeometry(0.17, 10, 8);
    const tCamGeo = new THREE.BoxGeometry(0.22, 0.06, 0.38);
    const rainLightGeo = new THREE.BoxGeometry(0.08, 0.24, 0.18);
    const sharkFinGeo = new THREE.BoxGeometry(0.88, 0.32, 0.05);
    const shadowGeo = new THREE.PlaneGeometry(4.6, 2.55);
    shadowGeo.rotateX(-Math.PI / 2);
    const sprayGeo = new THREE.ConeGeometry(0.85, 3.8, 7, 1, true);
    sprayGeo.rotateZ(-Math.PI / 2);
    sprayGeo.translate(-3.4, 0.42, 0);

    const darkCarbonMat = new THREE.MeshStandardMaterial({ color: 0x10141c, roughness: 0.62, metalness: 0.35 });
    const tireRubberMat = new THREE.MeshStandardMaterial({ color: 0x181b22, roughness: 0.88, metalness: 0.04 });
    const rimMetalMat = new THREE.MeshStandardMaterial({ color: 0x9aa5b5, roughness: 0.32, metalness: 0.82 });
    const carShadowMat = new THREE.MeshBasicMaterial({
      map: sharedTextures.carShadow,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const sprayMat = new THREE.MeshBasicMaterial({
      color: 0xcbe4ff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    [darkCarbonMat, tireRubberMat, rimMetalMat, carShadowMat, sprayMat].forEach((m) => {
      m.userData = { shared: true };
    });

    const mergedBodyGeo = mergeBufferGeos([
      { geo: hullGeo, x: 0, y: 0, z: 0 },
      { geo: noseConeGeo, x: 1.52, y: 0.24, z: 0 },
      { geo: sharkFinGeo, x: -0.98, y: 0.72, z: 0 },
      { geo: podGeo, x: 0, y: 0, z: -0.42 },
      { geo: podGeo, x: 0, y: 0, z: 0.42 },
      { geo: fWingGeo, x: 1.94, y: 0.15, z: 0 },
      { geo: rEndplateGeo, x: -1.62, y: 0.74, z: -0.70 },
      { geo: rEndplateGeo, x: -1.62, y: 0.74, z: 0.70 },
    ]);

    const mergedCarbonGeo = mergeBufferGeos([
      { geo: floorGeo, x: -0.08, y: 0.14, z: 0 },
      { geo: intakeGeo, x: 0.55, y: 0.34, z: -0.43 },
      { geo: intakeGeo, x: 0.55, y: 0.34, z: 0.43 },
      { geo: fEndplateGeo, x: 1.92, y: 0.24, z: -0.96 },
      { geo: fEndplateGeo, x: 1.92, y: 0.24, z: 0.96 },
      { geo: rPillarGeo, x: -1.58, y: 0.56, z: 0 },
      { geo: rWingMainGeo, x: -1.60, y: 0.72, z: 0 },
      { geo: haloArcGeo, x: -0.08, y: 0.76, z: 0, rz: -0.10 },
      { geo: haloPillarGeo, x: 0.24, y: 0.61, z: 0, rz: 0.24 },
    ]);

    const mergedTiresGeo = mergeBufferGeos([
      { geo: fTireGeo, x: 1.24, y: 0.33, z: -0.84 },
      { geo: fTireGeo, x: 1.24, y: 0.33, z: 0.84 },
      { geo: rTireGeo, x: -1.16, y: 0.36, z: -0.88 },
      { geo: rTireGeo, x: -1.16, y: 0.36, z: 0.88 },
    ]);

    const mergedRimsGeo = mergeBufferGeos([
      { geo: fRimGeo, x: 1.24, y: 0.33, z: -0.84 },
      { geo: fRimGeo, x: 1.24, y: 0.33, z: 0.84 },
      { geo: rRimGeo, x: -1.16, y: 0.36, z: -0.88 },
      { geo: rRimGeo, x: -1.16, y: 0.36, z: 0.88 },
    ]);

    const mergedRingsGeo = mergeBufferGeos([
      { geo: fRingGeo, x: 1.24, y: 0.33, z: -0.84 - 0.168 },
      { geo: fRingGeo, x: 1.24, y: 0.33, z: 0.84 + 0.168 },
      { geo: rRingGeo, x: -1.16, y: 0.36, z: -0.88 - 0.228 },
      { geo: rRingGeo, x: -1.16, y: 0.36, z: 0.88 + 0.228 },
    ]);

    sharedCarAssets = {
      hullGeo, noseConeGeo, podGeo, haloArcGeo,
      fTireGeo, rTireGeo, fRingGeo, rRingGeo, fRimGeo, rRimGeo,
      floorGeo, fWingGeo, fEndplateGeo, rWingMainGeo, rWingFlapGeo,
      rEndplateGeo, rPillarGeo, haloPillarGeo, intakeGeo, helmetGeo,
      tCamGeo, rainLightGeo, sharkFinGeo, shadowGeo, sprayGeo,
      mergedBodyGeo, mergedCarbonGeo, mergedTiresGeo, mergedRimsGeo, mergedRingsGeo,
      darkCarbonMat, tireRubberMat, rimMetalMat, carShadowMat, sprayMat,
    };
    return sharedCarAssets;
  }

  function makeTagSprite(code, bgColor, posNum, isPlayer, tireHex, inPit) {
    const c = document.createElement("canvas");
    c.width = 196;
    c.height = 56;
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      depthTest: false,
      transparent: true,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(isPlayer ? 5.6 : 4.9, isPlayer ? 1.6 : 1.4, 1);
    sp.position.y = isPlayer ? 2.55 : 2.35;
    sp.renderOrder = isPlayer ? 20 : 12;
    drawTagCanvas(c, code, bgColor, posNum, isPlayer, tireHex, inPit);
    sp.userData = { canvas: c, lastKey: `${code}|${bgColor}|${posNum}|${isPlayer}|${tireHex}|${inPit ? 1 : 0}` };
    return sp;
  }

  function drawTagCanvas(c, code, bgColor, posNum, isPlayer, tireHex, inPit) {
    const g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    const isLightBg = isLightColor(bgColor);

    // Pill shadow + rounded dark broadcast plate
    g.fillStyle = "rgba(7, 10, 16, 0.90)";
    g.beginPath();
    g.roundRect(4, 6, 188, 44, 10);
    g.fill();

    // Left position badge in team color (WCAG luminance-aware text color)
    g.fillStyle = bgColor;
    g.beginPath();
    g.roundRect(6, 8, 52, 40, 8);
    g.fill();

    g.font = '900 22px "Barlow Condensed", "Arial Black", sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = isLightBg ? "#0b0d12" : "#ffffff";
    g.fillText(posNum > 0 ? `P${posNum}` : "•", 32, 29);

    // Driver 3-letter code
    g.font = '900 24px "Barlow Condensed", "Arial Black", sans-serif';
    g.fillStyle = isPlayer ? "#ffffff" : "#dde6f5";
    g.fillText(code, 102, 29);

    // Right status indicator: amber PIT pill when in pit lane, else live tire compound dot
    if (inPit) {
      g.fillStyle = "#ff9f1c";
      g.beginPath();
      g.roundRect(140, 15, 44, 26, 6);
      g.fill();
      g.font = '900 17px "Barlow Condensed", "Arial Black", sans-serif';
      g.fillStyle = "#0b0d12";
      g.fillText("PIT", 162, 29);
    } else {
      g.fillStyle = tireHex || "#f2f4f8";
      g.beginPath();
      g.arc(165, 28, 10, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.65)";
      g.lineWidth = 2.5;
      g.stroke();
    }

    // Outer highlight stroke
    g.strokeStyle = isPlayer ? bgColor : "rgba(255,255,255,0.45)";
    g.lineWidth = isPlayer ? 3.5 : 2;
    g.beginPath();
    g.roundRect(4, 6, 188, 44, 10);
    g.stroke();
  }

  function tagShared(mesh) {
    mesh.userData = { sharedGeo: true, sharedMat: true };
    return mesh;
  }

  function createF1CarMesh(car, posNum) {
    const A = ensureSharedCarAssets();
    const grp = new THREE.Group();

    const bodyMat = new THREE.MeshStandardMaterial({
      color: car.color,
      roughness: 0.30,
      metalness: 0.38,
      envMapIntensity: 0.68,
    });
    const rearWingMat = new THREE.MeshStandardMaterial({
      color: 0x151b26,
      emissive: 0x000000,
      emissiveIntensity: 1.5,
      roughness: 0.35,
      metalness: 0.35,
    });
    const sideWallMat = new THREE.MeshBasicMaterial({
      color: getTireColorHex(car.tire),
    });
    const rainLightMat = new THREE.MeshBasicMaterial({
      color: 0x2a0808,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: car.secondaryColor || (car.isPlayer ? 0xffffff : 0xfacc15),
      roughness: 0.22,
      metalness: 0.2,
    });
    const tCamMat = new THREE.MeshBasicMaterial({
      color: car.num % 2 === 0 ? 0xfacc15 : 0x1f2937,
    });

    // Soft ambient-occlusion shadow quad flush under floor
    const shadow = tagShared(new THREE.Mesh(A.shadowGeo, A.carShadowMat));
    shadow.position.set(0.05, 0.035, 0);
    grp.add(shadow);

    // Merged static body mesh (sole shadow caster per F1 car)
    const bodyMesh = new THREE.Mesh(A.mergedBodyGeo, bodyMat);
    bodyMesh.userData = { sharedGeo: true };
    bodyMesh.castShadow = true;
    grp.add(bodyMesh);

    // Merged static carbon aero/floor/halo
    const carbonMesh = tagShared(new THREE.Mesh(A.mergedCarbonGeo, A.darkCarbonMat));
    grp.add(carbonMesh);

    // Merged static tires, alloy rims & live compound Pirelli rings
    const tiresMesh = tagShared(new THREE.Mesh(A.mergedTiresGeo, A.tireRubberMat));
    grp.add(tiresMesh);

    const rimsMesh = tagShared(new THREE.Mesh(A.mergedRimsGeo, A.rimMetalMat));
    grp.add(rimsMesh);

    const ringsMesh = new THREE.Mesh(A.mergedRingsGeo, sideWallMat);
    ringsMesh.userData = { sharedGeo: true };
    grp.add(ringsMesh);

    // Animated DRS upper flap
    const rFlap = new THREE.Mesh(A.rWingFlapGeo, rearWingMat);
    rFlap.userData = { sharedGeo: true };
    rFlap.position.set(-1.66, 0.90, 0);
    grp.add(rFlap);

    // Driver Helmet, T-Cam & FIA rear blinking rain light
    const helmet = new THREE.Mesh(A.helmetGeo, helmetMat);
    helmet.userData = { sharedGeo: true };
    helmet.position.set(-0.18, 0.69, 0);
    grp.add(helmet);

    const tCam = new THREE.Mesh(A.tCamGeo, tCamMat);
    tCam.userData = { sharedGeo: true };
    tCam.position.set(-0.56, 0.99, 0);
    grp.add(tCam);

    const rainLight = new THREE.Mesh(A.rainLightGeo, rainLightMat);
    rainLight.userData = { sharedGeo: true };
    rainLight.position.set(-1.75, 0.30, 0);
    grp.add(rainLight);

    // Subtle rain spray wake behind car (visible only in wet weather!)
    const spray = tagShared(new THREE.Mesh(A.sprayGeo, A.sprayMat));
    spray.visible = false;
    grp.add(spray);

    const tagSprite = makeTagSprite(car.code, car.color, posNum, car.isPlayer, getTireColorHex(car.tire), car.pitState !== "TRACK");
    tagSprite.scale.multiplyScalar(1 / CAR_VISUAL_SCALE);
    tagSprite.visible = car.isPlayer;
    grp.add(tagSprite);

    grp.scale.setScalar(CAR_VISUAL_SCALE);
    carsGroup.add(grp);
    return {
      group: grp,
      bodyMat,
      rearWingMat,
      rFlap,
      sideWallMat,
      rainLightMat,
      helmetMat,
      spray,
      tagSprite,
      lastTire: car.tire,
      lastBodyColor: car.color,
      lastSecColor: car.secondaryColor || "",
      lastWingColor: "#151b26",
      phaseOffset: (car.num || 1) * 0.37,
      smoothLat: null,
      tagYOff: 0,
    };
  }

  function ensureSafetyCar() {
    if (scMesh) return scMesh;
    const A = ensureSharedCarAssets();
    const grp = new THREE.Group();

    const silverMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.72, roughness: 0.22 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.15 });
    const lightLMat = new THREE.MeshBasicMaterial({ color: 0xff9f1c });
    const lightRMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2b2b });

    const shadow = tagShared(new THREE.Mesh(A.shadowGeo, A.carShadowMat));
    shadow.position.y = 0.035;
    grp.add(shadow);

    // Sculpted GT coupe lower body
    const lower = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.56, 1.66), silverMat);
    lower.position.set(0, 0.48, 0);
    lower.castShadow = true;
    grp.add(lower);

    // Sloped hood & cabin roof
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.48, 1.38), glassMat);
    cabin.position.set(-0.22, 0.92, 0);
    cabin.castShadow = true;
    grp.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.1, 1.3), silverMat);
    roof.position.set(-0.26, 1.18, 0);
    grp.add(roof);

    // Rear spoiler & tail lights
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 1.56), A.darkCarbonMat);
    spoiler.position.set(-1.72, 0.95, 0);
    const tailBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 1.38), tailMat);
    tailBar.position.set(-1.91, 0.56, 0);
    grp.add(spoiler, tailBar);

    // Alternating amber roof lightbar
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 1.0), A.darkCarbonMat);
    barBase.position.set(-0.18, 1.25, 0);
    const podL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.36), lightLMat);
    podL.position.set(-0.18, 1.33, -0.32);
    const podR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.36), lightRMat);
    podR.position.set(-0.18, 1.33, 0.32);
    grp.add(barBase, podL, podR);

    // 4 wheels
    [[1.22, 0.34, -0.82], [1.22, 0.34, 0.82], [-1.22, 0.34, -0.82], [-1.22, 0.34, 0.82]].forEach(([wx, wy, wz]) => {
      const w = tagShared(new THREE.Mesh(A.fTireGeo, A.tireRubberMat));
      w.position.set(wx, wy, wz);
      w.castShadow = true;
      grp.add(w);
      const rm = tagShared(new THREE.Mesh(A.fRimGeo, A.rimMetalMat));
      rm.position.set(wx, wy, wz);
      grp.add(rm);
    });

    grp.userData.lightLMat = lightLMat;
    grp.userData.lightRMat = lightRMat;
    grp.scale.setScalar(CAR_VISUAL_SCALE);
    grp.visible = false;
    scene.add(grp);
    scMesh = grp;
    return grp;
  }

  // ===== EXACT 3D SURFACE ORIENTATION (Pitch + Yaw matching wheel contact!) =====
  function placeOnTrack3D(obj, cache, u, lateralWorld, isClosed) {
    const halfWB = (1.20 * CAR_VISUAL_SCALE) / Math.max(10, cache.worldLen);
    if (isClosed) {
      cache.sampleAt(u, _vA, _vFwd, _vRight, _vUp);
      cache.sampleAt(u - halfWB, _vB);
      cache.sampleAt(u + halfWB, _vC);
    } else {
      cache.sampleAt(u, _vA, _vFwd, _vRight, _vUp);
      cache.sampleAt(Math.max(0, u - halfWB), _vB);
      cache.sampleAt(Math.min(1, u + halfWB), _vC);
    }

    // Slope vector directly between rear axle and front axle contact points
    _vD.subVectors(_vC, _vB);
    if (_vD.lengthSq() < 1e-6) _vD.copy(_vFwd);
    else _vD.normalize();

    const flatLen = Math.hypot(_vD.x, _vD.z);
    if (flatLen > 1e-4) {
      _vRight.set(-_vD.z / flatLen, 0, _vD.x / flatLen);
    }
    _vUp.crossVectors(_vRight, _vD).normalize();

    // Prevent middle floor from sinking into crests or dipping into Eau Rouge trough
    const surfY = Math.max(_vA.y, 0.5 * (_vB.y + _vC.y)) + 0.02;
    obj.position.set(_vA.x + _vRight.x * lateralWorld, surfY, _vA.z + _vRight.z * lateralWorld);
    _mBasis.makeBasis(_vD, _vUp, _vRight);
    obj.quaternion.setFromRotationMatrix(_mBasis);

    return _vD; // return live 3D forward vector
  }

  function setCameraMode(mode) {
    focusedCarId = null;
    if (mode !== camMode) {
      prevCamMode = camMode;
      camMode = mode;
      if (mode !== "orbit") chaseInitialized = false;
    }
  }

  function focusDriver(carId) {
    if (carId === null || carId === undefined) return;
    prevCamMode = camMode;
    focusedCarId = carId;
    camMode = "driver";
    // Keep chaseHeading intact when switching between drivers so camera glides smoothly without snapping!
    if (prevCamMode === "orbit") chaseInitialized = false;
  }

  function updateWeatherAtmosphere(isWet, dt, nowSec) {
    const targetWet = isWet ? 1 : 0;
    if (lastWetBlend < 0) wetBlend = targetWet;
    else wetBlend = damp(wetBlend, targetWet, 2.2, dt);

    if (Math.abs(wetBlend - lastWetBlend) > 0.004 || lastWetBlend < 0) {
      lastWetBlend = wetBlend;
      const t = activeTheme;

      // Blend sky, fog, and sun from crisp dry atmosphere to moody stormy rain
      skyMat.uniforms.uZenith.value.copy(_cA.setHex(t.skyZenith)).lerp(_cB.setHex(0x16202e), wetBlend * 0.85);
      skyMat.uniforms.uMid.value.copy(_cA.setHex(t.skyMid)).lerp(_cB.setHex(0x28384c), wetBlend * 0.82);
      skyMat.uniforms.uHorizon.value.copy(_cA.setHex(t.skyHorizon)).lerp(_cB.setHex(0x475a6f), wetBlend * 0.82);
      skyMat.uniforms.uSunGlow.value = (t.night ? 0.35 : 0.72) * (1 - wetBlend * 0.88);
      skyMat.uniforms.uStars.value = (t.stars || 0) * (1 - wetBlend * 0.9);

      scene.fog.color.copy(_cA.setHex(t.fogColor)).lerp(_cB.setHex(0x263547), wetBlend * 0.85);
      scene.background.copy(scene.fog.color);
      scene.fog.density = t.fogDensity + wetBlend * 0.0020;

      sunLight.intensity = t.sunIntensity * (1 - wetBlend * 0.42);
      hemiLight.intensity = (t.night ? 1.15 : 0.92) - wetBlend * 0.14;

      if (trackAsphaltMat) {
        trackAsphaltMat.color.copy(_cA.setHex(0xd9dde6)).lerp(_cB.setHex(0x8fa3bd), wetBlend);
        trackAsphaltMat.roughness = 0.80 - wetBlend * 0.46; // subtle realistic wet sheen
        trackAsphaltMat.metalness = 0.05 + wetBlend * 0.19;
        trackAsphaltMat.envMapIntensity = 0.18 + wetBlend * 0.54;
      }
      if (pitAsphaltMat) {
        pitAsphaltMat.color.copy(_cA.setHex(0xddd8d0)).lerp(_cB.setHex(0x8a9bb0), wetBlend);
        pitAsphaltMat.roughness = 0.80 - wetBlend * 0.40;
        pitAsphaltMat.envMapIntensity = 0.18 + wetBlend * 0.46;
      }
    }

    // Subtle animated scrolling on DRS green chevrons
    if (drsTex) {
      drsTex.offset.y = -(nowSec * 0.9) % 1;
    }

    // Update 3D rain streaks centered around the camera target focus
    if (rainLines) {
      rainLines.visible = wetBlend > 0.08;
      if (rainLines.visible) {
        rainLines.material.opacity = 0.46 * wetBlend;
        const pos = rainLines.geometry.attributes.position.array;
        const count = rainVel.length;
        const cx = camLookAt.x;
        const cz = camLookAt.z;
        for (let i = 0; i < count; i++) {
          let ry = rainBasePos[i * 3 + 1] - rainVel[i] * dt;
          if (ry < -4) ry = 54 + Math.random() * 12;
          rainBasePos[i * 3 + 1] = ry;

          const rx = cx + rainBasePos[i * 3];
          const rz = cz + rainBasePos[i * 3 + 2];
          const o = i * 6;
          pos[o] = rx;
          pos[o + 1] = ry;
          pos[o + 2] = rz;
          pos[o + 3] = rx - 0.55;
          pos[o + 4] = ry - 2.3;
          pos[o + 5] = rz + 0.35;
        }
        rainLines.geometry.attributes.position.needsUpdate = true;
      }
    }
  }

  function updateStartGantryLights(state, nowMs) {
    if (!gantryLights.length) return;
    if (!state || state.phase === "RACING" || state.phase === "FINISHED") {
      if (state && state.redFlag) {
        const blink = Math.floor(nowMs / 250) % 2 === 0;
        gantryLights.forEach((m) => m.color.setHex(blink ? 0xff1e1e : 0x3b0808));
      } else if (state && (state.safetyCar || state.vsc)) {
        const blink = Math.floor(nowMs / 300) % 2 === 0;
        gantryLights.forEach((m) => m.color.setHex(blink ? 0xffa500 : 0x3d2400));
      } else {
        gantryLights.forEach((m) => m.color.setHex(0x00e5a0));
      }
    } else if (state.phase === "LIGHTS") {
      // Exact sync with HUD start gantry when engine exposes state.lightsStep (0..5)
      const activeCount = typeof state.lightsStep === "number"
        ? state.lightsStep
        : Math.min(5, Math.floor((nowMs % 3500) / 550) + 1);
      gantryLights.forEach((m, idx) => {
        m.color.setHex(idx < activeCount ? 0xff1e1e : 0x260808);
      });
    }
  }

  // Screen-space de-overlap for visible driver tags (stable sort + smooth vertical glide, zero flicker)
  function declutterVisibleTags(dt) {
    if (tagProjList.length === 0) return;
    tagProjList.sort((a, b) => {
      if (a.isPlayer !== b.isPlayer) return b.isPlayer ? 1 : -1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    for (let i = 0; i < tagProjList.length; i++) {
      tagProjList[i].targetYOff = 0;
    }
    for (let i = 0; i < tagProjList.length; i++) {
      const a = tagProjList[i];
      for (let j = i + 1; j < tagProjList.length; j++) {
        const b = tagProjList[j];
        const minDx = Math.max(0.085, (a.ndcW + b.ndcW) * 0.52);
        const minDy = Math.max(0.055, (a.ndcH + b.ndcH) * 0.58);
        if (Math.abs(a.sx - b.sx) < minDx && Math.abs(a.sy - b.sy) < minDy) {
          b.targetYOff += (b.worldH * 1.18) / CAR_VISUAL_SCALE;
          b.sy += minDy;
        }
      }
    }
    for (let i = 0; i < tagProjList.length; i++) {
      const item = tagProjList[i];
      item.entry.tagYOff = damp(item.entry.tagYOff, item.targetYOff, 10, dt);
      item.sprite.position.y += item.entry.tagYOff;
    }
  }

  // ===== T-34 EXPLOSION & WRECK SMOKE FX =====
  function ensureExplosionResources() {
    if (!sharedExpSphereGeo) {
      sharedExpSphereGeo = new THREE.SphereGeometry(1, 10, 8);
    }
    if (!sharedExpRingGeo) {
      sharedExpRingGeo = new THREE.RingGeometry(0.4, 1.0, 16);
      sharedExpRingGeo.rotateX(-Math.PI / 2);
    }
    if (!explosionsGroup && scene) {
      explosionsGroup = new THREE.Group();
      scene.add(explosionsGroup);
    }
  }

  // kind: "wreck" (default, dark wreck smoke), "tyre" (light grey slip smoke), "limp" (small dark puff)
  function spawnSmokePuff(pos, kind = "wreck") {
    if (!explosionsGroup) return;
    ensureExplosionResources();
    const isWreck = kind === "wreck";
    const isScreen = kind === "screen";
    const color = kind === "tyre" ? 0xbfc5cf : kind === "limp" ? 0x1a1d24 : isScreen ? 0xd5d9e0 : 0x262b34;
    const op = isWreck ? 0.68 : isScreen ? 0.5 : 0.35;
    const life = isWreck ? 1.4 : isScreen ? 1.6 : 0.8;
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: op,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(sharedExpSphereGeo, mat);
    mesh.userData.sharedGeo = true;
    mesh.position.set(
      pos.x + (Math.random() - 0.5) * 0.6,
      pos.y + 0.35 + Math.random() * 0.25,
      pos.z + (Math.random() - 0.5) * 0.6
    );
    const s0 = (isWreck ? 0.28 : isScreen ? 0.34 : kind === "tyre" ? 0.22 : 0.14) + Math.random() * (isWreck ? 0.22 : isScreen ? 0.16 : 0.12);
    mesh.scale.setScalar(s0);
    explosionsGroup.add(mesh);
    activeExplosions.push({
      kind: "smoke",
      mesh,
      mat,
      age: 0,
      life,
      vx: (Math.random() - 0.5) * 1.1,
      vy: 2.2 + Math.random() * 0.9,
      vz: (Math.random() - 0.5) * 1.1,
      startScale: s0,
      endScale: s0 * (isWreck ? 3.8 : isScreen ? 2.6 : 2.2),
      startOpacity: op,
    });
  }

  function triggerExplosion(carId) {
    const entry = carMeshes.get(carId);
    if (!entry || !scene) return;
    ensureExplosionResources();
    if (!explosionsGroup) return;

    const origin = entry.group.position;

    // 1. Central fireball
    const fireMat = new THREE.MeshBasicMaterial({
      color: 0xffaa00,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const fireMesh = new THREE.Mesh(sharedExpSphereGeo, fireMat);
    fireMesh.userData.sharedGeo = true;
    fireMesh.position.set(origin.x, origin.y + 0.4, origin.z);
    fireMesh.scale.setScalar(0.5);
    explosionsGroup.add(fireMesh);
    activeExplosions.push({
      kind: "fireball",
      mesh: fireMesh,
      mat: fireMat,
      age: 0,
      life: 0.55,
      vx: 0,
      vy: 1.2,
      vz: 0,
      startScale: 0.5,
      endScale: 3.4,
      startOpacity: 0.95,
    });

    // 2. Ground shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff5500,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(sharedExpRingGeo, ringMat);
    ringMesh.userData.sharedGeo = true;
    ringMesh.position.set(origin.x, origin.y + 0.12, origin.z);
    ringMesh.scale.setScalar(0.7);
    explosionsGroup.add(ringMesh);
    activeExplosions.push({
      kind: "ring",
      mesh: ringMesh,
      mat: ringMat,
      age: 0,
      life: 0.65,
      vx: 0,
      vy: 0,
      vz: 0,
      startScale: 0.7,
      endScale: 6.2,
      startOpacity: 0.85,
    });

    // 3. 12 debris / smoke particles (6 fiery orange + 6 dark smoke)
    for (let i = 0; i < 12; i++) {
      const isDebris = i < 6;
      const ang = (i / 6) * Math.PI * 2 + Math.random() * 0.7;
      const horizSpeed = isDebris ? (3.5 + Math.random() * 4.5) : (1.2 + Math.random() * 2.2);
      const mat = new THREE.MeshBasicMaterial({
        color: isDebris ? 0xff6600 : 0x22262f,
        transparent: true,
        opacity: isDebris ? 0.92 : 0.78,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sharedExpSphereGeo, mat);
      mesh.userData.sharedGeo = true;
      mesh.position.set(origin.x, origin.y + 0.35, origin.z);
      const s0 = isDebris ? (0.18 + Math.random() * 0.14) : (0.35 + Math.random() * 0.25);
      mesh.scale.setScalar(s0);
      explosionsGroup.add(mesh);
      activeExplosions.push({
        kind: isDebris ? "debris" : "smoke",
        mesh,
        mat,
        age: 0,
        life: isDebris ? (0.7 + Math.random() * 0.3) : 1.4,
        vx: Math.cos(ang) * horizSpeed,
        vy: isDebris ? (4.8 + Math.random() * 4.2) : (1.8 + Math.random() * 1.4),
        vz: Math.sin(ang) * horizSpeed,
        startScale: s0,
        endScale: isDebris ? s0 * 0.45 : s0 * 3.4,
        startOpacity: isDebris ? 0.92 : 0.78,
      });
    }

    smokingCars.set(carId, { timeLeft: 5.5, nextPuff: 0 });
  }

  function updateExplosions(dt) {
    if (!explosionsGroup) return;

    // Emit lingering dark smoke from wrecked cars
    if (smokingCars.size > 0) {
      smokingCars.forEach((info, carId) => {
        info.timeLeft -= dt;
        info.nextPuff -= dt;
        if (info.timeLeft <= 0) {
          smokingCars.delete(carId);
          return;
        }
        const entry = carMeshes.get(carId);
        if (!entry) {
          smokingCars.delete(carId);
          return;
        }
        if (info.nextPuff <= 0) {
          info.nextPuff = 0.18;
          spawnSmokePuff(entry.group.position);
        }
      });
    }

    for (let i = activeExplosions.length - 1; i >= 0; i--) {
      const p = activeExplosions[i];
      p.age += dt;
      const t = Math.min(1, p.age / p.life);
      if (t >= 1) {
        explosionsGroup.remove(p.mesh);
        p.mat.dispose();
        activeExplosions.splice(i, 1);
        continue;
      }

      if (p.kind === "debris") {
        p.vy -= 9.5 * dt;
      } else if (p.kind === "smoke") {
        p.vy += 2.4 * dt * 0.35;
        p.vx *= Math.max(0, 1 - 1.2 * dt);
        p.vz *= Math.max(0, 1 - 1.2 * dt);
      }

      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(BASE_GROUND_Y + 0.1, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;

      const s = p.startScale + (p.endScale - p.startScale) * (p.kind === "ring" ? (1 - (1 - t) * (1 - t)) : t);
      p.mesh.scale.setScalar(s);
      p.mat.opacity = p.startOpacity * (1 - t);
    }
  }

  function clearExplosions() {
    smokingCars.clear();
    for (let i = activeExplosions.length - 1; i >= 0; i--) {
      const p = activeExplosions[i];
      if (explosionsGroup) explosionsGroup.remove(p.mesh);
      if (p.mat) p.mat.dispose();
    }
    activeExplosions.length = 0;
    if (explosionsGroup) clearGroup(explosionsGroup);
  }

  // Car fx: host computes it from slipLeft/limpLeft (c.fx is only set on the guest from the network)
  function carFxCode(c) {
    if (typeof c.fx === "number") return c.fx | 0;
    return c.slipLeft > 0 ? 3 : c.limpLeft > 0 ? 2 : 0;
  }

  function emitRearPuff(kind, grp) {
    _vSmk.set(-1.2 * CAR_VISUAL_SCALE, 0.3 * CAR_VISUAL_SCALE, 0).applyQuaternion(grp.quaternion).add(grp.position);
    spawnSmokePuff(_vSmk, kind);
  }

  // Short orange sparks from the rear of a DRS car (uses the debris physics)
  function emitSparks(origin, fwd) {
    ensureExplosionResources();
    if (!explosionsGroup) return;
    if (!sharedSparkGeo) sharedSparkGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0.95, depthWrite: false });
      const mesh = new THREE.Mesh(sharedSparkGeo, mat);
      mesh.userData.sharedGeo = true;
      mesh.position.set(origin.x - fwd.x * 0.72, origin.y + 0.2 + Math.random() * 0.1, origin.z - fwd.z * 0.72);
      const s0 = 0.05 + Math.random() * 0.03;
      mesh.scale.setScalar(s0);
      explosionsGroup.add(mesh);
      const spd = 2.5 + Math.random() * 2;
      activeExplosions.push({
        kind: "debris",
        mesh,
        mat,
        age: 0,
        life: 0.35,
        vx: -fwd.x * spd + (Math.random() - 0.5),
        vy: 2.5 + Math.random() * 2,
        vz: -fwd.z * spd + (Math.random() - 0.5),
        startScale: s0,
        endScale: s0 * 0.4,
        startOpacity: 0.95,
      });
    }
  }

  // One merged geometry of 4 thin discs on the outboard wheel faces (shared by all cars)
  function ensureBrakeGeo() {
    if (!sharedBrakeGeo) {
      const d = new THREE.CylinderGeometry(0.24, 0.24, 0.025, 12);
      d.rotateX(Math.PI / 2);
      sharedBrakeGeo = mergeBufferGeos([
        { geo: d, x: 1.24, y: 0.33, z: 1.02 },
        { geo: d, x: 1.24, y: 0.33, z: -1.02 },
        { geo: d, x: -1.16, y: 0.36, z: 1.12 },
        { geo: d, x: -1.16, y: 0.36, z: -1.12 },
      ]);
      d.dispose();
    }
    return sharedBrakeGeo;
  }

  // Per-car visual FX after placement: slip/limp smoke, slip yaw wobble, DRS sparks, brake glow
  function updateCarEffects(entry, c, fwd, dt, nowSec, isWet) {
    const grp = entry.group;
    const onTrack = c.pitState === "TRACK" && !c.dnf;
    const fx = carFxCode(c);
    const capOk = activeExplosions.length <= 60;

    // Speed proxy: smoothed progress rate in laps per second (progress is cumulative)
    const prevP = entry.prevProg === undefined ? c.progress : entry.prevProg;
    const vRaw = dt > 0 ? (c.progress - prevP) / dt : 0;
    entry.prevProg = c.progress;
    const prevS = entry.speedS || 0;
    entry.speedS = damp(prevS, vRaw, 6, dt);

    // Brake glow: rises while the car is slowing on track
    if (!entry.brakeMesh) {
      const bm = new THREE.MeshBasicMaterial({
        color: 0xff5a1a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      entry.brakeMesh = new THREE.Mesh(ensureBrakeGeo(), bm);
      entry.brakeMesh.userData.sharedGeo = true;
      entry.brakeMesh.visible = false;
      grp.add(entry.brakeMesh);
      entry.brakeOp = 0;
    }
    const braking = onTrack && vRaw > 0 && vRaw < 0.985 * prevS;
    entry.brakeOp = damp(entry.brakeOp, braking ? 0.85 : 0, 10, dt);
    entry.brakeMesh.material.opacity = entry.brakeOp;
    entry.brakeMesh.visible = entry.brakeOp >= 0.03;

    // Slipping on oil: grey tyre smoke every .09 s and a visual yaw wobble
    const slipping = onTrack && fx === 3;
    if (slipping) grp.rotateY(Math.sin(nowSec * 9) * 0.22);
    if (slipping && capOk) {
      entry.slipT = (entry.slipT || 0) - dt;
      if (entry.slipT <= 0) {
        entry.slipT = 0.09;
        emitRearPuff("tyre", grp);
      }
    } else entry.slipT = 0;

    // Limping: small dark puff every .35 s
    if (onTrack && fx === 2 && capOk) {
      entry.limpT = (entry.limpT || 0) - dt;
      if (entry.limpT <= 0) {
        entry.limpT = 0.35;
        emitRearPuff("limp", grp);
      }
    } else entry.limpT = 0;

    // CAOS smoke screen: light puff from the rear every .06 s (same cap as the other smoke)
    if (onTrack && c.smokeLeft > 0 && capOk) {
      entry.scrT = (entry.scrT || 0) - dt;
      if (entry.scrT <= 0) {
        entry.scrT = 0.06;
        emitRearPuff("screen", grp);
      }
    } else entry.scrT = 0;

    // CAOS armor: one translucent blue shell per car, shown only while active
    const armorOn = onTrack && c.armorLeft > 0 && ensureChaosFx();
    if (armorOn && !entry.armorMesh) {
      entry.armorMesh = new THREE.Mesh(fxArmorGeo, fxArmorMat);
      entry.armorMesh.userData.sharedGeo = true;
      entry.armorMesh.position.set(0, 0.9, 0);
      entry.armorMesh.scale.set(3.4, 2.0, 2.2);
      grp.add(entry.armorMesh);
    }
    if (entry.armorMesh) entry.armorMesh.visible = armorOn;

    // DRS sparks: rare, dry only, near the camera only
    if (onTrack && c.drsActive && !isWet && capOk && Math.random() < dt * 0.7 && camera.position.distanceTo(grp.position) < 90) {
      emitSparks(grp.position, fwd);
    }
  }

  function makeOilTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    g.clearRect(0, 0, 256, 256);

    // Overlapping soft dark blobs, same layout every time (seeded)
    const rnd = mulberry32(77);
    const blobs = [[128, 128, 58]];
    for (let i = 0; i < 6; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 22 + rnd() * 40;
      blobs.push([128 + Math.cos(a) * r * 1.2, 128 + Math.sin(a) * r * 0.8, 24 + rnd() * 22]);
    }
    for (let i = 0; i < blobs.length; i++) {
      const [x, y, r] = blobs[i];
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0.0, "rgba(6,8,12,0.95)");
      grd.addColorStop(0.6, "rgba(6,8,12,0.85)");
      grd.addColorStop(1.0, "rgba(6,8,12,0)");
      g.fillStyle = grd;
      g.fillRect(0, 0, 256, 256);
    }

    // Iridescent film, clipped to the puddle with source-atop
    g.globalCompositeOperation = "source-atop";
    const film = g.createRadialGradient(112, 116, 6, 128, 128, 92);
    film.addColorStop(0.0, "rgba(70,80,110,0.25)");
    film.addColorStop(0.35, "rgba(165,95,255,0.42)");
    film.addColorStop(0.55, "rgba(40,205,200,0.42)");
    film.addColorStop(0.75, "rgba(235,185,70,0.34)");
    film.addColorStop(1.0, "rgba(200,90,190,0.2)");
    g.fillStyle = film;
    g.fillRect(0, 0, 256, 256);
    g.globalCompositeOperation = "source-over";

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = maxAniso;
    return tex;
  }

  // CAOS FX: cloud is one fixed group in the scene; armor/aim meshes are children of the car group.
  // Shared geometry and materials, flagged so disposeObject3D never frees them. Nothing is created per frame.
  const FX_RAIN_N = 200;
  let fxArmorGeo = null;
  let fxArmorMat = null;
  let fxRingGeo = null;
  let fxAimMat = null;
  let fxCloudGroup = null;
  let fxCloudKey = "";
  const fxCloudPuffs = [];
  let fxRainGeo = null;
  let fxRainPos = null;
  let fxRainBase = null; // per drop: x, y(ground), z, phase
  const _fxInvQ = new THREE.Quaternion();
  const _fxProbe = new THREE.Object3D();

  function ensureChaosFx() {
    if (fxCloudGroup) return true;
    if (!scene) return false;
    fxArmorGeo = new THREE.SphereGeometry(1, 14, 10);
    fxArmorMat = new THREE.MeshBasicMaterial({ color: 0x4aa3ff, transparent: true, opacity: 0.22, depthWrite: false });
    fxArmorMat.userData.sharedMat = true;
    fxRingGeo = new THREE.RingGeometry(0.85, 1.0, 24);
    fxAimMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
    fxAimMat.userData.sharedMat = true;

    fxCloudGroup = new THREE.Group();
    fxCloudGroup.visible = false;
    scene.add(fxCloudGroup);
    const puffGeo = new THREE.SphereGeometry(1, 12, 8);
    const puffMat = new THREE.MeshBasicMaterial({ color: 0x8a93a3, transparent: true, opacity: 0.6, depthWrite: false });
    puffMat.userData.sharedMat = true;
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(puffGeo, puffMat);
      m.userData.sharedGeo = true;
      fxCloudGroup.add(m);
      fxCloudPuffs.push(m);
    }

    fxRainPos = new Float32Array(FX_RAIN_N * 6);
    fxRainBase = new Float32Array(FX_RAIN_N * 4);
    const attr = new THREE.BufferAttribute(fxRainPos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    fxRainGeo = new THREE.BufferGeometry();
    fxRainGeo.setAttribute("position", attr);
    const rainMat = new THREE.LineBasicMaterial({ color: 0xa9cfff, transparent: true, opacity: 0.55, depthWrite: false });
    rainMat.userData.sharedMat = true;
    const rain = new THREE.LineSegments(fxRainGeo, rainMat);
    rain.userData.sharedGeo = true;
    rain.frustumCulled = false;
    fxCloudGroup.add(rain);
    return true;
  }

  // Puffs and drops are placed on the sector sec (0..2) of the lap, 14 units above the road
  function setCloudSector(sec, circuitId) {
    fxCloudKey = `${circuitId}|${sec}`;
    const halfL = ROAD_HALF_WIDTH - 1;
    const u0 = sec / 3;
    for (let i = 0; i < fxCloudPuffs.length; i++) {
      const m = fxCloudPuffs[i];
      const u = ((u0 + (i + 0.5) / fxCloudPuffs.length / 3) % 1 + 1) % 1;
      const lat = (((i * 5) % 8) - 3.5) / 3.5 * halfL * 0.8;
      placeOnTrack3D(m, trackFrameCache, u, lat, true);
      m.position.y += 14;
      m.scale.set(9 + (i % 3) * 2, 2.6, 8);
    }
    for (let i = 0; i < FX_RAIN_N; i++) {
      const u = ((u0 + ((i * 0.618) % 1) / 3) % 1 + 1) % 1;
      const lat = (((i * 0.382) % 1) * 2 - 1) * halfL * 0.85;
      placeOnTrack3D(_fxProbe, trackFrameCache, u, lat, true);
      fxRainBase[i * 4] = _fxProbe.position.x;
      fxRainBase[i * 4 + 1] = _fxProbe.position.y;
      fxRainBase[i * 4 + 2] = _fxProbe.position.z;
      fxRainBase[i * 4 + 3] = (i * 0.37) % 1;
    }
  }

  // Aim reticle (child of the target's car group, billboarded) and the cloud with falling rain
  function updateChaosFx(state, circuit, nowSec) {
    const chaos = state && state.chaos ? state.chaos : null;
    const aims = chaos && Array.isArray(chaos.aims) ? chaos.aims : null;
    carMeshes.forEach((entry, id) => {
      let aimed = false;
      if (aims) {
        for (let i = 0; i < aims.length; i++) {
          if (aims[i] && aims[i].to === id) { aimed = true; break; }
        }
      }
      if (!aimed) {
        if (entry.aimMesh) entry.aimMesh.visible = false;
        return;
      }
      if (!entry.aimMesh && ensureChaosFx()) {
        entry.aimMesh = new THREE.Mesh(fxRingGeo, fxAimMat);
        entry.aimMesh.userData.sharedGeo = true;
        entry.aimMesh.position.set(0, 4.2, 0);
        entry.aimMesh.scale.setScalar(1.6);
        entry.group.add(entry.aimMesh);
      }
      if (!entry.aimMesh) return;
      entry.aimMesh.visible = true;
      _fxInvQ.copy(entry.group.quaternion).invert();
      entry.aimMesh.quaternion.copy(_fxInvQ).multiply(camera.quaternion);
    });

    const cloud = chaos ? chaos.cloud : null;
    if (!cloud || !trackFrameCache || !ensureChaosFx()) {
      if (fxCloudGroup) fxCloudGroup.visible = false;
      return;
    }
    fxCloudGroup.visible = true;
    if (fxCloudKey !== `${circuit.id}|${cloud.sec}`) setCloudSector(cloud.sec, circuit.id);

    const p = fxRainPos;
    for (let i = 0; i < FX_RAIN_N; i++) {
      const b = i * 4;
      const x = fxRainBase[b];
      const z = fxRainBase[b + 2];
      const f = (nowSec * 1.8 + fxRainBase[b + 3]) % 1;
      const top = fxRainBase[b + 1] + 0.4 + (1 - f) * 13.6;
      const k = i * 6;
      p[k] = x;
      p[k + 1] = top;
      p[k + 2] = z;
      p[k + 3] = x;
      p[k + 4] = top - 0.9;
      p[k + 5] = z;
    }
    fxRainGeo.attributes.position.needsUpdate = true;
  }

  // Oil pool: own group in the scene, so clearGroup on cars/track never touches it
  function ensureOilSlicks() {
    if (!scene) return false;
    if (!oilGroup) {
      oilGroup = new THREE.Group();
      oilGeo = new THREE.PlaneGeometry(5.4, 3.4);
      oilGeo.rotateX(-Math.PI / 2);
      oilMat = new THREE.MeshBasicMaterial({
        map: makeOilTexture(),
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      oilMat.userData.sharedMat = true;
    }
    if (oilGroup.parent !== scene) scene.add(oilGroup);
    return true;
  }

  function hideOilSlicks() {
    oilKey = "";
    for (let i = 0; i < oilSlicks.length; i++) oilSlicks[i].visible = false;
  }

  // state.oilSpots: [{u, l}], u = lap fraction, l = engine lateral
  function updateOilSlicks(spots, circuitId) {
    const n = Array.isArray(spots) ? Math.min(OIL_POOL_MAX, spots.length) : 0;
    if (n === 0) {
      if (oilKey !== "") hideOilSlicks();
      return;
    }
    if (!trackFrameCache || !ensureOilSlicks()) return;

    let key = `${circuitId}|${n}`;
    for (let i = 0; i < n; i++) key += `|${spots[i].u}:${spots[i].l}`;
    if (key === oilKey) return;
    oilKey = key;

    const halfL = ROAD_HALF_WIDTH - 1;
    for (let i = 0; i < OIL_POOL_MAX; i++) {
      if (i >= n) {
        if (oilSlicks[i]) oilSlicks[i].visible = false;
        continue;
      }
      let m = oilSlicks[i];
      if (!m) {
        m = new THREE.Mesh(oilGeo, oilMat);
        m.userData.sharedGeo = true;
        m.renderOrder = 1;
        oilGroup.add(m);
        oilSlicks[i] = m;
      }
      const s = spots[i];
      const u = ((Number(s.u) || 0) % 1 + 1) % 1;
      const lat = Math.max(-halfL, Math.min(halfL, (Number(s.l) || 0) * LATERAL_SCALE));
      placeOnTrack3D(m, trackFrameCache, u, lat, true);
      m.position.y += 0.03;
      m.visible = true;
    }
  }

  // Driver/chase cams open the FOV with speed (base to base+6); orbit restores the base
  function updateCameraFov(targetFov, dt) {
    camFov = damp(camFov, targetFov, 3.0, dt);
    if (Math.abs(camFov - camera.fov) > 0.05) {
      camera.fov = camFov;
      camera.updateProjectionMatrix();
    }
  }

  // ===== MAIN RENDER LOOP =====
  function render(state, circuit, trackLUT, sampleTrack, samplePitLane, getSortedCars) {
    if (!renderer || !scene || !camera || webglLost) return;
    const nowMs = performance.now();
    const nowSec = nowMs * 0.001;
    const dt = lastFrameTs ? Math.min(0.05, Math.max(0.001, (nowMs - lastFrameTs) * 0.001)) : 0.016;
    lastFrameTs = nowMs;

    if (builtCircuitId !== circuit.id) {
      markSharedResources();
      buildTrack3D(circuit, trackLUT, sampleTrack);
      clearGroup(carsGroup);
      carMeshes.clear();
      clearExplosions();
      hideOilSlicks();
      if (scMesh) scMesh.visible = false;
      chaseInitialized = false;
    }

    const isWet = !!(state && state.weather >= 0.25);
    updateWeatherAtmosphere(isWet, dt, nowSec);
    updateStartGantryLights(state, nowMs);

    let targetChaseCar = null;
    let hasChaseFwd = false;

    if (state) {
      const sorted = getSortedCars();
      const leader = sorted[0];
      const pCars = state.cars.filter((x) => x.isPlayer);
      if (camMode === "driver" && focusedCarId !== null) {
        targetChaseCar = state.cars.find((x) => x.id === focusedCarId) || leader;
      } else if (camMode === "p1" && pCars[0]) targetChaseCar = pCars[0];
      else if (camMode === "p2" && pCars[1]) targetChaseCar = pCars[1];
      else if (camMode !== "orbit") targetChaseCar = leader;

      tagProjList.length = 0;

      // Smooth visual lateral separation (SAME lap on-track cars only; damped per car so zero side-to-side flicker!)
      _visualLatOff.clear();
      _onTrackVisual.length = 0;
      for (let i = 0; i < sorted.length; i++) {
        const x = sorted[i];
        if (!x.dnf && !x.finished && x.pitState === "TRACK") _onTrackVisual.push(x);
      }
      const MIN_LON_LAP = 0.0068;
      const MIN_LAT_WORLD = 1.32; // > scaled car width (~1.16)
      const MAX_LAT_WORLD = ROAD_HALF_WIDTH - 0.65;
      for (let i = 0; i < _onTrackVisual.length; i++) {
        const a = _onTrackVisual[i];
        const aLatBase = a.lateral * LATERAL_SCALE + (_visualLatOff.get(a.id) || 0);
        for (let j = i + 1; j < _onTrackVisual.length; j++) {
          const b = _onTrackVisual[j];
          const lonDiff = a.progress - b.progress;
          if (lonDiff > MIN_LON_LAP) break;
          const isLapping = Math.abs(Math.floor(a.progress) - Math.floor(b.progress)) >= 1 && Math.abs(a.progress - b.progress) >= 0.45;
          if (isLapping) continue;
          const bLatOff = _visualLatOff.get(b.id) || 0;
          const bLat = b.lateral * LATERAL_SCALE + bLatOff;
          const latGap = bLat - aLatBase;
          if (Math.abs(latGap) < MIN_LAT_WORLD) {
            let push = Math.abs(latGap) > 0.12 ? (latGap >= 0 ? 1 : -1) : ((b.num % 2 === 0) ? 1 : -1);
            const needed = MIN_LAT_WORLD - Math.abs(latGap);
            let nextBLat = bLat + push * needed;
            if (Math.abs(nextBLat) > MAX_LAT_WORLD) {
              push = -push;
              nextBLat = Math.max(-MAX_LAT_WORLD, Math.min(MAX_LAT_WORLD, aLatBase + push * MIN_LAT_WORLD));
            }
            _visualLatOff.set(b.id, nextBLat - b.lateral * LATERAL_SCALE);
          }
        }
      }

      // Update all 22 F1 cars
      const transitSec = circuit.pitTransitSec || 20;
      for (let rank = 0; rank < sorted.length; rank++) {
        const c = sorted[rank];
        const posNum = c.dnf ? 0 : rank + 1;
        let entry = carMeshes.get(c.id);
        if (!entry) {
          entry = createF1CarMesh(c, posNum);
          carMeshes.set(c.id, entry);
        }
        entry.group.visible = !c.retired;

        let liveFwd;
        if (c.pitState !== "TRACK") {
          let pitFrac = 0.48;
          if (c.pitState === "PIT_IN") {
            const stackMax = c.doubleStacked
              ? Math.max(0.08, 0.48 - 4.4 / Math.max(20, pitCurveCache.worldLen))
              : 0.46;
            pitFrac = Math.min(stackMax, (c.pitTimer / Math.max(0.5, transitSec * 0.45)) * 0.46);
          } else if (c.pitState === "PIT_BOX") {
            pitFrac = 0.48;
          } else {
            pitFrac = 0.49 + Math.min(0.51, (c.pitTimer / Math.max(0.5, transitSec * 0.55)) * 0.51);
          }
          liveFwd = placeOnTrack3D(entry.group, pitCurveCache, pitFrac, 0, false);
        } else {
          const targetLatWorld = c.lateral * LATERAL_SCALE + (_visualLatOff.get(c.id) || 0);
          entry.smoothLat = entry.smoothLat === null ? targetLatWorld : damp(entry.smoothLat, targetLatWorld, 9.0, dt);
          liveFwd = placeOnTrack3D(entry.group, trackFrameCache, c.progress, entry.smoothLat, true);
        }
        // After placement, so the slip yaw wobble does not accumulate
        updateCarEffects(entry, c, liveFwd, dt, nowSec, isWet);

        if (c === targetChaseCar && liveFwd) {
          _chaseFwd.copy(liveFwd);
          hasChaseFwd = true;
        }

        // Body color (cached to avoid per-frame hex string parsing)
        const desiredBodyColor = c.dnf ? "#4b5563" : c.color;
        if (entry.lastBodyColor !== desiredBodyColor) {
          entry.lastBodyColor = desiredBodyColor;
          entry.bodyMat.color.set(desiredBodyColor);
        }

        // Live Pirelli tire compound ring update!
        if (entry.lastTire !== c.tire) {
          entry.lastTire = c.tire;
          entry.sideWallMat.color.set(getTireColorHex(c.tire));
        }

        // DRS glowing neon green rear wing flap + slight open pivot (only on track)
        if (c.drsActive && !c.dnf && c.pitState === "TRACK") {
          if (entry.lastWingColor !== "#00e5a0") {
            entry.lastWingColor = "#00e5a0";
            entry.rearWingMat.color.setHex(0x00e5a0);
          }
          entry.rearWingMat.emissive.setHex(0x00e5a0);
          entry.rearWingMat.emissiveIntensity = 1.65;
          entry.rFlap.rotation.z = -0.32;
        } else {
          const desiredWingColor = c.secondaryColor && !c.dnf ? c.secondaryColor : "#151b26";
          if (entry.lastWingColor !== desiredWingColor) {
            entry.lastWingColor = desiredWingColor;
            entry.rearWingMat.color.set(desiredWingColor);
          }
          entry.rearWingMat.emissive.setHex(0x000000);
          entry.rearWingMat.emissiveIntensity = 0;
          entry.rFlap.rotation.z = 0.08;
        }
        if (c.secondaryColor && entry.lastSecColor !== c.secondaryColor) {
          entry.helmetMat.color.set(c.secondaryColor);
          entry.lastSecColor = c.secondaryColor;
        }

        // Blinking FIA rear rain light (also blinks hazard amber on DNF, dim red on ERS harvest)
        if (c.dnf) {
          const hBlink = Math.floor(nowMs / 360) % 2 === 0;
          entry.rainLightMat.color.setHex(hBlink ? 0xff9f1c : 0x3b2200);
        } else if (isWet) {
          const wBlink = Math.sin(nowSec * 22 + entry.phaseOffset) > 0;
          entry.rainLightMat.color.setHex(wBlink ? 0xff1c1c : 0x380606);
        } else if (c.ersMode === "harvest" || c.pitState !== "TRACK") {
          const eBlink = Math.sin(nowSec * 12 + entry.phaseOffset) > 0;
          entry.rainLightMat.color.setHex(eBlink ? 0xff2b2b : 0x330808);
        } else {
          entry.rainLightMat.color.setHex(0x280909);
        }

        // Wet weather translucent spray wake behind active cars
        entry.spray.visible = isWet && !c.dnf && c.pitState !== "PIT_BOX";

        // Driver floating tag: player cars + leader + focused/chased car, scaled cleanly by camera distance
        const showTag = c.isPlayer || c === leader || c === targetChaseCar;
        entry.tagSprite.visible = showTag;
        if (showTag) {
          const tagBg = c.dnf ? "#4b5563" : c.color;
          const tireHex = getTireColorHex(c.tire);
          const inPit = c.pitState !== "TRACK";
          const tagKey = `${c.code}|${tagBg}|${posNum}|${c.isPlayer}|${tireHex}|${inPit ? 1 : 0}`;
          if (entry.tagSprite.userData.lastKey !== tagKey) {
            drawTagCanvas(entry.tagSprite.userData.canvas, c.code, tagBg, posNum, c.isPlayer, tireHex, inPit);
            entry.tagSprite.material.map.needsUpdate = true;
            entry.tagSprite.userData.lastKey = tagKey;
          }
          const camDist = camera.position.distanceTo(entry.group.position);
          const worldH = Math.max(0.58, Math.min(2.65, camDist * (c.isPlayer ? 0.030 : 0.026)));
          const worldW = worldH * (196 / 56);
          entry.tagSprite.scale.set(worldW / CAR_VISUAL_SCALE, worldH / CAR_VISUAL_SCALE, 1);
          entry.tagSprite.position.y = (c.isPlayer ? 2.4 : 2.15) + (worldH * 0.65) / CAR_VISUAL_SCALE;
          _projV.set(
            entry.group.position.x,
            entry.group.position.y + entry.tagSprite.position.y * CAR_VISUAL_SCALE,
            entry.group.position.z
          );
          _projV.project(camera);
          if (_projV.z >= -1 && _projV.z < 1) {
            const viewH = Math.max(0.1, 2 * camDist * Math.tan((camera.fov * Math.PI) / 360));
            const viewW = viewH * Math.max(0.5, camera.aspect || 1.33);
            tagProjList.push({
              id: c.id,
              entry,
              sprite: entry.tagSprite,
              sx: _projV.x,
              sy: _projV.y,
              ndcW: (worldW / viewW) * 2,
              ndcH: (worldH / viewH) * 2,
              worldH,
              isPlayer: c.isPlayer,
            });
          }
        }
      }

      // Resolve overlapping driver tags cleanly in screen space
      declutterVisibleTags(dt);

      // Safety Car 3D mesh with exact 3D pitch & yaw + alternating amber lightbar
      const sc = ensureSafetyCar();
      if (state.safetyCar && leader && !leader.dnf) {
        sc.visible = true;
        placeOnTrack3D(sc, trackFrameCache, leader.progress + 0.013, 0, true);
        const flash = Math.floor(nowMs / 165) % 2 === 0;
        sc.userData.lightLMat.color.setHex(flash ? 0xff9f1c : 0x382000);
        sc.userData.lightRMat.color.setHex(flash ? 0x382000 : 0xffe066);
      } else {
        sc.visible = false;
      }

      // Smooth frame-rate independent cameras (zero jitter on tight hairpins!)
      if (camMode === "orbit") {
        orbitYaw = damp(orbitYaw, orbitYawTarget, 9.5, dt);
        orbitPitch = damp(orbitPitch, orbitPitchTarget, 9.5, dt);
        orbitDist = damp(orbitDist, orbitDistTarget, 8.5, dt);

        const cx = circuitCenter.x + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
        const cz = circuitCenter.z + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
        const minTerrainY = terrainFn(cx, cz) + 3.5;
        const cy = Math.max(minTerrainY, circuitCenter.y + Math.sin(orbitPitch) * orbitDist);

        camTargetPos.set(cx, cy, cz);
        camera.position.lerp(camTargetPos, dampAlpha(6.5, dt));
        camLookAt.lerp(circuitCenter, dampAlpha(7.5, dt));
        camera.lookAt(camLookAt);
        updateCameraFov(CAM_BASE_FOV, dt);
      } else if (targetChaseCar && hasChaseFwd) {
        const entry = carMeshes.get(targetChaseCar.id);
        if (entry) {
          const p = entry.group.position;
          // Damp horizontal heading vector (avoids Euler ±PI snap & hairpin whip!)
          _vC.set(_chaseFwd.x, 0, _chaseFwd.z);
          if (_vC.lengthSq() > 1e-4) _vC.normalize();
          else _vC.copy(chaseHeading);

          if (!chaseInitialized || prevCamMode === "orbit") {
            chaseHeading.copy(_vC);
            chaseInitialized = true;
            prevCamMode = camMode;
          } else {
            chaseHeading.lerp(_vC, dampAlpha(3.4, dt)).normalize();
          }

          const inPitBox = targetChaseCar.pitState === "PIT_BOX";
          const dist = inPitBox ? 8.8 : 10.8;
          const height = inPitBox ? 3.9 : 4.7;

          const tx = p.x - chaseHeading.x * dist;
          const tz = p.z - chaseHeading.z * dist;
          const safeTerrainY = terrainFn(tx, tz) + 2.8;
          const ty = Math.max(safeTerrainY, p.y + height);

          camTargetPos.set(tx, ty, tz);
          camera.position.lerp(camTargetPos, dampAlpha(4.8, dt));

          // Look slightly ahead of the car along smoothed heading so corners open up nicely!
          _vB.set(p.x + chaseHeading.x * 2.8, p.y + 0.85, p.z + chaseHeading.z * 2.8);
          camLookAt.lerp(_vB, dampAlpha(7.5, dt));
          camera.lookAt(camLookAt);

          // Speed proxy: laps/s, about 0.016 is a fast lap (estimate, not calibrated per circuit)
          const spdT = Math.max(0, Math.min(1, entry.speedS / 0.016));
          updateCameraFov(CAM_BASE_FOV + 6 * spdT, dt);
        }
      }
    } else {
      // Idle showcase orbit around the circuit before race start
      orbitYawTarget += dt * 0.08;
      orbitYaw = damp(orbitYaw, orbitYawTarget, 4.0, dt);
      const cx = circuitCenter.x + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
      const cz = circuitCenter.z + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
      const cy = Math.max(terrainFn(cx, cz) + 3.5, circuitCenter.y + Math.sin(orbitPitch) * orbitDist);
      camera.position.set(cx, cy, cz);
      camera.lookAt(circuitCenter);
      updateCameraFov(CAM_BASE_FOV, dt);
    }

    updateOilSlicks(state ? state.oilSpots : null, circuit.id);
    updateChaosFx(state, circuit, nowSec);

    if (skyMesh) skyMesh.position.copy(camera.position);
    updateExplosions(dt);
    renderer.render(scene, camera);
  }

  function resetCars() {
    if (carsGroup) clearGroup(carsGroup);
    carMeshes.clear();
    clearExplosions();
    hideOilSlicks();
    if (fxCloudGroup) fxCloudGroup.visible = false;
    fxCloudKey = "";
    if (scMesh) scMesh.visible = false;
    _visualLatOff.clear();
    _onTrackVisual.length = 0;
    chaseInitialized = false;
    focusedCarId = null;
    prevCamMode = "orbit";
    camMode = "orbit";
  }

  function getCameraInfo() {
    return { camMode, focusedCarId };
  }

  return { init, resize, render, setCameraMode, focusDriver, resetCars, triggerExplosion, getCameraInfo };
})();
