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
 * Titik pada satah orbit Bulan dengan argumen latitud u (rad) dan jejari r.
 * Koordinat ekliptik (X, Y, Z) -> three.js (x, z, -y)  (Y atas = utara ekliptik)
 */
export function planePoint(u: number, r: number, out = new THREE.Vector3()): THREE.Vector3 {
  const cu = Math.cos(u);
  const su = Math.sin(u);
  const cO = Math.cos(MOON.node);
  const sO = Math.sin(MOON.node);
  const cI = Math.cos(MOON.incl);
  const sI = Math.sin(MOON.incl);
  const xe = r * (cO * cu - sO * su * cI);
  const ye = r * (sO * cu + cO * su * cI);
  const ze = r * su * sI;
  return out.set(xe, ze, -ye);
}

export function orbitPoint(nu: number, r: number, out?: THREE.Vector3) {
  return planePoint(MOON.peri + nu, r, out);
}

/** Longitud ekliptik (rad) bagi vektor three.js */
export const eclLon = (v: THREE.Vector3) => Math.atan2(-v.z, v.x);

/** Anomali benar awal supaya Bulan Baru berlaku pada t = 0 (Matahari di longitud 0) */
export const NU0 = (() => {
  let best = 0;
  let bestErr = 1e9;
  const tmp = new THREE.Vector3();
  for (let d = 0; d < 360; d += 0.01) {
    orbitPoint(d * DEG, 1, tmp);
    const err = Math.abs(wrap180(eclLon(tmp) / DEG));
    if (err < bestErr) {
      bestErr = err;
      best = d;
    }
  }
  return best * DEG;
})();
export const M0 = meanFromTrue(NU0, MOON.e);
const ME0 = meanFromTrue(-EARTH.sunPerihelionLon, EARTH.e);

export interface MoonState {
  M: number;
  nu: number;
  r: number; // km
  pos: THREE.Vector3; // km
}

export function moonState(t: number, out = new THREE.Vector3()): MoonState {
  const M = M0 + (TWO_PI * t) / MOON.sidereal;
  const { nu, E } = trueFromMean(M, MOON.e);
  const r = MOON.a * (1 - MOON.e * Math.cos(E));
  orbitPoint(nu, r, out);
  return { M, nu, r, pos: out };
}

export interface SunState {
  lon: number; // rad
  r: number; // km
}

export function sunState(t: number): SunState {
  const M = ME0 + (TWO_PI * t) / EARTH.year;
  const { nu } = trueFromMean(M, EARTH.e);
  const lon = EARTH.sunPerihelionLon + nu;
  const r = (EARTH.a * (1 - EARTH.e * EARTH.e)) / (1 + EARTH.e * Math.cos(nu));
  return { lon, r };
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
