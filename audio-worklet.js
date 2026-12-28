// F1 engine synth, loaded by audio.js as an AudioWorklet module (own file: the CSP blocks blob: scripts)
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
