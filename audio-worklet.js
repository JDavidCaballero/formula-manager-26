// F1 engine synth, loaded by audio.js as an AudioWorklet module (own file: the CSP blocks blob: scripts)
// Model: 90 degree V6 firing pulses -> short resonant exhaust combs, plus noise layers
// (intake, overrun pops, turbo hiss, wind). No samples, no sine tones.

const FIRE_ANGLES = [0, 0.125, 0.333, 0.458, 0.667, 0.792];
const CYL_GAIN = [1, 0.86, 0.95, 0.9, 1.03, 0.84];
const TWO_PI = 6.283185307179586;

function clampRange(v, lo, hi, fallback) {
  if (!Number.isFinite(v)) return fallback;
  return v < lo ? lo : v > hi ? hi : v;
}

class EngineVoice {
  constructor(sr) {
    this.sr = sr;
    this.combLen1 = Math.max(2, Math.round(0.0021 * sr));
    this.combLen2 = Math.max(2, Math.round(0.0034 * sr));
    this.comb1 = new Float32Array(this.combLen1);
    this.comb2 = new Float32Array(this.combLen2);
    this.lpCoef = 1 - Math.exp(-TWO_PI * 4500 / sr);
    this.intakeCoef = 1 - Math.exp(-TWO_PI * 3000 / sr);
    this.popDecay = Math.exp(-1 / (0.012 * sr));
    this.popChance = 14 / sr;
    this.reset();
  }

  reset() {
    this.phase = 0;
    this.limPhase = 0;
    this.env = 0;
    this.amp = 0;
    this.dcX = 0;
    this.dcY = 0;
    this.w1 = 0;
    this.w2 = 0;
    this.lp1 = 0;
    this.lp2 = 0;
    this.intakeLp = 0;
    this.popEnv = 0;
    this.comb1.fill(0);
    this.comb2.fill(0);
  }

  // Returns one engine sample for this voice (exhaust, intake and overrun pops).
  step(rpm, load, limiterOn) {
    const sr = this.sr;

    // Advance the 720 degree cycle and fire cylinders whose angle was crossed.
    const prev = this.phase;
    let next = prev + rpm / 120 / sr;
    let wrapped = false;
    if (next >= 1) {
      next -= 1;
      wrapped = true;
    }
    this.phase = next;

    // Limiter: ignition only during the "on" half of a 14 Hz square wave.
    this.limPhase += 14 / sr;
    if (this.limPhase >= 1) this.limPhase -= 1;
    const ignitionOn = !limiterOn || this.limPhase < 0.5;

    if (ignitionOn) {
      for (let k = 0; k < 6; k++) {
        const a = FIRE_ANGLES[k];
        const hit = wrapped ? a > prev || a <= next : a > prev && a <= next;
        if (hit) {
          this.env = 1;
          this.amp = CYL_GAIN[k] * (1 + (Math.random() - 0.5) * 0.16);
        }
      }
    }

    // Pulse excitation with noise, then a slow DC blocker.
    const tau = 0.0009 - 0.00035 * load;
    const x = this.amp * this.env * (0.75 + 0.55 * (Math.random() * 2 - 1));
    this.env *= Math.exp(-1 / (tau * sr));
    const y = x - this.dcX + 0.995 * this.dcY;
    this.dcX = x;
    this.dcY = y;

    // Two exhaust combs, lowpass in the feedback path.
    const c1 = this.comb1[this.w1];
    this.lp1 += this.lpCoef * (c1 - this.lp1);
    this.comb1[this.w1] = y + this.lp1 * 0.55;
    this.w1 = this.w1 + 1 >= this.combLen1 ? 0 : this.w1 + 1;

    const c2 = this.comb2[this.w2];
    this.lp2 += this.lpCoef * (c2 - this.lp2);
    this.comb2[this.w2] = y + this.lp2 * 0.42;
    this.w2 = this.w2 + 1 >= this.combLen2 ? 0 : this.w2 + 1;

    const exhaust = 0.6 * y + 0.5 * c1 + 0.5 * c2;

    // Intake: lowpassed noise that follows load and the pulses.
    const noise = Math.random() * 2 - 1;
    this.intakeLp += this.intakeCoef * (noise - this.intakeLp);
    const intake = this.intakeLp * (0.03 + 0.1 * load) * (0.4 + 0.6 * this.env);

    // Overrun crackle: short noise pops when off-throttle at high rpm.
    if (rpm > 7000 && load < 0.3 && Math.random() < this.popChance) {
      this.popEnv = 1;
    }
    let pop = 0;
    if (this.popEnv > 0.0005) {
      pop = (Math.random() * 2 - 1) * this.popEnv * 0.5;
      this.popEnv *= this.popDecay;
    } else {
      this.popEnv = 0;
    }

    return exhaust + intake + pop;
  }
}

