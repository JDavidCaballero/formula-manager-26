// Formula Manager 26 — Procedural F1 DSP Audio 2.0
// 100% procedural WebAudio synthesizer (0 external assets, AudioWorklet + main-thread DSP fallback, safe in headless/restricted environments)

(() => {
  const STORAGE_KEY = "fm26_audio_muted";
  const GEAR_TOPS = [115, 152, 188, 222, 254, 284, 314, 355];

  const WORKLET_CODE = `
class FM26F1EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "rpm", defaultValue: 6000, minValue: 3000, maxValue: 13500, automationRate: "k-rate" },
      { name: "load", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "turbo", defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "limiter", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" }
    ];
  }

  constructor() {
    super();
    this.phase = 0;
    this.turboPhase = 0;
    this.limiterPhase = 0;
  }

  process(_inputs, outputs, parameters) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;

    const rpmArr = parameters.rpm;
    const loadArr = parameters.load;
    const turboArr = parameters.turbo;
    const limArr = parameters.limiter;
    const harms = [1, 2, 3, 4, 5, 6, 8];
    const amps = [0.95, 0.72, 0.50, 0.34, 0.22, 0.14, 0.08];
    const twoPi = 6.283185307179586;

    for (let i = 0; i < out.length; i++) {
      const rpm = rpmArr.length > 1 ? rpmArr[i] : rpmArr[0];
      const load = loadArr.length > 1 ? loadArr[i] : loadArr[0];
      const turbo = turboArr.length > 1 ? turboArr[i] : turboArr[0];
      const limiter = limArr.length > 1 ? limArr[i] : limArr[0];

      const firingFreq = (rpm / 60) * 3;
      this.phase += firingFreq / sampleRate;
      if (this.phase >= 1) this.phase -= Math.floor(this.phase);

      this.turboPhase += (firingFreq * 13.5) / sampleRate;
      if (this.turboPhase >= 1) this.turboPhase -= Math.floor(this.turboPhase);

      this.limiterPhase += 11 / sampleRate;
      if (this.limiterPhase >= 1) this.limiterPhase -= Math.floor(this.limiterPhase);

      let sum = 0;
      const baseAngle = twoPi * this.phase;
      for (let h = 0; h < 7; h++) {
        sum += Math.sin(baseAngle * harms[h]) * amps[h];
      }

      const turboWhine = Math.sin(twoPi * this.turboPhase) * (turbo * 0.07);
      const intakeNoise = (Math.random() * 2 - 1) * (0.015 + (rpm / 13500) * 0.045) * (0.35 + load * 0.65);

      let sample = Math.tanh((sum * 0.28 + turboWhine + intakeNoise) * (1.3 + load * 0.9));
      if (limiter > 0.5) {
        sample *= this.limiterPhase < 0.48 ? 1.0 : 0.16;
      }
      out[i] = sample * 0.45;
    }
    return true;
  }
}
registerProcessor("fm26-f1-engine", FM26F1EngineProcessor);
`;

  let ctx = null;
  let muted = false;
  let lastChirpMs = 0;
  let lastTickMs = 0;
  let noiseBuffer = null;

  // Engine DSP graph state
  let formantFilter = null;
  let camLowpass = null;
  let engineGain = null;
  let workletNode = null;
  let workletState = "idle"; // "idle" | "loading" | "ready" | "failed"
  let fallbackNodes = null;

  // Telemetry & gearbox state
  let curKmh = 0;
  let lastGear = 1;
  let lastUpshiftMs = 0;
  let lastDownshiftMs = 0;
  let lastFlyByMs = 0;
  let shiftCutUntilMs = 0;
  let blipUntilMs = 0;

  try {
    if (typeof localStorage !== "undefined") {
      muted = localStorage.getItem(STORAGE_KEY) === "1";
    }
  } catch (_) {
    muted = false;
  }

  function nowMs() {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  function ensureContext() {
    if (ctx) {
      try {
        if (ctx.state === "suspended") {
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

  function isMuted() {
    return muted;
  }

  function getNoiseBuffer(ac) {
    if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
    const len = Math.floor(ac.sampleRate * 0.75);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return buf;
  }

  function playTone(freq, startOffset, duration, type = "sine", peakGain = 0.08, endFreq = null) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + (startOffset || 0);
      const t1 = t0 + Math.max(0.02, duration);
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t1);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + Math.min(0.012, duration * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t1 + 0.02);
    } catch (_) {}
  }

  function playBandpassPip(freq, startOffset, duration, peakGain = 0.06, q = 3.2) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + (startOffset || 0);
      const t1 = t0 + duration;
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t0);
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(freq, t0);
      filter.Q.setValueAtTime(q, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t1 + 0.015);
    } catch (_) {}
  }

  function createTanhCurve() {
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i * 2) / 255 - 1;
      curve[i] = Math.tanh(x * 1.85);
    }
    return curve;
  }

  function teardownFallbackEngine() {
    if (!fallbackNodes) return;
    const nodes = fallbackNodes;
    fallbackNodes = null;
    try {
      if (typeof nodes.out.disconnect === "function") nodes.out.disconnect();
    } catch (_) {}
    [nodes.osc1, nodes.osc2, nodes.osc3, nodes.limiterOsc].forEach((osc) => {
      try {
        if (osc && typeof osc.stop === "function") osc.stop();
      } catch (_) {}
      try {
        if (osc && typeof osc.disconnect === "function") osc.disconnect();
      } catch (_) {}
    });
  }

  function buildFallbackEngine(ac) {
    if (fallbackNodes || workletNode) return;
    const t = ac.currentTime;

    const osc1 = ac.createOscillator();
    const osc2 = ac.createOscillator();
    const osc3 = ac.createOscillator();
    const osc1Gain = ac.createGain();
    const osc2Gain = ac.createGain();
    const turboGain = ac.createGain();
    const limiterGain = ac.createGain();
    const limiterOsc = ac.createOscillator();
    const limiterDepth = ac.createGain();

    osc1.type = "sawtooth";
    osc1.frequency.setValueAtTime(220, t);
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(441, t);
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(2970, t);

    osc1Gain.gain.setValueAtTime(0.32, t);
    osc2Gain.gain.setValueAtTime(0.22, t);
    turboGain.gain.setValueAtTime(0.03, t);

    limiterGain.gain.setValueAtTime(1.0, t);
    limiterOsc.type = "square";
    limiterOsc.frequency.setValueAtTime(11, t);
    limiterDepth.gain.setValueAtTime(0.0, t);

    let shaper = null;
    if (typeof ac.createWaveShaper === "function") {
      shaper = ac.createWaveShaper();
      shaper.curve = createTanhCurve();
      shaper.oversample = "2x";
    }

    osc1.connect(osc1Gain);
    osc2.connect(osc2Gain);
    osc3.connect(turboGain);

    const mixTarget = shaper || limiterGain;
    osc1Gain.connect(mixTarget);
    osc2Gain.connect(mixTarget);
    turboGain.connect(mixTarget);

    if (shaper) {
      shaper.connect(limiterGain);
    }

    try {
      limiterOsc.connect(limiterDepth);
      limiterDepth.connect(limiterGain.gain);
    } catch (_) {}

    limiterGain.connect(formantFilter);

    osc1.start();
    osc2.start();
    osc3.start();
    limiterOsc.start();

    fallbackNodes = {
      osc1,
      osc2,
      osc3,
      turboGain,
      limiterGain,
      limiterOsc,
      limiterDepth,
      out: limiterGain,
    };
  }

  function ensureEngineGraph(ac) {
    if (!engineGain) {
      const t = ac.currentTime;
      formantFilter = ac.createBiquadFilter();
      formantFilter.type = "peaking";
      formantFilter.frequency.setValueAtTime(860, t);
      formantFilter.Q.setValueAtTime(2.2, t);
      if (formantFilter.gain && typeof formantFilter.gain.setValueAtTime === "function") {
        formantFilter.gain.setValueAtTime(4, t);
      }

      camLowpass = ac.createBiquadFilter();
      camLowpass.type = "lowpass";
      camLowpass.frequency.setValueAtTime(620, t);
      camLowpass.Q.setValueAtTime(0.9, t);

      engineGain = ac.createGain();
      engineGain.gain.setValueAtTime(0.0, t);

      formantFilter.connect(camLowpass);
      camLowpass.connect(engineGain);
      engineGain.connect(ac.destination);
    }

    // Ensure immediate fallback audio while AudioWorklet loads or if unavailable
    if (!workletNode && !fallbackNodes) {
      buildFallbackEngine(ac);
    }

    if (workletState === "idle") {
      const canWorklet =
        ac.audioWorklet &&
        typeof ac.audioWorklet.addModule === "function" &&
        typeof AudioWorkletNode === "function" &&
        typeof Blob === "function" &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function";

      if (!canWorklet) {
        workletState = "failed";
        return;
      }

      workletState = "loading";
      let blobUrl = null;
      try {
        const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
        blobUrl = URL.createObjectURL(blob);
        const modPromise = ac.audioWorklet.addModule(blobUrl);
        if (!modPromise || typeof modPromise.then !== "function") {
          workletState = "failed";
          try {
            URL.revokeObjectURL(blobUrl);
          } catch (_) {}
          return;
        }
        modPromise
          .then(() => {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch (_) {}
            if (ctx !== ac || !formantFilter) {
              workletState = "failed";
              return;
            }
            try {
              const node = new AudioWorkletNode(ac, "fm26-f1-engine", {
                numberOfInputs: 0,
                numberOfOutputs: 1,
                outputChannelCount: [1],
              });
              node.connect(formantFilter);
              workletNode = node;
              workletState = "ready";
              teardownFallbackEngine();
            } catch (_) {
              workletState = "failed";
            }
          })
          .catch(() => {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch (_) {}
            workletState = "failed";
          });
      } catch (_) {
        if (blobUrl) {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch (_) {}
        }
        workletState = "failed";
      }
    }
  }

  function stopDrone() {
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
    if (muted) {
      stopDrone();
    } else {
      ensureContext();
      playTone(1046.5, 0, 0.055, "sine", 0.035);
    }
    return muted;
  }

  function playLightBeep() {
    if (muted) return;
    playTone(880, 0, 0.11, "triangle", 0.075);
    playTone(1760, 0, 0.11, "sine", 0.025);
  }

  function playLightsOut() {
    if (muted) return;
    playTone(1320, 0, 0.28, "triangle", 0.085);
    playTone(660, 0, 0.28, "sine", 0.065);
  }

  function playRadioChirp(kind = "info") {
    if (muted) return;
    const t = nowMs();
    if (t - lastChirpMs < 450) return;
    lastChirpMs = t;
    const f1 = kind === "warn" || kind === "alert" ? 1720 : 1850;
    const f2 = kind === "warn" || kind === "alert" ? 2180 : 2380;
    playBandpassPip(f1, 0, 0.035, 0.06, 3.0);
    playBandpassPip(f2, 0.045, 0.045, 0.065, 3.0);
  }

  function playAlert(kind = "sc") {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      if (kind === "rain") {
        playTone(523.25, 0, 0.14, "sine", 0.065);
        playTone(659.25, 0.13, 0.20, "sine", 0.065);
        return;
      }
      if (kind === "fia") {
        playTone(440, 0, 0.14, "triangle", 0.07);
        playTone(330, 0.14, 0.22, "triangle", 0.07);
        return;
      }
      // Default "sc": Safety Car / VSC / Red Flag broadcast alert through lowpass
      const notes = [
        { freq: 740, off: 0, dur: 0.14 },
        { freq: 554, off: 0.15, dur: 0.22 },
      ];
      notes.forEach((n) => {
        const t0 = ac.currentTime + n.off;
        const t1 = t0 + n.dur;
        const o1 = ac.createOscillator();
        const o2 = ac.createOscillator();
        const lp = ac.createBiquadFilter();
        const g = ac.createGain();
        o1.type = "sawtooth";
        o2.type = "triangle";
        o1.frequency.setValueAtTime(n.freq, t0);
        o2.frequency.setValueAtTime(n.freq, t0);
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(1450, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.065, t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t1);
        o1.connect(lp);
        o2.connect(lp);
        lp.connect(g);
        g.connect(ac.destination);
        o1.start(t0);
        o2.start(t0);
        o1.stop(t1 + 0.02);
        o2.stop(t1 + 0.02);
      });
    } catch (_) {}
  }

  function playExplosion() {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime;

      // 1. Sub-bass 85mm cannon thump (125 Hz -> 28 Hz over 0.55s)
      const subOsc = ac.createOscillator();
      const subGain = ac.createGain();
      subOsc.type = "sine";
      subOsc.frequency.setValueAtTime(125, t0);
      subOsc.frequency.exponentialRampToValueAtTime(28, t0 + 0.55);
      subGain.gain.setValueAtTime(0.0001, t0);
      subGain.gain.linearRampToValueAtTime(0.24, t0 + 0.015);
      subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.58);
      subOsc.connect(subGain);
      subGain.connect(ac.destination);
      subOsc.start(t0);
      subOsc.stop(t0 + 0.6);

      // 2. Filtered white-noise blast (lowpass 1400 Hz -> 180 Hz over 0.65s)
      const src = ac.createBufferSource();
      src.buffer = getNoiseBuffer(ac);
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1400, t0);
      lp.frequency.exponentialRampToValueAtTime(180, t0 + 0.65);
      lp.Q.setValueAtTime(0.9, t0);
      const nGain = ac.createGain();
      nGain.gain.setValueAtTime(0.0001, t0);
      nGain.gain.linearRampToValueAtTime(0.22, t0 + 0.012);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.66);
      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(ac.destination);
      src.start(t0);
      src.stop(t0 + 0.68);
    } catch (_) {}
  }

  function playQualyTick(isPurple = false) {
    if (muted) return;
    const t = nowMs();
    if (t - lastTickMs < 90) return;
    lastTickMs = t;
    playTone(isPurple ? 1480 : 1040, 0, 0.045, "sine", isPurple ? 0.055 : 0.04);
  }

  function playQualyPole() {
    if (muted) return;
    playTone(784, 0, 0.12, "triangle", 0.075);
    playTone(1046, 0.11, 0.24, "triangle", 0.085);
  }

  function playVictory() {
    if (muted) return;
    playTone(523.25, 0, 0.14, "triangle", 0.075);
    playTone(659.25, 0.13, 0.14, "triangle", 0.08);
    playTone(783.99, 0.26, 0.34, "triangle", 0.09);
  }

  function triggerBackfire(delaySec = 0) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + (delaySec || 0);
      const t1 = t0 + 0.065;

      const src = ac.createBufferSource();
      src.buffer = getNoiseBuffer(ac);

      const bp = ac.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(420 + Math.random() * 360, t0);
      bp.Q.setValueAtTime(1.8, t0);

      const gain = ac.createGain();
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.085, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(ac.destination);
      src.start(t0);
      src.stop(t1 + 0.015);
    } catch (_) {}
  }

  function triggerDopplerFlyBy(isFast = true) {
    if (muted) return;
    try {
      const ac = ensureContext();
      if (!ac) return;
      const dur = isFast ? 0.85 : 1.35;
      const t0 = ac.currentTime;
      const tApex = t0 + 0.42 * dur;
      const t1 = t0 + dur;

      const base1 = isFast ? 460 : 290;
      const base2 = base1 * 2;

      const osc1 = ac.createOscillator();
      const osc2 = ac.createOscillator();
      osc1.type = "sawtooth";
      osc2.type = "triangle";

      osc1.frequency.setValueAtTime(base1 * 1.24, t0);
      osc1.frequency.exponentialRampToValueAtTime(base1, tApex);
      osc1.frequency.exponentialRampToValueAtTime(base1 * 0.76, t1);

      osc2.frequency.setValueAtTime(base2 * 1.24, t0);
      osc2.frequency.exponentialRampToValueAtTime(base2, tApex);
      osc2.frequency.exponentialRampToValueAtTime(base2 * 0.76, t1);

      const osc1Gain = ac.createGain();
      const osc2Gain = ac.createGain();
      osc1Gain.gain.setValueAtTime(0.55, t0);
      osc2Gain.gain.setValueAtTime(0.35, t0);

      const noiseSrc = ac.createBufferSource();
      noiseSrc.buffer = getNoiseBuffer(ac);
      noiseSrc.loop = true;
      const noiseFilter = ac.createBiquadFilter();
      noiseFilter.type = "bandpass";
      noiseFilter.frequency.setValueAtTime(1600, t0);
      noiseFilter.frequency.exponentialRampToValueAtTime(620, t1);
      noiseFilter.Q.setValueAtTime(0.9, t0);
      const noiseGain = ac.createGain();
      noiseGain.gain.setValueAtTime(0.18, t0);

      const screamFilter = ac.createBiquadFilter();
      screamFilter.type = "lowpass";
      screamFilter.frequency.setValueAtTime(2800, t0);
      screamFilter.frequency.exponentialRampToValueAtTime(2100, tApex);
      screamFilter.frequency.exponentialRampToValueAtTime(920, t1);
      screamFilter.Q.setValueAtTime(1.1, t0);

      const flyGain = ac.createGain();
      const peakGain = isFast ? 0.052 : 0.036;
      flyGain.gain.setValueAtTime(0.0001, t0);
      flyGain.gain.exponentialRampToValueAtTime(peakGain, tApex);
      flyGain.gain.exponentialRampToValueAtTime(0.0001, t1);

      osc1.connect(osc1Gain);
      osc2.connect(osc2Gain);
      osc1Gain.connect(screamFilter);
      osc2Gain.connect(screamFilter);

      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(flyGain);

      screamFilter.connect(flyGain);

      if (typeof ac.createStereoPanner === "function") {
        const panner = ac.createStereoPanner();
        panner.pan.setValueAtTime(-0.88, t0);
        panner.pan.linearRampToValueAtTime(0.88, t1);
        flyGain.connect(panner);
        panner.connect(ac.destination);
      } else if (typeof ac.createPanner === "function") {
        const panner = ac.createPanner();
        if (panner.positionX && typeof panner.positionX.setValueAtTime === "function") {
          panner.positionX.setValueAtTime(-3, t0);
          panner.positionX.linearRampToValueAtTime(3, t1);
        } else if (typeof panner.setPosition === "function") {
          panner.setPosition(0, 0, 1);
        }
        flyGain.connect(panner);
        panner.connect(ac.destination);
      } else {
        flyGain.connect(ac.destination);
      }

      osc1.start(t0);
      osc2.start(t0);
      noiseSrc.start(t0);
      osc1.stop(t1 + 0.03);
      osc2.stop(t1 + 0.03);
      noiseSrc.stop(t1 + 0.03);
    } catch (_) {}
  }

  function updateRaceAudio(telemetry) {
    try {
      const shouldRun = !!(telemetry && telemetry.active && !muted);
      if (!shouldRun) {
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

      let rpm;
      if (inPitBox) {
        rpm = 4200;
      } else if (inPit) {
        rpm = 6900;
      } else {
        rpm = 8500 + gearFrac * (12450 - 8500);
      }

      let throttleLoad = targetKmh >= curKmh - 1.5 ? 0.92 : 0.18;
      if (inPitBox) throttleLoad = 0.12;
      else if (inPit) throttleLoad = 0.45;

      let didUpshift = false;
      if (!inPitBox && !inPit && camMode === "chase") {
        if (gear > lastGear && now - lastUpshiftMs >= 160) {
          lastUpshiftMs = now;
          didUpshift = true;
          shiftCutUntilMs = now + 45;
          playTone(95, 0, 0.035, "triangle", 0.042, 48);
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

      const effectiveRpm = now < blipUntilMs ? Math.min(13500, rpm + 850) : rpm;
      const rpmNorm = Math.max(0, Math.min(1, (effectiveRpm - 3000) / 10500));
      const turbo = inPitBox
        ? 0.08
        : inPit
        ? 0.25
        : Math.max(0.1, Math.min(1, rpmNorm * 0.72 + (drsActive || ersAttack ? 0.24 : throttleLoad * 0.12)));
      const limiterVal = inPit && !inPitBox ? 1 : 0;

      if (workletNode && workletNode.parameters) {
        const pRpm = workletNode.parameters.get("rpm");
        const pLoad = workletNode.parameters.get("load");
        const pTurbo = workletNode.parameters.get("turbo");
        const pLim = workletNode.parameters.get("limiter");
        if (pRpm) pRpm.setTargetAtTime(effectiveRpm, t, 0.03);
        if (pLoad) pLoad.setTargetAtTime(throttleLoad, t, 0.04);
        if (pTurbo) pTurbo.setTargetAtTime(turbo, t, 0.05);
        if (pLim) pLim.setTargetAtTime(limiterVal, t, 0.02);
      } else if (fallbackNodes) {
        const firingFreq = (effectiveRpm / 60) * 3;
        fallbackNodes.osc1.frequency.setTargetAtTime(firingFreq, t, 0.03);
        fallbackNodes.osc2.frequency.setTargetAtTime(firingFreq * 2.004, t, 0.03);
        fallbackNodes.osc3.frequency.setTargetAtTime(firingFreq * 13.5, t, 0.04);
        fallbackNodes.turboGain.gain.setTargetAtTime(turbo * 0.08, t, 0.05);
        if (limiterVal > 0.5) {
          fallbackNodes.limiterGain.gain.setTargetAtTime(0.58, t, 0.02);
          fallbackNodes.limiterDepth.gain.setTargetAtTime(0.42, t, 0.02);
        } else {
          fallbackNodes.limiterGain.gain.setTargetAtTime(1.0, t, 0.02);
          fallbackNodes.limiterDepth.gain.setTargetAtTime(0.0, t, 0.02);
        }
      }

      const formantHz = 680 + rpmNorm * (1350 - 680);
      formantFilter.frequency.setTargetAtTime(formantHz, t, 0.05);

      const baseCutoff = camMode === "chase" ? 2600 : 620;
      const wetScale = isWet ? 0.84 : 1.0;
      camLowpass.frequency.setTargetAtTime(baseCutoff * wetScale, t, 0.06);

      let targetGain;
      if (camMode === "chase") {
        targetGain = inPitBox ? 0.018 : 0.024 + rpmNorm * 0.012 + throttleLoad * 0.006;
      } else {
        targetGain = inPitBox ? 0.007 : 0.009 + rpmNorm * 0.004;
      }
      if (speedMult >= 4) {
        targetGain *= 0.72;
      }

      if (didUpshift) {
        engineGain.gain.cancelScheduledValues(t);
        engineGain.gain.setValueAtTime(Math.max(0.0001, targetGain), t);
        engineGain.gain.linearRampToValueAtTime(Math.max(0.0001, targetGain * 0.2), t + 0.01);
        engineGain.gain.linearRampToValueAtTime(targetGain, t + 0.045);
      } else if (now >= shiftCutUntilMs) {
        engineGain.gain.cancelScheduledValues(t);
        engineGain.gain.setTargetAtTime(targetGain, t, 0.06);
      }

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
    updateEngineDrone,
    updateRaceAudio,
    stopDrone,
  };

  if (typeof window !== "undefined") {
    window.FMAudio = api;
  }
  return api;
})();
