// Formula Manager 26 — 2026 F1 11-Team (22-Car) Grid + 24 Official Circuits (25% distance)

const POINTS_SYSTEM = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

// Tire compounds scaled for 25% race distances (~11-19 laps)
const TIRES = {
  S: { name: "Blando",     short: "S", color: "#ff3b30", grip: 1.015, wearBase: 20.5, wetGrip: 0.62, optTemp: 23 },
  M: { name: "Medio",      short: "M", color: "#ffd60a", grip: 1.004, wearBase: 11.8, wetGrip: 0.65, optTemp: 26 },
  H: { name: "Duro",       short: "H", color: "#f2f4f8", grip: 0.994, wearBase: 7.4,  wetGrip: 0.67, optTemp: 29 },
  I: { name: "Intermedio", short: "I", color: "#30d158", grip: 0.945, wearBase: 11.5, wetGrip: 0.99 },
  W: { name: "Lluvia",     short: "W", color: "#0a84ff", grip: 0.895, wearBase: 9.8,  wetGrip: 1.03 },
};

// 24 Official 2026 F1 Calendar Circuits (25% real GP laps + realistic country weather & SC rates)
const CIRCUITS = [
  {
    id: "melbourne",
    gpName: "GP DE AUSTRALIA",
    name: "Albert Park Circuit",
    country: "Australia",
    flag: "🇦🇺",
    lengthKm: "5.278 km",
    totalLaps: 15,        // 25% of 58
    baseLapSec: 80.5,
    pitNetLossEst: 21.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.92,
    overtakeEase: 1.02,
    scChance: 0.62,
    rainChance: 0.24,
    tempDry: 24,
    tempWet: 17,
    points: [
      [0.34, 0.80], [0.22, 0.72], [0.16, 0.58], [0.22, 0.44], [0.18, 0.30],
      [0.28, 0.20], [0.46, 0.18], [0.64, 0.20], [0.78, 0.26], [0.86, 0.38],
      [0.84, 0.52], [0.72, 0.58], [0.66, 0.66], [0.76, 0.76], [0.64, 0.84], [0.48, 0.83],
    ],
    pitPoints: [[0.46, 0.79], [0.36, 0.76], [0.27, 0.69]],
    drsZones: [[0.92, 1.00], [0.28, 0.44], [0.50, 0.62]],
    slowZones: [
      { t: 0.12, width: 0.042, mult: 0.50 }, // Jones / Brabham
      { t: 0.27, width: 0.038, mult: 0.62 }, // Whiteford
      { t: 0.60, width: 0.042, mult: 0.74 }, // High-speed Chicane
      { t: 0.76, width: 0.045, mult: 0.54 }, // Ascari / Stewart
      { t: 0.89, width: 0.045, mult: 0.48 }, // Prost / Final
    ],
    labels: [
      { name: "T1 Jones", x: 0.16, y: 0.66 }, { name: "Lakeside", x: 0.46, y: 0.13 },
      { name: "Chicane", x: 0.86, y: 0.36 }, { name: "Ascari", x: 0.72, y: 0.72 },
      { name: "Recta Principal", x: 0.42, y: 0.89 },
    ],
  },
  {
    id: "shanghai",
    gpName: "GP DE CHINA",
    name: "Shanghai International Circuit",
    country: "China",
    flag: "🇨🇳",
    lengthKm: "5.451 km",
    totalLaps: 14,        // 25% of 56
    baseLapSec: 94.0,
    pitNetLossEst: 22.5,
    pitEntryFrac: 0.91,
    pitExitFrac: 0.10,
    wearFactor: 1.05,
    overtakeEase: 1.12,
    scChance: 0.45,
    rainChance: 0.30,
    tempDry: 21,
    tempWet: 15,
    points: [
      [0.36, 0.82], [0.22, 0.78], [0.16, 0.68], [0.26, 0.64], [0.20, 0.52],
      [0.18, 0.36], [0.30, 0.24], [0.44, 0.30], [0.54, 0.22], [0.72, 0.18],
      [0.86, 0.28], [0.80, 0.42], [0.64, 0.46], [0.56, 0.58], [0.72, 0.66],
      [0.84, 0.76], [0.70, 0.84], [0.52, 0.83],
    ],
    pitPoints: [[0.50, 0.78], [0.40, 0.77], [0.28, 0.75]],
    drsZones: [[0.92, 1.00], [0.66, 0.80]],
    slowZones: [
      { t: 0.12, width: 0.055, mult: 0.44 }, // Snail T1-T4
      { t: 0.32, width: 0.042, mult: 0.52 }, // Hairpin T6
      { t: 0.56, width: 0.045, mult: 0.56 }, // T9-T10
      { t: 0.82, width: 0.048, mult: 0.42 }, // T14 Hairpin
    ],
    labels: [
      { name: "Caracol T1-T4", x: 0.15, y: 0.74 }, { name: "Curva 6", x: 0.26, y: 0.20 },
      { name: "Sector Medio", x: 0.72, y: 0.13 }, { name: "Recta Larga (DRS)", x: 0.76, y: 0.62 },
      { name: "Horquilla T14", x: 0.85, y: 0.81 },
    ],
  },
  {
    id: "suzuka",
    gpName: "GP DE JAPÓN",
    name: "Suzuka Circuit",
    country: "Japón",
    flag: "🇯🇵",
    lengthKm: "5.807 km",
    totalLaps: 13,        // 25% of 53
    baseLapSec: 91.0,
    pitNetLossEst: 22.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 1.09,
    overtakeEase: 0.90,
    scChance: 0.48,
    rainChance: 0.36,
    tempDry: 20,
    tempWet: 14,
    points: [
      [0.34, 0.76], [0.20, 0.70], [0.16, 0.56], [0.24, 0.48], [0.18, 0.38],
      [0.28, 0.28], [0.38, 0.34], [0.46, 0.22], [0.58, 0.20], [0.64, 0.32],
      [0.58, 0.48], [0.68, 0.58], [0.84, 0.52], [0.88, 0.36], [0.78, 0.24],
      [0.68, 0.36], [0.56, 0.44], [0.46, 0.62], [0.54, 0.74], [0.46, 0.80],
    ],
    pitPoints: [[0.46, 0.75], [0.38, 0.72], [0.28, 0.68]],
    drsZones: [[0.92, 1.00]],
    slowZones: [
      { t: 0.14, width: 0.045, mult: 0.60 }, // Esses
      { t: 0.34, width: 0.042, mult: 0.55 }, // Degner
      { t: 0.48, width: 0.048, mult: 0.40 }, // Hairpin
      { t: 0.64, width: 0.050, mult: 0.58 }, // Spoon
      { t: 0.88, width: 0.042, mult: 0.42 }, // Casio Triangle
    ],
    labels: [
      { name: "Las Eses", x: 0.14, y: 0.44 }, { name: "Degner", x: 0.44, y: 0.17 },
      { name: "Horquilla", x: 0.66, y: 0.63 }, { name: "Spoon", x: 0.86, y: 0.26 },
      { name: "130R", x: 0.56, y: 0.50 }, { name: "Casio", x: 0.56, y: 0.79 },
    ],
  },
  {
    id: "bahrain",
    gpName: "GP DE BARÉIN",
    name: "Bahrain International Circuit",
    country: "Baréin",
    flag: "🇧🇭",
    lengthKm: "5.412 km",
    totalLaps: 14,        // 25% of 57
    baseLapSec: 92.5,
    pitNetLossEst: 23.0,
    pitEntryFrac: 0.91,
    pitExitFrac: 0.10,
    wearFactor: 1.12,
    overtakeEase: 1.16,
    scChance: 0.38,
    rainChance: 0.04,
    tempDry: 29,
    tempWet: 22,
    points: [
      [0.36, 0.80], [0.18, 0.80], [0.14, 0.70], [0.22, 0.58], [0.36, 0.54],
      [0.24, 0.44], [0.20, 0.28], [0.34, 0.20], [0.56, 0.20], [0.76, 0.24],
      [0.86, 0.34], [0.74, 0.46], [0.64, 0.56], [0.78, 0.64], [0.82, 0.78], [0.62, 0.82],
    ],
    pitPoints: [[0.54, 0.77], [0.42, 0.76], [0.26, 0.75]],
    drsZones: [[0.92, 1.00], [0.18, 0.30], [0.52, 0.65]],
    slowZones: [
      { t: 0.12, width: 0.048, mult: 0.42 }, // T1 Hairpin
      { t: 0.30, width: 0.045, mult: 0.52 }, // T4
      { t: 0.52, width: 0.048, mult: 0.44 }, // T9-T10
      { t: 0.74, width: 0.045, mult: 0.56 }, // T13
      { t: 0.88, width: 0.042, mult: 0.50 }, // T14-15
    ],
    labels: [
      { name: "T1", x: 0.12, y: 0.76 }, { name: "T4", x: 0.36, y: 0.50 },
      { name: "T10", x: 0.22, y: 0.22 }, { name: "Recta Opuesta (DRS)", x: 0.62, y: 0.15 },
      { name: "T13", x: 0.84, y: 0.52 },
    ],
  },
  {
    id: "jeddah",
    gpName: "GP DE ARABIA SAUDÍ",
    name: "Jeddah Corniche Circuit",
    country: "Arabia Saudí",
    flag: "🇸🇦",
    lengthKm: "6.174 km",
    totalLaps: 13,        // 25% of 50
    baseLapSec: 89.5,
    pitNetLossEst: 21.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.82,
    overtakeEase: 1.08,
    scChance: 0.80,
    rainChance: 0.03,
    tempDry: 30,
    tempWet: 24,
    points: [
      [0.32, 0.80], [0.18, 0.72], [0.14, 0.58], [0.22, 0.48], [0.30, 0.40],
      [0.24, 0.28], [0.34, 0.18], [0.50, 0.22], [0.64, 0.18], [0.78, 0.22],
      [0.86, 0.34], [0.76, 0.44], [0.84, 0.56], [0.74, 0.68], [0.60, 0.74], [0.46, 0.80],
    ],
    pitPoints: [[0.46, 0.75], [0.36, 0.74], [0.26, 0.70]],
    drsZones: [[0.92, 1.00], [0.44, 0.58], [0.72, 0.85]],
    slowZones: [
      { t: 0.10, width: 0.042, mult: 0.48 }, // T1-T2 Chicane
      { t: 0.32, width: 0.040, mult: 0.64 }, // T13 Banked
      { t: 0.58, width: 0.042, mult: 0.68 }, // T22
      { t: 0.88, width: 0.045, mult: 0.46 }, // T27 Hairpin
    ],
    labels: [
      { name: "Chicane T1", x: 0.12, y: 0.68 }, { name: "Eses Rápidas", x: 0.22, y: 0.30 },
      { name: "Curva 13", x: 0.64, y: 0.13 }, { name: "Corniche (DRS)", x: 0.84, y: 0.46 },
      { name: "T27", x: 0.64, y: 0.80 },
    ],
  },
  {
    id: "miami",
    gpName: "GP DE MIAMI",
    name: "Miami International Autodrome",
    country: "EE.UU.",
    flag: "🇺🇸",
    lengthKm: "5.412 km",
    totalLaps: 14,        // 25% of 57
    baseLapSec: 89.0,
    pitNetLossEst: 21.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.90,
    overtakeEase: 1.12,
    scChance: 0.58,
    rainChance: 0.34,
    tempDry: 30,
    tempWet: 24,
    points: [
      [0.34, 0.78], [0.18, 0.74], [0.14, 0.60], [0.24, 0.44], [0.36, 0.30],
      [0.48, 0.20], [0.64, 0.22], [0.76, 0.28], [0.86, 0.38], [0.82, 0.54],
      [0.68, 0.58], [0.66, 0.68], [0.78, 0.78], [0.62, 0.84], [0.48, 0.82],
    ],
    pitPoints: [[0.48, 0.77], [0.38, 0.74], [0.28, 0.71]],
    drsZones: [[0.92, 1.00], [0.24, 0.40], [0.62, 0.78]],
    slowZones: [
      { t: 0.11, width: 0.042, mult: 0.48 }, // T1
      { t: 0.32, width: 0.040, mult: 0.62 }, // Marina
      { t: 0.58, width: 0.048, mult: 0.44 }, // Chicane T14-T15
      { t: 0.80, width: 0.045, mult: 0.42 }, // T17 Hairpin
    ],
    labels: [
      { name: "Marina", x: 0.34, y: 0.24 }, { name: "Hard Rock", x: 0.74, y: 0.21 },
      { name: "Chicane T14", x: 0.68, y: 0.63 }, { name: "Recta Larga (DRS)", x: 0.76, y: 0.82 },
      { name: "T1", x: 0.14, y: 0.69 },
    ],
  },
  {
    id: "montreal",
    gpName: "GP DE CANADÁ",
    name: "Circuit Gilles-Villeneuve",
    country: "Canadá",
    flag: "🇨🇦",
    lengthKm: "4.361 km",
    totalLaps: 18,        // 25% of 70
    baseLapSec: 74.0,
    pitNetLossEst: 19.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.84,
    overtakeEase: 1.15,
    scChance: 0.72,
    rainChance: 0.38,
    tempDry: 22,
    tempWet: 15,
    points: [
      [0.34, 0.78], [0.20, 0.72], [0.14, 0.58], [0.24, 0.48], [0.36, 0.36],
      [0.50, 0.24], [0.68, 0.18], [0.84, 0.24], [0.88, 0.36], [0.76, 0.44],
      [0.64, 0.56], [0.56, 0.68], [0.46, 0.78],
    ],
    pitPoints: [[0.46, 0.73], [0.36, 0.72], [0.26, 0.68]],
    drsZones: [[0.92, 1.00], [0.66, 0.82]],
    slowZones: [
      { t: 0.10, width: 0.044, mult: 0.46 }, // Senna T1-T2
      { t: 0.36, width: 0.040, mult: 0.54 }, // T6-T7
      { t: 0.56, width: 0.050, mult: 0.40 }, // L'Épingle Hairpin
      { t: 0.88, width: 0.045, mult: 0.46 }, // Wall of Champions
    ],
    labels: [
      { name: "T1-T2 Senna", x: 0.14, y: 0.67 }, { name: "Casino Straight", x: 0.68, y: 0.13 },
      { name: "Horquilla", x: 0.88, y: 0.30 }, { name: "Muro Campeones", x: 0.50, y: 0.84 },
    ],
  },
  {
    id: "monaco",
    gpName: "GP DE MÓNACO",
    name: "Circuit de Monaco",
    country: "Mónaco",
    flag: "🇲🇨",
    lengthKm: "3.337 km",
    totalLaps: 19,        // 25% of 78
    baseLapSec: 75.5,
    pitNetLossEst: 19.5,
    pitEntryFrac: 0.93,
    pitExitFrac: 0.11,
    wearFactor: 0.62,
    overtakeEase: 0.62,
    scChance: 0.70,
    rainChance: 0.22,
    tempDry: 24,
    tempWet: 18,
    points: [
      [0.34, 0.78], [0.22, 0.66], [0.16, 0.52], [0.24, 0.38], [0.38, 0.24],
      [0.54, 0.18], [0.68, 0.20], [0.74, 0.30], [0.65, 0.34], [0.76, 0.42],
      [0.86, 0.48], [0.85, 0.60], [0.70, 0.62], [0.58, 0.58], [0.53, 0.67],
      [0.46, 0.66], [0.43, 0.76], [0.48, 0.84], [0.40, 0.86],
    ],
    pitPoints: [[0.42, 0.80], [0.36, 0.74], [0.29, 0.66], [0.23, 0.58], [0.20, 0.51]],
    drsZones: [[0.94, 1.00], [0.00, 0.08]],
    slowZones: [
      { t: 0.11, width: 0.045, mult: 0.46 },
      { t: 0.36, width: 0.050, mult: 0.48 },
      { t: 0.47, width: 0.050, mult: 0.36 },
      { t: 0.66, width: 0.045, mult: 0.45 },
      { t: 0.80, width: 0.045, mult: 0.54 },
      { t: 0.91, width: 0.045, mult: 0.40 },
    ],
    labels: [
      { name: "Sainte Dévote", x: 0.12, y: 0.50 }, { name: "Casino", x: 0.54, y: 0.13 },
      { name: "Horquilla", x: 0.79, y: 0.30 }, { name: "Túnel", x: 0.89, y: 0.56 },
      { name: "Chicane", x: 0.62, y: 0.53 }, { name: "Piscina", x: 0.48, y: 0.71 },
      { name: "Rascasse", x: 0.46, y: 0.90 },
    ],
  },
  {
    id: "barcelona",
    gpName: "GP DE BARCELONA",
    name: "Circuit de Barcelona-Catalunya",
    country: "España",
    flag: "🇪🇸",
    lengthKm: "4.657 km",
    totalLaps: 17,        // 25% of 66
    baseLapSec: 76.5,
    pitNetLossEst: 22.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 1.14,
    overtakeEase: 0.98,
    scChance: 0.28,
    rainChance: 0.14,
    tempDry: 27,
    tempWet: 19,
    points: [
      [0.36, 0.80], [0.20, 0.76], [0.14, 0.64], [0.20, 0.44], [0.34, 0.30],
      [0.44, 0.36], [0.48, 0.24], [0.64, 0.20], [0.80, 0.26], [0.86, 0.40],
      [0.72, 0.50], [0.64, 0.60], [0.76, 0.72], [0.68, 0.82], [0.52, 0.82],
    ],
    pitPoints: [[0.52, 0.77], [0.40, 0.76], [0.28, 0.73]],
    drsZones: [[0.92, 1.00], [0.52, 0.65]],
    slowZones: [
      { t: 0.12, width: 0.044, mult: 0.50 }, // Elf T1-T2
      { t: 0.36, width: 0.042, mult: 0.52 }, // Repsol T5
      { t: 0.62, width: 0.048, mult: 0.44 }, // La Caixa T10
      { t: 0.80, width: 0.044, mult: 0.58 }, // T12-T14
    ],
    labels: [
      { name: "Elf T1", x: 0.12, y: 0.70 }, { name: "Curvón T3", x: 0.26, y: 0.30 },
      { name: "Campsa T9", x: 0.84, y: 0.24 }, { name: "La Caixa", x: 0.62, y: 0.54 },
      { name: "Recta Principal (DRS)", x: 0.44, y: 0.87 },
    ],
  },
  {
    id: "austria",
    gpName: "GP DE AUSTRIA",
    name: "Red Bull Ring",
    country: "Austria",
    flag: "🇦🇹",
    lengthKm: "4.318 km",
    totalLaps: 18,        // 25% of 71
    baseLapSec: 66.5,
    pitNetLossEst: 20.5,
    pitEntryFrac: 0.91,
    pitExitFrac: 0.10,
    wearFactor: 0.94,
    overtakeEase: 1.18,
    scChance: 0.46,
    rainChance: 0.36,
    tempDry: 24,
    tempWet: 15,
    points: [
      [0.34, 0.80], [0.18, 0.76], [0.16, 0.58], [0.22, 0.32], [0.36, 0.20],
      [0.54, 0.26], [0.66, 0.36], [0.80, 0.28], [0.86, 0.44], [0.76, 0.64],
      [0.62, 0.76], [0.48, 0.81],
    ],
    pitPoints: [[0.48, 0.76], [0.36, 0.75], [0.26, 0.72]],
    drsZones: [[0.92, 1.00], [0.12, 0.27], [0.32, 0.46]],
    slowZones: [
      { t: 0.12, width: 0.045, mult: 0.48 }, // T1 Castrol
      { t: 0.32, width: 0.048, mult: 0.42 }, // T3 Remus Hairpin
      { t: 0.52, width: 0.045, mult: 0.50 }, // T4 Schlossgold
      { t: 0.84, width: 0.042, mult: 0.62 }, // Rindt
    ],
    labels: [
      { name: "T1", x: 0.14, y: 0.72 }, { name: "T3 Remus", x: 0.36, y: 0.14 },
      { name: "T4", x: 0.66, y: 0.31 }, { name: "Rindt", x: 0.84, y: 0.56 },
    ],
  },
  {
    id: "silverstone",
    gpName: "GP DE GRAN BRETAÑA",
    name: "Silverstone Circuit",
    country: "Reino Unido",
    flag: "🇬🇧",
    lengthKm: "5.891 km",
    totalLaps: 13,        // 25% of 52
    baseLapSec: 89.5,
    pitNetLossEst: 20.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.10,
    wearFactor: 1.02,
    overtakeEase: 1.08,
    scChance: 0.45,
    rainChance: 0.42,
    tempDry: 20,
    tempWet: 14,
    points: [
      [0.36, 0.82], [0.54, 0.78], [0.60, 0.68], [0.50, 0.60], [0.36, 0.58],
      [0.22, 0.52], [0.16, 0.38], [0.28, 0.24], [0.46, 0.20], [0.60, 0.24],
      [0.64, 0.34], [0.74, 0.38], [0.84, 0.48], [0.86, 0.62], [0.76, 0.74],
      [0.64, 0.82], [0.48, 0.86],
    ],
    pitPoints: [[0.52, 0.81], [0.44, 0.80], [0.36, 0.78], [0.44, 0.75], [0.52, 0.74]],
    drsZones: [[0.28, 0.40], [0.68, 0.80]],
    slowZones: [
      { t: 0.14, width: 0.045, mult: 0.56 },
      { t: 0.39, width: 0.045, mult: 0.55 },
      { t: 0.53, width: 0.040, mult: 0.78 },
      { t: 0.63, width: 0.055, mult: 0.70 },
      { t: 0.82, width: 0.045, mult: 0.62 },
      { t: 0.93, width: 0.045, mult: 0.50 },
    ],
    labels: [
      { name: "Abbey", x: 0.62, y: 0.72 }, { name: "Wellington (DRS)", x: 0.26, y: 0.59 },
      { name: "Brooklands", x: 0.14, y: 0.32 }, { name: "Copse", x: 0.52, y: 0.15 },
      { name: "Maggotts-Becketts", x: 0.78, y: 0.32 }, { name: "Hangar (DRS)", x: 0.90, y: 0.56 },
      { name: "Stowe", x: 0.80, y: 0.78 }, { name: "Club", x: 0.46, y: 0.91 },
    ],
  },
  {
    id: "spa",
    gpName: "GP DE BÉLGICA",
    name: "Spa-Francorchamps",
    country: "Bélgica",
    flag: "🇧🇪",
    lengthKm: "7.004 km",
    totalLaps: 11,        // 25% of 44
    baseLapSec: 106.5,
    pitNetLossEst: 21.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.12,
    wearFactor: 1.08,
    overtakeEase: 1.05,
    scChance: 0.50,
    rainChance: 0.48,
    tempDry: 21,
    tempWet: 15,
    points: [
      [0.24, 0.72], [0.14, 0.62], [0.10, 0.52], [0.18, 0.49], [0.29, 0.43],
      [0.32, 0.34], [0.44, 0.22], [0.60, 0.14], [0.69, 0.16], [0.74, 0.24],
      [0.67, 0.34], [0.74, 0.42], [0.85, 0.40], [0.90, 0.51], [0.80, 0.57],
      [0.86, 0.69], [0.78, 0.80], [0.62, 0.83], [0.47, 0.85], [0.34, 0.86], [0.32, 0.79],
    ],
    pitPoints: [[0.36, 0.82], [0.28, 0.72], [0.21, 0.63], [0.16, 0.56], [0.22, 0.51]],
    drsZones: [[0.24, 0.39], [0.95, 1.00]],
    slowZones: [
      { t: 0.10, width: 0.045, mult: 0.48 },
      { t: 0.21, width: 0.035, mult: 0.82 },
      { t: 0.41, width: 0.045, mult: 0.62 },
      { t: 0.51, width: 0.040, mult: 0.58 },
      { t: 0.63, width: 0.050, mult: 0.74 },
      { t: 0.77, width: 0.045, mult: 0.68 },
      { t: 0.94, width: 0.045, mult: 0.46 },
    ],
    labels: [
      { name: "La Source", x: 0.09, y: 0.47 }, { name: "Eau Rouge", x: 0.28, y: 0.36 },
      { name: "Kemmel (DRS)", x: 0.50, y: 0.13 }, { name: "Les Combes", x: 0.73, y: 0.13 },
      { name: "Pouhon", x: 0.90, y: 0.46 }, { name: "Stavelot", x: 0.84, y: 0.79 },
      { name: "Blanchimont", x: 0.50, y: 0.91 }, { name: "Bus Stop", x: 0.34, y: 0.91 },
    ],
  },
  {
    id: "hungary",
    gpName: "GP DE HUNGRÍA",
    name: "Hungaroring",
    country: "Hungría",
    flag: "🇭🇺",
    lengthKm: "4.381 km",
    totalLaps: 18,        // 25% of 70
    baseLapSec: 78.0,
    pitNetLossEst: 21.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.96,
    overtakeEase: 0.76,
    scChance: 0.34,
    rainChance: 0.22,
    tempDry: 29,
    tempWet: 19,
    points: [
      [0.36, 0.82], [0.18, 0.76], [0.16, 0.60], [0.28, 0.54], [0.22, 0.38],
      [0.34, 0.24], [0.50, 0.20], [0.60, 0.32], [0.54, 0.44], [0.68, 0.42],
      [0.80, 0.30], [0.86, 0.46], [0.76, 0.62], [0.64, 0.70], [0.68, 0.82], [0.52, 0.83],
    ],
    pitPoints: [[0.52, 0.78], [0.40, 0.77], [0.28, 0.73]],
    drsZones: [[0.92, 1.00], [0.02, 0.14]],
    slowZones: [
      { t: 0.11, width: 0.045, mult: 0.44 }, // T1
      { t: 0.24, width: 0.044, mult: 0.48 }, // T2
      { t: 0.48, width: 0.046, mult: 0.46 }, // Chicane T6-T7
      { t: 0.78, width: 0.048, mult: 0.48 }, // T12-T14
    ],
    labels: [
      { name: "T1", x: 0.14, y: 0.72 }, { name: "Chicane", x: 0.54, y: 0.38 },
      { name: "T11", x: 0.85, y: 0.28 }, { name: "Sector Final", x: 0.66, y: 0.86 },
    ],
  },
  {
    id: "zandvoort",
    gpName: "GP DE PAÍSES BAJOS",
    name: "Circuit Zandvoort",
    country: "Países Bajos",
    flag: "🇳🇱",
    lengthKm: "4.259 km",
    totalLaps: 18,        // 25% of 72
    baseLapSec: 73.5,
    pitNetLossEst: 20.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.10,
    wearFactor: 1.04,
    overtakeEase: 0.80,
    scChance: 0.48,
    rainChance: 0.38,
    tempDry: 20,
    tempWet: 15,
    points: [
      [0.34, 0.80], [0.18, 0.74], [0.16, 0.58], [0.28, 0.52], [0.26, 0.36],
      [0.38, 0.22], [0.56, 0.20], [0.68, 0.30], [0.62, 0.42], [0.76, 0.44],
      [0.86, 0.56], [0.76, 0.70], [0.62, 0.78], [0.48, 0.82],
    ],
    pitPoints: [[0.48, 0.77], [0.36, 0.76], [0.26, 0.71]],
    drsZones: [[0.88, 1.00], [0.54, 0.66]],
    slowZones: [
      { t: 0.11, width: 0.046, mult: 0.44 }, // Tarzan
      { t: 0.24, width: 0.042, mult: 0.48 }, // Hugenholtz (banked)
      { t: 0.56, width: 0.046, mult: 0.46 }, // Hans Ernst
      { t: 0.86, width: 0.044, mult: 0.72 }, // Luyendyk (banked)
    ],
    labels: [
      { name: "Tarzan", x: 0.14, y: 0.68 }, { name: "Hugenholtz", x: 0.26, y: 0.58 },
      { name: "Scheivlak", x: 0.54, y: 0.15 }, { name: "Luyendyk", x: 0.66, y: 0.83 },
    ],
  },
  {
    id: "monza",
    gpName: "GP DE ITALIA",
    name: "Autodromo di Monza",
    country: "Italia",
    flag: "🇮🇹",
    lengthKm: "5.793 km",
    totalLaps: 13,        // 25% of 53
    baseLapSec: 82.0,
    pitNetLossEst: 23.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.10,
    wearFactor: 0.82,
    overtakeEase: 1.18,
    scChance: 0.31,
    rainChance: 0.18,
    tempDry: 28,
    tempWet: 19,
    points: [
      [0.44, 0.80], [0.68, 0.80], [0.85, 0.79], [0.87, 0.72], [0.83, 0.66],
      [0.86, 0.52], [0.82, 0.34], [0.73, 0.24], [0.65, 0.27], [0.58, 0.22],
      [0.44, 0.21], [0.27, 0.25], [0.22, 0.34], [0.26, 0.42], [0.18, 0.49],
      [0.14, 0.61], [0.16, 0.74], [0.24, 0.80],
    ],
    pitPoints: [[0.24, 0.75], [0.40, 0.75], [0.58, 0.75], [0.74, 0.75], [0.82, 0.76]],
    drsZones: [[0.00, 0.16], [0.64, 0.80]],
    slowZones: [
      { t: 0.18, width: 0.045, mult: 0.42 },
      { t: 0.44, width: 0.045, mult: 0.50 },
      { t: 0.58, width: 0.045, mult: 0.66 },
      { t: 0.74, width: 0.045, mult: 0.58 },
      { t: 0.89, width: 0.055, mult: 0.64 },
    ],
    labels: [
      { name: "Recta Principal (DRS)", x: 0.56, y: 0.87 }, { name: "Rettifilo", x: 0.89, y: 0.75 },
      { name: "Curva Grande", x: 0.89, y: 0.46 }, { name: "Variante Roggia", x: 0.72, y: 0.19 },
      { name: "Lesmo", x: 0.42, y: 0.16 }, { name: "Ascari", x: 0.16, y: 0.42 },
      { name: "Parabolica", x: 0.13, y: 0.78 },
    ],
  },
  {
    id: "madrid",
    gpName: "GP DE ESPAÑA",
    name: "Madring (IFEMA Madrid)",
    country: "España",
    flag: "🇪🇸",
    lengthKm: "5.414 km",
    totalLaps: 14,        // 25% of 57
    baseLapSec: 88.0,
    pitNetLossEst: 21.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.88,
    overtakeEase: 1.00,
    scChance: 0.56,
    rainChance: 0.14,
    tempDry: 28,
    tempWet: 19,
    points: [
      [0.34, 0.80], [0.20, 0.76], [0.16, 0.62], [0.26, 0.52], [0.22, 0.38],
      [0.32, 0.24], [0.50, 0.20], [0.68, 0.22], [0.84, 0.30], [0.86, 0.48],
      [0.74, 0.54], [0.76, 0.68], [0.64, 0.78], [0.50, 0.82],
    ],
    pitPoints: [[0.50, 0.77], [0.38, 0.76], [0.26, 0.72]],
    drsZones: [[0.92, 1.00], [0.32, 0.45]],
    slowZones: [
      { t: 0.12, width: 0.044, mult: 0.48 }, // Hortaleza T1
      { t: 0.30, width: 0.044, mult: 0.50 }, // Valdebebas
      { t: 0.58, width: 0.048, mult: 0.64 }, // La Monumental (banked)
      { t: 0.78, width: 0.044, mult: 0.46 }, // IFEMA Chicane
    ],
    labels: [
      { name: "IFEMA", x: 0.34, y: 0.86 }, { name: "Hortaleza", x: 0.14, y: 0.68 },
      { name: "Valdebebas", x: 0.44, y: 0.15 }, { name: "La Monumental", x: 0.86, y: 0.42 },
    ],
  },
  {
    id: "baku",
    gpName: "GP DE AZERBAIYÁN",
    name: "Baku City Circuit",
    country: "Azerbaiyán",
    flag: "🇦🇿",
    lengthKm: "6.003 km",
    totalLaps: 13,        // 25% of 51
    baseLapSec: 103.0,
    pitNetLossEst: 20.5,
    pitEntryFrac: 0.93,
    pitExitFrac: 0.08,
    wearFactor: 0.78,
    overtakeEase: 1.20,
    scChance: 0.80,
    rainChance: 0.10,
    tempDry: 24,
    tempWet: 18,
    points: [
      [0.34, 0.82], [0.18, 0.82], [0.18, 0.60], [0.34, 0.60], [0.34, 0.38],
      [0.18, 0.38], [0.22, 0.22], [0.38, 0.20], [0.54, 0.24], [0.68, 0.32],
      [0.84, 0.42], [0.84, 0.62], [0.84, 0.80], [0.60, 0.82],
    ],
    pitPoints: [[0.48, 0.77], [0.36, 0.77], [0.24, 0.77]],
    drsZones: [[0.90, 1.00], [0.10, 0.20]],
    slowZones: [
      { t: 0.12, width: 0.042, mult: 0.42 }, // T1
      { t: 0.24, width: 0.042, mult: 0.44 }, // T3
      { t: 0.46, width: 0.048, mult: 0.36 }, // Castle Section T8
      { t: 0.68, width: 0.044, mult: 0.46 }, // T15-T16
    ],
    labels: [
      { name: "T1", x: 0.14, y: 0.86 }, { name: "Sección Castillo", x: 0.28, y: 0.16 },
      { name: "T15", x: 0.86, y: 0.38 }, { name: "Recta Bakú (DRS)", x: 0.68, y: 0.87 },
    ],
  },
  {
    id: "singapore",
    gpName: "GP DE SINGAPUR",
    name: "Marina Bay Street Circuit",
    country: "Singapur",
    flag: "🇸🇬",
    lengthKm: "4.940 km",
    totalLaps: 16,        // 25% of 62
    baseLapSec: 94.5,
    pitNetLossEst: 26.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.86,
    overtakeEase: 0.74,
    scChance: 0.92,
    rainChance: 0.44,
    tempDry: 30,
    tempWet: 26,
    points: [
      [0.34, 0.82], [0.20, 0.78], [0.14, 0.64], [0.22, 0.50], [0.18, 0.34],
      [0.30, 0.22], [0.48, 0.20], [0.64, 0.26], [0.78, 0.24], [0.86, 0.36],
      [0.80, 0.52], [0.66, 0.54], [0.68, 0.68], [0.58, 0.78], [0.46, 0.82],
    ],
    pitPoints: [[0.46, 0.77], [0.36, 0.76], [0.26, 0.73]],
    drsZones: [[0.92, 1.00], [0.26, 0.39], [0.68, 0.82]],
    slowZones: [
      { t: 0.11, width: 0.044, mult: 0.42 }, // T1-T3
      { t: 0.28, width: 0.044, mult: 0.44 }, // T7
      { t: 0.50, width: 0.045, mult: 0.40 }, // T10-T13
      { t: 0.72, width: 0.046, mult: 0.44 }, // Anderson / T16
    ],
    labels: [
      { name: "T1", x: 0.12, y: 0.72 }, { name: "Raffles Blvd (DRS)", x: 0.48, y: 0.14 },
      { name: "Marina Bay", x: 0.84, y: 0.32 }, { name: "The Float", x: 0.66, y: 0.62 },
    ],
  },
  {
    id: "austin",
    gpName: "GP DE EEUU",
    name: "Circuit of the Americas",
    country: "EE.UU.",
    flag: "🇺🇸",
    lengthKm: "5.513 km",
    totalLaps: 14,        // 25% of 56
    baseLapSec: 96.5,
    pitNetLossEst: 21.5,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 1.06,
    overtakeEase: 1.08,
    scChance: 0.46,
    rainChance: 0.20,
    tempDry: 27,
    tempWet: 18,
    points: [
      [0.36, 0.80], [0.20, 0.76], [0.14, 0.62], [0.24, 0.56], [0.22, 0.44],
      [0.32, 0.36], [0.28, 0.24], [0.42, 0.20], [0.58, 0.22], [0.76, 0.28],
      [0.86, 0.40], [0.74, 0.50], [0.68, 0.62], [0.78, 0.74], [0.64, 0.82], [0.48, 0.82],
    ],
    pitPoints: [[0.48, 0.77], [0.38, 0.76], [0.28, 0.73]],
    drsZones: [[0.92, 1.00], [0.46, 0.62]],
    slowZones: [
      { t: 0.11, width: 0.044, mult: 0.40 }, // Steep uphill T1
      { t: 0.25, width: 0.052, mult: 0.58 }, // Esses T3-T6
      { t: 0.43, width: 0.046, mult: 0.40 }, // T11 Hairpin
      { t: 0.74, width: 0.048, mult: 0.48 }, // Stadium T12-T15
      { t: 0.88, width: 0.042, mult: 0.48 }, // T19-T20
    ],
    labels: [
      { name: "Subida T1", x: 0.12, y: 0.70 }, { name: "Las Eses", x: 0.24, y: 0.40 },
      { name: "Horquilla T11", x: 0.28, y: 0.18 }, { name: "Recta Opuesta (DRS)", x: 0.68, y: 0.20 },
      { name: "Estadio", x: 0.78, y: 0.66 },
    ],
  },
  {
    id: "mexico",
    gpName: "GP DE MÉXICO",
    name: "Autódromo Hermanos Rodríguez",
    country: "México",
    flag: "🇲🇽",
    lengthKm: "4.304 km",
    totalLaps: 18,        // 25% of 71
    baseLapSec: 79.0,
    pitNetLossEst: 22.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.85,
    overtakeEase: 1.06,
    scChance: 0.52,
    rainChance: 0.16,
    tempDry: 24,
    tempWet: 16,
    points: [
      [0.36, 0.80], [0.18, 0.78], [0.14, 0.64], [0.24, 0.54], [0.22, 0.36],
      [0.34, 0.22], [0.52, 0.20], [0.68, 0.26], [0.84, 0.36], [0.80, 0.52],
      [0.64, 0.58], [0.68, 0.70], [0.58, 0.78], [0.46, 0.80],
    ],
    pitPoints: [[0.46, 0.75], [0.36, 0.75], [0.26, 0.73]],
    drsZones: [[0.92, 1.00], [0.02, 0.13], [0.54, 0.64]],
    slowZones: [
      { t: 0.12, width: 0.044, mult: 0.42 }, // T1-T3
      { t: 0.28, width: 0.044, mult: 0.46 }, // T4-T6
      { t: 0.56, width: 0.048, mult: 0.58 }, // Esses T7-T11
      { t: 0.84, width: 0.050, mult: 0.42 }, // Foro Sol
    ],
    labels: [
      { name: "T1", x: 0.12, y: 0.72 }, { name: "Eses", x: 0.68, y: 0.20 },
      { name: "Foro Sol", x: 0.64, y: 0.84 }, { name: "Recta Principal (DRS)", x: 0.40, y: 0.87 },
    ],
  },
  {
    id: "interlagos",
    gpName: "GP DE BRASIL",
    name: "Interlagos (José Carlos Pace)",
    country: "Brasil",
    flag: "🇧🇷",
    lengthKm: "4.309 km",
    totalLaps: 18,        // 25% of 71
    baseLapSec: 73.0,
    pitNetLossEst: 20.5,
    pitEntryFrac: 0.91,
    pitExitFrac: 0.11,
    wearFactor: 0.80,
    overtakeEase: 1.14,
    scChance: 0.86,
    rainChance: 0.52,
    tempDry: 26,
    tempWet: 18,
    points: [
      [0.32, 0.78], [0.20, 0.64], [0.16, 0.44], [0.24, 0.30], [0.38, 0.22],
      [0.60, 0.18], [0.80, 0.24], [0.86, 0.38], [0.76, 0.50], [0.62, 0.46],
      [0.54, 0.56], [0.66, 0.64], [0.74, 0.74], [0.60, 0.82], [0.46, 0.84],
    ],
    pitPoints: [[0.50, 0.79], [0.38, 0.75], [0.28, 0.66], [0.22, 0.56], [0.21, 0.46]],
    drsZones: [[0.92, 1.00], [0.24, 0.42]],
    slowZones: [
      { t: 0.12, width: 0.050, mult: 0.50 },
      { t: 0.46, width: 0.045, mult: 0.54 },
      { t: 0.60, width: 0.045, mult: 0.58 },
      { t: 0.72, width: 0.050, mult: 0.48 },
      { t: 0.84, width: 0.045, mult: 0.52 },
    ],
    labels: [
      { name: "S de Senna", x: 0.14, y: 0.36 }, { name: "Reta Oposta (DRS)", x: 0.54, y: 0.14 },
      { name: "Descida do Lago", x: 0.88, y: 0.32 }, { name: "Ferradura", x: 0.74, y: 0.55 },
      { name: "Bico de Pato", x: 0.50, y: 0.56 }, { name: "Junção", x: 0.70, y: 0.82 },
      { name: "Subida dos Boxes", x: 0.24, y: 0.82 },
    ],
  },
  {
    id: "lasvegas",
    gpName: "GP DE LAS VEGAS",
    name: "Las Vegas Strip Circuit",
    country: "EE.UU.",
    flag: "🇺🇸",
    lengthKm: "6.201 km",
    totalLaps: 13,        // 25% of 50
    baseLapSec: 95.0,
    pitNetLossEst: 21.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.76,
    overtakeEase: 1.20,
    scChance: 0.66,
    rainChance: 0.06,
    tempDry: 14,
    tempWet: 10,
    points: [
      [0.34, 0.80], [0.18, 0.76], [0.16, 0.58], [0.30, 0.48], [0.24, 0.32],
      [0.38, 0.20], [0.64, 0.20], [0.84, 0.26], [0.86, 0.46], [0.76, 0.64],
      [0.64, 0.78], [0.48, 0.80],
    ],
    pitPoints: [[0.48, 0.75], [0.36, 0.75], [0.26, 0.71]],
    drsZones: [[0.92, 1.00], [0.54, 0.72]],
    slowZones: [
      { t: 0.12, width: 0.044, mult: 0.44 }, // T1
      { t: 0.34, width: 0.048, mult: 0.50 }, // Sphere T5-T9
      { t: 0.76, width: 0.046, mult: 0.42 }, // T14 Chicane
    ],
    labels: [
      { name: "The Sphere", x: 0.22, y: 0.30 }, { name: "The Strip (DRS)", x: 0.64, y: 0.14 },
      { name: "T14", x: 0.82, y: 0.60 }, { name: "Paddock", x: 0.40, y: 0.87 },
    ],
  },
  {
    id: "qatar",
    gpName: "GP DE QATAR",
    name: "Lusail International Circuit",
    country: "Qatar",
    flag: "🇶🇦",
    lengthKm: "5.419 km",
    totalLaps: 14,        // 25% of 57
    baseLapSec: 84.0,
    pitNetLossEst: 23.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 1.16,
    overtakeEase: 0.92,
    scChance: 0.44,
    rainChance: 0.03,
    tempDry: 27,
    tempWet: 22,
    points: [
      [0.34, 0.80], [0.18, 0.76], [0.14, 0.60], [0.26, 0.52], [0.22, 0.34],
      [0.36, 0.22], [0.52, 0.24], [0.64, 0.18], [0.80, 0.24], [0.86, 0.40],
      [0.74, 0.54], [0.78, 0.70], [0.64, 0.80], [0.48, 0.80],
    ],
    pitPoints: [[0.48, 0.75], [0.38, 0.75], [0.26, 0.72]],
    drsZones: [[0.88, 1.00]],
    slowZones: [
      { t: 0.12, width: 0.044, mult: 0.52 }, // T1
      { t: 0.30, width: 0.046, mult: 0.50 }, // T6 Hairpin
      { t: 0.64, width: 0.052, mult: 0.68 }, // T12-T14 Triple Right
      { t: 0.86, width: 0.044, mult: 0.52 }, // T16
    ],
    labels: [
      { name: "T1", x: 0.12, y: 0.68 }, { name: "T6", x: 0.22, y: 0.26 },
      { name: "Triple Derecha", x: 0.84, y: 0.34 }, { name: "Recta Principal (DRS)", x: 0.44, y: 0.87 },
    ],
  },
  {
    id: "abudhabi",
    gpName: "GP DE ABU DABI",
    name: "Yas Marina Circuit",
    country: "EAU",
    flag: "🇦🇪",
    lengthKm: "5.281 km",
    totalLaps: 15,        // 25% of 58
    baseLapSec: 86.0,
    pitNetLossEst: 22.0,
    pitEntryFrac: 0.92,
    pitExitFrac: 0.09,
    wearFactor: 0.90,
    overtakeEase: 1.08,
    scChance: 0.38,
    rainChance: 0.02,
    tempDry: 27,
    tempWet: 22,
    points: [
      [0.34, 0.80], [0.18, 0.76], [0.16, 0.58], [0.24, 0.38], [0.18, 0.24],
      [0.32, 0.18], [0.54, 0.20], [0.76, 0.22], [0.86, 0.34], [0.80, 0.48],
      [0.68, 0.54], [0.76, 0.68], [0.68, 0.80], [0.50, 0.80],
    ],
    pitPoints: [[0.48, 0.75], [0.38, 0.75], [0.26, 0.72]],
    drsZones: [[0.92, 1.00], [0.38, 0.54], [0.60, 0.72]],
    slowZones: [
      { t: 0.12, width: 0.042, mult: 0.50 }, // T1
      { t: 0.30, width: 0.048, mult: 0.40 }, // T5 Hairpin
      { t: 0.64, width: 0.048, mult: 0.48 }, // T9 Banked
      { t: 0.82, width: 0.046, mult: 0.46 }, // Hotel T12-T14
    ],
    labels: [
      { name: "T1", x: 0.12, y: 0.72 }, { name: "Horquilla T5", x: 0.18, y: 0.18 },
      { name: "Recta Trasera (DRS)", x: 0.54, y: 0.14 }, { name: "Hotel Yas", x: 0.76, y: 0.74 },
    ],
  },
];