class FM26F1EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "rpm", defaultValue: 6000, minValue: 3000, maxValue: 13500, automationRate: "k-rate" },
      { name: "load", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "turbo", defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "limiter", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "speed", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "pack", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" }
    ];
  }

  constructor() {
    super();
    this.main = new EngineVoice(sampleRate);
    this.packLow = new EngineVoice(sampleRate);
    this.packHigh = new EngineVoice(sampleRate);
    this.turboCoef = 1 - Math.exp(-1 / (0.35 * sampleRate));
    this.windCoef = 1 - Math.exp(-TWO_PI * 900 / sampleRate);
    this.driftPhase = 0;
    this.reset();
  }

  reset() {
    this.main.reset();
    this.packLow.reset();
    this.packHigh.reset();
    this.turboState = 0;
    this.res1 = 0;
    this.res2 = 0;
    this.windLp = 0;
  }

  process(_inputs, outputs, parameters) {
    const out = outputs[0] && outputs[0][0];
    if (!out) return true;

    const rpmArr = parameters.rpm;
    const loadArr = parameters.load;
    const turboArr = parameters.turbo;
    const limArr = parameters.limiter;
    const speedArr = parameters.speed;
    const packArr = parameters.pack;
    const sr = sampleRate;

    for (let i = 0; i < out.length; i++) {
      const rpm = clampRange(rpmArr.length > 1 ? rpmArr[i] : rpmArr[0], 1000, 20000, 6000);
      const load = clampRange(loadArr.length > 1 ? loadArr[i] : loadArr[0], 0, 1, 0.5);
      const turbo = clampRange(turboArr.length > 1 ? turboArr[i] : turboArr[0], 0, 1, 0.3);
      const limiter = (limArr.length > 1 ? limArr[i] : limArr[0]) > 0.5;
      const speed = clampRange(speedArr.length > 1 ? speedArr[i] : speedArr[0], 0, 1, 0);
      const pack = clampRange(packArr.length > 1 ? packArr[i] : packArr[0], 0, 1, 0);

      // Main voice, plus two pack voices at 0.93x and 1.05x with a slow +-1.5 % drift.
      const mainS = this.main.step(rpm, load, limiter);
      this.driftPhase += 0.25 / sr;
      if (this.driftPhase >= 1) this.driftPhase -= 1;
      const d1 = 1 + 0.015 * Math.sin(TWO_PI * this.driftPhase);
      const d2 = 1 + 0.015 * Math.sin(TWO_PI * this.driftPhase + 2.1);
      const low = this.packLow.step(rpm * 0.93 * d1, load, limiter);
      const high = this.packHigh.step(rpm * 1.05 * d2, load, limiter);

      // Turbo hiss: narrow resonance around 5.2-7.8 kHz, spool follows load and rpm with lag.
      const turboTarget = ((0.3 + 0.7 * load) * rpm) / 12000;
      this.turboState += this.turboCoef * (turboTarget - this.turboState);
      const spool = clampRange(this.turboState, 0, 1, 0);
      const f = 5200 + 2600 * spool;
      const r = Math.exp((-Math.PI * f) / (18 * sr));
      const w = (TWO_PI * f) / sr;
      const a1 = -2 * r * Math.cos(w);
      const a2 = r * r;
      const hiss = Math.random() * 2 - 1;
      const res = (1 - a2) * hiss - a1 * this.res1 - a2 * this.res2;
      this.res2 = this.res1;
      this.res1 = res;
      const whistle = res * 0.05 * turbo * spool;

      // Wind / road: lowpassed noise scaled by speed squared.
      this.windLp += this.windCoef * (Math.random() * 2 - 1 - this.windLp);
      const wind = this.windLp * speed * speed * 0.16;

      const sum = mainS + 0.45 * pack * (low + high) + whistle + wind;
      let s = Math.tanh(1.6 * sum) * 0.5;
      if (!Number.isFinite(s)) {
        this.reset();
        s = 0;
      }
      out[i] = s;
    }
    return true;
  }
}
registerProcessor("fm26-f1-engine", FM26F1EngineProcessor);
