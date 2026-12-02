import * as THREE from "three";

export const DEG = Math.PI / 180;
export const TWO_PI = Math.PI * 2;

/** Data astronomi (km, hari) */
export const ASTRO = {
  sunDiameter: 1_392_700,
  earthDiameter: 12_742,
  moonDiameter: 3_474.8,
  earthSunDistance: 149_600_000,
  earthMoonDistance: 384_400,
  AU: 149_597_870.7,
};

/** Simulation unit: 1 unit = 1000 km */
export const KM_PER_UNIT = 1000;
export const SUN_R = ASTRO.sunDiameter / 2 / KM_PER_UNIT; // 696.35
export const EARTH_R = ASTRO.earthDiameter / 2 / KM_PER_UNIT; // 6.371
export const MOON_R = ASTRO.moonDiameter / 2 / KM_PER_UNIT; // 1.7374

/** Orbit Bulan (elips, Kepler) */
export const MOON = {
  a: 384_400,
  e: 0.0549,
  incl: 5.145 * DEG,
  node: 125.08 * DEG, // longitud nod menaik
  peri: 318.15 * DEG, // argumen perigee
  sidereal: 27.321661,
  synodic: 29.530589,
  anomalistic: 27.55455,
};

/** Bumi mengorbit Matahari (dilihat dari Bumi: Matahari bergerak di ekliptik) */
export const EARTH = {
  a: 149_600_000,
  e: 0.0167,
  year: 365.256363,
  sunPerihelionLon: 282.94 * DEG, // longitud ekliptik geosentrik Matahari ketika perihelion
  obliquity: 23.44 * DEG,
  siderealDay: 0.99726958,
};