// Driver traits (Golden Lap inspired — impact real race physics & strategy)
const DRIVER_TRAITS = {
  rainMaster:    { icon: "🌧️", label: "Maestro de Lluvia",   desc: "+ritmo y agarre en pista mojada" },
  tireWhisperer: { icon: "🧊", label: "Susurrador de Gomas", desc: "-16% desgaste de neumáticos" },
  aggressive:    { icon: "🔥", label: "Agresivo",            desc: "+adelantamiento y empuje, +14% desgaste" },
  jealous:       { icon: "😒", label: "Celoso del Compañero", desc: "Pierde moral y desobedece si el otro auto recibe mejoras antes o lo sacrifican" },
};

// 11 Teams / 22 Drivers (2026 F1 Grid) — includes ego, experience (expertise 0..100) + traits
const TEAMS = [
  {
    id: "mclaren", name: "McLaren", color: "#FF8000", carPerf: 96, pitSkill: 94, strategyIQ: 91, riskAppetite: 0.20,
    reliability: 94, baseBudget: 11.5,
    drivers: [
      { code: "NOR", name: "Lando Norris",     num: 1,  pace: 95, racecraft: 92, tireMgmt: 91, ego: 82, experience: 86, traits: ["rainMaster"] },
      { code: "PIA", name: "Oscar Piastri",    num: 81, pace: 93, racecraft: 91, tireMgmt: 90, ego: 72, experience: 76, traits: ["tireWhisperer"] },
    ],
  },
  {
    id: "ferrari", name: "Ferrari", color: "#E8002D", carPerf: 95, pitSkill: 90, strategyIQ: 82, riskAppetite: 0.35,
    reliability: 89, baseBudget: 12.0,
    drivers: [
      { code: "LEC", name: "Charles Leclerc",  num: 16, pace: 95, racecraft: 93, tireMgmt: 89, ego: 84, experience: 87, traits: ["aggressive", "jealous"] },
      { code: "HAM", name: "Lewis Hamilton",   num: 44, pace: 93, racecraft: 95, tireMgmt: 95, ego: 88, experience: 98, traits: ["rainMaster", "tireWhisperer"] },
    ],
  },
  {
    id: "mercedes", name: "Mercedes", color: "#27F4D2", carPerf: 94, pitSkill: 92, strategyIQ: 92, riskAppetite: 0.22,
    reliability: 93, baseBudget: 11.5,
    drivers: [
      { code: "RUS", name: "George Russell",   num: 63, pace: 93, racecraft: 91, tireMgmt: 90, ego: 82, experience: 85, traits: ["aggressive", "jealous"] },
      { code: "ANT", name: "Kimi Antonelli",   num: 12, pace: 88, racecraft: 85, tireMgmt: 84, ego: 42, experience: 56, traits: ["rainMaster"] },
    ],
  },
  {
    id: "redbull", name: "Red Bull", color: "#3671C6", carPerf: 94, pitSkill: 97, strategyIQ: 96, riskAppetite: 0.25,
    reliability: 91, baseBudget: 11.5,
    drivers: [
      { code: "VER", name: "Max Verstappen",   num: 3,  pace: 98, racecraft: 97, tireMgmt: 95, ego: 95, experience: 96, traits: ["rainMaster", "aggressive"] },
      { code: "HAD", name: "Isack Hadjar",     num: 6,  pace: 85, racecraft: 84, tireMgmt: 83, ego: 35, experience: 58, traits: ["aggressive"] },
    ],
  },
  {
    id: "aston", name: "Aston Martin", color: "#229971", carPerf: 88, pitSkill: 87, strategyIQ: 84, riskAppetite: 0.38,
    reliability: 86, baseBudget: 9.5,
    drivers: [
      { code: "ALO", name: "Fernando Alonso",  num: 14, pace: 91, racecraft: 96, tireMgmt: 94, ego: 92, experience: 99, traits: ["rainMaster", "tireWhisperer"] },
      { code: "STR", name: "Lance Stroll",     num: 18, pace: 82, racecraft: 81, tireMgmt: 82, ego: 62, experience: 70, traits: ["rainMaster"] },
    ],
  },
  {
    id: "williams", name: "Williams", color: "#1868DB", carPerf: 86, pitSkill: 86, strategyIQ: 83, riskAppetite: 0.42,
    reliability: 86, baseBudget: 8.5,
    drivers: [
      { code: "SAI", name: "Carlos Sainz",     num: 55, pace: 91, racecraft: 91, tireMgmt: 91, ego: 80, experience: 90, traits: ["tireWhisperer"] },
      { code: "ALB", name: "Alex Albon",       num: 23, pace: 88, racecraft: 88, tireMgmt: 89, ego: 58, experience: 83, traits: ["tireWhisperer"] },
    ],
  },
  {
    id: "alpine", name: "Alpine", color: "#FF87BC", carPerf: 84, pitSkill: 82, strategyIQ: 76, riskAppetite: 0.55,
    reliability: 80, baseBudget: 8.0,
    drivers: [
      { code: "GAS", name: "Pierre Gasly",     num: 10, pace: 87, racecraft: 86, tireMgmt: 86, ego: 74, experience: 84, traits: ["rainMaster", "jealous"] },
      { code: "COL", name: "Franco Colapinto", num: 43, pace: 85, racecraft: 86, tireMgmt: 84, ego: 46, experience: 62, traits: ["aggressive"] },
    ],
  },
  {
    id: "rb", name: "Racing Bulls", color: "#6692FF", carPerf: 84, pitSkill: 85, strategyIQ: 79, riskAppetite: 0.48,
    reliability: 84, baseBudget: 7.5,
    drivers: [
      { code: "LAW", name: "Liam Lawson",      num: 30, pace: 85, racecraft: 86, tireMgmt: 84, ego: 58, experience: 66, traits: ["aggressive", "jealous"] },
      { code: "LIN", name: "Arvid Lindblad",   num: 41, pace: 82, racecraft: 82, tireMgmt: 81, ego: 38, experience: 48, traits: [] },
    ],
  },
  {
    id: "haas", name: "Haas", color: "#B6BABD", carPerf: 83, pitSkill: 81, strategyIQ: 75, riskAppetite: 0.58,
    reliability: 82, baseBudget: 7.0,
    drivers: [
      { code: "OCO", name: "Esteban Ocon",     num: 31, pace: 86, racecraft: 87, tireMgmt: 87, ego: 86, experience: 84, traits: ["aggressive", "jealous"] },
      { code: "BEA", name: "Oliver Bearman",   num: 87, pace: 84, racecraft: 84, tireMgmt: 83, ego: 44, experience: 60, traits: [] },
    ],
  },
  {
    id: "audi", name: "Audi", color: "#F50537", carPerf: 82, pitSkill: 80, strategyIQ: 73, riskAppetite: 0.62,
    reliability: 78, baseBudget: 8.0,
    drivers: [
      { code: "HUL", name: "Nico Hülkenberg",  num: 27, pace: 86, racecraft: 86, tireMgmt: 86, ego: 64, experience: 93, traits: ["rainMaster"] },
      { code: "BOR", name: "Gabriel Bortoleto",num: 5,  pace: 83, racecraft: 83, tireMgmt: 83, ego: 42, experience: 58, traits: ["tireWhisperer"] },
    ],
  },
  {
    id: "cadillac", name: "Cadillac", color: "#E6B800", carPerf: 80, pitSkill: 74, strategyIQ: 66, riskAppetite: 0.72,
    reliability: 75, baseBudget: 7.0,
    drivers: [
      { code: "PER", name: "Sergio Pérez",     num: 11, pace: 86, racecraft: 88, tireMgmt: 92, ego: 66, experience: 92, traits: ["tireWhisperer"] },
      { code: "BOT", name: "Valtteri Bottas",  num: 77, pace: 86, racecraft: 84, tireMgmt: 88, ego: 50, experience: 91, traits: ["tireWhisperer"] },
    ],
  },
];

