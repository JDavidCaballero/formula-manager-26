// Formula Manager 26 — Weather Curve (Team-Accuracy Forecast), Visual Pit Strategy Planner & Post-Race Lap Chart

window.FMPlanner = (() => {
  // Generate realistic per-lap weather curve (can reuse existing actual weather when only switching teams!)
  function buildWeatherCurve(circuit, team, existingActual = null) {
    const L = circuit.totalLaps;
    let actual = existingActual ? [...existingActual] : new Array(L + 1).fill(0);
    let willRain = false;
    let startsWet = false;
    let peakRain = 0;
    let rainStartLap = 999;
    let rainEndLap = 999;

    if (existingActual) {
      for (let lap = 1; lap <= L; lap++) {
        if (actual[lap] >= 0.25) {
          willRain = true;
          if (rainStartLap === 999) rainStartLap = lap;
          rainEndLap = lap + 1;
        }
        if (actual[lap] > peakRain) peakRain = actual[lap];
      }
      startsWet = actual[1] >= 0.25;
    } else {
      willRain = Math.random() < circuit.rainChance;
      if (willRain) {
        startsWet = Math.random() < 0.28;
        peakRain = 0.42 + Math.random() * 0.36;
        if (startsWet) {
          rainStartLap = 1;
          const clears = Math.random() < 0.65;
          rainEndLap = clears ? Math.max(4, Math.floor(L * (0.45 + Math.random() * 0.25))) : L + 5;
        } else {
          rainStartLap = Math.max(3, Math.floor(L * (0.28 + Math.random() * 0.36)));
          rainEndLap = Math.min(L + 3, rainStartLap + Math.max(3, Math.floor(L * (0.28 + Math.random() * 0.25))));
        }
        for (let lap = 1; lap <= L; lap++) {
          if (lap >= rainStartLap && lap < rainEndLap) {
            const rampIn = startsWet ? 1 : Math.min(1, (lap - rainStartLap + 1) / 2);
            const rampOut = rainEndLap <= L ? Math.min(1, (rainEndLap - lap) / 1.5) : 1;
            actual[lap] = Math.max(0, Math.min(0.85, peakRain * Math.min(rampIn, rampOut) + (Math.random() - 0.5) * 0.06));
          } else if (lap === rainEndLap) {
            actual[lap] = Math.max(0, peakRain * 0.25);
          }
        }
      }
    }

    // Team forecast accuracy: top teams (IQ 96) ~88% accurate, rookies (IQ 66) ~62% accurate — NEVER 100%
    const iq = team ? team.strategyIQ : 80;
    const accuracyPct = Math.round(Math.min(91, Math.max(58, 45 + iq * 0.47)));
    const errSpread = (100 - accuracyPct) / 100; // 0.09 (Red Bull) to 0.38 (Cadillac)

    // Possible timing shift in forecast (-2..+2 laps for low IQ, -1..+1 for top IQ)
    const maxShift = iq >= 88 ? 1 : 2;
    const lapShift = Math.random() < errSpread * 1.4 ? Math.round((Math.random() - 0.5) * 2 * maxShift) : 0;

    // False-alarm cloud blip for low-IQ teams on dry days
    const phantomLap = !willRain && Math.random() < errSpread * 0.9 ? Math.max(3, Math.floor(L * (0.35 + Math.random() * 0.4))) : -1;

    const forecast = new Array(L + 1).fill(0);
    for (let lap = 1; lap <= L; lap++) {
      if (lap === 1 && startsWet) {
        forecast[lap] = actual[1]; // You can see the track is wet right now on lap 1!
        continue;
      }
      const srcLap = Math.max(1, Math.min(L, lap + lapShift));
      let val = actual[srcLap];
      if (phantomLap > 0 && Math.abs(lap - phantomLap) <= 1) {
        val += (0.28 + Math.random() * 0.22) * (1 - Math.abs(lap - phantomLap) * 0.4);
      }
      const noise = (Math.random() - 0.5) * 2 * errSpread * 0.55;
      // Only add positive noise on dry laps if there's some clouds
      val = Math.max(0, Math.min(0.9, val + (val > 0.05 ? noise : Math.max(0, noise * 0.5))));
      forecast[lap] = val;
    }

    const maxForecast = Math.max(...forecast.slice(1));
    const forecastPct = startsWet ? 95 : Math.min(95, Math.max(5, Math.round(maxForecast * 100 + circuit.rainChance * 20)));
    let summary = "☀️ Soleado y seco";
    if (startsWet) summary = rainEndLap <= L ? "🌧️ Salida en mojado (podría secarse)" : "⛈️ Lluvia persistente";
    else if (maxForecast >= 0.35) summary = "🌦️ Radar detecta lluvia en carrera";
    else if (maxForecast >= 0.18) summary = "⛅ Nublado · Posible chubasco";

    return {
      willRain,
      startsWet,
      startWeather: actual[1],
      rainStartLap,
      rainEndLap,
      peakRain,
      actual,
      forecast,
      errSpread,
      accuracyPct,
      forecastPct,
      summary,
    };
  }

  // Draw Weather Forecast Graph on a Canvas
  function drawWeatherChart(canvas, wp, totalLaps, currentLap = 0, compact = false) {
    if (!canvas || !wp) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(rect.width * dpr);
    canvas.height = Math.floor(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width, h = rect.height;
    const padL = compact ? 24 : 36;
    const padR = 10;
    const padT = compact ? 8 : 14;
    const padB = compact ? 16 : 22;
    const cw = w - padL - padR;
    const ch = h - padT - padB;

    ctx.clearRect(0, 0, w, h);

    // Threshold guides: Inter (0.25) and Heavy Wet (0.58)
    const yOf = (val) => padT + ch * (1 - Math.max(0, Math.min(1, val)));
    const xOf = (lap) => padL + ((lap - 1) / Math.max(1, totalLaps - 1)) * cw;

    // Horizontal threshold lines
    const guides = [
      { v: 0.25, label: "INT", color: "rgba(48,209,88,0.45)" },
      { v: 0.58, label: "WET", color: "rgba(10,132,255,0.45)" },
    ];
    ctx.font = compact ? "700 8px sans-serif" : "700 9px sans-serif";
    guides.forEach((g) => {
      const y = yOf(g.v);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = g.color;
      ctx.textAlign = "right";
      ctx.fillText(g.label, padL - 4, y + 3);
    });

    // Uncertainty shaded band around forecast
    ctx.beginPath();
    for (let lap = 1; lap <= totalLaps; lap++) {
      const hi = Math.min(0.95, wp.forecast[lap] + wp.errSpread * 0.45);
      const x = xOf(lap), y = yOf(hi);
      if (lap === 1) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let lap = totalLaps; lap >= 1; lap--) {
      const lo = Math.max(0, wp.forecast[lap] - wp.errSpread * 0.45);
      ctx.lineTo(xOf(lap), yOf(lo));
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(10, 132, 255, 0.14)";
    ctx.fill();

    // Forecast filled area
    ctx.beginPath();
    ctx.moveTo(xOf(1), yOf(0));
    for (let lap = 1; lap <= totalLaps; lap++) ctx.lineTo(xOf(lap), yOf(wp.forecast[lap]));
    ctx.lineTo(xOf(totalLaps), yOf(0));
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + ch);
    grad.addColorStop(0, "rgba(10, 132, 255, 0.55)");
    grad.addColorStop(1, "rgba(10, 132, 255, 0.05)");
    ctx.fillStyle = grad;
    ctx.fill();

    // Forecast line
    ctx.beginPath();
    for (let lap = 1; lap <= totalLaps; lap++) {
      const x = xOf(lap), y = yOf(wp.forecast[lap]);
      if (lap === 1) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Current lap marker (in live race mode)
    if (currentLap >= 1 && currentLap <= totalLaps) {
      const cx = xOf(currentLap);
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, padT + ch);
      ctx.stroke();
    }

    // X-axis lap ticks
    ctx.fillStyle = "#8a95ad";
    ctx.textAlign = "center";
    const step = totalLaps <= 12 ? 2 : 3;
    for (let lap = 1; lap <= totalLaps; lap += step) {
      ctx.fillText(`V${lap}`, xOf(lap), h - 4);
    }
    if ((totalLaps - 1) % step !== 0) {
      ctx.fillText(`V${totalLaps}`, xOf(totalLaps), h - 4);
    }
  }

  // Clean default plan: ONLY starting tire (Soft in dry, best wet tire in wet) — player builds their own stops!
  function buildDefaultPlan(circuit, wp) {
    const startTire = wp.startsWet ? (wp.forecast[1] >= 0.58 ? "W" : "I") : "S";
    return { startTire, stops: [] };
  }

  // Draw Post-Race F1 Position Chart (P1..P22 over laps)
  function drawLapChart(canvas, lapSnapshots, playerTeamId) {
    if (!canvas || !lapSnapshots || lapSnapshots.length < 2) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width, h = rect.height;
    const padL = 34, padR = 54, padT = 16, padB = 26;
    const cw = w - padL - padR;
    const ch = h - padT - padB;
    ctx.clearRect(0, 0, w, h);

    const nSnaps = lapSnapshots.length;
    const maxPos = Math.max(22, ...lapSnapshots.map((s) => (s.standings ? s.standings.length : 22)));
    const xOf = (i) => padL + (i / Math.max(1, nSnaps - 1)) * cw;
    const yOf = (pos) => padT + ((pos - 1) / Math.max(1, maxPos - 1)) * ch;

    // Horizontal grid lines
    ctx.font = "700 10px sans-serif";
    ctx.textAlign = "right";
    for (const p of [1, 5, 10, 15, maxPos]) {
      const y = yOf(p);
      ctx.strokeStyle = p === 10 ? "rgba(0,229,160,0.22)" : "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillStyle = p === 1 ? "#ffd700" : "#8a95ad";
      ctx.fillText(`P${p}`, padL - 6, y + 3);
    }

    // X-axis labels
    ctx.textAlign = "center";
    ctx.fillStyle = "#8a95ad";
    lapSnapshots.forEach((snap, i) => {
      if (i === 0 || i === nSnaps - 1 || i % Math.max(1, Math.floor(nSnaps / 8)) === 0) {
        const lbl = i === nSnaps - 1 ? "FIN" : `V${snap.lap}`;
        ctx.fillText(lbl, xOf(i), h - 8);
      }
    });

    // Collect driver series
    const teamColorMap = {};
    TEAMS.forEach((t) => { teamColorMap[t.name] = t.color; });
    const series = {};
    lapSnapshots.forEach((snap, sIdx) => {
      snap.standings.forEach((row) => {
        if (!series[row.code]) {
          series[row.code] = {
            code: row.code,
            color: teamColorMap[row.team] || "#999",
            isPlayer: row.isPlayer,
            pts: [],
          };
        }
        series[row.code].pts.push({ i: sIdx, pos: row.pos, dnf: !!row.dnf });
      });
    });

    const finalTop3 = new Set(lapSnapshots[nSnaps - 1].standings.slice(0, 3).map((r) => r.code));
    const list = Object.values(series).sort((a, b) => (a.isPlayer ? 1 : 0) - (b.isPlayer ? 1 : 0));

    list.forEach((drv) => {
      const highlight = drv.isPlayer || finalTop3.has(drv.code);
      ctx.beginPath();
      drv.pts.forEach((p, idx) => {
        const x = xOf(p.i), y = yOf(p.pos);
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = drv.color;
      ctx.globalAlpha = drv.isPlayer ? 1 : highlight ? 0.85 : 0.25;
      ctx.lineWidth = drv.isPlayer ? 3.2 : highlight ? 2.0 : 1.1;
      ctx.stroke();

      // End label for highlighted drivers
      if (highlight) {
        const last = drv.pts[drv.pts.length - 1];
        ctx.globalAlpha = 1;
        ctx.font = drv.isPlayer ? "800 10px sans-serif" : "700 9.5px sans-serif";
        ctx.fillStyle = drv.isPlayer ? "#ffffff" : drv.color;
        ctx.textAlign = "left";
        ctx.fillText(`${drv.code} (P${last.pos})`, xOf(last.i) + 5, yOf(last.pos) + 3);
      }
    });
    ctx.globalAlpha = 1;
  }

  return { buildWeatherCurve, drawWeatherChart, buildDefaultPlan, drawLapChart };
})();