export const wrap360 = (d: number) => ((d % 360) + 360) % 360;
export const wrap180 = (d: number) => {
  const w = wrap360(d);
  return w > 180 ? w - 360 : w;
};
export const wrapPi = (r: number) => {
  const w = (((r + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI;
  return w - Math.PI;
};

/** Selesaikan persamaan Kepler M = E - e sin E */
export function solveKepler(M: number, e: number): number {
  const m = wrapPi(M);
  let E = m + e * Math.sin(m);
  for (let i = 0; i < 12; i++) {
    const d = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

export function trueFromMean(M: number, e: number): { nu: number; E: number } {
  const E = solveKepler(M, e);
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  return { nu, E };
}

export function meanFromTrue(nu: number, e: number): number {
  const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
  return E - e * Math.sin(E);
}

/**
 * Titik pada satah orbit Bulan dengan argumen latitud u (rad), jejari r dan longitud nod menaik `node`.
 * Koordinat ekliptik (X, Y, Z) -> three.js (x, z, -y)  (Y atas = utara ekliptik)
 */
export function planePoint(u: number, r: number, node: number, out = new THREE.Vector3()): THREE.Vector3 {
  const cu = Math.cos(u);
  const su = Math.sin(u);
  const cO = Math.cos(node);
  const sO = Math.sin(node);
  const cI = Math.cos(MOON.incl);
  const sI = Math.sin(MOON.incl);
  const xe = r * (cO * cu - sO * su * cI);
  const ye = r * (sO * cu + cO * su * cI);
  const ze = r * su * sI;
  return out.set(xe, ze, -ye);
}

/** Longitud ekliptik (rad) bagi vektor three.js */
export const eclLon = (v: THREE.Vector3) => Math.atan2(-v.z, v.x);

// =====================================================================================
//  EPHEMERIS SEBENAR (berdasarkan tarikh & masa)
//  - Bulan : Meeus, "Astronomical Algorithms" bab 47 (siri ELP-2000/82 dipendekkan)
//  - Matahari : Meeus bab 25 (ketepatan ≈ 0.01°)
//  Koordinat: ekliptik & ekuinoks purata tarikh; paksi +x = ekuinoks vernal.
// =====================================================================================

/** Rujukan masa simulasi: t = 0 ialah EPOCH_MS (UTC). t dalam hari. */
export const EPOCH_MS = Date.UTC(2026, 10, 30, 15, 22, 0);
const MS_PER_DAY = 86_400_000;
const JD_UNIX = 2_440_587.5;
const DELTA_T_S = 69.2; // TT − UT1 (saat), anggaran 2026

/** Abad Julian (TT) sejak J2000.0 bagi t hari selepas EPOCH_MS */
function centuriesTT(t: number): number {
  const jdUtc = JD_UNIX + EPOCH_MS / MS_PER_DAY + t;
  const jdTT = jdUtc + DELTA_T_S / 86_400;
  return (jdTT - 2_451_545.0) / 36_525;
}

// [D, M, M', F, Σl (1e-6°), Σr (1e-3 km)]
const MOON_LR: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0, 0, 1, 0, 6288774, -20905355],
  [2, 0, -1, 0, 1274027, -3699111],
  [2, 0, 0, 0, 658314, -2955968],
  [0, 0, 2, 0, 213618, -569925],
  [0, 1, 0, 0, -185116, 48888],
  [0, 0, 0, 2, -114332, -3149],
  [2, 0, -2, 0, 58793, 246158],
  [2, -1, -1, 0, 57066, -152138],
  [2, 0, 1, 0, 53322, -170733],
  [2, -1, 0, 0, 45758, -204586],
  [0, 1, -1, 0, -40923, -129620],
  [1, 0, 0, 0, -34720, 108743],
  [0, 1, 1, 0, -30383, 104755],
  [2, 0, 0, -2, 15327, 10321],
  [0, 0, 1, 2, -12528, 0],
  [0, 0, 1, -2, 10980, 79661],
  [4, 0, -1, 0, 10675, -34782],
  [0, 0, 3, 0, 10034, -23210],
  [4, 0, -2, 0, 8548, -21636],
  [2, 1, -1, 0, -7888, 24208],
  [2, 1, 0, 0, -6766, 30824],
  [1, 0, -1, 0, -5163, -8379],
  [1, 1, 0, 0, 4987, -16675],
  [2, -1, 1, 0, 4036, -12831],
  [2, 0, 2, 0, 3994, -10445],
  [4, 0, 0, 0, 3861, -11650],
  [2, 0, -3, 0, 3665, 14403],
  [0, 1, -2, 0, -2689, -7003],
  [2, 0, -1, 2, -2602, 0],
  [2, -1, -2, 0, 2390, 10056],
  [1, 0, 1, 0, -2348, 6322],
  [2, -2, 0, 0, 2236, -9884],
  [0, 1, 2, 0, -2120, 5751],
  [0, 2, 0, 0, -2069, 0],
  [2, -2, -1, 0, 2048, -4950],
  [2, 0, 1, -2, -1773, 4130],
  [2, 0, 0, 2, -1595, 0],
  [4, -1, -1, 0, 1215, -3958],
  [0, 0, 2, 2, -1110, 0],
  [3, 0, -1, 0, -892, 3258],
  [2, 1, 1, 0, -810, 2616],
  [4, -1, -2, 0, 759, -1897],
  [0, 2, -1, 0, -713, -2117],
  [2, 2, -1, 0, -700, 2354],
  [2, 1, -2, 0, 691, 0],
  [2, -1, 0, -2, 596, 0],
  [4, 0, 1, 0, 549, -1423],
  [0, 0, 4, 0, 537, -1117],
  [4, -1, 0, 0, 520, -1571],
  [1, 0, -2, 0, -487, -1739],
  [2, 1, 0, -2, -399, 0],
  [0, 0, 2, -2, -381, -4421],
  [1, 1, 1, 0, 351, 0],
  [3, 0, -2, 0, -340, 0],
  [4, 0, -3, 0, 330, 0],
  [2, -1, 2, 0, 327, 0],
  [0, 2, 1, 0, -323, 1165],
  [1, 1, -1, 0, 299, 0],
  [2, 0, 3, 0, 294, 0],
  [2, 0, -1, -2, 0, 8752],
];

// [D, M, M', F, Σb (1e-6°)]
const MOON_B: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0, 0, 0, 1, 5128122],
  [0, 0, 1, 1, 280602],
  [0, 0, 1, -1, 277693],
  [2, 0, 0, -1, 173237],
  [2, 0, -1, 1, 55413],
  [2, 0, -1, -1, 46271],
  [2, 0, 0, 1, 32573],
  [0, 0, 2, 1, 17198],
  [2, 0, 1, -1, 9266],
  [0, 0, 2, -1, 8822],
  [2, -1, 0, -1, 8216],
  [2, 0, -2, -1, 4324],
  [2, 0, 1, 1, 4200],
  [2, 1, 0, -1, -3359],
  [2, -1, -1, 1, 2463],
  [2, -1, 0, 1, 2211],
  [2, -1, -1, -1, 2065],
  [0, 1, -1, -1, -1870],
  [4, 0, -1, -1, 1828],
  [0, 1, 0, 1, -1794],
  [0, 0, 0, 3, -1749],
  [0, 1, -1, 1, -1565],
  [1, 0, 0, 1, -1491],
  [0, 1, 1, 1, -1475],
  [0, 1, 1, -1, -1410],
  [0, 1, 0, -1, -1344],
  [1, 0, 0, -1, -1335],
  [0, 0, 3, 1, 1107],
  [4, 0, 0, -1, 1021],
  [4, 0, -1, 1, 833],
  [0, 0, 1, -3, 777],
  [4, 0, -2, 1, 671],
  [2, 0, 0, -3, 607],
  [2, 0, 2, -1, 596],
  [2, -1, 1, -1, 491],
  [2, 0, -2, 1, -451],
  [0, 0, 3, -1, 439],
  [2, 0, 2, 1, 422],
  [2, 0, -3, -1, 421],
  [2, 1, -1, 1, -366],
  [2, 1, 0, 1, -351],
  [4, 0, 0, 1, 331],
  [2, -1, 1, 1, 315],
  [2, -2, 0, -1, 302],
  [0, 0, 1, 3, -283],
  [2, 1, 1, -1, -229],
  [1, 1, 0, -1, 223],
  [1, 1, 0, 1, 223],
  [0, 1, -2, -1, -220],
  [2, 1, -1, -1, -220],
  [1, 0, 1, 1, -185],
  [2, -1, -2, -1, 181],
  [0, 1, 2, 1, -177],
  [4, 0, -2, -1, 176],
  [4, -1, -1, -1, 166],
  [1, 0, 1, -1, -164],
  [4, 0, 1, -1, 132],
  [1, 0, -1, -1, -119],
  [4, -1, 0, -1, 115],
  [2, -2, 0, 1, 107],
];

export interface MoonGeo {
  lon: number; // rad, ekliptik purata tarikh
  lat: number; // rad
  r: number; // km
  meanLon: number; // L' (rad)
  meanAnom: number; // M' (rad)
  F: number; // rad
}

export function moonGeo(t: number): MoonGeo {
  const T = centuriesTT(t);
  const poly = (c0: number, c1: number, c2: number, c3: number, c4: number) => c0 + T * (c1 + T * (c2 + T * (c3 + T * c4)));
  const Lp = poly(218.3164477, 481267.88123421, -0.0015786, 1 / 538841, -1 / 65194000);
  const D = poly(297.8501921, 445267.1114034, -0.0018819, 1 / 545868, -1 / 113065000) * DEG;
  const M = poly(357.5291092, 35999.0502909, -0.0001536, 1 / 24490000, 0) * DEG;
  const Mp = poly(134.9633964, 477198.8675055, 0.0087414, 1 / 69699, -1 / 14712000) * DEG;
  const F = poly(93.272095, 483202.0175233, -0.0036539, -1 / 3526000, 1 / 863310000) * DEG;
  const A1 = (119.75 + 131.849 * T) * DEG;
  const A2 = (53.09 + 479264.29 * T) * DEG;
  const A3 = (313.45 + 481266.484 * T) * DEG;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const LpR = Lp * DEG;

  let sl = 0;
  let sr = 0;
  for (const [d, m, mp, f, l, r] of MOON_LR) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const ef = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
    sl += ef * l * Math.sin(arg);
    sr += ef * r * Math.cos(arg);
  }
  let sb = 0;
  for (const [d, m, mp, f, b] of MOON_B) {
    const arg = d * D + m * M + mp * Mp + f * F;
    const ef = m === 0 ? 1 : Math.abs(m) === 1 ? E : E * E;
    sb += ef * b * Math.sin(arg);
  }
  sl += 3958 * Math.sin(A1) + 1962 * Math.sin(LpR - F) + 318 * Math.sin(A2);
  sb += -2235 * Math.sin(LpR) + 382 * Math.sin(A3) + 175 * Math.sin(A1 - F) + 175 * Math.sin(A1 + F) + 127 * Math.sin(LpR - Mp) - 115 * Math.sin(LpR + Mp);

  return {
    lon: LpR + (sl / 1e6) * DEG,
    lat: (sb / 1e6) * DEG,
    r: 385_000.56 + sr / 1000,
    meanLon: LpR,
    meanAnom: Mp,
    F,
  };
}