const BINOTTO_CALENDARS = {
  5: ["melbourne", "monaco", "silverstone", "spa", "interlagos"],
  12: ["melbourne", "suzuka", "bahrain", "miami", "monaco", "montreal", "silverstone", "spa", "monza", "singapore", "austin", "interlagos"],
  24: CIRCUITS.map((c) => c.id),
};

const SPONSOR_POOL = [
  { id: "finish_both", icon: "🛡️", name: "Seguros Helvetia",   desc: "Terminar el GP con ambos monoplazas (sin DNF ni DSQ)", rewardM: 1.4, minPerf: 0 },
  { id: "gain_5",      icon: "🚀", name: "RedWing Energy",     desc: "Remontar +5 posiciones combinadas respecto a la parrilla", rewardM: 1.8, minPerf: 0 },
  { id: "top10_one",   icon: "🎯", name: "Brembo Tech",        desc: "Colocar al menos 1 auto en los puntos (Top 10)", rewardM: 2.0, minPerf: 0 },
  { id: "top8_one",    icon: "💎", name: "Santander GP",       desc: "Terminar en el Top 8 con al menos un piloto", rewardM: 2.5, minPerf: 82 },
  { id: "double_pts",  icon: "⚡", name: "Petronas Synth",     desc: "Doble puntuación: ambos pilotos en el Top 10", rewardM: 3.2, minPerf: 84 },
  { id: "podium_one",  icon: "🏆", name: "Richard Mille",      desc: "Subir al Podio (Top 3) con cualquier piloto", rewardM: 4.0, minPerf: 88 },
  { id: "top14_both",  icon: "🔩", name: "Haas CNC Logistics", desc: "Clasificar ambos autos en el Top 14 sin abandonos", rewardM: 1.5, minPerf: 0, maxPerf: 87 },
  { id: "gain_8",      icon: "🔥", name: "Gulf Racing Oil",    desc: "Remontar +8 posiciones combinadas respecto a la parrilla", rewardM: 2.3, minPerf: 0, maxPerf: 90 },
  { id: "clean_gp",    icon: "🧼", name: "Rolex Precision",    desc: "Terminar con ambos autos y 0 segundos de sanción FIA", rewardM: 1.7, minPerf: 0 },
  { id: "top5_one",    icon: "🏎️", name: "Pirelli Motorsport", desc: "Terminar en el Top 5 con al menos un monoplaza", rewardM: 2.7, minPerf: 85 },
  { id: "double_top6", icon: "👑", name: "Aramco Performance", desc: "Ambos monoplazas dentro del Top 6", rewardM: 3.3, minPerf: 90 },
  { id: "win_gp",      icon: "🥇", name: "Oracle Cloud Racing",desc: "Ganar el Gran Premio (P1)", rewardM: 3.8, minPerf: 92 },
];

