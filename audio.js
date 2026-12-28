// Formula Manager 26 — Procedural F1 audio 3.0
// 100% WebAudio synthesis: AudioWorklet engine model with a main-thread loop fallback, filtered-noise one-shots.
// No external assets, samples or music. Safe in headless/restricted environments; never throws.

(() => {
  const STORAGE_KEY = "fm26_audio_muted";
  const VOLUME_KEY = "fm26_audio_volume";
  const ENGINE_KEY = "fm26_audio_engine";
  const DEFAULT_LEVEL = 0.7;
  const MAX_SHOTS = 14;
  const GEAR_TOPS = [115, 152, 188, 222, 254, 284, 314, 355];
  const WORKLET_URL = "audio-worklet.js?v=13";
  const TWO_PI = 6.283185307179586;
  const FIRE_ANGLES = [0, 0.125, 0.333, 0.458, 0.667, 0.792];
  const CYL_GAIN = [1, 0.86, 0.95, 0.9, 1.03, 0.84];

  let ctx = null;
  let muted = false;
  let volume = DEFAULT_LEVEL;
  let engineVolume = DEFAULT_LEVEL;
  let lastChirpMs = 0;
  let lastTickMs = 0;
  let noiseBuffer = null;
  let longNoiseBuffer = null;
  let engineLoop = null;

  // Master chain: masterGain -> compressor -> destination; engineBus and fxBus feed masterGain
  let masterGain = null;
  let compressor = null;
  let engineBus = null;
  let fxBus = null;

  // Engine graph state
  let engineInput = null;
  let peakFilter = null;
  let camLowpass = null;
  let engineGain = null;
  let workletNode = null;
  let workletState = "idle"; // "idle" | "loading" | "ready" | "failed"
  let fallbackNodes = null;
  let ambience = null;
  let activeShots = [];

  // Telemetry & gearbox state
  let curKmh = 0;
  let lastGear = 1;
  let lastUpshiftMs = 0;
  let lastDownshiftMs = 0;
  let lastFlyByMs = 0;
  let shiftCutUntilMs = 0;
  let blipUntilMs = 0;
  let rpmState = null;

  try {
    if (typeof localStorage !== "undefined") {
      muted = localStorage.getItem(STORAGE_KEY) === "1";
    }
  } catch (_) {
    muted = false;
  }

  function readStoredLevel(key) {
    try {
      if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(key);
        if (raw !== null && raw.trim() !== "") {
          const v = Number(raw);
          if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
        }
      }
    } catch (_) {}
    return DEFAULT_LEVEL;
  }

  function clampLevel(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.min(1, Math.max(0, n));
  }

  function storeLevel(key, v) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(key, String(v));
    } catch (_) {}
  }

  volume = readStoredLevel(VOLUME_KEY);
  engineVolume = readStoredLevel(ENGINE_KEY);

  function nowMs() {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  function disconnectQuietly(node) {
    try {
      if (node && typeof node.disconnect === "function") node.disconnect();
    } catch (_) {}
  }

  function buildMasterChain(ac) {
    try {
      const t = ac.currentTime;
      masterGain = ac.createGain();
      masterGain.gain.setValueAtTime(muted ? 0 : volume, t);
      compressor = ac.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, t);
      compressor.ratio.setValueAtTime(4, t);
      compressor.attack.setValueAtTime(0.004, t);
      compressor.release.setValueAtTime(0.18, t);
      masterGain.connect(compressor);
      compressor.connect(ac.destination);

      engineBus = ac.createGain();
      engineBus.gain.setValueAtTime(engineVolume, t);
      engineBus.connect(masterGain);

      fxBus = ac.createGain();
      fxBus.gain.setValueAtTime(1, t);
      fxBus.connect(masterGain);
    } catch (_) {}
  }

  function applyLevels() {
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      if (masterGain) masterGain.gain.setTargetAtTime(muted ? 0 : volume, t, 0.03);
      if (engineBus) engineBus.gain.setTargetAtTime(engineVolume, t, 0.03);
    } catch (_) {}
  }

  function ensureContext() {
    clearTimeout(idleTimer);
    if (ctx) {
      try {
        if (ctx.state === "suspended") {
          idleSuspended = false;
          const p = ctx.resume();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch (_) {}
      return ctx;
    }
    try {
      const AudioCtx =
        typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      buildMasterChain(ctx);
      if (ctx.state === "suspended") {
        const p = ctx.resume();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
      return ctx;
    } catch (_) {
      ctx = null;
      return null;
    }
  }

  function init() {
    return !!ensureContext();
  }

  // Resume after a touch/click (iOS keeps the context suspended until a gesture).
  // Does not undo the game's own idle suspend (see stopDrone): the next sound re-arms it.
  function unlock() {
    if (!ctx) {
      init();
      return;
    }
    if (ctx.state === "running" || ctx.state === "closed") return;
    if (ctx.state === "suspended" && idleSuspended) return;
    try {
      idleSuspended = false;
      const p = ctx.resume();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch (_) {}
  }

  function isMuted() {
    return muted;
  }

  function setVolume(v) {
    const n = clampLevel(v);
    if (n !== null) {
      volume = n;
      storeLevel(VOLUME_KEY, n);
      applyLevels();
    }
    return volume;
  }

  function getVolume() {
    return volume;
  }

  function setEngineVolume(v) {
    const n = clampLevel(v);
    if (n !== null) {
      engineVolume = n;
      storeLevel(ENGINE_KEY, n);
      applyLevels();
    }
    return engineVolume;
  }

  function getEngineVolume() {
    return engineVolume;
  }

  // Buffers: 0.75 s noise for one-shots, 3 s noise for ambience/fly-by, 1 s engine loop for the fallback.
  function makeNoise(ac, seconds) {
    const len = Math.floor(ac.sampleRate * seconds);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
    noiseBuffer = makeNoise(ac, 0.75);
    return noiseBuffer;
  }

  function getLongNoise(ac) {
    if (longNoiseBuffer && longNoiseBuffer.sampleRate === ac.sampleRate) return longNoiseBuffer;
    longNoiseBuffer = makeNoise(ac, 3);
    return longNoiseBuffer;
  }

  // Pulse model at 10000 rpm (83 whole cycles per buffer), same shape as the worklet, simple comb.
  function getEngineLoop(ac) {
    if (engineLoop && engineLoop.sampleRate === ac.sampleRate) return engineLoop;
    const sr = ac.sampleRate;
    const cycleRate = 10000 / 120;
    const len = Math.round((83 / cycleRate) * sr);
    const buf = ac.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    const combLen = Math.max(2, Math.round(0.0021 * sr));
    const comb = new Float32Array(combLen);
    const envDecay = Math.exp(-1 / (0.0007 * sr));
    const combLpc = 1 - Math.exp(-TWO_PI * 4500 / sr);
    const intakeLpc = 1 - Math.exp(-TWO_PI * 3000 / sr);
    const inc = cycleRate / sr;
    let phase = 0;
    let env = 0;
    let amp = 0;
    let dcX = 0;
    let dcY = 0;
    let cw = 0;
    let clp = 0;
    let intakeLp = 0;
    for (let i = 0; i < len; i++) {
      const prev = phase;
      phase += inc;
      let wrapped = false;
      if (phase >= 1) {
        phase -= 1;
        wrapped = true;
      }
      for (let k = 0; k < 6; k++) {
        const a = FIRE_ANGLES[k];
        const hit = wrapped ? a > prev || a <= phase : a > prev && a <= phase;
        if (hit) {
          env = 1;
          amp = CYL_GAIN[k] * (1 + (Math.random() - 0.5) * 0.16);
        }
      }
      const x = amp * env * (0.75 + 0.55 * (Math.random() * 2 - 1));
      env *= envDecay;
      const y = x - dcX + 0.995 * dcY;
      dcX = x;
      dcY = y;
      const c = comb[cw];
      clp += combLpc * (c - clp);
      comb[cw] = y + clp * 0.5;
      cw = cw + 1 >= combLen ? 0 : cw + 1;
      intakeLp += intakeLpc * (Math.random() * 2 - 1 - intakeLp);
      const v = 0.6 * y + 0.5 * c + intakeLp * 0.09 * (0.4 + 0.6 * env);
      data[i] = Math.tanh(1.6 * v) * 0.5;
    }
    engineLoop = buf;
    return buf;
  }

  // Shot budget: one-shots are tracked and disconnected once they end; no more than MAX_SHOTS alive.
  function claimShot(ac, endTime) {
    if (!fxBus) return null;
    const now = ac.currentTime;
    activeShots = activeShots.filter((shot) => {
      if (shot.end > now) return true;
      shot.nodes.forEach(disconnectQuietly);
      return false;
    });
    if (activeShots.length >= MAX_SHOTS) return null;
    const shot = { end: endTime, nodes: [] };
    activeShots.push(shot);
    return shot;
  }

  // Filtered noise one-shot. opts: type, f0, f1, q, dur, gain, delay, attack, wobble
  function noiseHit(opts) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const dur = Math.max(0.006, opts.dur || 0.05);
      const t0 = ac.currentTime + (opts.delay || 0);
      const t1 = t0 + dur;
      const shot = claimShot(ac, t1 + 0.05);
      if (!shot) return;

      const src = ac.createBufferSource();
      src.buffer = getNoiseBuffer(ac);
      src.loop = true;
      const filt = ac.createBiquadFilter();
      filt.type = opts.type || "bandpass";
      filt.frequency.setValueAtTime(opts.f0, t0);
      if (opts.f1) filt.frequency.exponentialRampToValueAtTime(opts.f1, t1);
      filt.Q.setValueAtTime(opts.q || 1, t0);

      const g = ac.createGain();
      const peak = opts.gain || 0.1;
      const attack = Math.min(opts.attack || 0.005, dur * 0.5);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + attack);
      if (opts.wobble) {
        // Random tremolo for crowd-like layers
        for (let s = t0 + attack + 0.12; s < t1 - 0.2; s += 0.12 + Math.random() * 0.1) {
          g.gain.linearRampToValueAtTime(peak * (0.55 + Math.random() * 0.45), s);
        }
      }
      g.gain.exponentialRampToValueAtTime(0.0001, t1);

      src.connect(filt);
      filt.connect(g);
      g.connect(fxBus);
      src.start(t0, Math.random() * 0.5);
      src.stop(t1 + 0.02);
      shot.nodes.push(src, filt, g);
    } catch (_) {}
  }

  // Low sine thump with a pitch drop (the only pure-tone element, kept low and short)
  function thump(f0, f1, dur, gain, delay = 0) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + delay;
      const t1 = t0 + dur;
      const shot = claimShot(ac, t1 + 0.05);
      if (!shot) return;
      const osc = ac.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(f1, t1);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(g);
      g.connect(fxBus);
      osc.start(t0);
      osc.stop(t1 + 0.02);
      shot.nodes.push(osc, g);
    } catch (_) {}
  }

  // Broadcast horn: detuned/paired sawtooths through a lowpass
  function hornNote(freqs, lpFreq, dur, gain, delay = 0) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + delay;
      const t1 = t0 + dur;
      const shot = claimShot(ac, t1 + 0.05);
      if (!shot) return;
      const peak = gain / freqs.length;
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(lpFreq, t0);
      lp.Q.setValueAtTime(0.7, t0);
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.012);
      g.gain.setValueAtTime(peak, t1 - 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t1);
      lp.connect(g);
      g.connect(fxBus);
      shot.nodes.push(lp, g);
      freqs.forEach((f) => {
        const osc = ac.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f, t0);
        osc.connect(lp);
        osc.start(t0);
        osc.stop(t1 + 0.02);
        shot.nodes.push(osc);
      });
    } catch (_) {}
  }

  function crowdCheer(dur, gain, delay = 0) {
    noiseHit({ type: "bandpass", f0: 650, q: 0.7, dur, gain, delay, attack: dur * 0.3, wobble: true });
    noiseHit({ type: "bandpass", f0: 1700, q: 1.1, dur, gain: gain * 0.7, delay, attack: dur * 0.3, wobble: true });
    noiseHit({ type: "bandpass", f0: 3000, q: 1.6, dur: dur * 0.8, gain: gain * 0.35, delay, attack: dur * 0.2, wobble: true });
  }

  function stopAmbience() {
    if (!ambience) return;
    const a = ambience;
    ambience = null;
    [a.crowdSrc, a.rainSrc].forEach((s) => {
      try {
        s.stop();
      } catch (_) {}
    });
    [a.crowdSrc, a.crowdBp1, a.crowdBp2, a.crowdGain, a.rainSrc, a.rainHp, a.rainGain].forEach(disconnectQuietly);
  }

  function ensureAmbience(ac) {
    if (ambience || !engineBus) return;
    try {
      const t = ac.currentTime;
      const crowdSrc = ac.createBufferSource();
      crowdSrc.buffer = getLongNoise(ac);
      crowdSrc.loop = true;
      const crowdBp1 = ac.createBiquadFilter();
      crowdBp1.type = "bandpass";
      crowdBp1.frequency.setValueAtTime(700, t);
      crowdBp1.Q.setValueAtTime(0.7, t);
      const crowdBp2 = ac.createBiquadFilter();
      crowdBp2.type = "bandpass";
      crowdBp2.frequency.setValueAtTime(1700, t);
      crowdBp2.Q.setValueAtTime(1.2, t);
      const crowdGain = ac.createGain();
      crowdGain.gain.setValueAtTime(0, t);
      crowdSrc.connect(crowdBp1);
      crowdSrc.connect(crowdBp2);
      crowdBp1.connect(crowdGain);
      crowdBp2.connect(crowdGain);
      crowdGain.connect(engineBus);

      const rainSrc = ac.createBufferSource();
      rainSrc.buffer = getLongNoise(ac);
      rainSrc.loop = true;
      const rainHp = ac.createBiquadFilter();
      rainHp.type = "highpass";
      rainHp.frequency.setValueAtTime(1800, t);
      rainHp.Q.setValueAtTime(0.7, t);
      const rainGain = ac.createGain();
      rainGain.gain.setValueAtTime(0, t);
      rainSrc.connect(rainHp);
      rainHp.connect(rainGain);
      rainGain.connect(engineBus);

      crowdSrc.start(t, Math.random() * 2);
      rainSrc.start(t, Math.random() * 2);
      ambience = { crowdSrc, crowdBp1, crowdBp2, crowdGain, rainSrc, rainHp, rainGain, drift: 1, driftMs: 0 };
    } catch (_) {
      ambience = null;
    }
  }

  function updateAmbience(ac, now, camMode, isWet, nearStraight) {
    ensureAmbience(ac);
    if (!ambience) return;
    const t = ac.currentTime;
    if (now >= ambience.driftMs) {
      ambience.drift = 0.7 + Math.random() * 0.6;
      ambience.driftMs = now + 1500 + Math.random() * 2500;
    }
    // Crowd only in orbit or near the main straight; rain fades in and out over about 1.5 s
    const crowdBase = camMode === "orbit" ? 0.035 : nearStraight ? 0.02 : 0;
    ambience.crowdGain.gain.setTargetAtTime(crowdBase * ambience.drift, t, 0.8);
    ambience.rainGain.gain.setTargetAtTime(isWet ? 0.06 : 0, t, 0.5);
  }

  function teardownFallbackEngine() {
    if (!fallbackNodes) return;
    const nodes = fallbackNodes;
    fallbackNodes = null;
    try {
      nodes.src.stop();
    } catch (_) {}
    disconnectQuietly(nodes.src);
    disconnectQuietly(nodes.gain);
  }

  function buildFallbackEngine(ac) {
    if (fallbackNodes || workletNode || !engineInput) return;
    try {
      const t = ac.currentTime;
      const src = ac.createBufferSource();
      src.buffer = getEngineLoop(ac);
      src.loop = true;
      src.playbackRate.setValueAtTime(0.8, t);
      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.6, t);
      src.connect(gain);
      gain.connect(engineInput);
      src.start(t);
      fallbackNodes = { src, gain };
    } catch (_) {
      fallbackNodes = null;
    }
  }

  function ensureEngineGraph(ac) {
    if (!engineBus) return;
    if (!engineInput) {
      const t = ac.currentTime;
      engineInput = ac.createGain();
      peakFilter = ac.createBiquadFilter();
      peakFilter.type = "peaking";
      peakFilter.frequency.setValueAtTime(900, t);
      peakFilter.Q.setValueAtTime(1.0, t);
      peakFilter.gain.setValueAtTime(3, t);

      camLowpass = ac.createBiquadFilter();
      camLowpass.type = "lowpass";
      camLowpass.frequency.setValueAtTime(1500, t);
      camLowpass.Q.setValueAtTime(0.7, t);

      engineGain = ac.createGain();
      engineGain.gain.setValueAtTime(0.0, t);

      engineInput.connect(peakFilter);
      peakFilter.connect(camLowpass);
      camLowpass.connect(engineGain);
      engineGain.connect(engineBus);
    }

    // Immediate fallback audio while the AudioWorklet loads, or if it is unavailable
    if (!workletNode && !fallbackNodes) {
      buildFallbackEngine(ac);
    }

    if (workletState === "idle") {
      const canWorklet =
        ac.audioWorklet &&
        typeof ac.audioWorklet.addModule === "function" &&
        typeof AudioWorkletNode === "function";

      if (!canWorklet) {
        workletState = "failed";
        return;
      }

      workletState = "loading";
      try {
        const modPromise = ac.audioWorklet.addModule(WORKLET_URL);
        if (!modPromise || typeof modPromise.then !== "function") {
          workletState = "failed";
          return;
        }
        modPromise
          .then(() => {
            if (ctx !== ac || !engineInput) {
              workletState = "failed";
              return;
            }
            try {
              const node = new AudioWorkletNode(ac, "fm26-f1-engine", {
                numberOfInputs: 0,
                numberOfOutputs: 1,
                outputChannelCount: [1],
              });
              node.connect(engineInput);
              workletNode = node;
              workletState = "ready";
              teardownFallbackEngine();
            } catch (_) {
              workletState = "failed";
            }
          })
          .catch(() => {
            workletState = "failed";
          });
      } catch (_) {
        workletState = "failed";
      }
    }
  }

  let idleTimer = null;
  let idleSuspended = false; // true once the game suspended the context on purpose
  function stopDrone() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (ctx && ctx.state === "running") {
        ctx.suspend().catch(() => {});
        idleSuspended = true;
      }
    }, 8000);
    stopAmbience();
    if (!ctx || !engineGain) return;
    try {
      const t = ctx.currentTime;
      engineGain.gain.cancelScheduledValues(t);
      engineGain.gain.setTargetAtTime(0.0, t, 0.04);
    } catch (_) {}
  }

  function toggleMute() {
    muted = !muted;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, muted ? "1" : "0");
      }
    } catch (_) {}
    applyLevels();
    if (muted) {
      stopDrone();
    } else {
      ensureContext();
      noiseHit({ type: "bandpass", f0: 2200, q: 4, dur: 0.012, gain: 0.06, attack: 0.002 });
    }
    return muted;
  }

  function playLightBeep() {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 2000, q: 2.5, dur: 0.012, gain: 0.25, attack: 0.002 });
    thump(180, 120, 0.06, 0.22, 0.004);
  }

  function playLightsOut() {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 300, f1: 2500, q: 1.2, dur: 0.7, gain: 0.16, attack: 0.25 });
    crowdCheer(1.2, 0.12, 0.1);
  }

  function playRadioChirp(kind = "info") {
    if (muted) return;
    const t = nowMs();
    if (t - lastChirpMs < 450) return;
    lastChirpMs = t;
    const bursts = kind === "warn" || kind === "alert" ? [0, 0.2] : [0];
    bursts.forEach((d) => {
      noiseHit({ type: "highpass", f0: 2500, q: 0.7, dur: 0.025, gain: 0.2, attack: 0.002, delay: d });
      noiseHit({ type: "bandpass", f0: 900, f1: 2600, q: 1.4, dur: 0.09, gain: 0.09, attack: 0.012, delay: d + 0.025 });
      noiseHit({ type: "highpass", f0: 2000, q: 0.7, dur: 0.02, gain: 0.12, attack: 0.002, delay: d + 0.125 });
    });
  }

  function playAlert(kind = "sc") {
    if (muted) return;
    if (kind === "rain") {
      noiseHit({ type: "highpass", f0: 1800, q: 0.6, dur: 0.9, gain: 0.08, attack: 0.4 });
      noiseHit({ type: "lowpass", f0: 260, q: 0.7, dur: 1.0, gain: 0.12, attack: 0.4 });
      return;
    }
    if (kind === "fia") {
      noiseHit({ type: "bandpass", f0: 420, q: 3, dur: 0.04, gain: 0.2, attack: 0.002 });
      noiseHit({ type: "bandpass", f0: 420, q: 3, dur: 0.04, gain: 0.2, attack: 0.002, delay: 0.14 });
      return;
    }
    // "sc": two low horn notes at the same pitch pair
    hornNote([196, 294], 900, 0.22, 0.09, 0);
    hornNote([196, 294], 900, 0.22, 0.09, 0.25);
  }

  function playExplosion() {
    if (muted) return;
    thump(125, 28, 0.58, 0.24, 0);
    noiseHit({ type: "lowpass", f0: 1400, f1: 180, q: 0.9, dur: 0.95, gain: 0.26, attack: 0.012 });
  }

  function playQualyTick(isPurple = false) {
    if (muted) return;
    const t = nowMs();
    if (t - lastTickMs < 90) return;
    lastTickMs = t;
    noiseHit({ type: "bandpass", f0: isPurple ? 3200 : 2400, q: 3, dur: 0.012, gain: isPurple ? 0.06 : 0.04, attack: 0.001 });
    if (isPurple) {
      noiseHit({ type: "bandpass", f0: 600, f1: 1800, q: 0.8, dur: 0.18, gain: 0.05, attack: 0.08 });
    }
  }

  function playQualyPole() {
    if (muted) return;
    crowdCheer(1.4, 0.12, 0);
  }

  function playVictory() {
    if (muted) return;
    crowdCheer(3.2, 0.16, 0);
    const horn = [233 * 0.994, 233, 233 * 1.006];
    hornNote(horn, 1400, 0.35, 0.07, 0);
    hornNote(horn, 1400, 0.35, 0.07, 0.55);
  }

  // Impact wrench: bandpassed noise amplitude-modulated at 38 Hz
  function wheelHit(ac, delay) {
    const t0 = ac.currentTime + delay;
    const dur = 0.45;
    const t1 = t0 + dur;
    const shot = claimShot(ac, t1 + 0.05);
    if (!shot) return;
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);
    src.loop = true;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(1800, t0);
    bp.Q.setValueAtTime(1.2, t0);
    const am = ac.createGain();
    am.gain.setValueAtTime(0.5, t0);
    const lfo = ac.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(38, t0);
    const lfoDepth = ac.createGain();
    lfoDepth.gain.setValueAtTime(0.5, t0);
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.3, t0 + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t1);
    src.connect(bp);
    bp.connect(am);
    am.connect(env);
    env.connect(fxBus);
    lfo.connect(lfoDepth);
    lfoDepth.connect(am.gain);
    src.start(t0, Math.random() * 0.5);
    lfo.start(t0);
    src.stop(t1 + 0.02);
    lfo.stop(t1 + 0.02);
    shot.nodes.push(src, bp, am, lfo, lfoDepth, env);
  }

  function playWheelGun() {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      wheelHit(ac, 0);
      wheelHit(ac, 0.5);
    } catch (_) {}
  }

  function playSkid() {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 1100, f1: 800, q: 9, dur: 0.55, gain: 0.12, attack: 0.03 });
  }

  // CAOS trick sounds: short and quiet, reusing the shared noise/thump helpers
  function playAim() {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 2600, q: 5, dur: 0.05, gain: 0.08, attack: 0.002 });
    noiseHit({ type: "bandpass", f0: 2600, q: 5, dur: 0.05, gain: 0.08, attack: 0.002, delay: 0.12 });
  }

  function playSmoke() {
    if (muted) return;
    noiseHit({ type: "highpass", f0: 3000, q: 0.6, dur: 0.6, gain: 0.07, attack: 0.15 });
  }

  function playArmor() {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 3400, q: 6, dur: 0.03, gain: 0.14, attack: 0.001 });
    thump(260, 150, 0.08, 0.12, 0.002);
  }

  function playTrick() {
    if (muted) return;
    thump(140, 70, 0.1, 0.16, 0);
  }

  function triggerBackfire(delaySec = 0) {
    if (muted) return;
    noiseHit({ type: "bandpass", f0: 420 + Math.random() * 360, q: 1.8, dur: 0.065, gain: 0.085, attack: 0.005, delay: delaySec || 0 });
  }

  // Fly-by: engine loop with falling playback rate, bandpass sweep, noise whoosh, stereo pan
  function triggerDopplerFlyBy(isFast = true) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const dur = isFast ? 0.85 : 1.35;
      const t0 = ac.currentTime;
      const tApex = t0 + 0.42 * dur;
      const t1 = t0 + dur;
      const shot = claimShot(ac, t1 + 0.05);
      if (!shot) return;

      const eng = ac.createBufferSource();
      eng.buffer = getEngineLoop(ac);
      eng.loop = true;
      eng.playbackRate.setValueAtTime(1.18, t0);
      eng.playbackRate.exponentialRampToValueAtTime(0.97, tApex);
      eng.playbackRate.exponentialRampToValueAtTime(0.8, t1);
      const engBp = ac.createBiquadFilter();
      engBp.type = "bandpass";
      engBp.frequency.setValueAtTime(1500, t0);
      engBp.frequency.exponentialRampToValueAtTime(900, tApex);
      engBp.frequency.exponentialRampToValueAtTime(480, t1);
      engBp.Q.setValueAtTime(0.7, t0);
      const engGain = ac.createGain();
      engGain.gain.setValueAtTime(isFast ? 0.5 : 0.35, t0);

      const noiseSrc = ac.createBufferSource();
      noiseSrc.buffer = getNoiseBuffer(ac);
      noiseSrc.loop = true;
      const noiseBp = ac.createBiquadFilter();
      noiseBp.type = "bandpass";
      noiseBp.frequency.setValueAtTime(1600, t0);
      noiseBp.frequency.exponentialRampToValueAtTime(620, t1);
      noiseBp.Q.setValueAtTime(0.9, t0);
      const whooshGain = ac.createGain();
      whooshGain.gain.setValueAtTime(0.12, t0);

      const flyGain = ac.createGain();
      const peak = isFast ? 0.3 : 0.22;
      flyGain.gain.setValueAtTime(0.0001, t0);
      flyGain.gain.exponentialRampToValueAtTime(peak, tApex);
      flyGain.gain.exponentialRampToValueAtTime(0.0001, t1);

      eng.connect(engBp);
      engBp.connect(engGain);
      engGain.connect(flyGain);
      noiseSrc.connect(noiseBp);
      noiseBp.connect(whooshGain);
      whooshGain.connect(flyGain);

      if (typeof ac.createStereoPanner === "function") {
        const panner = ac.createStereoPanner();
        panner.pan.setValueAtTime(-0.88, t0);
        panner.pan.linearRampToValueAtTime(0.88, t1);
        flyGain.connect(panner);
        panner.connect(fxBus);
        shot.nodes.push(panner);
      } else {
        flyGain.connect(fxBus);
      }

      eng.start(t0);
      noiseSrc.start(t0, Math.random() * 0.5);
      eng.stop(t1 + 0.03);
      noiseSrc.stop(t1 + 0.03);
      shot.nodes.push(eng, engBp, engGain, noiseSrc, noiseBp, whooshGain, flyGain);
    } catch (_) {}
  }

  function updateRaceAudio(telemetry) {
    try {
      const shouldRun = !!(telemetry && telemetry.active && !muted);
      if (!shouldRun) {
        stopAmbience();
        rpmState = null;
        if (ctx && engineGain) {
          const t = ctx.currentTime;
          engineGain.gain.cancelScheduledValues(t);
          engineGain.gain.setTargetAtTime(0.0001, t, 0.08);
        }
        return;
      }

      const ac = ensureContext();
      if (!ac) return;
      ensureEngineGraph(ac);

      const now = nowMs();
      const t = ac.currentTime;
      const camMode = telemetry.camMode === "chase" ? "chase" : "orbit";
      const speedMult = Math.max(0.5, Number(telemetry.speedMult) || 1);
      const rawRatio = Number(telemetry.speedRatio);
      const speedRatio = Number.isFinite(rawRatio) ? rawRatio : 1;
      const safetyCar = !!telemetry.safetyCar;
      const isWet = !!telemetry.isWet;
      const drsActive = !!telemetry.drsActive;
      const ersAttack = !!telemetry.ersAttack;
      const inPit = !!telemetry.inPit;
      const inPitBox = !!telemetry.inPitBox;
      const nearStraight = !!telemetry.nearStraight;
      const flyByCount = Number(telemetry.flyByCount) || 0;
      const flyByFast = telemetry.flyByFast !== undefined ? !!telemetry.flyByFast : !safetyCar;

      let targetKmh;
      if (inPitBox) {
        targetKmh = 0;
      } else if (inPit) {
        targetKmh = 80;
      } else if (safetyCar) {
        targetKmh = 135 + Math.max(0, speedRatio) * 75;
      } else {
        targetKmh =
          88 +
          Math.pow(Math.max(0.32, Math.min(1.08, speedRatio)), 1.15) * 232 +
          (drsActive ? 18 : 0) +
          (ersAttack ? 8 : 0);
      }

      curKmh += (targetKmh - curKmh) * 0.22;

      let gear = 1;
      for (let i = 0; i < GEAR_TOPS.length; i++) {
        if (curKmh <= GEAR_TOPS[i] || i === GEAR_TOPS.length - 1) {
          gear = i + 1;
          break;
        }
      }

      const prevTop = gear === 1 ? 0 : GEAR_TOPS[gear - 2];
      const gearTop = GEAR_TOPS[gear - 1];
      const gearFrac = Math.max(0, Math.min(1, (curKmh - prevTop) / Math.max(1, gearTop - prevTop)));

      let rpmTarget;
      if (inPitBox) {
        rpmTarget = 4200;
      } else if (inPit) {
        rpmTarget = 6900;
      } else {
        rpmTarget = 8500 + gearFrac * (12450 - 8500);
      }

      let throttleLoad = targetKmh >= curKmh - 1.5 ? 0.92 : 0.18;
      if (inPitBox) throttleLoad = 0.12;
      else if (inPit) throttleLoad = 0.45;

      if (!inPitBox && !inPit && camMode === "chase") {
        if (gear > lastGear && now - lastUpshiftMs >= 160) {
          // Up-shift: 40 ms ignition cut, rpm drops, short noise crack (no tone)
          lastUpshiftMs = now;
          shiftCutUntilMs = now + 40;
          rpmState = Math.max(3000, (rpmState !== null ? rpmState : rpmTarget) - 1600);
          noiseHit({ type: "bandpass", f0: 2600, f1: 900, q: 1.0, dur: 0.05, gain: 0.14, attack: 0.002 });
        } else if (gear < lastGear && speedMult <= 2 && now - lastDownshiftMs >= 180) {
          lastDownshiftMs = now;
          blipUntilMs = now + 55;
          triggerBackfire(0);
          if (lastGear - gear >= 2 || Math.random() < 0.5) {
            triggerBackfire(0.055);
          }
        }
      }
      lastGear = inPitBox ? 1 : gear;

      // rpm follows its goal with per-call smoothing, so changes are physical rather than jumps
      const goalRpm = Math.min(13500, rpmTarget + (now < blipUntilMs ? 850 : 0));
      if (rpmState === null) rpmState = goalRpm;
      rpmState += (goalRpm - rpmState) * 0.25;
      const effectiveRpm = rpmState;
      const rpmNorm = Math.max(0, Math.min(1, (effectiveRpm - 3000) / 10500));

      const cutting = now < shiftCutUntilMs;
      const limiterVal = cutting || (inPit && !inPitBox) ? 1 : 0;
      const turbo = inPitBox
        ? 0.08
        : inPit
        ? 0.25
        : Math.max(0.1, Math.min(1, rpmNorm * 0.72 + (drsActive || ersAttack ? 0.24 : throttleLoad * 0.12)));
      const speedParam = Math.max(0, Math.min(1, curKmh / 340));
      const packLevel = camMode === "chase" ? 0.25 : 0.8;

      if (workletNode && workletNode.parameters) {
        const pRpm = workletNode.parameters.get("rpm");
        const pLoad = workletNode.parameters.get("load");
        const pTurbo = workletNode.parameters.get("turbo");
        const pLim = workletNode.parameters.get("limiter");
        const pSpeed = workletNode.parameters.get("speed");
        const pPack = workletNode.parameters.get("pack");
        if (pRpm) pRpm.setTargetAtTime(effectiveRpm, t, 0.03);
        if (pLoad) pLoad.setTargetAtTime(throttleLoad, t, 0.04);
        if (pTurbo) pTurbo.setTargetAtTime(turbo, t, 0.05);
        if (pLim) pLim.setTargetAtTime(limiterVal, t, 0.005);
        if (pSpeed) pSpeed.setTargetAtTime(speedParam, t, 0.2);
        if (pPack) pPack.setTargetAtTime(packLevel, t, 0.2);
      } else if (fallbackNodes) {
        fallbackNodes.src.playbackRate.setTargetAtTime(Math.max(0.05, effectiveRpm / 10000), t, 0.03);
        const base = 0.45 + 0.35 * throttleLoad;
        const level = cutting ? 0.1 : limiterVal > 0.5 ? base * 0.5 : base;
        fallbackNodes.gain.gain.setTargetAtTime(level, t, 0.02);
      }

      peakFilter.frequency.setTargetAtTime(680 + rpmNorm * 670, t, 0.05);
      const baseCutoff = camMode === "chase" ? 5200 : 1500;
      const wetScale = isWet ? 0.84 : 1.0;
      camLowpass.frequency.setTargetAtTime(baseCutoff * wetScale, t, 0.06);

      // Levels measured in Firefox before the 1.6 boost: peak -15 dBFS on board, -18 in orbit
      let targetGain;
      if (camMode === "chase") {
        targetGain = inPitBox ? 0.18 : 0.4 + rpmNorm * 0.04 + throttleLoad * 0.02;
      } else {
        targetGain = inPitBox ? 0.07 : 0.2 + rpmNorm * 0.03;
      }
      if (speedMult >= 4) {
        targetGain *= 0.72;
      }
      engineGain.gain.setTargetAtTime(targetGain * 1.6, t, 0.06);

      updateAmbience(ac, now, camMode, isWet, nearStraight);

      if (camMode === "orbit" && flyByCount > 0 && speedMult < 8 && now - lastFlyByMs >= 1200) {
        lastFlyByMs = now;
        triggerDopplerFlyBy(flyByFast);
      }
    } catch (_) {}
  }

  function updateEngineDrone(active, speedRatio = 1, speedMult = 1) {
    updateRaceAudio({
      active,
      camMode: "orbit",
      speedRatio,
      speedMult,
    });
  }

  const api = {
    init,
    unlock,
    isMuted,
    toggleMute,
    playLightBeep,
    playLightsOut,
    playRadioChirp,
    playAlert,
    playExplosion,
    playQualyTick,
    playQualyPole,
    playVictory,
    playWheelGun,
    playSkid,
    playAim,
    playSmoke,
    playArmor,
    playTrick,
    setVolume,
    getVolume,
    setEngineVolume,
    getEngineVolume,
    updateEngineDrone,
    updateRaceAudio,
    stopDrone,
  };

  if (typeof window !== "undefined") {
    window.FMAudio = api;
  }
  return api;
})();