/**
 * Unsur orbit purata Bulan pada tarikh tertentu (untuk lukisan elips panduan & satah condong).
 * nod menaik = L' − F ; argumen perigee = F − M'. Nod berundur ~19.3°/tahun, perigee maju ~40.7°/tahun.
 */
export function moonElements(t: number) {
  const g = moonGeo(t);
  return { node: g.meanLon - g.F, peri: g.F - g.meanAnom, meanLon: g.meanLon };
}

export interface MoonState {
  M: number; // anomali min Bulan M' (rad)
  nu: number; // anomali benar daripada perigee purata (rad)
  r: number; // km
  meanLon: number; // longitud min L' (rad) — untuk putaran segerak
  pos: THREE.Vector3; // km, koordinat three.js
}

export function moonState(t: number, out = new THREE.Vector3()): MoonState {
  const g = moonGeo(t);
  const cb = Math.cos(g.lat);
  const xe = g.r * cb * Math.cos(g.lon);
  const ye = g.r * cb * Math.sin(g.lon);
  const ze = g.r * Math.sin(g.lat);
  out.set(xe, ze, -ye);

  // anomali benar relatif kepada satah & perigee purata
  const node = g.meanLon - g.F;
  const peri = g.F - g.meanAnom;
  const cO = Math.cos(node);
  const sO = Math.sin(node);
  const x1 = cO * xe + sO * ye;
  const y1 = -sO * xe + cO * ye;
  const u = Math.atan2(y1 * Math.cos(MOON.incl) + ze * Math.sin(MOON.incl), x1);
  return { M: g.meanAnom, nu: wrapPi(u - peri), r: g.r, meanLon: g.meanLon, pos: out };
}