const GREY_PARTS_CATALOG = [
  { id: "mini_drs",   icon: "🪶", name: "Alerón Mini-DRS Flexible",          desc: "Ranura superior que cede a alta velocidad (+2.5 Auto)", costM: 2.8, perfBonus: 2.5, fiaRisk: 0.18 },
  { id: "flex_floor", icon: "🛹", name: "Fondo Plano de Titanio Móvil",      desc: "Patín con resorte oculto para ir más bajo (+3.5 Auto)", costM: 3.7, perfBonus: 3.5, fiaRisk: 0.26 },
  { id: "fuel_2019",  icon: "⛽", name: "Bypass Sensor Flujo 'Maranello 19'", desc: "Pulso eléctrico entre lecturas FIA (+5.0 Auto · Alto riesgo)", costM: 4.7, perfBonus: 5.0, fiaRisk: 0.36 },
];

const FIA_RULE_PROPOSALS = [
  { id: "doubleFinale",  icon: "✨", name: "Puntos Dobles en la Gran Final",          desc: "El último GP de la temporada otorga doble puntuación (50 pts al ganador)." },
  { id: "reverseTop8",   icon: "🔄", name: "Parrilla Invertida Top 8",                desc: "Tras la Q3, los 8 primeros invierten posiciones de salida (P1 sale 8º, P8 sale 1º)." },
  { id: "twoStopsDry",   icon: "🔧", name: "2 Paradas Obligatorias en Seco",          desc: "En carreras secas cada piloto debe hacer mínimo 2 paradas en boxes (o +20s FIA)." },
  { id: "noDRS",         icon: "🚫", name: "Abolición del DRS",                       desc: "Se desactiva el DRS toda la temporada: adelantamientos puros por ERS y gomas." },
  { id: "underdogSub",   icon: "💰", name: "Bono Solidario FIA (+$3.5M)",             desc: "Todos los equipos reciben +$3.5M extra de presupuesto al arrancar la temporada." },
  { id: "strictLimits",  icon: "📏", name: "Sensores FIA de Límites Estrictos",       desc: "Los sensores de bordillo duplican las sanciones por salirse de pista al atacar (+10s en vez de +5s)." },
  { id: "coldTires",     icon: "🧊", name: "Prohibición de Mantas Térmicas",          desc: "Los neumáticos salen fríos de boxes (20°C), haciendo más difícil defenderse en la vuelta de salida." },
  { id: "leaderBallast", icon: "⚖️", name: "Restricción Aerodinámica al Líder WCC",  desc: "Las 2 mejores escuderías del Mundial sufren -1.2 de rendimiento base por túnel de viento reducido." },
  { id: "sprintBonus",   icon: "⚡", name: "Gran Premio Sprint (+Puntos Top 8)",      desc: "Todos los GPs reparten +35% de puntos extra de campeonato por formato Sprint." },
  { id: "costCapFlex",   icon: "🏦", name: "Alivio de Techo Presupuestario",          desc: "Reduce los costes operativos por GP y rebaja un 15% las mejoras de fábrica toda la temporada." },
];