export interface SunState {
  lon: number; // rad, longitud ekliptik ketara (ada aberasi)
  r: number; // km
}

export function sunState(t: number): SunState {
  const T = centuriesTT(t);
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * DEG;
  const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * M) +
    0.000289 * Math.sin(3 * M);
  const nu = M + C * DEG;
  const rAU = (1.000001018 * (1 - e * e)) / (1 + e * Math.cos(nu));
  const lonDeg = L0 + C - 0.0056916 / rAU; // aberasi
  return { lon: wrap360(lonDeg) * DEG, r: rAU * ASTRO.AU };
}

export const PHASES = [
  { id: 0, en: "New Moon", ms: "Bulan Baru", angle: 0 },
  { id: 1, en: "Waxing Crescent", ms: "Sabit Membesar", angle: 45 },
  { id: 2, en: "First Quarter", ms: "Suku Pertama", angle: 90 },
  { id: 3, en: "Waxing Gibbous", ms: "Cembung Membesar", angle: 135 },
  { id: 4, en: "Full Moon", ms: "Bulan Purnama", angle: 180 },
  { id: 5, en: "Waning Gibbous", ms: "Cembung Mengecil", angle: 225 },
  { id: 6, en: "Last Quarter", ms: "Suku Akhir", angle: 270 },
  { id: 7, en: "Waning Crescent", ms: "Sabit Mengecil", angle: 315 },
] as const;

/** Fasa daripada sudut elongasi ekliptik D (0 = Bulan Baru, 180 = Purnama) */
export function phaseIndex(D: number): number {
  const d = wrap360(D);
  const tol = 7; // ~ +-14 jam
  if (d < tol || d >= 360 - tol) return 0;
  if (d < 90 - tol) return 1;
  if (d < 90 + tol) return 2;
  if (d < 180 - tol) return 3;
  if (d < 180 + tol) return 4;
  if (d < 270 - tol) return 5;
  if (d < 270 + tol) return 6;
  return 7;
}