const MYTEAM_ENGINES = [
  { id: "ferrari",  icon: "🔴", name: "Ferrari 067/6",    carPerf: 88, reliability: 83, pitSkill: 84, strategyIQ: 82, budgetM: 9.5,  desc: "Potencia punta explosiva (Auto 88 · Fiab 83 · Caja base $9.5M)" },
  { id: "mercedes", icon: "⚪", name: "Mercedes-AMG M17", carPerf: 87, reliability: 91, pitSkill: 85, strategyIQ: 85, budgetM: 9.0,  desc: "Unidad ultra fiable y equilibrada (Auto 87 · Fiab 91 · Radar 85)" },
  { id: "honda",    icon: "🔵", name: "Honda RBPT H26",   carPerf: 88, reliability: 86, pitSkill: 87, strategyIQ: 84, budgetM: 9.0,  desc: "Gran tracción y despliegue ERS (Auto 88 · Pit 87 · Fiab 86)" },
  { id: "audi",     icon: "⚫", name: "Audi Neuburg V6",  carPerf: 83, reliability: 80, pitSkill: 81, strategyIQ: 79, budgetM: 12.5, desc: "Motor cliente económico: máxima caja inicial ($12.5M) para I+D" },
];

const MYTEAM_FREE_AGENTS = [
  { code: "PAL", name: "Álex Palou",         num: 99, pace: 89, racecraft: 90, tireMgmt: 91, ego: 62, experience: 78, costM: 2.6, traits: ["tireWhisperer"] },
  { code: "OWA", name: "Pato O'Ward",        num: 29, pace: 88, racecraft: 89, tireMgmt: 85, ego: 70, experience: 74, costM: 2.5, traits: ["aggressive"] },
  { code: "TSU", name: "Yuki Tsunoda",       num: 22, pace: 87, racecraft: 87, tireMgmt: 85, ego: 74, experience: 83, costM: 2.3, traits: ["aggressive"] },
  { code: "RIC", name: "Daniel Ricciardo",   num: 21, pace: 86, racecraft: 90, tireMgmt: 88, ego: 68, experience: 93, costM: 2.1, traits: ["tireWhisperer"] },
  { code: "MAG", name: "Kevin Magnussen",    num: 20, pace: 85, racecraft: 89, tireMgmt: 84, ego: 76, experience: 89, costM: 1.7, traits: ["aggressive"] },
  { code: "MSC", name: "Mick Schumacher",    num: 47, pace: 84, racecraft: 84, tireMgmt: 85, ego: 52, experience: 72, costM: 1.4, traits: ["rainMaster"] },
  { code: "DRU", name: "Felipe Drugovich",   num: 34, pace: 84, racecraft: 84, tireMgmt: 86, ego: 48, experience: 60, costM: 1.2, traits: ["tireWhisperer"] },
  { code: "POU", name: "Théo Pourchaire",    num: 98, pace: 84, racecraft: 83, tireMgmt: 84, ego: 54, experience: 58, costM: 1.2, traits: ["jealous"] },
  { code: "MON", name: "Sebastián Montoya",  num: 58, pace: 83, racecraft: 85, tireMgmt: 81, ego: 56, experience: 52, costM: 1.0, traits: ["aggressive"] },
  { code: "MIN", name: "Gabriele Minì",      num: 38, pace: 82, racecraft: 83, tireMgmt: 80, ego: 45, experience: 46, costM: 0.8, traits: ["rainMaster"] },
];
