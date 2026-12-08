import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import earthDayUrl from "../assets/earth_atmos_2048.jpg";
import earthNightUrl from "../assets/earth_lights_2048.png";
import moonUrl from "../assets/moon_1024.jpg";
import {
  DEG,
  EARTH,
  EPOCH_MS,
  KM_PER_UNIT,
  MOON,
  MOON_R,
  SUN_R,
  TWO_PI,
  eclLon,
  moonElements,
  moonState,
  phaseIndex,
  planePoint,
  sunState,
  wrap180,
  wrap360,
  wrapPi,
} from "./astro";
import { earthFrag, earthVert, moonFrag, moonVert, sunFrag, sunVert } from "./shaders";

export type ScaleMode = "real" | "enhanced";
export type CameraPreset = "earth" | "moonview" | "top" | "side" | "sun" | "free" | "moon" | "earthclose" | "earthsun" | "klsky" | "custom";
/** Jasad yang boleh dipilih sebagai pusat putaran kamera atau sasaran arah pandang (pratetap "custom"). */
export type CamBody = "earth" | "moon" | "sun";

/** Kekerapan jejak analema: setiap langkah "Seterusnya" menambah 1 hari / 7 hari / 1 bulan kalendar (jam MYT sama). */
export type AnalemmaFreq = "daily" | "weekly" | "monthly";

/** Satu titik jejak analema: tempat Matahari tegak (sub-solar) pada tarikh & jam tertentu. Semua sudut dalam darjah. */
export interface AnalemmaPoint {
  ms: number; // cap masa UTC
  lat: number; // latitud geodetik = deklinasi Matahari (+U / −S)
  lon: number; // longitud geografi (+T / −B)
  eotMin: number; // persamaan masa (minit; + = jam matahari mendahului jam min)
}

export interface AnalemmaInfo {
  active: boolean;
  freq: AnalemmaFreq;
  startMs: number;
  count: number; // bilangan titik
  spanDays: number; // jarak masa dari titik pertama ke titik terakhir (hari)
  complete: boolean; // sudah mencapai setahun (≥ 365 hari)
  last: AnalemmaPoint | null;
  nextMs: number | null; // tarikh & masa titik seterusnya (null jika selesai/tidak aktif)
  showLine: boolean;
  speedMul: number; // pecutan jejak: 1× = 1 titik / saat … 5× = 5 titik / saat
  running: boolean; // tarikh sedang dianjak secara automatik setiap AN_STEP_SEC saat (false = dijeda / selesai)
}

export interface SimInfo {
  phaseIndex: number;
  elongation: number; // sudut Matahari-Bumi-Bulan (0..180)
  eclipticElongation: number; // 0..360 (0 = Bulan Baru)
  moonDistanceKm: number;
  sunDistanceKm: number;
  illumination: number; // %
  orbitAngle: number; // 0..360 longitud ekliptik Bulan (0 = arah ekuinoks vernal)
  trueAnomaly: number; // 0..360 daripada perigee
  days: number;
  timestampMs: number;
  subsolarLon: number; // longitud Matahari tepat di atas, darjah (+T / −B)
  siderealCycles: number;
  synodicCycles: number;
  moonAge: number;
  playing: boolean;
  direction: 1 | -1;
  moonrise: number | null; // cap masa (ms) Bulan terbit pada hari MYT semasa; null jika tiada pada hari itu
  moonset: number | null; // cap masa (ms) Bulan terbenam pada hari MYT semasa; null jika tiada pada hari itu
  // kedudukan di langit Kuala Lumpur (darjah): altitud (+ di atas ufuk) & azimut (0 = Utara, 90 = Timur)
  sunAlt: number;
  sunAz: number;
  moonAlt: number;
  moonAz: number;
  // arah pandangan kamera dalam KL Sky View
  viewAz: number;
  viewAlt: number;
  viewFov: number;
  // lokasi pemerhati Sky View (lalai Kuala Lumpur; berubah apabila pengguna klik titik pada Bumi)
  obsLat: number;
  obsLon: number;
  obsIsKL: boolean;
  eclipse: EclipseInfo;
  analemma: AnalemmaInfo;
}

export interface SimOptions {
  host: HTMLElement;
  miniEl: HTMLElement;
  onInfo: (info: SimInfo) => void;
  onPreset: (p: CameraPreset) => void;
  /** Dipanggil apabila pusat putaran kamera berubah (pratetap baharu atau setPivot) */
  onPivot?: (b: CamBody) => void;
}

export interface ToggleState {
  rotateEarth: boolean;
  terminator: boolean;
  guides: boolean;
  labels: boolean;
  ecliptic: boolean;
  inclination: boolean; // sudut condong orbit Bulan terhadap satah ekliptik
  earthLines: boolean; // garis latitud/longitud utama Bumi + garis paksi putaran
  moonOrbit: boolean; // garis orbit Bulan mengelilingi Bumi (biru)
  earthOrbit: boolean; // garis orbit Bumi mengelilingi Matahari (oren)
  klFlag: boolean; // Jalur Gemilang bersaiz sebenar (skala Bumi) yang dipacak di Kuala Lumpur
  eclipseLines: boolean; // paksi, kon & bayang gerhana (muncul hanya semasa gerhana)
  xray: boolean; // tunjuk jasad yang terlindung: Matahari/Bulan di sebalik Bumi, serta Bumi/Matahari di sebalik Bulan (ghost + garis panduan)
}

// Pemerhati rujukan untuk masa Bulan terbit/terbenam: Kuala Lumpur (MYT = UTC+8)
const OBS_LAT = 3.139 * DEG;
const OBS_LON_E = 101.6869; // darjah Timur
const MYT_OFFSET_MS = 8 * 3_600_000;
// Elipsoid rujukan WGS-84 (Bumi sebagai spheroid oblate, bukan sfera)
const WGS84_A_KM = 6378.137; // jejari khatulistiwa (separuh paksi major)
const WGS84_F = 1 / 298.257223563; // kepepatan (flattening)
const WGS84_B_KM = WGS84_A_KM * (1 - WGS84_F); // jejari kutub ≈ 6356.752 km (separuh paksi minor)
const WGS84_E2 = WGS84_F * (2 - WGS84_F); // kuasa dua eksentrisiti pertama, e²
const EARTH_A = WGS84_A_KM / KM_PER_UNIT; // unit scene
const EARTH_B = WGS84_B_KM / KM_PER_UNIT;
const KL_EYE = 0.0002; // ketinggian mata pemerhati di atas permukaan (unit = 1000 km → 200 m)
const SKY_NIGHT = new THREE.Color(0x02030a);
const SKY_DAY = new THREE.Color(0x4f8fe0);

const INCL_STEPS = 24;
const ECL_CURVE_N = 96; // bilangan titik garis bulatan kuning gerhana di permukaan Bumi
const ECL_SEG = 64; // bilangan segmen kon bayang gerhana
const ORBIT_SAMPLES = 360;
const EARTH_ORBIT_SAMPLES = 1024; // garis orbit Bumi mengelilingi Matahari
const EO_REBUILD_DAYS = 0.001; // bina semula garis orbit Bumi apabila masa beralih ≥ 0.001 hari (≈ 86 s): sisihan Bumi dari garis ≈ 7 km
const TROPICAL_YEAR = 365.2422; // hari
const EARTH_ORBIT_COLOR = 0xffa657; // oren (orbit Bulan: biru 0x7db4ff)
const AN_MAX = 512; // kapasiti titik analema (harian setahun = 366)
const AN_YEAR_DAYS = 365; // jejak dianggap lengkap apabila jarak masa ≥ 365 hari
const AN_MAX_MUL = 5; // pecutan maksimum jejak analema
const AN_STEP_SEC = 1; // selang saat sebenar antara dua titik analema (tarikh dianjak, jam kekal)
const AN_DOT_KM = 100; // garis pusat bulatan jejak analema (km sebenar di Bumi; diskalakan dengan earthK)
const AN_LIFT = 0.015; // titik diangkat sedikit (15 km) di atas permukaan supaya tidak berkelip dengan mesh Bumi
const MS_PER_DAY = 86_400_000;
const AN_MONTHS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogo", "Sep", "Okt", "Nov", "Dis"];
const AN_MON_MAX = 32; // kapasiti penanda permulaan bulan

/** Adakah segmen (x0,y0)-(x1,y1) bersilang dengan segi empat tepat? (Liang–Barsky) */
function segHitsRect(x0: number, y0: number, x1: number, y1: number, rx0: number, ry0: number, rx1: number, ry1: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  for (let k = 0; k < 4; k++) {
    const p = k === 0 ? -dx : k === 1 ? dx : k === 2 ? -dy : dy;
    const q = k === 0 ? x0 - rx0 : k === 1 ? rx1 - x0 : k === 2 ? y0 - ry0 : ry1 - y0;
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return true;
}

type LabelKey = "sun" | "earth" | "moon" | "inclAngle" | "inclEcl" | "inclMoon" | "inclNode";

const ENH = { sizeMul: 7, sunDist: 3000, sunR: 70 };
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

// Masa Sidereal Greenwich (GMST) dalam radian — sudut meridian Greenwich daripada
// arah ekuinoks vernal, bagi cap masa UTC (UT1 ≈ UTC). Formula IAU/Meeus.
function gmstRad(ms: number): number {
  const d = (ms - J2000_MS) / MS_PER_DAY;
  const deg = (((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360;
  return deg * DEG;
}

/**
 * Geometri elipsoid WGS-84 (unit scene, kutub sepanjang +y). Bermula daripada SphereGeometry:
 * arah unit setiap bucu dianggap normal permukaan geodetik (UV tekstur linear dalam latitud/longitud
 * geodetik, seperti peta equirectangular), kemudian bucu diletakkan pada titik elipsoid yang
 * mempunyai normal itu: P = (a²nx, b²ny, a²nz) / √(a²(nx²+nz²) + b²ny²).
 * Atribut `normal` kekal sebagai normal geodetik yang tepat.
 */
function makeEarthGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 128, 96);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const a2 = EARTH_A * EARTH_A;
  const b2 = EARTH_B * EARTH_B;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);
    const k = Math.sqrt(a2 * (nx * nx + nz * nz) + b2 * ny * ny);
    pos.setXYZ(i, (a2 * nx) / k, (b2 * ny) / k, (a2 * nz) / k);
  }
  pos.needsUpdate = true;
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// ================= Gerhana =================
const SUN_R_KM = SUN_R * KM_PER_UNIT;
const MOON_R_KM = MOON_R * KM_PER_UNIT;
const EARTH_MEAN_R_KM = 6371.0088;
/** Jejari bayang Bumi dibesarkan ~1% bagi atmosfera (konvensyen gerhana Bulan; anggaran, boleh diubah). */
const SHADOW_ENLARGE = 1.01;

export type SolarKind = "none" | "partial" | "annular" | "total";
export type LunarKind = "none" | "penumbral" | "partial" | "total";

/** Keadaan gerhana pada saat simulasi semasa. */
export interface EclipseInfo {
  solarKind: SolarKind; // global: adakah bayang Bulan menyentuh Bumi ketika ini
  solarGamma: number; // jarak paksi bayang dari pusat Bumi (unit jejari khatulistiwa)
  localMag: number; // magnitud gerhana Matahari di Kuala Lumpur (nisbah garis pusat yang dilitupi)
  localObsc: number; // peratus luas cakera Matahari yang dilitupi di KL (0..1)
  localSunUp: boolean; // Matahari di atas ufuk KL
  lunarKind: LunarKind;
  umbralMag: number;
  penumbralMag: number;
  moonUp: boolean; // Bulan di atas ufuk KL
}

/** Hasil carian gerhana. tMs = masa gerhana maksimum (UTC). */
export interface EclipseEvent {
  kind: "solar" | "lunar";
  type: SolarKind | LunarKind;
  tMs: number;
  gamma: number;
  umbralMag: number; // gerhana Bulan sahaja
  penumbralMag: number; // gerhana Bulan sahaja
  klVisible: boolean; // solar: Matahari di atas ufuk KL ketika ada litupan; lunar: Bulan di atas ufuk ketika maksimum
  klMaxMs: number; // solar: masa litupan maksimum di KL
  klMag: number;
  klObsc: number;
}

/** Luas pertindihan dua cakera berjejari r1, r2 dengan jarak pusat d. */
function discOverlap(r1: number, r2: number, d: number): number {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) {
    const r = Math.min(r1, r2);
    return Math.PI * r * r;
  }
  const cl = (x: number) => Math.min(1, Math.max(-1, x));
  const a1 = r1 * r1 * Math.acos(cl((d * d + r1 * r1 - r2 * r2) / (2 * d * r1)));
  const a2 = r2 * r2 * Math.acos(cl((d * d + r2 * r2 - r1 * r1) / (2 * d * r2)));
  const k = 0.5 * Math.sqrt(Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2)));
  return a1 + a2 - k;
}

const _oa = new THREE.Vector3();
const _ob = new THREE.Vector3();
const _oc = new THREE.Vector3();

/**
 * Litupan cakera Matahari (pusat S, jejari Rs) oleh sfera (pusat C, jejari Rc) seperti dilihat dari P.
 * obsc = nisbah luas dilitupi; mag = nisbah garis pusat dilitupi (>1 apabila penuh).
 * Persamaan sama dengan sunVisibility() dalam shader.
 */
function solarOcculation(P: THREE.Vector3, S: THREE.Vector3, Rs: number, C: THREE.Vector3, Rc: number) {
  const ds = _oa.subVectors(S, P);
  const dc = _ob.subVectors(C, P);
  const ls = ds.length();
  const lc = dc.length();
  if (lc >= ls) return { obsc: 0, mag: 0 };
  const rs = Math.asin(Math.min(Rs / ls, 1));
  const rm = Math.asin(Math.min(Rc / lc, 1));
  const sep = Math.atan2(_oc.crossVectors(ds, dc).length() / (ls * lc), ds.dot(dc) / (ls * lc));
  return { obsc: discOverlap(rs, rm, sep) / (Math.PI * rs * rs), mag: Math.max(0, (rs + rm - sep) / (2 * rs)) };
}

/** Bumi, Matahari & Bulan geosentrik (km, bingkai ekliptik scene) pada hari t. */
function bodiesKm(t: number, sun: THREE.Vector3, moon: THREE.Vector3) {
  moonState(t, moon);
  const ss = sunState(t);
  sun.set(Math.cos(ss.lon), 0, -Math.sin(ss.lon)).multiplyScalar(ss.r);
}

/** Kedudukan pemerhati KL pada elipsoid (km) dan normal geodetik, dalam bingkai ekliptik scene. */
function observerKm(ms: number, pos: THREE.Vector3, up: THREE.Vector3) {
  const a = gmstRad(ms) + OBS_LON_E * DEG;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cp = Math.cos(OBS_LAT);
  const sp = Math.sin(OBS_LAT);
  const N = WGS84_A_KM / Math.sqrt(1 - WGS84_E2 * sp * sp);
  pos.set(N * cp * ca, N * (1 - WGS84_E2) * sp, -N * cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
  up.set(cp * ca, sp, -cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
}

/**
 * Gerhana Matahari (global) pada ketika ini: kon penumbra/umbra Bulan berbanding Bumi.
 * Paksi = garis Matahari → Bulan. gamma = jarak paksi dari pusat Bumi / jejari khatulistiwa.
 */
function solarGlobal(sunKm: THREE.Vector3, moonKm: THREE.Vector3): { kind: SolarKind; g: number } {
  const a = new THREE.Vector3().subVectors(moonKm, sunKm);
  const D = a.length();
  a.divideScalar(D);
  const zE = -moonKm.dot(a); // jarak pusat Bumi melepasi Bulan sepanjang paksi
  const perp = new THREE.Vector3().copy(moonKm).negate().addScaledVector(a, -zE);
  const g = perp.length();
  if (zE <= 0) return { kind: "none", g };
  const s1 = (SUN_R_KM + MOON_R_KM) / D;
  const s2 = (SUN_R_KM - MOON_R_KM) / D;
  const tan1 = s1 / Math.sqrt(1 - s1 * s1); // separuh sudut kon penumbra
  const tan2 = s2 / Math.sqrt(1 - s2 * s2); // separuh sudut kon umbra
  const Re = EARTH_MEAN_R_KM;
  const rp = MOON_R_KM + zE * tan1;
  if (g >= rp + Re) return { kind: "none", g };
  const zs = g < Re ? zE - Math.sqrt(Re * Re - g * g) : zE; // titik permukaan terdekat dengan Bulan
  const ru = MOON_R_KM - zs * tan2; // >0 umbra (penuh), <0 antumbra (anulus)
  if (g < Math.abs(ru) + Re) return { kind: ru > 0 ? "total" : "annular", g };
  return { kind: "partial", g };
}

/** Gerhana Bulan: Bulan berbanding kon umbra/penumbra Bumi (geosentrik). */
function lunarShadow(sunKm: THREE.Vector3, moonKm: THREE.Vector3): { kind: LunarKind; umb: number; pen: number; g: number } {
  const S = sunKm.length();
  const u = new THREE.Vector3().copy(sunKm).multiplyScalar(-1 / S); // paksi bayang (arah menjauhi Matahari)
  const z = moonKm.dot(u);
  const perp = new THREE.Vector3().copy(moonKm).addScaledVector(u, -z);
  const g = perp.length();
  if (z <= 0) return { kind: "none", umb: -1, pen: -1, g };
  const Re = WGS84_A_KM * SHADOW_ENLARGE;
  const s1 = (SUN_R_KM + Re) / S;
  const s2 = (SUN_R_KM - Re) / S;
  const ru = Re - z * (s2 / Math.sqrt(1 - s2 * s2));
  const rp = Re + z * (s1 / Math.sqrt(1 - s1 * s1));
  const umb = (ru + MOON_R_KM - g) / (2 * MOON_R_KM);
  const pen = (rp + MOON_R_KM - g) / (2 * MOON_R_KM);
  const kind: LunarKind = umb >= 1 ? "total" : umb > 0 ? "partial" : pen > 0 ? "penumbral" : "none";
  return { kind, umb, pen, g };
}

/** Pemampatan selang [lo, hi] bagi fungsi unimodal (kaedah bahagian emas). */
function minimizeGolden(f: (x: number) => number, lo: number, hi: number, tol: number): number {
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo;
  let b = hi;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  let fc = f(c);
  let fd = f(d);
  while (b - a > tol) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - phi * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + phi * (b - a);
      fd = f(d);
    }
  }
  return (a + b) / 2;
}

/** Titik pada elipsoid WGS-84 (unit scene, kutub = +y, Greenwich = +x, 90°T = −z) untuk lat/lon geodetik, dinaikkan `lift` di sepanjang normal. */
function geodeticPoint(lat: number, lon: number, lift: number): THREE.Vector3 {
  const sp = Math.sin(lat);
  const cp = Math.cos(lat);
  const N = EARTH_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  const n = new THREE.Vector3(cp * Math.cos(lon), sp, -cp * Math.sin(lon));
  return new THREE.Vector3(N * cp * Math.cos(lon), (1 - WGS84_E2) * N * sp, -N * cp * Math.sin(lon)).addScaledVector(n, lift);
}

/**
 * Garis rujukan Bumi (anak kepada earthMesh supaya berputar bersama permukaan): khatulistiwa, Garisan Sartan &
 * Garisan Jadi (±ε), Bulatan Artik & Antartik (±(90° − ε)), meridian perdana & 180°; serta garis paksi putaran
 * (kutub ke kutub, menjulur melepasi kutub) dengan kepala anak panah di Kutub Utara.
 */
function makeEarthLines(): THREE.Group {
  const g = new THREE.Group();
  const LIFT = 0.012; // > lengkung jaringan mesh (~0.002) supaya garis tidak ditenggelamkan permukaan
  const solid = (color: number, opacity: number) => new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  const dashed = (color: number, opacity: number) => new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.35, gapSize: 0.22 });
  const add = (pts: THREE.Vector3[], mat: THREE.LineBasicMaterial) => {
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
    if (mat instanceof THREE.LineDashedMaterial) l.computeLineDistances();
    g.add(l);
  };
  const parallel = (latDeg: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 240; i++) pts.push(geodeticPoint(latDeg * DEG, (i / 240) * Math.PI * 2, LIFT));
    return pts;
  };
  const meridian = (lonDeg: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 120; i++) pts.push(geodeticPoint((-90 + (i / 120) * 180) * DEG, lonDeg * DEG, LIFT));
    return pts;
  };
  const eps = EARTH.obliquity / DEG;
  add(parallel(0), solid(0xff8a5c, 0.95)); // khatulistiwa
  add(parallel(eps), dashed(0xffc457, 0.85)); // Garisan Sartan
  add(parallel(-eps), dashed(0xffc457, 0.85)); // Garisan Jadi
  add(parallel(90 - eps), dashed(0x7fd4ff, 0.85)); // Bulatan Artik
  add(parallel(-(90 - eps)), dashed(0x7fd4ff, 0.85)); // Bulatan Antartik
  add(meridian(0), solid(0x7dff9a, 0.95)); // meridian perdana (Greenwich)
  add(meridian(180), dashed(0x7dff9a, 0.6)); // meridian 180°

  // garis paksi putaran
  const L = EARTH_B * 1.45;
  const axisMat = new THREE.LineBasicMaterial({ color: 0xff4d6d });
  g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -L, 0), new THREE.Vector3(0, L, 0)]), axisMat));
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 14), new THREE.MeshBasicMaterial({ color: 0xff4d6d }));
  head.position.set(0, L + 0.25, 0);
  g.add(head);
  return g;
}

/** Saiz bendera dalam km SEBENAR di Bumi (nisbah Jalur Gemilang 1:2). Anak earthMesh → ikut skala Bumi (earthK) secara automatik. */
const FLAG_H_KM = 100; // tinggi kain bendera
const FLAG_W_KM = FLAG_H_KM * 2; // panjang kain bendera
const FLAG_POLE_KM = 215; // tinggi tiang dari permukaan
const FLAG_TOP_KM = 213; // paras atas kain bendera dari permukaan

/** Tekstur Jalur Gemilang: 14 jalur merah-putih, kanton biru (½ panjang, 8 jalur tinggi), bulan sabit & bintang 14 bucu. */
function makeMalaysiaFlagTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const sh = H / 14;
  for (let i = 0; i < 14; i++) {
    g.fillStyle = i % 2 === 0 ? "#cc0001" : "#ffffff"; // jalur teratas merah, terbawah putih
    g.fillRect(0, Math.floor(i * sh), W, Math.ceil(sh) + 1);
  }
  const BLUE = "#010066";
  const YELLOW = "#ffcc00";
  const cw = W / 2;
  const ch = sh * 8;
  g.fillStyle = BLUE;
  g.fillRect(0, 0, cw, ch);
  // bulan sabit: cakera kuning, ditebuk cakera biru yang dianjak ke kanan
  const cy = ch / 2;
  const R = ch * 0.34;
  const cx = cw * 0.37;
  g.fillStyle = YELLOW;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = BLUE;
  g.beginPath();
  g.arc(cx + R * 0.28, cy, R * 0.8, 0, Math.PI * 2);
  g.fill();
  // bintang 14 bucu (satu bucu menghala ke atas)
  const sx = cw * 0.62;
  const so = ch * 0.3;
  const si = so * 0.5;
  g.fillStyle = YELLOW;
  g.beginPath();
  for (let i = 0; i < 28; i++) {
    const r = i % 2 === 0 ? so : si;
    const a = -Math.PI / 2 + (i * Math.PI) / 14;
    const x = sx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  const tx = new THREE.CanvasTexture(c);
  tx.colorSpace = THREE.SRGBColorSpace;
  tx.anisotropy = 8;
  return tx;
}

/**
 * Bendera Malaysia yang dipacak di Kuala Lumpur (OBS_LAT, OBS_LON_E) pada permukaan elipsoid WGS-84.
 * Kumpulan ini anak earthMesh (unit scene = 1000 km, geometri dalam km sebenar ÷ KM_PER_UNIT), jadi ia berputar
 * bersama Bumi dan saiznya sentiasa tetap mengikut skala Bumi (membesar bersama Bumi dalam mod Enhanced).
 * Bingkai tempatan: x = Timur, y = Atas (normal geodetik), z = Selatan. Kain bendera terbentang ke Timur dalam satah
 * Timur–Atas (menghadap Utara/Selatan); bahan tidak bercahaya (MeshBasicMaterial) supaya kelihatan juga di sisi malam.
 */
function makeMalaysiaFlag(): THREE.Group {
  const root = new THREE.Group();
  const u = (km: number) => km / KM_PER_UNIT;
  const lon = OBS_LON_E * DEG;
  const cl = Math.cos(lon);
  const sl = Math.sin(lon);
  const up = new THREE.Vector3(Math.cos(OBS_LAT) * cl, Math.sin(OBS_LAT), -Math.cos(OBS_LAT) * sl);
  const east = new THREE.Vector3(-sl, 0, -cl);
  const south = new THREE.Vector3().crossVectors(east, up);
  root.position.copy(geodeticPoint(OBS_LAT, lon, 0));
  root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, up, south));

  // tiang + bola emas di hujung
  const poleR = u(1.7);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(poleR, poleR, u(FLAG_POLE_KM), 8), new THREE.MeshBasicMaterial({ color: 0xe6e6e6 }));
  pole.position.y = u(FLAG_POLE_KM) / 2;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(u(4), 12, 8), new THREE.MeshBasicMaterial({ color: 0xffcc00 }));
  ball.position.y = u(FLAG_POLE_KM);
  root.add(pole, ball);

  // kain bendera: dua muka (belakang ialah imej cermin, seperti kain sebenar)
  const w = u(FLAG_W_KM);
  const h = u(FLAG_H_KM);
  const cloth = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: makeMalaysiaFlagTexture(), side: THREE.DoubleSide }),
  );
  cloth.position.set(poleR + w / 2, u(FLAG_TOP_KM) - h / 2, 0);
  root.add(cloth);
  return root;
}

const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const AXIS_X = new THREE.Vector3(1, 0, 0);
/** Masa nyata: 1 saat simulasi per saat sebenar (hari / saat) */
export const REALTIME_DPS = 1 / 86_400;
const nowT = () => (Date.now() - EPOCH_MS) / MS_PER_DAY; // hari sejak EPOCH_MS bagi masa sebenar sekarang

export class MoonSimulator {
  private o: SimOptions;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private miniScene = new THREE.Scene();
  private miniCam = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  private miniMoon: THREE.Mesh;

  private earthMesh: THREE.Mesh;
  private earthMat: THREE.ShaderMaterial;
  private moonMesh: THREE.Mesh;
  private moonMat: THREE.ShaderMaterial;
  private miniMat: THREE.ShaderMaterial;
  private sunMesh: THREE.Mesh;
  private sunMat: THREE.ShaderMaterial;
  private sunGlow: THREE.Sprite;
  // X-ray: "hantu" Matahari/Bulan/garis panduan yang hanya dilukis di bahagian yang terlindung oleh Bumi
  private sunGhost!: THREE.Mesh;
  private moonGhost!: THREE.Mesh;
  private earthGhost!: THREE.Mesh; // Bumi yang kelihatan menerusi belakang Bulan
  private sunLineGhost!: THREE.Line;
  private moonLineGhost!: THREE.Line;
  private sunOcc = false; // Matahari di sebalik Bumi
  private moonOcc = false; // Bulan di sebalik Bumi
  private sunOccMoon = false; // Matahari di sebalik Bulan
  private earthOccMoon = false; // Bumi di sebalik Bulan
  private occV = new THREE.Vector3();
  private occV2 = new THREE.Vector3();
  private occO = new THREE.Vector3(); // asalan (pusat Bumi)
  // Kamera di dalam Bumi: kulit Bumi dilukis dari dalam (tekstur kelihatan di dinding dalam); bahagian dalam kosong
  private insideEarth = false;
  private moonRing: THREE.LineLoop;
  private earthRing: THREE.LineLoop;
  // paksi kutub Bumi dalam koordinat scene (+y selepas condong paksi -ε pada x)
  private earthAxis = new THREE.Vector3(0, Math.cos(EARTH.obliquity), -Math.sin(EARTH.obliquity));
  private ringMajor = new THREE.Vector3();
  private ringMinor = new THREE.Vector3();
  private ringBasis = new THREE.Matrix4();
  private klSurf = new THREE.Vector3(); // titik permukaan elipsoid tepat di bawah pemerhati KL
  private klSunVis = 1; // pecahan cakera Matahari yang tidak dilitupi Bulan, dilihat dari KL (untuk kecerahan langit)
  private ecSun = new THREE.Vector3();
  private pivotRay = new THREE.Raycaster();
  private pivotDir = new THREE.Vector3();
  private moonDirTmp = new THREE.Vector3();
  private ecObs = new THREE.Vector3();
  private ecUp = new THREE.Vector3();
  private eclipticDisc: THREE.Group;
  private lineDirS = new THREE.Vector3(1, 0, 0);
  private lineDirM = new THREE.Vector3(1, 0, 0);
  private lineStartS = new THREE.Vector3();
  private lineStartM = new THREE.Vector3();
  private sunLine: THREE.Line;
  private moonLine: THREE.Line;
  private earthLines: THREE.Group; // graticule utama + paksi putaran (anak earthMesh)
  private klFlag: THREE.Group; // bendera Malaysia di Kuala Lumpur (anak earthMesh: berputar & berskala bersama Bumi)
  // garisan gerhana (paksi, kon umbra/penumbra, gelang keratan, bintik bayang di Bumi)
  private eclGrp!: THREE.Group;
  private eclSolar!: { axis: THREE.Line; pen: THREE.Mesh; umb: THREE.Mesh; penRing: THREE.LineSegments; umbRing: THREE.LineSegments; dot: THREE.Mesh };
  private eclLunar!: { axis: THREE.Line; penRing: THREE.LineLoop; umbRing: THREE.LineLoop; umbDisc: THREE.Mesh; visRing: THREE.LineLoop };
  private eclA = new THREE.Vector3();
  private eclC1 = new THREE.Vector3();
  private eclP0 = new THREE.Vector3();
  private eclE1 = new THREE.Vector3();
  private eclE2 = new THREE.Vector3();
  private eclT = new THREE.Vector3();
  private eclO = new THREE.Vector3();
  private eclD = new THREE.Vector3();
  private eclH = new THREE.Vector3();
  private klReal = new THREE.Vector3(); // kedudukan pemerhati KL dalam skala sebenar
  private subSolar: THREE.Group; // bulatan kecil di titik sub-solar (Matahari tepat di atas kepala)
  private subLunar: THREE.Group; // bulatan kecil di titik sub-lunar (Bulan tepat di atas kepala)
  private orbitLine: THREE.LineLoop;
  // orbit Bumi mengelilingi Matahari: dilukis relatif kepada Matahari (Matahari dalam scene ini mengelilingi Bumi)
  private earthOrbitLine!: THREE.LineLoop;
  private eoPosAttr!: THREE.BufferAttribute;
  private eoBuiltT = Number.NaN;
  private eoBuiltReal: boolean | null = null;
  private eoSb = new THREE.Vector3(); // kedudukan Matahari (paparan) semasa garis dibina
  private eoTmp = new THREE.Vector3();
  private eoGap = new THREE.Vector3();
  // ---- Analema suria: jejak titik sub-solar (Matahari tegak) pada jam yang sama ----
  // Titik disimpan dalam koordinat geografi (lat, lon) dan dilukis sebagai anak earthMesh, jadi ia melekat pada
  // permukaan Bumi dan berputar bersamanya.
  private anPts: AnalemmaPoint[] = [];
  private anFreq: AnalemmaFreq = "weekly";
  private anStartMs = 0;
  private anIdx = 0;
  private anActive = false;
  private anRunning = false; // tarikh dianjak secara automatik (masa dihentikan; hanya tarikh berubah)
  private anMul = 1; // pecutan jejak (1–5×); kekal merentasi sesi
  private anAcc = 0; // saat terkumpul sejak titik terakhir
  private anShowLine = false;
  private anGroup!: THREE.Group;
  private anDots!: THREE.Points;
  private anLast!: THREE.Points;
  private anLine!: THREE.Line;
  private anGeo!: THREE.BufferGeometry;
  private anLastGeo!: THREE.BufferGeometry;
  private anDotMat!: THREE.PointsMaterial;
  private anLastMat!: THREE.PointsMaterial;
  private anLineMat!: THREE.LineBasicMaterial;
  // penanda permulaan bulan: titik pertama bagi setiap bulan kalendar (MYT) + label "Jan 2026"
  private anMon!: THREE.Points;
  private anMonGeo!: THREE.BufferGeometry;
  private anMonMat!: THREE.PointsMaterial;
  private anMonthLbl: { pos: THREE.Vector3; text: string; idx: number }[] = [];
  private anPx = new Float32Array(AN_MAX * 2); // unjuran skrin (px) bagi setiap titik analema
  private anPxOk = new Uint8Array(AN_MAX); // 1 = titik menghadap kamera & kelihatan
  private anLblAng: number[] = []; // arah label terakhir (indeks calon) — untuk elak label berkelip
  private anLastMonthKey = -1;
  private anLblEls: HTMLDivElement[] = [];
  private anLblV = new THREE.Vector3();
  // putaran kamera ke arah titik sub-solar apabila titik analema baharu ditambah
  private anCam: { t: number; dur: number; from: THREE.Vector3; d0: number; d1: number } | null = null;
  private anQ = new THREE.Quaternion();
  private anQi = new THREE.Quaternion();
  // laluan orbit sebenar Bulan (disampel daripada moonState supaya Bulan sentiasa tepat pada garis)
  private orbitPosAttr!: THREE.BufferAttribute;
  private orbitBuiltT = Number.NaN;
  private orbitTmp = new THREE.Vector3();
  private orbitGap = new THREE.Vector3();
  // cache masa terbit/terbenam Bulan bagi satu hari MYT
  private riseSetDay = Number.NaN;
  private riseSetVal: { rise: number | null; set: number | null } = { rise: null, set: null };
  private riseTmp = new THREE.Vector3();

  // KL Sky View: pandangan dari permukaan Bumi di Kuala Lumpur
  // lokasi pemerhati Sky View (lalai KL) + penanda hover hijau di permukaan Bumi
  private viewLat = OBS_LAT;
  private viewLonE = OBS_LON_E;
  private keepView = false;
  private pinned = false; // kamera melekat pada titik di Bumi (berputar bersama Bumi)
  private hoverMark!: THREE.Group;
  private hoverGeo: { lat: number; lonTex: number } | null = null; // lonTex: longitud relatif kepada tekstur Bumi
  private hoverRay = new THREE.Raycaster();
  private hoverNdc = new THREE.Vector2();
  private hoverUp = new THREE.Vector3();
  private clickDown: { x: number; y: number; id: number } | null = null;
  private klYaw = 0; // azimut pandangan (rad, 0 = Utara, +Timur)
  private klPitch = 0.3; // altitud pandangan (rad)
  private klFov = 45;
  private klTrack: "moon" | "sun" | "both" | null = "moon";
  private klDrag: { x: number; y: number; id: number } | null = null;
  private klWasActive = false;
  private klUp = new THREE.Vector3();
  private klEast = new THREE.Vector3();
  private klNorth = new THREE.Vector3();
  private klPos = new THREE.Vector3();
  private klMoonDir = new THREE.Vector3();
  private klSunDir = new THREE.Vector3();
  private klDir = new THREE.Vector3();
  private klR = new THREE.Vector3();
  private klU = new THREE.Vector3();
  private klBasis = new THREE.Matrix4();
  private klMoonAlt = 0;
  private klMoonAz = 0;
  private klSunAlt = 0;
  private klSunAz = 0;
  private klGround!: THREE.Mesh;
  private klCompass: THREE.Sprite[] = [];
  private skyCol = new THREE.Color();

  private labelWrap: HTMLDivElement;
  private labels: Record<LabelKey, HTMLDivElement>;
  private labelText: Record<string, string> = {};
  private labelW: Record<string, number> = {}; // lebar label (px) yang diukur apabila teks berubah
  // anak panah 3D pada garis Bumi–Matahari
  // sudut condong orbit Bulan terhadap satah ekliptik (min ≈ 5.145°, berubah ≈ 4.99°–5.30°; dikira dalam computeOrbitFrame)
  private inclGroup: THREE.Group;
  private inclDeg = 0;
  private inclUp = true;
  private inclGeo!: { sun: THREE.BufferGeometry; tilt: THREE.BufferGeometry; arc: THREE.BufferGeometry; wedge: THREE.BufferGeometry };
  private inclDyn: THREE.Object3D[] = [];
  private inclOrbDisc!: THREE.Mesh;
  private inclNodeLine!: THREE.Line;
  private nTmp = new THREE.Vector3();
  private ndTmp = new THREE.Vector3();
  private uETmp = new THREE.Vector3();
  private uOTmp = new THREE.Vector3();
  private inclPts = { angle: new THREE.Vector3(), ecl: new THREE.Vector3(), orb: new THREE.Vector3(), node: new THREE.Vector3() };

  // keadaan simulasi
  private t = 0; // hari relatif terhadap EPOCH_MS (UTC) — dimulakan pada masa sebenar sekarang
  private t0 = 0; // t pada permulaan sesi/reset (untuk 'tempoh simulasi')
  private playing = true;
  private dir: 1 | -1 = 1;
  private speed = REALTIME_DPS; // hari / saat — lalai: masa nyata (1×)
  private scaleMode: ScaleMode = "real";
  private toggles: ToggleState = { rotateEarth: true, terminator: true, guides: true, labels: true, ecliptic: true, inclination: false, earthLines: false, klFlag: true, moonOrbit: true, earthOrbit: true, eclipseLines: true, xray: false };

  // kamera
  private preset: CameraPreset = "free";
  private tween: { t: number; dur: number; p0: THREE.Vector3; t0: THREE.Vector3; f0: number; preset: CameraPreset } | null = null;
  private earthZoom = 1;
  // Kamera tersuai: pusat putaran (camPivot) dan arah pandang (camFace) boleh dipilih secara berasingan
  private camPivot: CamBody = "earth";
  private camFace: CamBody = "moon";
  // Pusat putaran yang ditukar dalam pratetap semasa tanpa menggerakkan kamera (null = ikut pusat asal pratetap)
  private pivotKeep: CamBody | null = null;
  private pvTmp = new THREE.Vector3();
  private keepQ = new THREE.Quaternion(); // beza orientasi kamera berbanding 'menghadap pivot' (dikekalkan supaya paparan tidak berubah)
  private customPrev = new THREE.Vector3(); // kedudukan pivot pada bingkai sebelumnya (kamera mengikut pivot yang bergerak)
  private customPrevOk = false;
  private cvA = new THREE.Vector3();
  private cvB = new THREE.Vector3();
  private lastSunLon = 0;
  private lastMoonU = new THREE.Vector3();
  // Earth View: kunci kedudukan Bulan pada skrin
  private lockPrev = new THREE.Vector3();
  private lockCur = new THREE.Vector3();
  private lockQ = new THREE.Quaternion();

  // bingkai orbit purata Bulan pada masa semasa: P = arah perigee, Q = +90°, N = normal satah
  private oP = new THREE.Vector3();
  private oQ = new THREE.Vector3();
  private oN = new THREE.Vector3(0, 1, 0);
  private oR0 = new THREE.Vector3(); // sementara: kedudukan Bulan pada t−h, t, t+h (untuk normal satah orbit sebenar)
  private oR1 = new THREE.Vector3();
  private oR2 = new THREE.Vector3();

  // sementara
  private moonKm = new THREE.Vector3();
  private moonU = new THREE.Vector3();
  private sunDir = new THREE.Vector3(1, 0, 0);
  private sunRealU = new THREE.Vector3();
  private toSun = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private raf = 0;
  private last = performance.now();
  private lastEmit = 0;
  private ro: ResizeObserver;
  private disposed = false;

  constructor(opts: SimOptions) {
    this.o = opts;
    this.t = nowT();
    this.t0 = this.t;
    const host = opts.host;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x02030a, 1);
    const dom = this.renderer.domElement;
    dom.style.display = "block";
    dom.style.touchAction = "none";
    dom.style.width = "100%";
    dom.style.height = "100%";
    host.appendChild(dom);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.2, 1_000_000);
    this.controls = new OrbitControls(this.camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.03; // dikemas kini setiap bingkai mengikut pratetap dalam step()
    this.controls.maxDistance = 600_000;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.zoomSpeed = 1.1;
    this.controls.addEventListener("start", () => {
      this.anCam = null;
      if (this.preset === "top" || this.preset === "side" || this.preset === "sun") {
        this.preset = "free";
        this.o.onPreset("free");
      }
      if (this.preset === "free" && !this.tween && !this.pivotKeep) this.repivot();
    });

    // ---- tekstur ----
    const loader = new THREE.TextureLoader();
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const load = (url: string, srgb: boolean) => {
      const tx = loader.load(url);
      tx.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tx.anisotropy = aniso;
      return tx;
    };
    const dayTex = load(earthDayUrl, true);
    const nightTex = load(earthNightUrl, true);
    // Peta specular digantikan dengan tekstur hitam 1×1 supaya tiada kilauan pantulan Matahari di lautan
    const specTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    specTex.needsUpdate = true;
    const moonTex = load(moonUrl, true);

    // ---- Bumi ----
    this.earthMat = new THREE.ShaderMaterial({
      uniforms: {
        uDay: { value: dayTex },
        uNight: { value: nightTex },
        uSpec: { value: specTex },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uSunPos: { value: new THREE.Vector3(1e5, 0, 0) },
        uSunRad: { value: SUN_R },
        uMoonPos: { value: new THREE.Vector3(1e5, 1e5, 1e5) },
        uMoonRad: { value: MOON_R },
      },
      vertexShader: earthVert,
      fragmentShader: earthFrag,
    });
    const earthGroup = new THREE.Group();
    earthGroup.rotation.x = -EARTH.obliquity; // paksi condong 23.44°
    this.earthMesh = new THREE.Mesh(makeEarthGeometry(), this.earthMat);
    this.earthLines = makeEarthLines();
    this.earthMesh.add(this.earthLines);
    this.klFlag = makeMalaysiaFlag();
    this.earthMesh.add(this.klFlag);
    earthGroup.add(this.earthMesh);
    this.scene.add(earthGroup);

    // ---- Bulan ----
    const makeMoonMat = () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: moonTex },
          uSunDir: { value: new THREE.Vector3(1, 0, 0) },
          uMoonCenter: { value: new THREE.Vector3() },
          uMoonRad: { value: MOON_R },
          uSunPos: { value: new THREE.Vector3(1e5, 0, 0) },
          uSunRad: { value: SUN_R },
          uEarthRad: { value: EARTH_A * SHADOW_ENLARGE },
        },
        vertexShader: moonVert,
        fragmentShader: moonFrag,
      });
    this.moonMat = makeMoonMat();
    this.moonMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.moonMat);
    this.scene.add(this.moonMesh);

    this.miniMat = makeMoonMat();
    this.miniMoon = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), this.miniMat);
    this.miniScene.add(this.miniMoon);

    // ---- Matahari ----
    this.sunMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 } }, vertexShader: sunVert, fragmentShader: sunFrag });
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), this.sunMat);
    this.scene.add(this.sunMesh);
    this.sunGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.makeGlowTexture(),
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.scene.add(this.sunGlow);

    // ---- X-ray: bahagian Matahari & Bulan di belakang Bumi (GreaterDepth = hanya lulus di mana Bumi menghalang) ----
    // Anak kepada mesh asal → kedudukan, skala & saiz (Real/Enhanced) diwarisi automatik.
    const mkGhost = (geo: THREE.BufferGeometry, color: number, opacity: number) => {
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthFunc: THREE.GreaterDepth, depthWrite: false }),
      );
      m.renderOrder = 5;
      m.frustumCulled = false;
      m.visible = false;
      return m;
    };
    this.sunGhost = mkGhost(this.sunMesh.geometry, 0xffc857, 0.6);
    this.moonGhost = mkGhost(this.moonMesh.geometry, 0xcfe3ff, 0.5);
    this.sunMesh.add(this.sunGhost);
    this.moonMesh.add(this.moonGhost);
    // Bumi menerusi belakang Bulan: geometri Bumi dikongsi (anak earthMesh → skala, condong & saiz diwarisi).
    // Dibesarkan 0.2% supaya permukaan hantu sentiasa sedikit di hadapan permukaan Bumi sebenar — dengan itu ia
    // gagal ujian GreaterDepth di mana Bumi itu sendiri yang terdekat, dan hanya lulus di mana Bulan menghalang.
    this.earthGhost = new THREE.Mesh(
      this.earthMesh.geometry,
      new THREE.MeshBasicMaterial({ map: dayTex, color: 0xbfd8ff, transparent: true, opacity: 0.6, depthFunc: THREE.GreaterDepth, depthWrite: false }),
    );
    this.earthGhost.scale.setScalar(1.002);
    this.earthGhost.renderOrder = 5;
    this.earthGhost.frustumCulled = false;
    this.earthGhost.visible = false;
    this.earthMesh.add(this.earthGhost);

    // ---- garisan orbit Bulan ----
    // Dilukis daripada kedudukan sebenar moonState() (bukan elips purata) supaya Bulan tepat berada
    // pada garis. Dikemas kini mengikut masa dalam updateOrbitPath().
    const orbitGeo = new THREE.BufferGeometry();
    this.orbitPosAttr = new THREE.BufferAttribute(new Float32Array(ORBIT_SAMPLES * 3), 3);
    this.orbitPosAttr.setUsage(THREE.DynamicDrawUsage);
    orbitGeo.setAttribute("position", this.orbitPosAttr);
    this.orbitLine = new THREE.LineLoop(orbitGeo, new THREE.LineBasicMaterial({ color: 0x7db4ff, transparent: true, opacity: 0.9 }));
    this.orbitLine.frustumCulled = false;
    this.scene.add(this.orbitLine);
    {
      const g = new THREE.BufferGeometry();
      this.eoPosAttr = new THREE.BufferAttribute(new Float32Array(EARTH_ORBIT_SAMPLES * 3), 3);
      this.eoPosAttr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute("position", this.eoPosAttr);
      this.earthOrbitLine = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: EARTH_ORBIT_COLOR, transparent: true, opacity: 0.9 }));
      this.earthOrbitLine.frustumCulled = false;
      this.scene.add(this.earthOrbitLine);
    }
    this.computeOrbitFrame(this.t);
    this.updateOrbitPath(this.t);

    // ---- satah ekliptik ----
    this.eclipticDisc = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(470, 128).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x3a5fa8, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }),
    );
    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < 128; i++) ringPts.push(new THREE.Vector3(Math.cos((i / 128) * TWO_PI) * 470, 0, Math.sin((i / 128) * TWO_PI) * 470));
    const edge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      new THREE.LineBasicMaterial({ color: 0x4a6fb5, transparent: true, opacity: 0.3 }),
    );
    this.eclipticDisc.add(disc, edge);
    this.scene.add(this.eclipticDisc);

    // ---- garis terminator & garis panduan ----
    const circ: THREE.Vector3[] = [];
    for (let i = 0; i < 160; i++) circ.push(new THREE.Vector3(Math.cos((i / 160) * TWO_PI), Math.sin((i / 160) * TWO_PI), 0));
    const ringGeo = new THREE.BufferGeometry().setFromPoints(circ);
    this.moonRing = new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color: 0xffc457, transparent: true, opacity: 0.9 }));
    this.earthRing = new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color: 0xffc457, transparent: true, opacity: 0.8 }));
    this.scene.add(this.moonRing, this.earthRing);

    const mkLine = (color: number, opacity: number) =>
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
      );
    this.sunLine = mkLine(0xffb347, 0.35);
    this.moonLine = mkLine(0xffffff, 0.35);
    this.sunLine.frustumCulled = false;
    this.moonLine.frustumCulled = false;
    this.scene.add(this.sunLine, this.moonLine);
    // garis panduan yang menembusi Bumi: kongsi geometri supaya sentiasa seiring dengan garis asal
    const mkLineGhost = (src: THREE.Line, color: number) => {
      const l = new THREE.Line(
        src.geometry,
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.5, depthFunc: THREE.GreaterDepth, depthWrite: false }),
      );
      l.frustumCulled = false;
      l.renderOrder = 5;
      l.visible = false;
      this.scene.add(l);
      return l;
    };
    this.sunLineGhost = mkLineGhost(this.sunLine, 0xffc857);
    this.moonLineGhost = mkLineGhost(this.moonLine, 0xcfe3ff);

    // ---- penanda titik sub-solar & sub-lunar di permukaan Bumi (di mana garis Bumi–Matahari/Bulan menembusi Bumi) ----
    const mkMark = (color: number) => {
      const g = new THREE.Group();
      // titik: cakera kecil pada skala Bumi (jejari 0.17 unit penanda × 0.2 ≈ 34 km), sama untuk Matahari & Bulan
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.17, 24), new THREE.MeshBasicMaterial({ color }));
      g.add(dot);
      this.scene.add(g);
      return g;
    };
    this.subSolar = mkMark(0xffd54a);
    this.subLunar = mkMark(0xcfe3ff);

    // ---- penanda hover: bulatan hijau kecil pada titik di permukaan Bumi yang ditunjuk tetikus ----
    {
      const g = new THREE.Group();
      const mat = (c: number, o: number) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, side: THREE.DoubleSide, depthWrite: false });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 32), mat(0x2ee66b, 0.95));
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.6, 40), mat(0xb6ffcf, 0.85));
      disc.renderOrder = ring.renderOrder = 20;
      g.add(disc, ring);
      g.visible = false;
      this.hoverMark = g;
      this.scene.add(g);
    }

    // ---- paparan sudut condong orbit Bulan terhadap satah ekliptik ----
    {
      const R = MOON.a / KM_PER_UNIT;
      this.inclDeg = MOON.incl / DEG;

      const GREEN = 0x66d9a0;
      const BLUE = 0x7db4ff;
      const YELLOW = 0xffd24a;
      const g = new THREE.Group();

      const eclDisc = new THREE.Mesh(
        new THREE.CircleGeometry(R, 96).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: GREEN, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false }),
      );
      const eclPts: THREE.Vector3[] = [];
      for (let i = 0; i < 128; i++) eclPts.push(new THREE.Vector3(Math.cos((i / 128) * TWO_PI) * R, 0, Math.sin((i / 128) * TWO_PI) * R));
      const eclRing = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(eclPts),
        new THREE.LineBasicMaterial({ color: GREEN, transparent: true, opacity: 0.85 }),
      );

      const orbDisc = new THREE.Mesh(
        new THREE.CircleGeometry(R, 96),
        new THREE.MeshBasicMaterial({ color: BLUE, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
      );
      this.inclOrbDisc = orbDisc;

      const nodeLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-R * 1.2, 0, 0), new THREE.Vector3(R * 1.2, 0, 0)]),
        new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, dashSize: R * 0.04, gapSize: R * 0.025 }),
      );
      nodeLine.computeLineDistances();
      this.inclNodeLine = nodeLine;

      const mkBuf = (count: number) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
        return geo;
      };
      this.inclGeo = { sun: mkBuf(2), tilt: mkBuf(2), arc: mkBuf(INCL_STEPS + 1), wedge: mkBuf(INCL_STEPS * 3) };
      const sunRay = new THREE.Line(this.inclGeo.sun, new THREE.LineBasicMaterial({ color: 0xffb347 }));
      const tiltRay = new THREE.Line(this.inclGeo.tilt, new THREE.LineBasicMaterial({ color: BLUE }));
      const arc = new THREE.Line(this.inclGeo.arc, new THREE.LineBasicMaterial({ color: YELLOW }));
      const wedge = new THREE.Mesh(
        this.inclGeo.wedge,
        new THREE.MeshBasicMaterial({ color: YELLOW, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }),
      );
      for (const o of [sunRay, tiltRay, arc, wedge]) o.frustumCulled = false;
      this.inclDyn = [sunRay, tiltRay, arc, wedge];

      g.add(eclDisc, eclRing, orbDisc, nodeLine, ...this.inclDyn);
      g.visible = false;
      this.inclGroup = g;
      this.scene.add(g);

      this.updateInclFrame();
    }

    // ---- KL Sky View: tanah rata & penanda arah kompas ----
    {
      this.klGround = new THREE.Mesh(new THREE.CircleGeometry(900_000, 64), new THREE.MeshBasicMaterial({ color: 0x0b110d, side: THREE.DoubleSide }));
      this.klGround.frustumCulled = false;
      this.klGround.visible = false;
      this.scene.add(this.klGround);
      const letters = ["U", "T", "S", "B"]; // Utara, Timur, Selatan, Barat
      const cols = ["#ff7b7b", "#e8eefc", "#e8eefc", "#e8eefc"];
      letters.forEach((ch, i) => {
        const c = document.createElement("canvas");
        c.width = c.height = 128;
        const g = c.getContext("2d")!;
        g.font = "bold 84px system-ui, sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillStyle = cols[i];
        g.fillText(ch, 64, 70);
        const tx = new THREE.CanvasTexture(c);
        tx.colorSpace = THREE.SRGBColorSpace;
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthWrite: false }));
        sp.visible = false;
        sp.frustumCulled = false;
        this.scene.add(sp);
        this.klCompass.push(sp);
      });
    }

    this.buildEclipseLines();
    this.buildAnalemma();

    // ---- label HTML ----
    this.labelWrap = document.createElement("div");
    this.labelWrap.className = "sim-labels";
    const mk = (cls: string) => {
      const d = document.createElement("div");
      d.className = `sim-label ${cls}`;
      this.labelWrap.appendChild(d);
      return d;
    };
    this.labels = {
      sun: mk("sun"),
      earth: mk("earth"),
      moon: mk("moon"),
      inclAngle: mk("incl-angle"),
      inclEcl: mk("incl-ecl"),
      inclMoon: mk("incl-moon"),
      inclNode: mk("incl-node"),
    };
    this.labels.inclAngle.style.color = "#ffd24a";
    this.labels.inclEcl.style.color = "#66d9a0";
    this.labels.inclMoon.style.color = "#7db4ff";
    this.labels.inclNode.style.color = "#ffffff";
    for (const k of ["inclAngle", "inclEcl", "inclMoon", "inclNode"] as const) this.labels[k].style.whiteSpace = "nowrap";
    host.appendChild(this.labelWrap);

    // ---- interaksi ----
    host.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
    dom.addEventListener("pointermove", this.onHover);
    dom.addEventListener("pointerleave", this.onHoverLeave);
    dom.addEventListener("wheel", this.onWheel, { passive: false });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();

    const d = this.presetDest("free");
    this.camera.position.copy(d.pos);
    this.controls.target.copy(d.target);
    this.camera.lookAt(d.target);
    this.camera.updateMatrixWorld();
    this.applyScale();
    this.step(0);

    // Pandangan permulaan: Earth View (kedudukan Bulan diperlukan, jadi dikira selepas step pertama)
    {
      const e = this.presetDest("earth");
      this.preset = "earth";
      this.camera.fov = e.fov;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(e.pos);
      this.controls.target.copy(e.target);
      this.camera.lookAt(e.target);
      this.camera.updateMatrixWorld();
      this.o.onPreset("earth");
      this.step(0);
    }
    this.emit(true);

    this.raf = requestAnimationFrame(this.frame);
  }

  // ================= API awam =================
  play() {
    // semasa sesi analema: Play = sambung anjakan tarikh (masa kekal dihentikan)
    if (this.analemmaLocked()) {
      this.analemmaNext();
      return;
    }
    this.playing = true;
    this.emit(true);
  }
  pause() {
    this.playing = false;
    this.anRunning = false;
    this.emit(true);
  }
  toggleReverse() {
    if (this.analemmaLocked()) return; // jejak analema hanya bergerak ke hadapan
    this.dir = this.dir === 1 ? -1 : 1;
    this.emit(true);
  }
  reset() {
    this.anRunning = false;
    this.t = nowT(); // kembali ke masa sebenar sekarang
    this.t0 = this.t;
    this.playing = false;
    this.dir = 1;
    this.step(0);
    this.emit(true);
  }
  setSpeed(daysPerSec: number) {
    this.speed = daysPerSec;
  }
  setTimestamp(ms: number) {
    if (!Number.isFinite(ms)) return;
    this.anRunning = false; // lompatan masa manual menghentikan larian analema (tekan Sambung untuk meneruskan)
    this.t = (ms - EPOCH_MS) / MS_PER_DAY;
    this.step(0);
    this.emit(true);
  }
  // ---------- Analema suria ----------
  /**
   * Mulakan jejak analema: lompat ke `startMs`, tinggalkan titik pertama di tempat Matahari tegak, masuk ke mod
   * Earth Close-up (Sun) (dikunci sehingga analema selesai). Masa dihentikan; setiap AN_STEP_SEC saat tarikh
   * dianjak mengikut kekerapan (harian/mingguan/bulanan) dengan jam MYT yang sama dan satu titik direkod,
   * sehingga cukup setahun.
   */
  analemmaStart(startMs: number, freq: AnalemmaFreq) {
    if (!Number.isFinite(startMs)) return;
    this.analemmaWipe();
    this.anFreq = freq;
    this.anStartMs = startMs;
    this.anIdx = 0;
    this.anAcc = 0;
    this.anActive = true;
    this.dir = 1;
    this.t = (startMs - EPOCH_MS) / MS_PER_DAY;
    this.step(0); // kedudukan Matahari pada tarikh mula (diperlukan untuk kedudukan kamera Earth Close-up (Sun))
    this.analemmaRecord(startMs);
    this.setPreset("earthsun");
    this.anRunning = true; // tarikh dianjak setiap AN_STEP_SEC saat
    this.playing = false; // masa dihentikan: jam kekal, hanya tarikh berubah
    this.emit(true);
  }
  /** Sambung anjakan tarikh automatik selepas dijeda. Tidak berbuat apa-apa jika sudah setahun. */
  analemmaNext() {
    if (!this.anActive || this.analemmaComplete() || this.anRunning) return;
    this.dir = 1;
    this.anAcc = 0;
    this.anRunning = true;
    this.playing = false;
    this.emit(true);
  }
  /** Pecutan jejak analema: 1×–5× (selang 1 saat ÷ pecutan). Boleh diubah ketika jejak sedang berjalan. */
  analemmaSetSpeed(mul: number) {
    this.anMul = Math.min(AN_MAX_MUL, Math.max(1, Math.round(mul)));
    this.emit(true);
  }
  /** Jeda anjakan tarikh analema (titik sedia ada dikekalkan). */
  analemmaPause() {
    if (!this.anActive || !this.anRunning) return;
    this.anRunning = false;
    this.emit(true);
  }
  /** Padam semua titik jejak dan tamatkan sesi analema. */
  analemmaClear() {
    this.analemmaWipe();
    this.emit(true);
  }
  analemmaSetLine(on: boolean) {
    this.anShowLine = on;
    this.emit(true);
  }

  setOrbitAngle(deg: number) {
    this.setLon(deg * DEG); // longitud ekliptik Bulan
    this.step(0);
    this.emit(true);
  }
  jumpToPhase(angle: number) {
    for (let i = 0; i < 30; i++) {
      const diff = wrap180(angle - this.currentD(this.t));
      if (Math.abs(diff) < 0.005) break;
      this.t += diff / 12.19;
    }
    this.step(0);
    this.emit(true);
  }
  setScale(mode: ScaleMode) {
    const oldEarthR = this.earthR;
    const oldMoonR = this.moonR;
    this.scaleMode = mode;
    this.applyScale();
    this.refitCamera(this.earthR / oldEarthR, this.moonR / oldMoonR);
  }

  /**
   * Apabila saiz Bumi/Bulan berubah (Real ↔ Enhanced), skalakan jarak kamera daripada jasad itu
   * dengan nisbah yang sama supaya jasad kekal kelihatan dengan saiz & kedudukan yang sama di skrin.
   */
  private refitCamera(kEarth: number, kMoon: number) {
    if (Math.abs(kEarth - 1) < 1e-9 && Math.abs(kMoon - 1) < 1e-9) return;
    const p = this.preset;
    if (this.pivotKeep && !this.tween && this.customPrevOk) {
      const k =
        this.pivotKeep === "earth"
          ? kEarth
          : this.pivotKeep === "moon"
            ? kMoon
            : (this.scaleMode === "real" ? SUN_R : ENH.sunR) / this.sunMesh.scale.x;
      const rc = this.camera.position.clone().sub(this.customPrev).multiplyScalar(k);
      this.camera.position.copy(this.customPrev).add(rc);
    } else if (p === "earth" || p === "earthclose" || p === "earthsun") {
      // Bumi di asal
      this.camera.position.multiplyScalar(kEarth);
      this.controls.target.multiplyScalar(kEarth);
    } else if (p === "moon" || p === "moonview") {
      // skala relatif kepada pusat Bulan
      const rc = this.camera.position.clone().sub(this.moonU).multiplyScalar(kMoon);
      const rt = this.controls.target.clone().sub(this.moonU).multiplyScalar(kMoon);
      this.camera.position.copy(this.moonU).add(rc);
      this.controls.target.copy(this.moonU).add(rt);
    } else if (p === "custom" && !this.tween && this.customPrevOk) {
      // skala relatif kepada pivot (kedudukan lama; kamera kemudian mengikut pivot ke kedudukan baharu dalam step)
      const k =
        this.camPivot === "earth"
          ? kEarth
          : this.camPivot === "moon"
            ? kMoon
            : (this.scaleMode === "real" ? SUN_R : ENH.sunR) / this.sunMesh.scale.x;
      const rc = this.camera.position.clone().sub(this.customPrev).multiplyScalar(k);
      this.camera.position.copy(this.customPrev).add(rc);
    } else {
      return;
    }
    this.camera.updateMatrixWorld();
    this.controls.update();
    if (this.pivotKeep) this.camera.quaternion.multiply(this.keepQ);
    this.updateNearPlane();
  }
  setToggles(t: ToggleState) {
    this.toggles = t;
    this.step(0);
  }
  /**
   * Free View: pusat putaran tidak dikunci pada Bumi. Pada permulaan setiap gerakan kamera, pivot diletakkan
   * pada paksi pandangan semasa — pada permukaan jasad (Bumi/Bulan/Matahari) yang berada di tengah skrin,
   * atau pada jarak pivot sedia ada jika tiada jasad di situ. Pivot berada tepat pada paksi pandangan,
   * jadi orientasi kamera tidak berubah (tiada lompatan); gunakan seret kanan/pan untuk memilih objek yang
   * hendak dikelilingi.
   */
  private repivot() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const dir = cam.getWorldDirection(this.pivotDir);
    this.pivotRay.set(cam.position, dir);
    this.pivotRay.near = 0;
    this.pivotRay.far = 1e7;
    const objs = [this.earthMesh, this.moonMesh, this.sunMesh].filter((o) => o.visible);
    const hit = this.pivotRay.intersectObjects(objs, false)[0];
    let d = hit ? hit.distance : cam.position.distanceTo(this.controls.target);

    // Tembus Bumi: pivot diletakkan lebih dalam supaya zum boleh melepasi permukaan
    {
      const R = this.earthR;
      const o = cam.position;
      const b = o.dot(dir);
      const disc = b * b - (o.lengthSq() - R * R);
      if (disc > 0) {
        const s = Math.sqrt(disc);
        const tFar = -b + s;
        if (this.insideEarth) {
          d = Math.max(tFar, 0.05); // di dalam Bumi: pivot pada dinding di hadapan
        } else if (hit && hit.object === this.earthMesh && hit.distance < R * 0.8) {
          // dekat permukaan: pivot ke arah pusat Bumi (sekurang-kurangnya 0.5 R di bawah permukaan, tidak melepasi dinding jauh)
          const tc = Math.max(-b, 0);
          d = Math.max(hit.distance, Math.min(Math.max(tc, hit.distance + R * 0.5), tFar * 0.98));
        }
      }
    }
    d = THREE.MathUtils.clamp(d, this.controls.minDistance, this.controls.maxDistance);
    this.controls.target.copy(cam.position).addScaledVector(dir, d);
  }

  setPreset(p: CameraPreset) {
    if (this.analemmaLocked() && p !== "earthsun") return; // dikunci pada Earth Close-up (Sun) sehingga analema selesai
    const prev = this.preset;
    this.preset = p;
    this.pivotKeep = null; // pratetap baharu memulihkan pusat putaran asalnya
    this.pinned = false;
    this.controls.enabled = true;
    this.controls.zoomToCursor = p !== "moon" && p !== "moonview" && p !== "earthclose" && p !== "earthsun" && p !== "custom";
    this.controls.enablePan = p !== "custom"; // pan menggerakkan target; dalam kamera tersuai pusat putaran dikunci pada jasad
    if (p === "earth") this.earthZoom = 1;
    this.o.onPreset(p);
    this.o.onPivot?.(this.currentPivot());
    if (!(p === "klsky" && this.keepView)) {
      this.viewLat = OBS_LAT;
      this.viewLonE = OBS_LON_E;
    }
    if (p === "klsky") {
      this.enterKlSky();
      return;
    }
    // Free View mengekalkan kedudukan kamera semasa (tidak melompat semula ke pandangan berpusat Bumi);
    // hanya KL Sky View yang perlu dipulihkan kerana kamera berada di pemerhati.
    if (p === "free" && prev !== "klsky") {
      this.tween = null;
      this.repivot();
      return;
    }
    this.startTween(p);
  }

  /** Pusat putaran kamera semasa (mengambil kira pusat yang ditukar melalui setPivot). */
  private currentPivot(): CamBody {
    if (this.pivotKeep) return this.pivotKeep;
    if (this.preset === "custom") return this.camPivot;
    return this.preset === "moon" || this.preset === "moonview" ? "moon" : "earth";
  }

  /**
   * Tukar pusat putaran kamera kepada Bumi / Bulan / Matahari dalam pratetap semasa tanpa mengubah paparan langsung:
   * kedudukan DAN orientasi kamera tidak disentuh pada saat penukaran. OrbitControls sentiasa menghadap pivot, jadi
   * beza orientasi semasa berbanding "menghadap pivot" disimpan (keepQ) dan dikenakan semula selepas setiap
   * controls.update(). Apabila diseret, kamera berputar mengelilingi pivot baharu (kedudukan & orientasi diputar
   * bersama, jadi pivot kekal di tempatnya di skrin); kamera mengikut pivot yang bergerak. Pan dimatikan.
   * Dalam kamera tersuai (arah pandang dikunci pada camFace) hanya pivot ditukar. KL Sky View tidak terjejas;
   * menekan pratetap baharu memulihkan pusat asalnya.
   */
  setPivot(b: CamBody) {
    const p = this.preset;
    if (p === "klsky" || b === this.currentPivot()) return;
    if (p === "custom") {
      this.camPivot = b;
      this.customPrevOk = false;
      this.o.onPivot?.(b);
      return;
    }
    const P = this.bodyPos(b, new THREE.Vector3());
    this.tween = null;
    this.anCam = null;
    this.pinned = false;
    const cam = this.camera;
    cam.updateMatrixWorld();
    // orientasi jika kamera menghadap P, dan beza (tempatan) berbanding orientasi sebenar sekarang
    if (cam.position.distanceToSquared(P) > 1e-12) {
      const m = new THREE.Matrix4().lookAt(cam.position, P, cam.up);
      const qLook = new THREE.Quaternion().setFromRotationMatrix(m);
      this.keepQ.copy(qLook).invert().multiply(cam.quaternion);
    } else {
      this.keepQ.identity();
    }
    this.controls.target.copy(P);
    this.controls.enablePan = false; // pan menggerakkan target; pusat putaran dikunci pada jasad
    this.controls.zoomToCursor = false;
    this.pivotKeep = b;
    this.customPrev.copy(P);
    this.customPrevOk = true;
    this.o.onPivot?.(b);
  }

  /**
   * Kamera tersuai: pilih pusat putaran (jasad yang dikelilingi apabila diseret) dan arah pandang (jasad yang
   * sentiasa dihadap kamera) secara berasingan, contohnya berputar mengelilingi Bulan sambil menghadap Matahari.
   * Kamera dipindahkan ke kedudukan lalai baharu dengan peralihan lancar.
   */
  setCustomCamera(pivot: CamBody, face: CamBody) {
    this.camPivot = pivot;
    this.camFace = face;
    this.customPrevOk = false;
    this.setPreset("custom");
  }

  /** KL Sky View: tuju kamera ke Bulan / Matahari / kedua-duanya (dijejak selagi tidak diseret). */
  klAim(target: "moon" | "sun" | "both") {
    if (this.preset !== "klsky") return;
    this.klTrack = target;
  }
  /** KL Sky View: zum medan pandangan (f < 1 = zum masuk). */
  klZoom(f: number) {
    this.klFov = THREE.MathUtils.clamp(this.klFov * f, 0.3, 110);
  }

  private enterKlSky() {
    this.tween = null;
    this.controls.enabled = false;
    this.klFov = 45;
    this.updateKlBodies();
    this.klTrack = this.klMoonAlt > -2 ? "moon" : this.klSunAlt > -2 ? "sun" : "moon";
    this.camera.fov = this.klFov;
    this.camera.clearViewOffset(); // buang anjakan pan Earth View
    this.camera.updateProjectionMatrix();
  }
  /** Kembali ke pandangan lalai (Earth View). */
  resetView() {
    this.setPreset("earth");
  }
  async toggleFullscreen() {
    const el = document.documentElement;
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (el.requestFullscreen) await el.requestFullscreen();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    const host = this.o.host;
    host.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    this.renderer.domElement.removeEventListener("pointermove", this.onHover);
    this.renderer.domElement.removeEventListener("pointerleave", this.onHoverLeave);
    this.renderer.domElement.removeEventListener("wheel", this.onWheel);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelWrap.remove();
  }

  // ================= dalaman =================
  private makeGlowTexture() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, "rgba(255,240,200,1)");
    gr.addColorStop(0.12, "rgba(255,200,110,0.55)");
    gr.addColorStop(0.35, "rgba(255,150,50,0.14)");
    gr.addColorStop(1, "rgba(255,120,30,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    const tx = new THREE.CanvasTexture(c);
    tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  }

  /** Pekali pembesaran saiz Bumi (1 = skala sebenar). */
  private get earthK() {
    return this.scaleMode === "real" ? 1 : ENH.sizeMul;
  }
  /** Jejari khatulistiwa (separuh paksi major) dalam unit scene — jejari maksimum Bumi. */
  private get earthR() {
    return EARTH_A * this.earthK;
  }
  /** Jejari geosentrik elipsoid pada arah d (vektor unit, bingkai scene). */
  private earthRadiusToward(d: THREE.Vector3) {
    const c = d.dot(this.earthAxis);
    return this.earthK / Math.sqrt((1 - c * c) / (EARTH_A * EARTH_A) + (c * c) / (EARTH_B * EARTH_B));
  }
  private get moonR() {
    return this.scaleMode === "real" ? MOON_R : MOON_R * ENH.sizeMul;
  }

  private applyScale() {
    this.earthMesh.scale.setScalar(this.earthK); // geometri sudah dalam unit sebenar (a, b)
    this.moonMesh.scale.setScalar(this.moonR);
    this.orientEarthRing();
    this.moonRing.scale.setScalar(this.moonR * 1.03);
  }

  /**
   * Terminator pada elipsoid ialah elips satah (⊥ arah Matahari, melalui pusat) dengan separuh paksi
   * a (⊥ paksi kutub) dan √(a²cos²θ + b²sin²θ), θ = sudut antara arah Matahari & paksi kutub.
   */
  private orientEarthRing() {
    const s = this.sunDir;
    const major = this.ringMajor.crossVectors(this.earthAxis, s);
    if (major.lengthSq() < 1e-12) major.set(1, 0, 0);
    major.normalize();
    const minor = this.ringMinor.crossVectors(s, major);
    this.ringBasis.makeBasis(major, minor, s);
    this.earthRing.quaternion.setFromRotationMatrix(this.ringBasis);
    const c = s.dot(this.earthAxis);
    const semiMinor = Math.sqrt(EARTH_A * EARTH_A * c * c + EARTH_B * EARTH_B * (1 - c * c));
    const m = this.earthK * 1.012;
    this.earthRing.scale.set(EARTH_A * m, semiMinor * m, 1);
  }

  private resize() {
    const w = Math.max(1, this.o.host.clientWidth);
    const h = Math.max(1, this.o.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private viewDistance() {
    return 900 * Math.max(1, 1 / this.camera.aspect);
  }

  /** Kedudukan semasa jasad dalam unit scene (mengikut mod skala Real/Enhanced). */
  private bodyPos(b: CamBody, out: THREE.Vector3) {
    if (b === "earth") return out.set(0, 0, 0);
    if (b === "moon") return out.copy(this.moonU);
    return out.copy(this.sunMesh.position);
  }
  /** Jejari jasad yang dipaparkan (unit scene). */
  private bodyRadius(b: CamBody) {
    if (b === "earth") return this.earthR;
    if (b === "moon") return this.moonR;
    return this.sunMesh.scale.x;
  }

  private presetDest(p: CameraPreset) {
    const D = this.viewDistance();
    const pos = new THREE.Vector3();
    const target = new THREE.Vector3();
    let fov = 50;
    switch (p) {
      case "top":
        pos.set(0.001, D * 1.02, 1);
        break;
      case "side":
        pos.set(0, D * 0.04, D);
        break;
      case "sun":
        pos.copy(this.sunDir).multiplyScalar(D * 0.95);
        pos.y += D * 0.14;
        break;
      case "moonview": {
        const dirE = this.tmp.copy(this.moonU).multiplyScalar(-1).normalize();
        const right = this.tmp2.crossVectors(dirE, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();

        const downAngle = (this.scaleMode === "enhanced" ? -22 : -14) * DEG;
        pos
          .copy(dirE)
          .multiplyScalar(-this.moonR * 5.5)
          .applyAxisAngle(right, downAngle)
          .add(this.moonU);

        const vm = new THREE.Vector3().subVectors(this.moonU, pos);
        const dist = vm.length();
        vm.normalize();
        const ve = new THREE.Vector3().copy(pos).multiplyScalar(-1).normalize();
        const bis = vm.add(ve).normalize();
        target.copy(pos).addScaledVector(bis, dist);
        fov = 50;
        break;
      }
      case "earth": {
        const dirM = this.tmp.copy(this.moonU).normalize();
        const right = this.tmp2.crossVectors(dirM, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();

        const downAngle = (this.scaleMode === "enhanced" ? -22 : -14) * DEG;
        pos
          .copy(dirM)
          .multiplyScalar(-this.earthR * 5.5)
          .applyAxisAngle(right, downAngle);

        target.set(0, 0, 0);
        fov = 50;
        break;
      }
      case "moon": {
        const fromEarth = this.tmp.copy(this.moonU).normalize();
        const right = this.tmp2.crossVectors(fromEarth, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();

        const downAngle = (this.scaleMode === "enhanced" ? -12 : -8) * DEG;
        const dir = fromEarth.clone().applyAxisAngle(right, downAngle).normalize();

        const distFromMoon = Math.max(this.moonR * 4.5, 0.5);
        pos.copy(this.moonU).addScaledVector(dir, -distFromMoon);
        target.copy(this.moonU);
        fov = 45;
        break;
      }
      case "earthclose": {
        // songsang Moon Close-up: kamera dekat Bumi di sebelah Bulan, memandang Bumi
        const fromMoon = this.tmp.copy(this.moonU).multiplyScalar(-1).normalize();
        const right = this.tmp2.crossVectors(fromMoon, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();

        const downAngle = (this.scaleMode === "enhanced" ? -12 : -8) * DEG;
        const dir = fromMoon.clone().applyAxisAngle(right, downAngle).normalize();

        const distFromEarth = Math.max(this.earthR * 4.5, 0.5);
        pos.copy(dir).multiplyScalar(-distFromEarth);
        target.set(0, 0, 0);
        fov = 45;
        break;
      }
      case "earthsun": {
        // Earth Close-up dari sisi Matahari: kamera dekat Bumi di sebelah Matahari, memandang Bumi (separuh siang)
        const fromSun = this.tmp.copy(this.sunDir).multiplyScalar(-1).normalize();
        const right = this.tmp2.crossVectors(fromSun, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();

        const downAngle = (this.scaleMode === "enhanced" ? -12 : -8) * DEG;
        const dir = fromSun.clone().applyAxisAngle(right, downAngle).normalize();

        const distFromEarth = Math.max(this.earthR * 4.5, 0.5);
        pos.copy(dir).multiplyScalar(-distFromEarth);
        target.set(0, 0, 0);
        fov = 45;
        break;
      }
      case "custom": {
        // Kamera mengelilingi camPivot dan menghadap camFace. Kedudukan lalai:
        //  - jasad berbeza: kamera di sisi pivot yang bertentangan dengan camFace (pivot berada di antara kamera dan
        //    camFace), digeser sedikit ke sisi supaya pivot tidak menutup tepat objek yang dihadap;
        //  - jasad sama: Bumi dilihat dari sisi Matahari, Bulan dari sisi Bumi, Matahari dari sisi Bumi.
        // `target` di sini ialah titik yang dipandang semasa peralihan; selepas tiba, target OrbitControls = pivot.
        const pv = this.bodyPos(this.camPivot, new THREE.Vector3());
        const fc = this.bodyPos(this.camFace, new THREE.Vector3());
        const same = this.camPivot === this.camFace;
        const dir = new THREE.Vector3();
        if (!same) dir.copy(pv).sub(fc);
        else if (this.camPivot === "earth") dir.copy(this.sunDir);
        else if (this.camPivot === "moon") dir.copy(this.moonU).multiplyScalar(-1);
        else dir.copy(pv).multiplyScalar(-1);
        if (dir.lengthSq() < 1e-12) dir.set(1, 0, 0);
        dir.normalize();
        if (!same) dir.applyAxisAngle(AXIS_Y, 20 * DEG);
        const right = this.tmp2.crossVectors(dir, AXIS_Y);
        if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
        else right.normalize();
        dir.applyAxisAngle(right, (this.scaleMode === "enhanced" ? 22 : 14) * DEG); // sedikit di atas satah
        const dist = Math.max(this.bodyRadius(this.camPivot) * 5.5, 0.5);
        pos.copy(pv).addScaledVector(dir, dist);
        target.copy(fc);
        fov = 50;
        break;
      }
      default:
        pos.set(-0.36 * D, 0.4 * D, 0.82 * D);
    }
    return { pos, target, fov };
  }

  private startTween(p: CameraPreset) {
    // pratetap baharu (termasuk menekan semula Earth View) memulihkan paparan tanpa anjakan pan Earth View
    if (this.camera.view?.enabled) {
      this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
    }
    this.tween = {
      t: 0,
      dur: 1.1,
      p0: this.camera.position.clone(),
      t0: this.controls.target.clone(),
      f0: this.camera.fov,
      preset: p,
    };
  }

  private currentD(t: number) {
    const m = moonState(t, this.tmp2);
    const s = sunState(t);
    return wrap360((eclLon(m.pos) - s.lon) / DEG);
  }

  /** Ubah masa supaya longitud ekliptik sebenar Bulan = lon (rad). Kelajuan Bulan berubah-ubah, jadi lelaran. */
  private setLon(lon: number) {
    const meanRate = TWO_PI / MOON.sidereal; // rad / hari
    for (let i = 0; i < 12; i++) {
      const m = moonState(this.t, this.tmp2);
      const d = wrapPi(lon - eclLon(m.pos));
      this.t += d / meanRate;
      if (Math.abs(d) < 1e-8) break;
    }
  }

  /** Kira bingkai orbit purata Bulan (nod & perigee berubah mengikut tarikh) dan orientasikan elips panduan. */
  private computeOrbitFrame(t: number) {
    const el = moonElements(t);
    planePoint(el.peri, 1, el.node, this.oP);
    planePoint(el.peri + Math.PI / 2, 1, el.node, this.oQ);
    // Normal satah orbit SEBENAR pada masa t: n = r × v (v ≈ beza terhingga berpusat bagi moonState).
    // Inklinasi Bulan tidak tetap 5.145° — ia berayun ≈ 4.99°–5.30° akibat gangguan Matahari — jadi
    // sudut dikira daripada kedudukan sebenar Bulan, bukan pemalar MOON.incl.
    const h = 0.01; // hari (≈ 14.4 minit)
    moonState(t - h, this.oR0);
    moonState(t + h, this.oR1);
    moonState(t, this.oR2);
    this.oR1.sub(this.oR0); // ≈ 2h·v
    const n = this.oN.crossVectors(this.oR2, this.oR1);
    if (n.lengthSq() < 1e-12) n.crossVectors(this.oP, this.oQ); // sandaran
    n.normalize();
    if (n.y < 0) n.negate();
    this.inclDeg = Math.acos(THREE.MathUtils.clamp(n.y, -1, 1)) / DEG;
  }

  /**
   * Orbit Bumi mengelilingi Matahari. Dalam scene ini Bumi tetap di asal dan Matahari bergerak (geosentrik), jadi
   * kedudukan Bumi pada masa τ relatif kepada Matahari ialah −S(τ) (S = kedudukan Matahari yang dipaparkan).
   * Garis dilukis sebagai S_sekarang − S(τ) untuk satu tahun tropika berpusat pada masa t: ia melalui asal (Bumi)
   * dan berpusat pada Matahari dengan skala yang sama seperti Matahari yang dipaparkan (Real / Enhanced).
   * Geometri disimpan relatif kepada Matahari pada masa binaan; kedudukan garis dianjak setiap bingkai mengikut
   * Matahari (lihat step) dan dibina semula apabila masa beralih >EO_REBUILD_DAYS atau mod skala berubah.
   * Bumi tepat pada bucu k = half semasa binaan, tetapi di antara dua bucu poligon menyimpang daripada lengkung
   * sebenar (sagitta ≈ 700 km pada 1024 sampel). Dengan ambang 0.25 hari, Bumi tersasar sehingga ≈ 690 km daripada
   * garis lalu melompat kembali ke 0 setiap binaan semula (garis kelihatan terhenjut). Ambang kecil memastikan
   * sisihan sentiasa beberapa km sahaja (tidak kelihatan); kos binaan semula ≈ 1024 panggilan sunState.
   */
  private updateEarthOrbitPath(t: number, real: boolean) {
    if (this.eoBuiltReal === real && Number.isFinite(this.eoBuiltT) && Math.abs(t - this.eoBuiltT) < EO_REBUILD_DAYS) return;
    this.eoBuiltT = t;
    this.eoBuiltReal = real;
    const dist = (r: number) => (real ? r / KM_PER_UNIT : (ENH.sunDist * r) / EARTH.a);
    const sunAt = (tau: number, out: THREE.Vector3) => {
      const ss = sunState(tau);
      const d = dist(ss.r);
      return out.set(Math.cos(ss.lon) * d, 0, -Math.sin(ss.lon) * d);
    };
    const step = TROPICAL_YEAR / EARTH_ORBIT_SAMPLES;
    const half = EARTH_ORBIT_SAMPLES / 2;
    const sb = sunAt(t, this.eoSb);
    // jurang penutupan (jarak Matahari berulang ikut tahun anomalistik, bukan tropika) diagihkan secara licin
    // pada separuh orbit di hadapan Bumi: pembetulan = 0 pada Bumi (garis tepat melalui asal)
    const gap = this.eoGap;
    sunAt(t + half * step, this.eoTmp);
    gap.copy(this.eoTmp);
    sunAt(t - half * step, this.eoTmp);
    gap.sub(this.eoTmp); // S(t+½T) − S(t−½T)
    const v = this.eoTmp;
    for (let k = 0; k < EARTH_ORBIT_SAMPLES; k++) {
      sunAt(t + (k - half) * step, v);
      const u = k / EARTH_ORBIT_SAMPLES - 0.5; // −0.5 … 0.5, Bumi pada u = 0
      const x = u <= 0 ? 0 : (u / 0.5) * (u / 0.5) * (3 - (2 * u) / 0.5);
      // titik = S_bina − S(τ) (+ pembetulan penutupan)
      this.eoPosAttr.setXYZ(k, sb.x - v.x + gap.x * x, sb.y - v.y + gap.y * x, sb.z - v.z + gap.z * x);
    }
    this.eoPosAttr.needsUpdate = true;
    this.earthOrbitLine.geometry.computeBoundingSphere();
  }

  /**
   * Lukis semula garis orbit daripada laluan sebenar Bulan (satu orbit sidereal berpusat pada masa t).
   * Titik tengah = kedudukan Bulan pada masa t, jadi Bulan sentiasa menyentuh garis. Hanya dibina semula
   * apabila masa telah beralih cukup jauh daripada binaan terakhir (Bulan kekal dalam julat sampel).
   */
  private updateOrbitPath(t: number) {
    if (Number.isFinite(this.orbitBuiltT) && Math.abs(t - this.orbitBuiltT) < 0.5) return;
    this.orbitBuiltT = t;
    const dtStep = MOON.sidereal / ORBIT_SAMPLES;
    const half = ORBIT_SAMPLES / 2;
    const v = this.orbitTmp;
    // Laluan sebenar Bulan TIDAK tertutup selepas satu bulan sidereal (anomalistik 27.55 h, drakonik 27.21 h,
    // serta gangguan solar), jadi sampel pertama & terakhir tidak bertemu. LineLoop yang menyambungkannya
    // menghasilkan "takuk" (langkah) di bahagian bertentangan dengan Bulan. Jurang penutupan dikira dan
    // diagihkan secara licin (smoothstep) pada separuh orbit di hadapan Bulan: pembetulan = 0 pada Bulan
    // (Bulan kekal tepat di atas garis) dan penuh di sambungan.
    const gap = this.orbitGap;
    moonState(t + half * dtStep, v);
    gap.copy(v);
    moonState(t - half * dtStep, v);
    gap.sub(v).multiplyScalar(1 / KM_PER_UNIT);
    for (let k = 0; k < ORBIT_SAMPLES; k++) {
      moonState(t + (k - half) * dtStep, v);
      const u = k / ORBIT_SAMPLES - 0.5; // −0.5 … 0.5, Bulan pada u = 0
      const x = u <= 0 ? 0 : (u / 0.5) * (u / 0.5) * (3 - (2 * u) / 0.5);
      this.orbitPosAttr.setXYZ(k, v.x / KM_PER_UNIT - gap.x * x, v.y / KM_PER_UNIT - gap.y * x, v.z / KM_PER_UNIT - gap.z * x);
    }
    this.orbitPosAttr.needsUpdate = true;
    this.orbitLine.geometry.computeBoundingSphere();
  }

  // ================= analema suria =================
  private buildAnalemma() {
    // tekstur bulatan lembut untuk titik (saiz skrin tetap, dilaraskan dalam updateAnalemmaVisual)
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 30);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.78, "rgba(255,255,255,1)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.beginPath();
    g.arc(32, 32, 30, 0, TWO_PI);
    g.fill();
    const dotTex = new THREE.CanvasTexture(c);
    dotTex.colorSpace = THREE.SRGBColorSpace;

    this.anGeo = new THREE.BufferGeometry();
    this.anGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(AN_MAX * 3), 3));
    this.anGeo.setDrawRange(0, 0);
    this.anLastGeo = new THREE.BufferGeometry();
    this.anLastGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    this.anLastGeo.setDrawRange(0, 0);

    const pointMat = (color: number, size: number) =>
      new THREE.PointsMaterial({ color, size, sizeAttenuation: true, map: dotTex, transparent: true, alphaTest: 0.05, depthWrite: false });
    this.anDotMat = pointMat(0xff3d6e, 8);
    this.anLastMat = pointMat(0xffffff, 14);
    this.anLineMat = new THREE.LineBasicMaterial({ color: 0xff8fab, transparent: true, opacity: 0.7, depthWrite: false });

    this.anMonGeo = new THREE.BufferGeometry();
    this.anMonGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(AN_MON_MAX * 3), 3));
    this.anMonGeo.setDrawRange(0, 0);
    this.anMonMat = pointMat(0xffd24a, 12);
    this.anMon = new THREE.Points(this.anMonGeo, this.anMonMat);
    this.anMon.renderOrder = 15.5;
    this.anMon.frustumCulled = false;

    this.anLine = new THREE.Line(this.anGeo, this.anLineMat);
    this.anDots = new THREE.Points(this.anGeo, this.anDotMat);
    this.anLast = new THREE.Points(this.anLastGeo, this.anLastMat);
    this.anLine.renderOrder = 14;
    this.anDots.renderOrder = 15;
    this.anLast.renderOrder = 16;
    for (const o of [this.anLine, this.anDots, this.anLast]) o.frustumCulled = false;

    this.anGroup = new THREE.Group();
    this.anGroup.visible = false;
    this.anGroup.add(this.anLine, this.anDots, this.anMon, this.anLast);
    // anak earthMesh: ikut putaran & skala Bumi; koordinat tempatan ialah elipsoid sebenar (Greenwich = +x)
    this.earthMesh.add(this.anGroup);
  }

  /** Cap masa titik ke-n (jam MYT sama). Harian/mingguan: +n×1/7 hari; bulanan: +n bulan kalendar (hari dihadkan kepada hari terakhir bulan). */
  private analemmaMsAt(n: number): number {
    const s = this.anStartMs;
    if (this.anFreq === "daily") return s + n * MS_PER_DAY;
    if (this.anFreq === "weekly") return s + n * 7 * MS_PER_DAY;
    const d = new Date(s + MYT_OFFSET_MS); // komponen UTC = komponen MYT
    const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + n;
    const yy = Math.floor(total / 12);
    const mm = total - yy * 12;
    const dim = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    const day = Math.min(d.getUTCDate(), dim);
    return Date.UTC(yy, mm, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()) - MYT_OFFSET_MS;
  }

  /** Setahun penuh: titik semasa sekurang-kurangnya 365 hari selepas titik pertama. */
  private analemmaComplete(): boolean {
    return this.anActive && this.anPts.length > 0 && this.analemmaMsAt(this.anIdx) - this.anStartMs >= AN_YEAR_DAYS * MS_PER_DAY;
  }

  private analemmaWipe() {
    this.anPts = [];
    this.anActive = false;
    this.anRunning = false;
    this.anIdx = 0;
    this.anGeo.setDrawRange(0, 0);
    this.anLastGeo.setDrawRange(0, 0);
    this.anMonGeo.setDrawRange(0, 0);
    this.anMonthLbl = [];
    this.anLblAng = [];
    this.anLastMonthKey = -1;
    this.anGroup.visible = false;
    for (const el of this.anLblEls) el.style.display = "none";
  }

  /** Sesi analema sedang berjalan (belum setahun): pratetap kamera dikunci pada Earth Close-up (Sun). */
  private analemmaLocked(): boolean {
    return this.anActive && !this.analemmaComplete();
  }

  /**
   * Dipanggil setiap bingkai. Masa dihentikan; setiap AN_STEP_SEC saat tarikh dianjak ke titik seterusnya
   * (jam MYT sama), satu titik direkod. Berhenti sendiri apabila cukup setahun. Mengembalikan true jika titik ditambah.
   */
  private analemmaTick(dt: number): boolean {
    if (!this.anActive || this.analemmaComplete()) {
      this.anRunning = false;
      return false;
    }
    if (!this.anRunning) return false;
    this.anAcc += dt; // dt dihadkan 0.1s/bingkai, jadi tab latar belakang tidak melangkau titik
    if (this.anAcc < AN_STEP_SEC / this.anMul) return false;
    this.anAcc = 0;
    const ms = this.analemmaMsAt(this.anIdx + 1);
    this.t = (ms - EPOCH_MS) / MS_PER_DAY;
    this.anIdx++;
    this.analemmaRecord(ms);
    if (this.analemmaComplete()) this.anRunning = false;
    return true;
  }

  /**
   * Titik sub-solar pada cap masa ms: latitud geodetik = deklinasi Matahari, longitud = RA Matahari − GMST
   * (sama seperti pengiraan "Matahari tepat di atas" dan pemetaan penanda sub-solar). Persamaan masa
   * = 4 min/° × (longitud sub-solar bagi Matahari min − longitud sub-solar sebenar).
   */
  private analemmaRecord(ms: number) {
    if (this.anPts.length >= AN_MAX) return;
    const ss = sunState((ms - EPOCH_MS) / MS_PER_DAY);
    const eps = EARTH.obliquity;
    const ra = Math.atan2(Math.cos(eps) * Math.sin(ss.lon), Math.cos(ss.lon));
    const lat = Math.asin(Math.sin(eps) * Math.sin(ss.lon));
    const lon = wrapPi(ra - gmstRad(ms));
    const utH = ((((ms % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY) / 3_600_000);
    const eotMin = 4 * wrap180((12 - utH) * 15 - lon / DEG);
    this.anPts.push({ ms, lat: lat / DEG, lon: lon / DEG, eotMin });

    const n = this.anPts.length;
    const p = geodeticPoint(lat, lon, AN_LIFT);
    const pos = this.anGeo.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(n - 1, p.x, p.y, p.z);
    pos.needsUpdate = true;
    this.anGeo.setDrawRange(0, n);
    const lp = this.anLastGeo.attributes.position as THREE.BufferAttribute;
    lp.setXYZ(0, p.x, p.y, p.z);
    lp.needsUpdate = true;
    this.anLastGeo.setDrawRange(0, 1);

    // hanya titik bertarikh 1hb (MYT) ditandakan dan dilabel, cth. "Jan 2026"; titik mula yang bukan 1hb tidak dilabel
    const dd = new Date(ms + MYT_OFFSET_MS);
    const key = dd.getUTCFullYear() * 12 + dd.getUTCMonth();
    if (dd.getUTCDate() === 1 && key !== this.anLastMonthKey && this.anMonthLbl.length < AN_MON_MAX) {
      this.anLastMonthKey = key;
      const k = this.anMonthLbl.length;
      this.anMonthLbl.push({ pos: p.clone(), text: `${AN_MONTHS[dd.getUTCMonth()]} ${dd.getUTCFullYear()}`, idx: n - 1 });
      const mp = this.anMonGeo.attributes.position as THREE.BufferAttribute;
      mp.setXYZ(k, p.x, p.y, p.z);
      mp.needsUpdate = true;
      this.anMonGeo.setDrawRange(0, k + 1);
    }
  }

  /**
   * Label bulan (HTML) di titik permulaan setiap bulan (sentiasa dipaparkan semasa jejak, tidak bergantung pada togol Labels);
   * disembunyikan jika di belakang Bumi / kamera di dalam Bumi.
   * Setiap label diletakkan pada kedudukan (16 arah calon di sekeliling titik) yang TIDAK bertindih dengan garisan/titik
   * analema (diunjur ke skrin) dan tidak bertindih dengan label bulan lain; arah luar gelung diutamakan.
   */
  private updateAnalemmaLabels(show: boolean) {
    const n = this.anMonthLbl.length;
    while (this.anLblEls.length < n) {
      const d = document.createElement("div");
      d.className = "sim-label an-month";
      d.style.color = "#ffd24a";
      d.style.fontWeight = "700";
      d.style.fontSize = "12px";
      d.style.textShadow = "0 0 3px #000, 0 0 6px #000";
      d.style.pointerEvents = "none";
      d.style.whiteSpace = "nowrap";
      d.style.display = "none";
      this.labelWrap.appendChild(d);
      this.anLblEls.push(d);
    }
    const on = show && this.preset !== "klsky" && !this.insideEarth && this.earthMesh.visible;
    if (on) this.earthMesh.updateWorldMatrix(true, false);
    const w = this.o.host.clientWidth;
    const h = this.o.host.clientHeight;
    const cam = this.camera.position;

    // 1) unjurkan semua titik analema ke koordinat skrin (px) + pusat gelung
    const np = this.anPts.length;
    let ccx = 0;
    let ccy = 0;
    let cc = 0;
    if (on && n > 0) {
      const posAttr = this.anGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < np; i++) {
        this.anLblV.fromBufferAttribute(posAttr, i);
        const v = this.earthMesh.localToWorld(this.anLblV);
        const front = v.x * (cam.x - v.x) + v.y * (cam.y - v.y) + v.z * (cam.z - v.z) > 0;
        const p = this.proj(v);
        if (front && !p.behind) {
          const px = (p.x * 0.5 + 0.5) * w;
          const py = (-p.y * 0.5 + 0.5) * h;
          this.anPx[i * 2] = px;
          this.anPx[i * 2 + 1] = py;
          this.anPxOk[i] = 1;
          ccx += px;
          ccy += py;
          cc++;
        } else {
          this.anPxOk[i] = 0;
        }
      }
      if (cc > 0) {
        ccx /= cc;
        ccy /= cc;
      }
    }

    // 2) letak setiap label di calon arah yang paling kurang bertindih
    const NDIR = 16;
    const GAP = 12; // jarak minimum tepi label dari titik penanda (px)
    const MARGIN = 5; // kelegaan tambahan di sekeliling label terhadap garisan (px)
    const placed: number[] = []; // [x0,y0,x1,y1, ...] label yang telah diletakkan
    while (this.anLblAng.length < n) this.anLblAng.push(-1);

    for (let i = 0; i < this.anLblEls.length; i++) {
      const el = this.anLblEls[i];
      if (!on || i >= n) {
        el.style.display = "none";
        continue;
      }
      const m = this.anMonthLbl[i];
      if (!this.anPxOk[m.idx]) {
        el.style.display = "none";
        continue;
      }
      const ax = this.anPx[m.idx * 2];
      const ay = this.anPx[m.idx * 2 + 1];
      if (ax < 0 || ax > w || ay < 0 || ay > h) {
        el.style.display = "none";
        continue;
      }
      if (el.textContent !== m.text) el.textContent = m.text;

      const hw = (m.text.length * 7.4) / 2 + 3; // anggaran separuh lebar label (12px, tebal)
      const hh = 9; // separuh tinggi label
      // arah "luar gelung" (menjauhi pusat jejak) sebagai keutamaan
      let ox = ax - ccx;
      let oy = ay - ccy;
      const ol = Math.hypot(ox, oy);
      if (ol > 1e-3) {
        ox /= ol;
        oy /= ol;
      } else {
        ox = 0;
        oy = -1;
      }

      let bestK = 0;
      let bestCost = Infinity;
      let bx = ax;
      let by = ay;
      for (let k = 0; k < NDIR; k++) {
        const a = (k / NDIR) * TWO_PI;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        const edge = Math.min(Math.abs(dx) < 1e-6 ? Infinity : hw / Math.abs(dx), Math.abs(dy) < 1e-6 ? Infinity : hh / Math.abs(dy));
        const off = edge + GAP;
        const cx = ax + dx * off;
        const cy = ay + dy * off;
        const x0 = cx - hw;
        const y0 = cy - hh;
        const x1 = cx + hw;
        const y1 = cy + hh;
        let cost = 0;
        // bertindih dengan garisan / titik analema
        for (let j = 0; j < np - 1; j++) {
          if (!this.anPxOk[j] || !this.anPxOk[j + 1]) continue;
          if (segHitsRect(this.anPx[j * 2], this.anPx[j * 2 + 1], this.anPx[j * 2 + 2], this.anPx[j * 2 + 3], x0 - MARGIN, y0 - MARGIN, x1 + MARGIN, y1 + MARGIN)) cost += 1000;
        }
        // bertindih dengan label bulan lain
        for (let q = 0; q < placed.length; q += 4) {
          if (x0 < placed[q + 2] + 2 && x1 > placed[q] - 2 && y0 < placed[q + 3] + 2 && y1 > placed[q + 1] - 2) cost += 600;
        }
        // keluar dari paparan
        if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) cost += 300;
        // keutamaan: luar gelung; kekal pada arah sebelumnya (elak berkelip)
        cost -= 20 * (dx * ox + dy * oy);
        if (k === this.anLblAng[i]) cost -= 25;
        if (cost < bestCost) {
          bestCost = cost;
          bestK = k;
          bx = cx;
          by = cy;
        }
      }
      this.anLblAng[i] = bestK;
      placed.push(bx - hw, by - hh, bx + hw, by + hh);
      el.style.display = "block";
      el.style.transform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  /**
   * Saiz titik tetap dalam unit dunia mengikut skala Bumi: garis pusat AN_DOT_KM (100 km) × earthK, sama untuk titik
   * merah dan bulatan putih (titik terkini; dilukis di atas supaya titik sebelumnya kelihatan seperti jejak di belakangnya).
   * Dengan sizeAttenuation, PointsMaterial.size ialah garis pusat dunia ÷ tan(fov/2) (piksel = size × H/2 ÷ kedalaman),
   * jadi titik mengecil/membesar bersama Bumi apabila kamera dijauhkan/didekatkan dan kekal sama saiz relatif kepada Bumi
   * (Real ↔ Enhanced turut diskalakan melalui earthK).
   */
  private updateAnalemmaVisual() {
    const show = this.anPts.length > 0;
    this.anGroup.visible = show;
    if (!show) {
      this.updateAnalemmaLabels(false);
      return;
    }
    const dWorld = (AN_DOT_KM / KM_PER_UNIT) * this.earthK;
    const tanHalf = Math.max(Math.tan((this.camera.fov * DEG) / 2), 1e-4);
    this.anDotMat.size = this.anLastMat.size = dWorld / tanHalf;
    this.anMonMat.size = (dWorld / tanHalf) * 1.6;
    const dt = !this.insideEarth;
    this.anDotMat.depthTest = this.anLastMat.depthTest = this.anLineMat.depthTest = this.anMonMat.depthTest = dt;
    this.anLine.visible = this.anShowLine && this.anPts.length > 1;
    this.updateAnalemmaLabels(true);
  }

  private analemmaInfo(): AnalemmaInfo {
    const last = this.anPts.length ? this.anPts[this.anPts.length - 1] : null;
    const complete = this.analemmaComplete();
    return {
      active: this.anActive,
      freq: this.anFreq,
      startMs: this.anStartMs,
      count: this.anPts.length,
      spanDays: last ? (last.ms - this.anStartMs) / MS_PER_DAY : 0,
      complete,
      last,
      nextMs: this.anActive && !complete ? this.analemmaMsAt(this.anIdx + 1) : null,
      showLine: this.anShowLine,
      speedMul: this.anMul,
      running: this.anActive && this.anRunning,
    };
  }

  // ================= garisan gerhana =================
  private buildEclipseLines() {
    const g = new THREE.Group();
    g.visible = false;
    const unit: THREE.Vector3[] = [];
    for (let i = 0; i < 96; i++) unit.push(new THREE.Vector3(Math.cos((i / 96) * TWO_PI), Math.sin((i / 96) * TWO_PI), 0));
    const ringGeo = new THREE.BufferGeometry().setFromPoints(unit);
    const mkRing = (color: number, opacity: number) => {
      const r = new THREE.LineLoop(ringGeo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }));
      r.renderOrder = 998;
      r.frustumCulled = false;
      return r;
    };
    // garis bulatan kuning di permukaan Bumi (segmen terputus jika bayang separuh di luar Bumi)
    const mkCurve = (color: number, opacity: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ECL_CURVE_N * 2 * 3), 3));
      geo.setDrawRange(0, 0);
      const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      l.frustumCulled = false;
      l.renderOrder = 998;
      return l;
    };
    const mkAxis = (color: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
      const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
      l.frustumCulled = false;
      return l;
    };
    const mkFrustum = (color: number, opacity: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((ECL_SEG + 1) * 2 * 3), 3));
      const idx: number[] = [];
      for (let i = 0; i < ECL_SEG; i++) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }));
      m.frustumCulled = false;
      return m;
    };
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffd24a, side: THREE.DoubleSide });

    this.eclSolar = {
      axis: mkAxis(0xffd24a),
      pen: mkFrustum(0xffd24a, 0.1),
      umb: mkFrustum(0xff5a3c, 0.35),
      penRing: mkCurve(0xffd24a, 0.95),
      umbRing: mkCurve(0xffe566, 1),
      dot: new THREE.Mesh(new THREE.CircleGeometry(1, 32), dotMat),
    };
    this.eclSolar.dot.frustumCulled = false;
    this.eclLunar = {
      visRing: undefined as unknown as THREE.LineLoop,
      axis: mkAxis(0xb98cff),
      penRing: mkRing(0xff9a4a, 0.9),
      umbRing: mkRing(0xff4d4d, 1),
      umbDisc: new THREE.Mesh(
        new THREE.CircleGeometry(1, 64),
        new THREE.MeshBasicMaterial({ color: 0xff4d4d, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
      ),
    };
    this.eclLunar.umbDisc.frustumCulled = false;
    {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < 128; i++) pts.push(new THREE.Vector3());
      const vr = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.95, depthWrite: false }));
      vr.frustumCulled = false;
      vr.renderOrder = 998;
      this.eclLunar.visRing = vr;
    }
    g.add(...Object.values(this.eclSolar), ...Object.values(this.eclLunar));
    this.eclGrp = g;
    this.scene.add(g);
  }

  /** Isi bucu kon (frustum) daripada bulatan (c0, r0) ke (c1, r1) berserenjang dengan paksi ax. */
  private setFrustum(m: THREE.Mesh, c0: THREE.Vector3, r0: number, c1: THREE.Vector3, r1: number, ax: THREE.Vector3) {
    const e1 = this.eclE1.crossVectors(ax, Math.abs(ax.y) < 0.9 ? AXIS_Y : AXIS_X).normalize();
    const e2 = this.eclE2.crossVectors(ax, e1);
    const pa = m.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i <= ECL_SEG; i++) {
      const th = (i / ECL_SEG) * TWO_PI;
      const cx = Math.cos(th);
      const sx = Math.sin(th);
      const dx = e1.x * cx + e2.x * sx;
      const dy = e1.y * cx + e2.y * sx;
      const dz = e1.z * cx + e2.z * sx;
      pa.setXYZ(2 * i, c0.x + dx * r0, c0.y + dy * r0, c0.z + dz * r0);
      pa.setXYZ(2 * i + 1, c1.x + dx * r1, c1.y + dy * r1, c1.z + dz * r1);
    }
    pa.needsUpdate = true;
  }

  private placeRing(ring: THREE.Object3D, center: THREE.Vector3, normal: THREE.Vector3, r: number) {
    ring.position.copy(center);
    ring.quaternion.setFromUnitVectors(AXIS_Z, normal);
    ring.scale.set(r, r, 1);
  }

  /** Persilangan sinar (o + t·d, t > 0) dengan elipsoid Bumi sebenar (a, b, paksi kutub); pulangkan t masuk atau -1 jika tiada. */
  private rayEllipsoid(o: THREE.Vector3, d: THREE.Vector3): number {
    const p = this.earthAxis;
    const ia = 1 / EARTH_A;
    const k = 1 / EARTH_B - ia;
    const od = o.dot(p) * k;
    const dd = d.dot(p) * k;
    const ox = o.x * ia + p.x * od, oy = o.y * ia + p.y * od, oz = o.z * ia + p.z * od;
    const dx = d.x * ia + p.x * dd, dy = d.y * ia + p.y * dd, dz = d.z * ia + p.z * dd;
    const A = dx * dx + dy * dy + dz * dz;
    const B = ox * dx + oy * dy + oz * dz;
    const Cc = ox * ox + oy * oy + oz * oz - 1;
    const disc = B * B - A * Cc;
    if (disc < 0 || A < 1e-18) return -1;
    const t = (-B - Math.sqrt(disc)) / A;
    return t > 0 ? t : -1;
  }

  /**
   * Garis sempadan kon bayang (penumbra: tanS = tan1, arah mengembang; umbra: tanS = −tan2, arah menirus) pada permukaan Bumi.
   * Setiap penjana kon dari had Bulan disilangkan dengan elipsoid sebenar, dipetakan ke Bumi paparan (× earthK).
   */
  private updateSurfaceCurve(line: THREE.LineSegments, C: THREE.Vector3, a: THREE.Vector3, tanS: number, kE: number) {
    const e1 = this.eclE1.crossVectors(a, Math.abs(a.y) < 0.9 ? AXIS_Y : AXIS_X).normalize();
    const e2 = this.eclE2.crossVectors(a, e1);
    const pos = line.geometry.attributes.position as THREE.BufferAttribute;
    const N = ECL_CURVE_N;
    const hits: (THREE.Vector3 | null)[] = [];
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TWO_PI;
      const ex = e1.x * Math.cos(th) + e2.x * Math.sin(th);
      const ey = e1.y * Math.cos(th) + e2.y * Math.sin(th);
      const ez = e1.z * Math.cos(th) + e2.z * Math.sin(th);
      this.eclO.set(C.x + ex * MOON_R, C.y + ey * MOON_R, C.z + ez * MOON_R);
      this.eclD.set(a.x + ex * tanS, a.y + ey * tanS, a.z + ez * tanS);
      const t = this.rayEllipsoid(this.eclO, this.eclD);
      hits.push(t > 0 ? this.eclH.copy(this.eclO).addScaledVector(this.eclD, t).multiplyScalar(kE * 1.004).clone() : null);
    }
    let n = 0;
    for (let i = 0; i < N; i++) {
      const h0 = hits[i];
      const h1 = hits[(i + 1) % N];
      if (!h0 || !h1) continue;
      pos.setXYZ(n++, h0.x, h0.y, h0.z);
      pos.setXYZ(n++, h1.x, h1.y, h1.z);
    }
    pos.needsUpdate = true;
    line.geometry.setDrawRange(0, n);
    line.visible = n > 0;
  }

  /**
   * Garisan gerhana. Semua geometri (paksi, sudut kon, jejari umbra/penumbra, titik bayang) dikira daripada
   * kedudukan & saiz SEBENAR, juga dalam mod Enhanced. Hanya pemetaan paparan yang berbeza: titik di sekitar Bumi
   * diskalakan dengan earthK (pusat Bumi) dan titik di sekitar Bulan dengan moonK (pusat Bulan) supaya
   * bintik/gelang sepadan dengan Bumi & Bulan yang diperbesar.
   */
  private updateEclipseLines(sunDistKm: number) {
    const on = this.toggles.eclipseLines && this.preset !== "klsky";
    let solarK: SolarKind = "none";
    let lunarK: LunarKind = "none";
    if (on) {
      const mk = this.moonKm;
      if (Math.abs(Math.asin(mk.y / mk.length())) / DEG < 1.9) {
        const sunKm = this.ecSun.copy(this.sunDir).multiplyScalar(sunDistKm);
        solarK = solarGlobal(sunKm, mk).kind;
        lunarK = lunarShadow(sunKm, mk).kind;
      }
    }
    const S = this.eclSolar;
    const L = this.eclLunar;
    for (const o of Object.values(S)) o.visible = solarK !== "none";
    for (const o of Object.values(L)) o.visible = lunarK !== "none";
    this.eclGrp.visible = solarK !== "none" || lunarK !== "none";
    if (!this.eclGrp.visible) return;

    const real = this.scaleMode === "real";
    const kE = this.earthK;
    const kM = this.moonR / MOON_R;
    const C = this.moonU;

    if (solarK !== "none") {
      const Sr = this.sunRealU;
      const a = this.eclA.subVectors(C, Sr);
      const D = a.length();
      a.divideScalar(D); // paksi bayang sebenar: Matahari → Bulan → Bumi
      const zE = -C.dot(a);
      const s1 = (SUN_R + MOON_R) / D;
      const s2 = (SUN_R - MOON_R) / D;
      const tan1 = s1 / Math.sqrt(1 - s1 * s1); // separuh sudut penumbra
      const tan2 = s2 / Math.sqrt(1 - s2 * s2); // separuh sudut umbra
      // kon & paksi berhenti di permukaan Bumi (paparan), tidak menembusi ke dalam Bumi
      let Lend = Math.max(zE, 0) + this.earthR * 1.5;
      {
        const tHit = this.rayEllipsoid(this.eclT.copy(C).multiplyScalar(1 / kE), a);
        if (tHit > 0) Lend = tHit * kE;
      }
      const col = solarK === "total" ? 0xff5a3c : solarK === "annular" ? 0xffa24d : 0xffd24a;
      (S.axis.material as THREE.LineBasicMaterial).color.setHex(col);
      (S.umb.material as THREE.MeshBasicMaterial).color.setHex(solarK === "annular" ? 0xffa24d : 0xff5a3c);
      (S.dot.material as THREE.MeshBasicMaterial).color.setHex(col);

      // 1) paksi bayang (mod Enhanced: bermula 2000 unit sebelum Bulan kerana Matahari paparan tidak berada pada paksi sebenar)
      const end = this.eclC1.copy(C).addScaledVector(a, Lend);
      const from = real ? this.eclP0.copy(this.sunMesh.position) : this.eclP0.copy(C).addScaledVector(a, -Math.min(D, 2000));
      const ap = S.axis.geometry.attributes.position as THREE.BufferAttribute;
      ap.setXYZ(0, from.x, from.y, from.z);
      ap.setXYZ(1, end.x, end.y, end.z);
      ap.needsUpdate = true;

      // 2) kon penumbra (melebar) & umbra (menirus; berhenti di puncak jika sebelum Bumi → antumbra)
      this.setFrustum(S.pen, C, MOON_R, end, MOON_R + Lend * tan1, a);
      const Lu = tan2 > 0 ? Math.min(Lend, MOON_R / tan2) : Lend;
      const endU = this.eclP0.copy(C).addScaledVector(a, Lu);
      this.setFrustum(S.umb, C, MOON_R, endU, Math.max(0, MOON_R - Lu * tan2), a);

      // 3) garis bulatan kuning di permukaan Bumi: kawasan gerhana (penumbra) dan lorong umbra/antumbra
      const P0 = this.eclP0.copy(C).addScaledVector(a, zE);
      const gR = P0.length(); // jarak paksi sebenar dari pusat Bumi
      const dTest = !this.insideEarth;
      (S.penRing.material as THREE.LineBasicMaterial).depthTest = dTest;
      (S.umbRing.material as THREE.LineBasicMaterial).depthTest = dTest;
      this.updateSurfaceCurve(S.penRing, C, a, tan1, kE);
      if (solarK === "partial") S.umbRing.visible = false;
      else this.updateSurfaceCurve(S.umbRing, C, a, -tan2, kE);
      if (gR < EARTH_A) {
        const sHit = zE - Math.sqrt(EARTH_A * EARTH_A - gR * gR); // titik permukaan sebenar terdekat dengan Bulan
        const hit = this.eclT.copy(C).addScaledVector(a, sHit).multiplyScalar(kE).addScaledVector(a, -this.earthR * 0.003);
        const minR = this.earthR * 0.012;
        const r = solarK === "partial" ? minR : Math.max(Math.abs(MOON_R - sHit * tan2) * kE, minR);
        this.placeRing(S.dot, hit, a, r);
      } else {
        S.dot.visible = false;
      }
    }

    if (lunarK !== "none") {
      const u = this.eclA.copy(this.sunDir).negate(); // paksi bayang Bumi (menjauhi Matahari)
      const Sd = this.sunRealU.length();
      const Re = EARTH_A * SHADOW_ENLARGE;
      const z = C.dot(u);
      const s1 = (SUN_R + Re) / Sd;
      const s2 = (SUN_R - Re) / Sd;
      const ru = Math.max(Re - z * (s2 / Math.sqrt(1 - s2 * s2)), 1e-4);
      const rp = Math.max(Re + z * (s1 / Math.sqrt(1 - s1 * s1)), 1e-4);
      const ap = L.axis.geometry.attributes.position as THREE.BufferAttribute;
      const tip = this.eclC1.copy(u).multiplyScalar(Math.max(z, 0) * 1.3 + this.earthR);
      // paksi bermula di permukaan Bumi (bukan pusat) supaya tidak menembusi ke dalam Bumi
      const r0 = this.earthRadiusToward(u);
      ap.setXYZ(0, u.x * r0, u.y * r0, u.z * r0);
      ap.setXYZ(1, tip.x, tip.y, tip.z);
      ap.needsUpdate = true;
      // gelang pada satah Bulan, dipetakan ke Bulan paparan: pusat Bulan + (titik − pusat Bulan) × kM
      const center = this.eclT.copy(u).multiplyScalar(z).sub(C).multiplyScalar(kM).add(C);
      this.placeRing(L.penRing, center, u, rp * kM);
      this.placeRing(L.umbRing, center, u, ru * kM);
      this.placeRing(L.umbDisc, center, u, ru * kM);

      // garis bulatan kuning di permukaan Bumi: sempadan kawasan yang dapat melihat gerhana (Bulan di atas ufuk)
      {
        const m = this.eclH.copy(C).normalize();
        const f1 = this.eclE1.crossVectors(m, Math.abs(m.y) < 0.9 ? AXIS_Y : AXIS_X).normalize();
        const f2 = this.eclE2.crossVectors(m, f1);
        const vp = L.visRing.geometry.attributes.position as THREE.BufferAttribute;
        const n = vp.count;
        for (let i = 0; i < n; i++) {
          const th = (i / n) * TWO_PI;
          const d = this.eclD.set(
            f1.x * Math.cos(th) + f2.x * Math.sin(th),
            f1.y * Math.cos(th) + f2.y * Math.sin(th),
            f1.z * Math.cos(th) + f2.z * Math.sin(th),
          );
          const r = this.earthRadiusToward(d) * 1.004;
          vp.setXYZ(i, d.x * r, d.y * r, d.z * r);
        }
        vp.needsUpdate = true;
        (L.visRing.material as THREE.LineBasicMaterial).depthTest = !this.insideEarth;
      }
    }
  }

  /** Kemas kini paparan sudut condong (satah orbit, garis nod, titik label) mengikut bingkai semasa. */
  private updateInclFrame() {
    const R = MOON.a / KM_PER_UNIT;
    const n = this.nTmp.copy(this.oN);
    if (n.y < 0) n.negate();
    const nd = this.ndTmp.crossVectors(n, AXIS_Y).normalize();
    const uE = this.uETmp.crossVectors(AXIS_Y, nd).normalize();
    const uO = this.uOTmp.crossVectors(n, nd).normalize();
    if (uO.dot(uE) < 0) uO.negate();
    this.inclUp = uO.y >= 0;
    this.inclOrbDisc.quaternion.setFromUnitVectors(AXIS_Z, n);
    this.inclNodeLine.quaternion.setFromUnitVectors(AXIS_X, nd);
    this.inclPts.ecl.copy(uE).multiplyScalar(-R);
    this.inclPts.orb.copy(uO).multiplyScalar(-R);
    this.inclPts.node.copy(nd).multiplyScalar(R * 1.2);
  }

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = Math.min(3600, (now - this.last) / 1000);
    const dt = Math.min(0.1, raw);
    this.last = now;
    // Pada kelajuan masa nyata (1×) ikut jam dinding sepenuhnya walaupun bingkai terlewat (cth. tab di latar belakang)
    const adv = this.speed <= REALTIME_DPS * 1.001 ? raw : dt;
    if (this.playing && !this.analemmaLocked()) this.t += this.dir * this.speed * adv; // analema: masa dihentikan
    const anHit = this.anActive ? this.analemmaTick(dt) : false;
    this.step(dt);
    this.render();
    if (anHit) this.emit(true);
    else if (now - this.lastEmit > 80) this.emit(false);
  };

  private step(dt: number) {
    const t = this.t;
    this.computeOrbitFrame(t);
    this.updateOrbitPath(t);
    if (this.toggles.inclination) this.updateInclFrame();
    const ms = moonState(t, this.moonKm);
    const ss = sunState(t);
    this.moonU.copy(this.moonKm).multiplyScalar(1 / KM_PER_UNIT);
    this.sunDir.set(Math.cos(ss.lon), 0, -Math.sin(ss.lon));
    this.sunRealU.copy(this.sunDir).multiplyScalar(ss.r / KM_PER_UNIT);
    this.toSun.subVectors(this.sunRealU, this.moonU).normalize();

    // Matahari (paparan)
    const real = this.scaleMode === "real";
    const sunDist = real ? ss.r / KM_PER_UNIT : (ENH.sunDist * ss.r) / EARTH.a;
    const sunR = real ? SUN_R : ENH.sunR;
    this.sunMesh.position.copy(this.sunDir).multiplyScalar(sunDist);
    this.sunMesh.scale.setScalar(sunR);
    this.updateEarthOrbitPath(t, real);
    this.earthOrbitLine.position.copy(this.sunMesh.position).sub(this.eoSb); // garis berpusat pada Matahari semasa
    this.sunGlow.position.copy(this.sunMesh.position);
    this.sunGlow.scale.setScalar(sunR * 7);
    this.sunMat.uniforms.uTime.value += dt;

    // Bumi: putaran mengikut GMST sebenar bagi tarikh & masa simulasi.
    // Paksi +x = ekuinoks vernal; meridian Greenwich (lon 0 tekstur) berada pada +x
    // apabila rotation.y = 0, jadi rotation.y = GMST meletakkan Greenwich dengan betul
    // terhadap Matahari (yang berada pada longitud ekliptik sebenar).
    if (this.toggles.rotateEarth) {
      const spin = gmstRad(EPOCH_MS + t * MS_PER_DAY);
      if (this.pinned && !this.tween) {
        const dSpin = wrapPi(spin - this.earthMesh.rotation.y);
        this.camera.position.applyAxisAngle(this.earthAxis, dSpin);
        this.controls.target.applyAxisAngle(this.earthAxis, dSpin);
      }
      this.earthMesh.rotation.y = spin;
    }
    (this.earthMat.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    // gerhana Matahari: Bulan sebagai penghalang cahaya Matahari di permukaan Bumi (geometri yang dipaparkan)
    // Gerhana mesti ikut geometri SEBENAR walaupun dalam mod Enhanced (Bulan/Matahari/Bumi diperbesar hanya untuk paparan).
    // Fragmen Bumi berada pada earthK × kedudukan sebenar, dan litupan ialah ukuran serupa-bentuk (similarity) —
    // jadi menskalakan Matahari & Bulan sebenar dengan earthK memberi hasil yang sama seperti pada Bumi bersaiz sebenar.
    const kE = this.earthK;
    (this.earthMat.uniforms.uSunPos.value as THREE.Vector3).copy(this.sunRealU).multiplyScalar(kE);
    this.earthMat.uniforms.uSunRad.value = SUN_R * kE;
    (this.earthMat.uniforms.uMoonPos.value as THREE.Vector3).copy(this.moonU).multiplyScalar(kE);
    this.earthMat.uniforms.uMoonRad.value = MOON_R * kE;

    this.updateKlBodies();

    // Bulan: putaran segerak (tidal locking)
    const spin = ms.meanLon + Math.PI; // putaran seragam = longitud min Bulan; libration timbul daripada orbit sebenar
    this.moonMesh.position.copy(this.moonU);
    this.moonMesh.rotation.y = spin;
    this.miniMoon.rotation.y = spin;
    for (const m of [this.moonMat, this.miniMat]) {
      (m.uniforms.uSunDir.value as THREE.Vector3).copy(this.toSun);
      // Gerhana Bulan mengikut geometri SEBENAR (juga dalam mod Enhanced). Shader mengira titik permukaan
      // P = uMoonCenter + N × uMoonRad daripada uniform (bukan kedudukan bucu yang dipaparkan), jadi memberi
      // Bulan, Matahari dan Bumi bersaiz sebenar di sini menghasilkan bayang sebenar pada Bulan yang diperbesar.
      (m.uniforms.uMoonCenter.value as THREE.Vector3).copy(this.moonU);
      m.uniforms.uMoonRad.value = MOON_R;
      (m.uniforms.uSunPos.value as THREE.Vector3).copy(this.sunRealU);
      m.uniforms.uSunRad.value = SUN_R;
      m.uniforms.uEarthRad.value = EARTH_A * SHADOW_ENLARGE; // bayang Bumi
    }

    // garis bantu
    this.moonRing.position.copy(this.moonU);
    this.moonRing.quaternion.setFromUnitVectors(AXIS_Z, this.toSun);
    this.orientEarthRing();
    this.moonRing.visible = this.earthRing.visible = this.toggles.terminator;
    this.eclipticDisc.visible = this.toggles.ecliptic;
    this.inclGroup.visible = this.toggles.inclination;
    if (this.toggles.inclination) this.updateInclAngle();
    this.sunLine.visible = this.moonLine.visible = this.toggles.guides;
    if (this.toggles.guides) {
      // Garisan bermula di permukaan Bumi (bukan pusat) supaya bahagian di dalam Bumi tersembunyi
      const sp = this.sunMesh.position;
      const sDir = this.lineDirS.copy(sp).normalize();
      const sR = this.earthRadiusToward(sDir);
      this.lineStartS.copy(sDir).multiplyScalar(sR);
      const sa = this.sunLine.geometry.attributes.position as THREE.BufferAttribute;
      sa.setXYZ(0, this.lineStartS.x, this.lineStartS.y, this.lineStartS.z);
      sa.setXYZ(1, sp.x, sp.y, sp.z);
      sa.needsUpdate = true;
      const mDir = this.lineDirM.copy(this.moonU).normalize();
      const mR = this.earthRadiusToward(mDir);
      this.lineStartM.copy(mDir).multiplyScalar(mR);
      const ma = this.moonLine.geometry.attributes.position as THREE.BufferAttribute;
      ma.setXYZ(0, this.lineStartM.x, this.lineStartM.y, this.lineStartM.z);
      ma.setXYZ(1, this.moonU.x, this.moonU.y, this.moonU.z);
      ma.needsUpdate = true;
    }

    // penanda titik sub-solar & sub-lunar (mengikut togol "Garis panduan"); bertindih apabila Bulan Baru
    this.earthLines.visible = this.toggles.earthLines;
    this.klFlag.visible = this.toggles.klFlag;
    this.subSolar.visible = this.subLunar.visible = this.toggles.guides;
    if (this.toggles.guides) {
      if (this.insideEarth) {
        // Kamera di dalam Bumi: bulatan diletakkan tepat di hujung garisan yang menyentuh permukaan Bumi
        this.subSolar.position.copy(this.lineStartS);
        this.subSolar.quaternion.setFromUnitVectors(AXIS_Z, this.lineDirS);
        this.subSolar.scale.setScalar(0.2 * this.earthK);
        this.subLunar.position.copy(this.lineStartM);
        this.subLunar.quaternion.setFromUnitVectors(AXIS_Z, this.lineDirM);
        this.subLunar.scale.setScalar(0.2 * this.earthK);
      } else {
        this.placeSurfaceMark(this.subSolar, this.sunDir, 0.2, 0.01);
        this.placeSurfaceMark(this.subLunar, this.moonDirTmp.copy(this.moonU).normalize(), 0.2, 0.02);
      }
      // Dari dalam Bumi: lukis di atas kulit Bumi (tanpa ujian kedalaman) dan dua belah muka
      for (const mk of [this.subSolar, this.subLunar]) {
        const mesh = mk.children[0] as THREE.Mesh;
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.depthTest = !this.insideEarth;
        mat.side = this.insideEarth ? THREE.DoubleSide : THREE.FrontSide;
        mesh.renderOrder = this.insideEarth ? 10 : 0;
      }
    }

    // KL Sky View: sembunyikan Bumi & alat bantu angkasa, tunjukkan tanah/kompas
    {
      const kl = this.preset === "klsky";
      this.earthMesh.visible = !kl;
      this.klGround.visible = kl;
      for (const sp of this.klCompass) sp.visible = kl;
      this.orbitLine.visible = !kl && this.toggles.moonOrbit;
      this.earthOrbitLine.visible = !kl && this.toggles.earthOrbit;
      if (kl) {
        this.moonRing.visible = this.earthRing.visible = this.eclipticDisc.visible = false;
        this.sunLine.visible = this.moonLine.visible = this.inclGroup.visible = false;
        this.subSolar.visible = this.subLunar.visible = false;
      }
      if (kl !== this.klWasActive) {
        this.klWasActive = kl;
        if (!kl) this.renderer.setClearColor(0x02030a, 1);
      }
    }

    this.updateEclipseLines(ss.r);

    // ---- kamera ----
    const sunLon = ss.lon;
    const dLon = wrapPi(sunLon - this.lastSunLon);
    this.lastSunLon = sunLon;
    const moonDelta = this.tmp2.subVectors(this.moonU, this.lastMoonU);
    const moonDeltaOk = this.lastMoonU.lengthSq() > 0;
    const md = moonDeltaOk ? moonDelta.clone() : new THREE.Vector3();
    const prevMoonU = this.lockPrev.copy(this.lastMoonU);
    this.lastMoonU.copy(this.moonU);

    // Had zum masuk mengikut pivot: Earth View/Earth Close-up berpusat pada Bumi dan boleh menembusi permukaan hingga ≈ 50 km
    // dari pusat; Bulan tidak boleh ditembusi; Free View menghampiri sehingga ≈ 30 km daripada pivot (satah dekat kamera ialah 10 km)
    if (this.preset !== "earth" || this.pivotKeep) this.controls.panSpeed = 1; // dilaras hanya dalam Earth View (earthPanSpeed)
    this.controls.minDistance = this.pivotKeep
      ? this.pivotKeep === "earth"
        ? 0.05
        : this.bodyRadius(this.pivotKeep) * 1.05
      : this.preset === "earth" || this.preset === "earthclose" || this.preset === "earthsun"
        ? 0.05 // boleh menembusi permukaan dan menghampiri teras Bumi
        : this.preset === "moon" || this.preset === "moonview"
          ? this.moonR * 1.05
          : this.preset === "custom"
            ? this.camPivot === "earth"
              ? 0.05
              : this.bodyRadius(this.camPivot) * 1.05
            : 0.03;

    if (this.anCam && !this.tween && this.preset === "free") {
      // Putar kamera mengelilingi Bumi (slerp arah) ke sisi Matahari supaya titik sub-solar di tengah paparan
      const ac = this.anCam;
      ac.t += dt / ac.dur;
      const k = Math.min(1, ac.t);
      const sm = k * k * (3 - 2 * k);
      this.anQ.setFromUnitVectors(ac.from, this.sunDir);
      this.anQi.identity().slerp(this.anQ, sm);
      this.camera.position.copy(ac.from).applyQuaternion(this.anQi).multiplyScalar(THREE.MathUtils.lerp(ac.d0, ac.d1, sm));
      this.controls.target.set(0, 0, 0);
      if (k >= 1) this.anCam = null;
    }

    if (this.tween) {
      const tw = this.tween;
      tw.t += dt / tw.dur;
      const k = Math.min(1, tw.t);
      const s = k * k * (3 - 2 * k);
      const dest = this.presetDest(tw.preset);
      this.camera.position.lerpVectors(tw.p0, dest.pos, s);
      this.controls.target.lerpVectors(tw.t0, dest.target, s);
      this.camera.fov = THREE.MathUtils.lerp(tw.f0, dest.fov, s);
      this.camera.updateProjectionMatrix();
      if (k >= 1) this.tween = null;
      if (tw.preset === "custom") {
        // sepanjang peralihan pandang ke arah objek yang dihadap; setelah tiba, pusat putaran = pivot
        this.camera.lookAt(this.controls.target);
        if (!this.tween) {
          this.controls.target.copy(this.bodyPos(this.camPivot, this.cvA));
          this.customPrev.copy(this.controls.target);
          this.customPrevOk = true;
        }
      } else if ((tw.preset === "earth" || tw.preset === "moonview") && !this.tween) this.camera.lookAt(this.controls.target);
      else this.controls.update();
    } else if (this.preset === "klsky") {
      this.updateKlSky();
    } else if (this.pivotKeep) {
      // Pusat putaran ditukar (setPivot): kamera mengikut jasad yang bergerak; orientasi relatif kekal (keepQ)
      const pv = this.bodyPos(this.pivotKeep, this.pvTmp);
      if (this.customPrevOk) this.camera.position.add(this.cvB.copy(pv).sub(this.customPrev));
      this.customPrev.copy(pv);
      this.customPrevOk = true;
      // kunci Bulan pratetap asal (Earth View / Earth Close-up berpusat Bumi; Moon View / Moon Close-up berpusat Bulan)
      const pr = this.preset;
      const lockOn = ((pr === "earth" || pr === "earthclose") && this.pivotKeep === "earth") || ((pr === "moon" || pr === "moonview") && this.pivotKeep === "moon");
      if (lockOn && moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        this.camera.position.sub(pv).applyQuaternion(this.lockQ).add(pv);
      }
      if (pr === "earthsun" && this.pivotKeep === "earth") this.camera.position.applyAxisAngle(AXIS_Y, dLon);
      this.controls.target.copy(pv);
      this.controls.update();
      this.camera.quaternion.multiply(this.keepQ);
    } else if (this.preset === "earth") {
      if (moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        this.camera.position.applyQuaternion(this.lockQ);
      }
      this.controls.panSpeed = this.earthPanSpeed();
      this.controls.update();
      this.recenterEarthPivot();
    } else if (this.preset === "earthclose") {
      // Bumi tetap di asal; kamera berputar mengelilingi Bumi mengikut arah Bulan
      if (moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        this.camera.position.applyQuaternion(this.lockQ);
      }
      this.controls.update();
    } else if (this.preset === "earthsun") {
      // Bumi tetap di asal; kamera berputar mengelilingi Bumi mengikut arah Matahari (sentiasa di sisi Matahari)
      this.camera.position.applyAxisAngle(AXIS_Y, dLon);
      this.controls.update();
    } else if (this.preset === "custom") {
      // Pusat putaran = camPivot: kamera mengikut pivot yang bergerak (kedudukan relatif kekal); arah pandang
      // dikunci pada camFace selepas controls.update() (lihat di bawah).
      const pv = this.bodyPos(this.camPivot, this.cvA);
      if (this.customPrevOk) this.camera.position.add(this.cvB.copy(pv).sub(this.customPrev));
      this.customPrev.copy(pv);
      this.customPrevOk = true;
      this.controls.target.copy(pv);
      this.controls.update();
    } else if (this.preset === "moonview" || this.preset === "moon") {
      // Kamera mengikut Bulan dan berputar mengelilinginya mengikut arah Bumi→Bulan (simetri dengan Earth Close-up):
      // pada Moon Close-up kamera kekal di sisi Bumi sehingga Bulan sentiasa dilihat dari Bumi
      const oldMoon = this.tmp.copy(this.moonU).sub(md);
      const relCam = this.camera.position.clone().sub(oldMoon);
      const relTgt = this.controls.target.clone().sub(oldMoon);
      if (moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        relCam.applyQuaternion(this.lockQ);
        relTgt.applyQuaternion(this.lockQ);
      }
      this.camera.position.copy(this.moonU).add(relCam);
      this.controls.target.copy(this.moonU).add(relTgt);
      this.controls.update();
    } else {
      if (this.preset === "sun") {
        this.camera.position.applyAxisAngle(AXIS_Y, dLon);
        this.controls.target.applyAxisAngle(AXIS_Y, dLon);
      }
      this.controls.update();
    }
    // Kamera tersuai: OrbitControls memandang pivot; ganti dengan pandangan ke camFace (kedudukan kamera tidak berubah)
    if (this.preset === "custom" && !this.tween) this.camera.lookAt(this.bodyPos(this.camFace, this.cvA));
    this.updateNearPlane();
    this.camera.updateMatrixWorld();

    this.updateInterior();
    this.updateHoverMark();
    this.updateAnalemmaVisual();
    this.updateXray();
    this.updateLabels();
  }

  /** Kamera di dalam elipsoid Bumi? Jika ya, kulit Bumi dilukis dari dalam (BackSide) supaya tekstur kelihatan; bahagian dalam kosong. */
  private updateInterior() {
    const kl = this.preset === "klsky";
    const cam = this.camera.position;
    const len = cam.length();
    const dir = this.occV.copy(cam).divideScalar(Math.max(len, 1e-9));
    this.insideEarth = !kl && len < this.earthRadiusToward(dir) * 0.9995;
    const side = this.insideEarth ? THREE.BackSide : THREE.FrontSide;
    if (this.earthMat.side !== side) this.earthMat.side = side;
    // Di dalam Bumi zum OrbitControls (berkadar dengan jarak ke pivot) tidak dapat melepasi pivot; guna zum linear sendiri
    this.controls.enableZoom = !this.insideEarth;
  }

  /** true jika Bumi (dianggap sfera, jejari maksimum) berada di antara kamera dan jasad pada p berjejari r. */
  private occludedByEarth(p: THREE.Vector3, r: number): boolean {
    if (this.insideEarth) return true; // kamera di dalam Bumi: semua jasad luar berada di sebalik kulit Bumi
    const o = this.camera.position;
    const d = this.occV.copy(p).sub(o);
    const len = d.length();
    if (len < 1e-6) return false;
    d.divideScalar(len);
    const t = -o.dot(d); // jarak sepanjang sinar ke titik terdekat dengan pusat Bumi (asalan)
    if (t <= 0 || t >= len) return false; // Bumi tidak berada di antara kamera dan jasad
    const miss2 = o.lengthSq() - t * t;
    const R = this.earthR + r;
    return miss2 < R * R;
  }

  /** true jika Bulan (sfera berjejari moonR) berada di antara kamera dan jasad pada p berjejari r. */
  private occludedByMoon(p: THREE.Vector3, r: number): boolean {
    const cam = this.camera.position;
    const d = this.occV.copy(p).sub(cam);
    const len = d.length();
    if (len < 1e-6) return false;
    d.divideScalar(len);
    const o = this.occV2.copy(cam).sub(this.moonU); // kamera relatif kepada pusat Bulan
    const t = -o.dot(d); // jarak sepanjang sinar ke titik terdekat dengan pusat Bulan
    if (t <= 0 || t >= len) return false; // Bulan tidak berada di antara kamera dan jasad
    const miss2 = o.lengthSq() - t * t;
    const R = this.moonR + r;
    return miss2 < R * R;
  }

  /** Kemas kini keterlihatan lapisan X-ray (selepas kamera dikemas kini, sebelum label & render). */
  private updateXray() {
    const on = this.toggles.xray && this.preset !== "klsky" && this.earthMesh.visible;
    this.sunOcc = on && this.occludedByEarth(this.sunMesh.position, this.sunMesh.scale.x);
    this.moonOcc = on && this.occludedByEarth(this.moonU, this.moonR);
    // Bulan sebagai penghalang: Matahari & Bumi kelihatan menerusi belakang Bulan
    const onMoon = on && this.moonMesh.visible;
    this.sunOccMoon = onMoon && this.occludedByMoon(this.sunMesh.position, this.sunMesh.scale.x);
    this.earthOccMoon = onMoon && !this.insideEarth && this.occludedByMoon(this.occO, this.earthR);
    this.sunGhost.visible = this.sunOcc || this.sunOccMoon;
    this.moonGhost.visible = this.moonOcc;
    this.earthGhost.visible = this.earthOccMoon;
    const g = on && this.toggles.guides;
    this.sunLineGhost.visible = g && this.sunLine.visible;
    this.moonLineGhost.visible = g && this.moonLine.visible;
  }

  /**
   * Earth View: pusat putaran kamera sentiasa di pusat Bumi, walaupun pengguna pan atau zum-ke-kursor.
   * OrbitControls melaksanakan pan/zum-ke-kursor dengan menggerakkan `target` (dan kamera). Di sini gerakan itu
   * ditukar kepada anjakan paparan (camera.setViewOffset): kamera dialihkan ke sisi paksi supaya Bumi kembali
   * tepat di hadapan (target = pusat Bumi), manakala imej Bumi dianjak pada skrin ke kedudukan yang sama seperti
   * selepas pan/zum. Orientasi kamera & saiz Bumi pada skrin tidak berubah, hanya pivot putaran dikunci di Bumi.
   * Anjakan disimpan dalam camera.view dan dikosongkan apabila pratetap bertukar (startTween / KL Sky).
   */
  private recenterEarthPivot() {
    const tgt = this.controls.target;
    if (tgt.lengthSq() < 1e-12) return; // target sudah di pusat Bumi; anjakan paparan (jika ada) kekal
    const cam = this.camera;
    cam.updateMatrixWorld();
    const fwd = cam.getWorldDirection(this.pivotDir);
    const c = -this.occV.copy(cam.position).dot(fwd); // kedalaman pusat Bumi sepanjang paksi pandangan
    if (c < 1e-4) return; // pusat Bumi tidak di hadapan kamera: biarkan OrbitControls
    const ndc = this.occV2.set(0, 0, 0).project(cam); // kedudukan pusat Bumi pada skrin (termasuk anjakan semasa)
    cam.position.copy(fwd).multiplyScalar(-c); // pusat Bumi kembali pada paksi pandangan, kedalaman sama
    tgt.set(0, 0, 0);
    const w = Math.max(this.o.host.clientWidth, 1);
    const h = Math.max(this.o.host.clientHeight, 1);
    cam.setViewOffset(w, h, (-ndc.x * w) / 2, (ndc.y * h) / 2, w, h);
  }

  /**
   * Kelajuan pan OrbitControls berkadar dengan jarak kamera–target. Di dalam Bumi, selepas kamera melepasi pusat
   * (atau hampir ke pusat), target hanya beberapa unit di hadapan kamera, jadi pan hampir tidak menggerakkan
   * paparan (dinding dalam Bumi beribu kali lebih jauh). Naikkan kelajuan supaya pan 1:1 pada dinding di hadapan.
   * Selagi pusat Bumi masih di hadapan kamera, recenterEarthPivot() sudah memberi pan 1:1, jadi kelajuan kekal 1.
   */
  private earthPanSpeed(): number {
    if (!this.insideEarth) return 1;
    const cam = this.camera;
    const dir = cam.getWorldDirection(this.pivotDir);
    const o = cam.position;
    const b = o.dot(dir);
    if (-b >= 1e-4) return 1; // pusat Bumi di hadapan kamera
    const R = this.earthR;
    const disc = b * b - (o.lengthSq() - R * R);
    if (disc <= 0) return 1;
    const wall = -b + Math.sqrt(disc); // jarak ke dinding dalam Bumi di hadapan
    const dT = Math.max(o.distanceTo(this.controls.target), 1e-3);
    return THREE.MathUtils.clamp(wall / dT, 1, 1e5);
  }

  private updateNearPlane() {
    const cam = this.camera.position;
    const dEarth = cam.length() - this.earthR;
    const dMoon = cam.distanceTo(this.moonU) - this.moonR;
    let near = THREE.MathUtils.clamp(Math.min(dEarth, dMoon) * 0.05, 0.01, 2);
    if (this.preset === "earth" && !this.tween) {
      near = Math.max(0.01, this.earthR * 0.001);
    }
    if (Math.abs(near - this.camera.near) / this.camera.near > 0.01) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  private proj(p: THREE.Vector3) {
    const vs = this.tmp.copy(p).applyMatrix4(this.camera.matrixWorldInverse);
    const behind = vs.z > 0;
    const depth = Math.max(Math.abs(vs.z), 1e-3);
    const n = this.tmp2.copy(p).project(this.camera);
    return { x: n.x, y: n.y, behind, depth };
  }

  private setLabel(key: LabelKey, text: string, x: number, y: number, show: boolean, force = false) {
    const el = this.labels[key];
    if (!show || (!force && !this.toggles.labels)) {
      if (this.labelText[key] !== "hidden") {
        el.style.display = "none";
        this.labelText[key] = "hidden";
      }
      return;
    }
    const changed = this.labelText[key] !== text;
    if (changed) {
      el.innerHTML = text;
      this.labelText[key] = text;
    }
    el.style.display = "block";
    if (changed) this.labelW[key] = el.offsetWidth;
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
  }

  /**
   * Label jasad (Matahari / Bumi / Bulan). Jika jasad di atas skrin, label diletakkan di bawah jasad.
   * Jika jasad tidak kelihatan pada skrin (di luar bingkai atau di belakang kamera), label bertukar menjadi
   * petunjuk arah yang melekat pada tepi skrin dengan anak panah ke arah jasad itu.
   * `avoid` mengumpul kotak petunjuk tepi yang telah diletakkan supaya petunjuk tidak bertindih.
   */
  private placeBodyLabel(
    key: LabelKey,
    name: string,
    sub: string,
    world: THREE.Vector3,
    radius: number,
    enabled: boolean,
    occText: string | null,
    avoid: number[][],
  ) {
    if (!enabled) {
      this.setLabel(key, "", 0, 0, false);
      return;
    }
    const w = this.o.host.clientWidth;
    const h = this.o.host.clientHeight;
    const halfFov = Math.tan((this.camera.fov * DEG) / 2);
    const f = h / 2 / halfFov; // piksel bagi 1 unit tangen
    const p = this.proj(world);
    // jejari kelihatan (piksel): sfera berjejari R pada jarak d → f·R/√(d²−R²)
    const d = this.camera.position.distanceTo(world);
    const rad = radius > 0 && d > radius * 1.0001 ? Math.min((f * radius) / Math.sqrt(d * d - radius * radius), 400) : 400;

    let nx = p.x;
    let ny = p.y;
    if (p.behind) {
      nx = -nx; // titik di belakang kamera diunjur songsang; balikkan supaya anak panah menunjuk ke arah sebenar
      ny = -ny;
    }
    const off = p.behind || Math.abs(nx) > 0.92 || Math.abs(ny) > 0.88;

    if (!off) {
      const text = occText ? `${name} <span>${occText}</span>` : `${name} <span>${sub}</span>`;
      const sx = (nx * 0.5 + 0.5) * w;
      const sy = Math.min((-ny * 0.5 + 0.5) * h + rad + 6, h - 28); // jangan terkeluar dari bahagian bawah skrin
      this.setLabel(key, text, sx, sy, true);
      return;
    }

    // ---- petunjuk arah di tepi skrin ----
    if (Math.hypot(nx, ny) < 1e-4) ny = -1; // betul-betul di belakang kamera: pilih arah bawah
    const m = Math.max(Math.abs(nx) / 0.9, Math.abs(ny) / 0.86, 1e-6);
    nx /= m;
    ny /= m;
    const horiz = Math.abs(nx) / 0.9 > Math.abs(ny) / 0.86;
    const arrow = horiz ? (nx > 0 ? "→" : "←") : ny > 0 ? "↑" : "↓";
    const text = nx > 0 && horiz ? `${name} ${arrow}` : `${arrow} ${name}`;

    // ukur lebar label (cache) → pastikan label tidak terkeluar dari skrin
    if (this.labelText[key] !== text) this.setLabel(key, text, 0, 0, true);
    const lw = this.labelW[key] || 90;
    const lh = 22;
    let sx = (nx * 0.5 + 0.5) * w;
    let sy = (-ny * 0.5 + 0.5) * h;
    sx = Math.min(Math.max(sx, lw / 2 + 6), Math.max(w - lw / 2 - 6, lw / 2 + 6));
    sy = Math.min(Math.max(sy, 6), Math.max(h - lh - 6, 6));

    // elak bertindih dengan petunjuk tepi lain: anjak ke dalam skrin
    const overlaps = (y: number) => avoid.some((r) => sx - lw / 2 < r[2] && sx + lw / 2 > r[0] && y < r[3] && y + lh > r[1]);
    const dir = sy > h / 2 ? -1 : 1;
    for (let i = 0; i < 6 && overlaps(sy); i++) sy += dir * (lh + 4);
    sy = Math.min(Math.max(sy, 6), Math.max(h - lh - 6, 6));
    avoid.push([sx - lw / 2, sy, sx + lw / 2, sy + lh]);

    this.setLabel(key, text, sx, sy, true);
  }

  private updateLabels() {
    const w = this.o.host.clientWidth;
    const h = this.o.host.clientHeight;
    const kl = this.preset === "klsky";
    const avoid: number[][] = [];

    // Matahari
    this.placeBodyLabel(
      "sun",
      "☀ Matahari",
      "Sun",
      this.sunMesh.position,
      this.sunMesh.scale.x,
      !(kl && this.klSunAlt < 0),
      this.sunOcc ? "di sebalik Bumi" : this.sunOccMoon ? "di sebalik Bulan" : null,
      avoid,
    );

    this.updateInclLabels(w, h);

    // Bumi (asalan scene). Nota: JANGAN hantar this.tmp sebagai titik kerana proj() menggunakannya sebagai ruang kerja.
    this.placeBodyLabel(
      "earth",
      "🌍 Bumi",
      "Earth",
      this.occO,
      this.earthR,
      this.preset !== "earth" && !kl && !this.insideEarth && this.earthMesh.visible,
      this.earthOccMoon ? "di sebalik Bulan" : null,
      avoid,
    );

    // Bulan
    this.placeBodyLabel(
      "moon",
      "🌙 Bulan",
      "Moon",
      this.moonU,
      this.moonR,
      this.preset !== "moonview" && !(kl && this.klMoonAlt < 0),
      this.moonOcc ? "di sebalik Bumi" : null,
      avoid,
    );
  }

  private updateInclAngle() {
    const i = this.inclDeg * DEG;
    const R = MOON.a / KM_PER_UNIT;
    const len = R * 1.0;
    const rho = R * 0.6;
    const sd = this.sunDir;
    const G = this.inclGeo;
    const set = (geo: THREE.BufferGeometry, k: number, x: number, y: number, z: number) => {
      (geo.attributes.position as THREE.BufferAttribute).setXYZ(k, x, y, z);
    };

    set(G.sun, 0, 0, 0, 0);
    set(G.sun, 1, sd.x * len, 0, sd.z * len);
    set(G.tilt, 0, 0, 0, 0);
    set(G.tilt, 1, sd.x * Math.cos(i) * len, -Math.sin(i) * len, sd.z * Math.cos(i) * len);

    for (let k = 0; k <= INCL_STEPS; k++) {
      const th = (i * k) / INCL_STEPS;
      set(G.arc, k, sd.x * Math.cos(th) * rho, -Math.sin(th) * rho, sd.z * Math.cos(th) * rho);
    }
    const A = G.arc.attributes.position as THREE.BufferAttribute;
    const W = G.wedge.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < INCL_STEPS; k++) {
      W.setXYZ(k * 3, 0, 0, 0);
      W.setXYZ(k * 3 + 1, A.getX(k), A.getY(k), A.getZ(k));
      W.setXYZ(k * 3 + 2, A.getX(k + 1), A.getY(k + 1), A.getZ(k + 1));
    }
    for (const g of [G.sun, G.tilt, G.arc, G.wedge]) (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    const mid = i / 2;
    this.inclPts.angle.set(sd.x * Math.cos(mid) * rho * 1.3, -Math.sin(mid) * rho * 1.3, sd.z * Math.cos(mid) * rho * 1.3);
  }

  private updateInclLabels(w: number, h: number) {
    const on = this.toggles.inclination && this.preset !== "klsky";
    const items: [LabelKey, string, THREE.Vector3, number, boolean][] = [
      ["inclAngle", `∠ ${this.inclDeg.toFixed(3)}° <span>Sudut condong orbit Bulan</span>`, this.inclPts.angle, 10, true],
      ["inclEcl", "Satah ekliptik <span>orbit Bumi–Matahari</span>", this.inclPts.ecl, this.inclUp ? -16 : 4, false],
      ["inclMoon", "Satah orbit Bulan", this.inclPts.orb, this.inclUp ? 4 : -16, false],
      ["inclNode", "Garis nod", this.inclPts.node, 4, false],
    ];
    for (const [key, text, v, dy, force] of items) {
      if (!on) {
        this.setLabel(key, "", 0, 0, false, true);
        continue;
      }
      const p = this.proj(v);
      const vis = !p.behind && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      this.setLabel(key, text, (p.x * 0.5 + 0.5) * w, (-p.y * 0.5 + 0.5) * h + dy, vis, force);
    }
  }

  private render() {
    const r = this.renderer;
    const dom = r.domElement;
    r.setScissorTest(false);
    r.setViewport(0, 0, dom.clientWidth, dom.clientHeight);
    r.render(this.scene, this.camera);

    const mr = this.o.miniEl.getBoundingClientRect();
    if (mr.width > 8 && mr.height > 8) {
      const cr = dom.getBoundingClientRect();
      const x = mr.left - cr.left;
      const y = cr.height - (mr.bottom - cr.top);
      this.miniCam.position.copy(this.moonU).multiplyScalar(-1).normalize().multiplyScalar(3.6);
      this.miniCam.up.set(0, 1, 0);
      this.miniCam.lookAt(0, 0, 0);
      this.miniCam.aspect = mr.width / mr.height;
      this.miniCam.updateProjectionMatrix();
      r.setScissorTest(true);
      r.setViewport(x, y, mr.width, mr.height);
      r.setScissor(x, y, mr.width, mr.height);
      r.render(this.miniScene, this.miniCam);
      r.setScissorTest(false);
    }
  }

  /**
   * Bingkai ufuk tempatan Kuala Lumpur (atas/timur/utara) dalam koordinat scene, serta arah, altitud & azimut
   * Matahari dan Bulan dari mata pemerhati. Bingkai khatulistiwa → scene: sama seperti Bumi (condong paksi -ε pada x).
   */
  private updateKlBodies() {
    const ms = EPOCH_MS + this.t * MS_PER_DAY;
    const a = gmstRad(ms) + this.viewLonE * DEG; // RA zenit = masa sidereal tempatan
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cp = Math.cos(this.viewLat);
    const sp = Math.sin(this.viewLat);
    const up = this.klUp.set(cp * ca, sp, -cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    const east = this.klEast.set(-sa, 0, -ca).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    const north = this.klNorth.set(-sp * ca, cp, sp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    // Kedudukan pemerhati pada elipsoid WGS-84 (latitud geodetik OBS_LAT, tinggi permukaan 0):
    // N = a/√(1 − e²sin²φ); ρ = N cosφ; z = N(1 − e²) sinφ. `up` ialah normal geodetik (bukan arah radial).
    const N = EARTH_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
    this.klSurf
      .set(N * cp * ca, N * (1 - WGS84_E2) * sp, -N * cp * sa)
      .applyAxisAngle(AXIS_X, -EARTH.obliquity)
      .multiplyScalar(this.earthK);
    this.klPos.copy(this.klSurf).addScaledVector(up, KL_EYE);
    this.klMoonDir.subVectors(this.moonU, this.klPos).normalize();
    this.klSunDir.subVectors(this.sunMesh.position, this.klPos).normalize();
    const m = this.klMoonDir;
    const s = this.klSunDir;
    this.klMoonAlt = Math.asin(THREE.MathUtils.clamp(m.dot(up), -1, 1)) / DEG;
    this.klMoonAz = wrap360(Math.atan2(m.dot(east), m.dot(north)) / DEG);
    this.klSunAlt = Math.asin(THREE.MathUtils.clamp(s.dot(up), -1, 1)) / DEG;
    this.klSunAz = wrap360(Math.atan2(s.dot(east), s.dot(north)) / DEG);
    // litupan Matahari oleh Bulan dilihat dari KL (geometri SEBENAR, juga dalam mod Enhanced) → langit menggelap ketika gerhana
    this.klReal.copy(this.klPos).multiplyScalar(1 / this.earthK);
    this.klSunVis = 1 - solarOcculation(this.klReal, this.sunRealU, SUN_R, this.moonU, MOON_R).obsc;
  }

  /** Kamera diletakkan di permukaan Kuala Lumpur dan menghala mengikut azimut/altitud pandangan. */
  private updateKlSky() {
    const up = this.klUp;
    const east = this.klEast;
    const north = this.klNorth;
    const pos = this.klPos;

    if (this.klTrack) {
      const d = this.klDir;
      if (this.klTrack === "moon") d.copy(this.klMoonDir);
      else if (this.klTrack === "sun") d.copy(this.klSunDir);
      else {
        d.copy(this.klMoonDir).add(this.klSunDir);
        if (d.lengthSq() < 1e-6) d.copy(this.klMoonDir);
        d.normalize();
      }
      // jika sasaran di bawah ufuk, hala ke arah azimutnya sedikit di atas ufuk
      this.klPitch = Math.max(Math.asin(THREE.MathUtils.clamp(d.dot(up), -1, 1)), 2 * DEG);
      this.klYaw = Math.atan2(d.dot(east), d.dot(north));
    }
    this.klPitch = THREE.MathUtils.clamp(this.klPitch, -30 * DEG, 90 * DEG);

    const cpch = Math.cos(this.klPitch);
    const dir = this.klDir
      .copy(north)
      .multiplyScalar(cpch * Math.cos(this.klYaw))
      .addScaledVector(east, cpch * Math.sin(this.klYaw))
      .addScaledVector(up, Math.sin(this.klPitch));
    // vektor kanan daripada azimut (sah juga ketika menghala tepat ke zenit, di mana dir × up = 0)
    const r = this.klR.copy(east).multiplyScalar(Math.cos(this.klYaw)).addScaledVector(north, -Math.sin(this.klYaw));
    const u = this.klU.crossVectors(r, dir);
    this.klBasis.makeBasis(r, u, this.tmp.copy(dir).negate());
    this.camera.position.copy(pos);
    this.camera.quaternion.setFromRotationMatrix(this.klBasis);
    this.controls.target.copy(pos).add(dir);
    if (Math.abs(this.camera.fov - this.klFov) > 1e-6) {
      this.camera.fov = this.klFov;
      this.camera.updateProjectionMatrix();
    }

    // tanah rata menutup segala yang di bawah ufuk
    this.klGround.position.copy(this.klSurf); // satah tangen pada titik permukaan pemerhati
    this.klGround.quaternion.setFromUnitVectors(AXIS_Z, up);

    // penanda U / T / S / B pada ufuk (saiz skrin tetap)
    const D = 2000;
    const size = D * 2 * Math.tan((this.klFov * DEG) / 2) * 0.04;
    const el = 1.5 * DEG;
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2;
      const sp = this.klCompass[i];
      sp.position
        .copy(north)
        .multiplyScalar(Math.cos(ang) * Math.cos(el))
        .addScaledVector(east, Math.sin(ang) * Math.cos(el))
        .addScaledVector(up, Math.sin(el))
        .multiplyScalar(D)
        .add(pos);
      sp.scale.set(size, size, 1);
    }

    // warna langit mengikut altitud Matahari (malam → siang)
    const f = THREE.MathUtils.smoothstep(this.klSunAlt, -12, 8) * THREE.MathUtils.smoothstep(this.klSunVis, 0, 0.3);
    this.skyCol.copy(SKY_NIGHT).lerp(SKY_DAY, f);
    this.renderer.setClearColor(this.skyCol, 1);
  }

  /**
   * Altitud topocentric pusat Bulan (darjah) relatif kepada ufuk terbit/terbenam (positif = di atas ufuk)
   * bagi pemerhati di OBS_*. Pemerhati diletakkan pada elipsoid WGS-84 dan ufuk ditakrif oleh normal
   * geodetik; paralaks terkandung secara langsung dalam vektor topocentric.
   */
  private moonAltAboveHorizon(ms: number): number {
    const v = this.riseTmp;
    moonState((ms - EPOCH_MS) / MS_PER_DAY, v); // geosentrik (km), bingkai ekliptik: x = ekuinoks vernal, y = utara, -z = longitud 90°
    const xe = v.x;
    const ye = -v.z;
    const ze = v.y;
    const ce = Math.cos(EARTH.obliquity);
    const se = Math.sin(EARTH.obliquity);
    // → bingkai khatulistiwa
    const X = xe;
    const Y = ye * ce - ze * se;
    const Z = ye * se + ze * ce;

    const lst = gmstRad(ms) + OBS_LON_E * DEG; // masa sidereal tempatan
    const cl = Math.cos(lst);
    const sl = Math.sin(lst);
    const cp = Math.cos(OBS_LAT);
    const sp = Math.sin(OBS_LAT);
    const N = WGS84_A_KM / Math.sqrt(1 - WGS84_E2 * sp * sp);
    const tx = X - N * cp * cl;
    const ty = Y - N * cp * sl;
    const tz = Z - N * (1 - WGS84_E2) * sp;
    const d = Math.hypot(tx, ty, tz);

    const sinAlt = (tx * cp * cl + ty * cp * sl + tz * sp) / d; // proj. pada normal geodetik
    const alt = Math.asin(THREE.MathUtils.clamp(sinAlt, -1, 1)) / DEG;
    const semiDiameter = Math.asin(THREE.MathUtils.clamp((MOON_R * KM_PER_UNIT) / d, -1, 1)) / DEG;
    // piawai: bahagian atas cakera menyentuh ufuk + biasan atmosfera 34′ → pusat berada pada −(0.5667° + semi-diameter)
    return alt + 0.5667 + semiDiameter;
  }

  /** Masa Bulan terbit & terbenam dalam hari MYT (00:00–24:00) yang bermula pada dayStartMs. */
  private moonRiseSet(dayStartMs: number) {
    if (dayStartMs === this.riseSetDay) return this.riseSetVal;
    const STEP = 10 * 60_000;
    const N = (24 * 3_600_000) / STEP;
    let rise: number | null = null;
    let set: number | null = null;
    let a = dayStartMs;
    let fa = this.moonAltAboveHorizon(a);
    for (let k = 1; k <= N && (rise === null || set === null); k++) {
      const b = dayStartMs + k * STEP;
      const fb = this.moonAltAboveHorizon(b);
      if ((fa < 0 && fb >= 0 && rise === null) || (fa >= 0 && fb < 0 && set === null)) {
        let lo = a;
        let hi = b;
        const rising = fa < 0;
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          const up = this.moonAltAboveHorizon(mid) >= 0;
          if (up === rising) hi = mid;
          else lo = mid;
        }
        const tHit = (lo + hi) / 2;
        if (rising) rise = tHit;
        else set = tHit;
      }
      a = b;
      fa = fb;
    }
    this.riseSetDay = dayStartMs;
    this.riseSetVal = { rise, set };
    return this.riseSetVal;
  }

  private computeInfo(): SimInfo {
    const sunDirE = this.sunDir;
    const moonDirE = this.tmp.copy(this.moonU).normalize();
    const elong = Math.acos(THREE.MathUtils.clamp(sunDirE.dot(moonDirE), -1, 1)) / DEG;
    const toEarth = this.tmp2.copy(this.moonU).multiplyScalar(-1).normalize();
    const phaseAngle = Math.acos(THREE.MathUtils.clamp(this.toSun.dot(toEarth), -1, 1));
    const illum = ((1 + Math.cos(phaseAngle)) / 2) * 100;
    const ss = sunState(this.t);
    const D = wrap360((eclLon(this.moonU) - ss.lon) / DEG);
    const ms = moonState(this.t, this.moonKm);
    const tsMs = EPOCH_MS + this.t * MS_PER_DAY;
    const sunRA = Math.atan2(Math.cos(EARTH.obliquity) * Math.sin(ss.lon), Math.cos(ss.lon));
    const subsolarLon = wrap180((sunRA - gmstRad(tsMs)) / DEG);
    const dayStart = Math.floor((tsMs + MYT_OFFSET_MS) / MS_PER_DAY) * MS_PER_DAY - MYT_OFFSET_MS;
    const rs = this.moonRiseSet(dayStart);
    return {
      phaseIndex: phaseIndex(D),
      elongation: elong,
      eclipticElongation: D,
      moonDistanceKm: ms.r,
      sunDistanceKm: ss.r,
      illumination: illum,
      orbitAngle: wrap360(eclLon(this.moonU) / DEG),
      trueAnomaly: wrap360(ms.nu / DEG),
      days: this.t - this.t0,
      timestampMs: tsMs,
      subsolarLon,
      siderealCycles: (this.t - this.t0) / MOON.sidereal,
      synodicCycles: (this.t - this.t0) / MOON.synodic,
      moonAge: (D / 360) * MOON.synodic,
      playing: this.analemmaLocked() ? this.anRunning : this.playing,
      direction: this.dir,
      moonrise: rs.rise,
      moonset: rs.set,
      sunAlt: this.klSunAlt,
      sunAz: this.klSunAz,
      moonAlt: this.klMoonAlt,
      moonAz: this.klMoonAz,
      viewAz: wrap360(this.klYaw / DEG),
      viewAlt: this.klPitch / DEG,
      viewFov: this.klFov,
      obsLat: this.viewLat / DEG,
      obsLon: this.viewLonE,
      obsIsKL: this.viewLat === OBS_LAT && this.viewLonE === OBS_LON_E,
      eclipse: this.computeEclipseInfo(ss.r),
      analemma: this.analemmaInfo(),
    };
  }

  /**
   * Letak penanda pada titik elipsoid yang normal geodetiknya menghala ke arah `dir` (vektor unit, bingkai scene):
   * P = (a²·n⊥ + b²·c·p) / √(a²|n⊥|² + b²c²), dengan p = paksi kutub, c = n·p, n⊥ = n − c·p.
   * Titik ini ialah tempat Matahari/Bulan berada tepat di atas kepala.
   */
  private placeSurfaceMark(mark: THREE.Group, dir: THREE.Vector3, radius: number, lift: number) {
    const p = this.earthAxis;
    const c = dir.dot(p);
    const perp = this.tmp.copy(dir).addScaledVector(p, -c);
    const a2 = EARTH_A * EARTH_A;
    const b2 = EARTH_B * EARTH_B;
    const den = Math.sqrt(a2 * perp.lengthSq() + b2 * c * c);
    mark.position
      .copy(perp)
      .multiplyScalar(a2 / den)
      .addScaledVector(p, (b2 * c) / den)
      .multiplyScalar(this.earthK)
      .addScaledVector(dir, lift * this.earthK); // sedikit di atas permukaan supaya tidak berkelip dengan tekstur
    mark.quaternion.setFromUnitVectors(AXIS_Z, dir);
    // saiz tetap pada skala Bumi: jejari (unit 1000 km) ditolak oleh pembesaran Bumi (mod Enhanced) sahaja
    mark.scale.setScalar(radius * this.earthK);
  }

  /** Keadaan gerhana Matahari & Bulan pada masa semasa (geometri sebenar, tidak bergantung pada skala paparan). */
  private computeEclipseInfo(sunDistKm: number): EclipseInfo {
    const sunKm = this.ecSun.copy(this.sunDir).multiplyScalar(sunDistKm);
    const moonKm = this.moonKm;
    const sg = solarGlobal(sunKm, moonKm);
    const ls = lunarShadow(sunKm, moonKm);
    const ms = EPOCH_MS + this.t * MS_PER_DAY;
    observerKm(ms, this.ecObs, this.ecUp);
    const occ = solarOcculation(this.ecObs, sunKm, SUN_R_KM, moonKm, MOON_R_KM);
    const toSun = this.tmp.subVectors(sunKm, this.ecObs);
    const sunUp = toSun.dot(this.ecUp) > 0;
    return {
      solarKind: sg.kind,
      solarGamma: sg.g / WGS84_A_KM,
      localMag: sunUp ? occ.mag : 0,
      localObsc: sunUp ? occ.obsc : 0,
      localSunUp: sunUp,
      lunarKind: ls.kind,
      umbralMag: ls.umb,
      penumbralMag: ls.pen,
      moonUp: this.klMoonAlt > 0,
    };
  }

  /**
   * Cari gerhana Matahari/Bulan seterusnya (dir = 1) atau sebelumnya (dir = −1) daripada masa semasa.
   * Setiap Bulan Baru (solar) / Bulan Purnama (lunar) disemak: jika latitud ekliptik Bulan terlalu tinggi
   * ia dilangkau; jika tidak, masa jarak paksi bayang terdekat dicari dan dikelaskan dengan geometri kon.
   */
  findEclipse(kind: "solar" | "lunar", dir: 1 | -1): EclipseEvent | null {
    const D0 = kind === "solar" ? 0 : 180;
    const sun = new THREE.Vector3();
    const moon = new THREE.Vector3();
    const elong = (t: number) => {
      moonState(t, moon);
      return wrap360((eclLon(moon) - sunState(t).lon) / DEG);
    };
    const gAt = (t: number) => {
      bodiesKm(t, sun, moon);
      return kind === "solar" ? solarGlobal(sun, moon).g : lunarShadow(sun, moon).g;
    };
    const fromT = this.t;
    const start = elong(fromT);
    const delta = dir === 1 ? wrap360(D0 - start) : wrap360(start - D0);
    let tc = fromT + dir * (delta / 360) * MOON.synodic;
    const rate = 360 / MOON.synodic; // darjah / hari (purata)
    for (let n = 0; n < 90; n++, tc += dir * MOON.synodic) {
      for (let i = 0; i < 14; i++) {
        const d = wrap180(D0 - elong(tc));
        tc += d / rate;
        if (Math.abs(d) < 1e-6) break;
      }
      moonState(tc, moon);
      if (Math.abs(Math.asin(moon.y / moon.length()) / DEG) > 1.9) continue; // terlalu jauh dari satah ekliptik
      const tg = minimizeGolden(gAt, tc - 0.3, tc + 0.3, 1e-6);
      if (dir * (tg - fromT) <= 1e-3) continue; // gerhana yang sama dengan masa semasa
      bodiesKm(tg, sun, moon);
      const ev: EclipseEvent = {
        kind,
        type: "none",
        tMs: EPOCH_MS + tg * MS_PER_DAY,
        gamma: 0,
        umbralMag: 0,
        penumbralMag: 0,
        klVisible: false,
        klMaxMs: EPOCH_MS + tg * MS_PER_DAY,
        klMag: 0,
        klObsc: 0,
      };
      if (kind === "solar") {
        const sg = solarGlobal(sun, moon);
        if (sg.kind === "none") continue;
        ev.type = sg.kind;
        ev.gamma = sg.g / WGS84_A_KM;
        // litupan maksimum di KL (Matahari di atas ufuk sahaja) dalam ±0.3 hari
        const obs = new THREE.Vector3();
        const up = new THREE.Vector3();
        const toS = new THREE.Vector3();
        for (let k = -0.3; k <= 0.3; k += 1 / 480) {
          const t = tg + k;
          bodiesKm(t, sun, moon);
          const ms = EPOCH_MS + t * MS_PER_DAY;
          observerKm(ms, obs, up);
          if (toS.subVectors(sun, obs).dot(up) <= 0) continue;
          const o = solarOcculation(obs, sun, SUN_R_KM, moon, MOON_R_KM);
          if (o.obsc > ev.klObsc) {
            ev.klObsc = o.obsc;
            ev.klMag = o.mag;
            ev.klMaxMs = ms;
          }
        }
        ev.klVisible = ev.klObsc > 0;
      } else {
        const lsh = lunarShadow(sun, moon);
        if (lsh.kind === "none") continue;
        ev.type = lsh.kind;
        ev.gamma = lsh.g / WGS84_A_KM;
        ev.umbralMag = lsh.umb;
        ev.penumbralMag = lsh.pen;
        const obs = new THREE.Vector3();
        const up = new THREE.Vector3();
        observerKm(ev.tMs, obs, up);
        ev.klVisible = new THREE.Vector3().subVectors(moon, obs).dot(up) > 0;
      }
      return ev;
    }
    return null;
  }

  /** Cari gerhana, lompat ke masa maksimumnya dan jeda simulasi supaya ia boleh diperhatikan. */
  goToEclipse(kind: "solar" | "lunar", dir: 1 | -1): EclipseEvent | null {
    const ev = this.findEclipse(kind, dir);
    if (ev) {
      this.playing = false;
      this.setTimestamp(ev.tMs);
    }
    return ev;
  }

  private emit(force: boolean) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 80) return;
    this.lastEmit = now;
    this.o.onInfo(this.computeInfo());
  }

  // ---------- seret (hanya KL Sky View: lihat sekeliling) ----------
  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (this.preset !== "klsky") {
      // klik pada Bumi (tanpa seret): lompat ke pandangan zenit di titik itu
      this.clickDown = null;
      if (e.target === this.renderer.domElement && !this.insideEarth && this.pickEarth(e.clientX, e.clientY)) {
        this.clickDown = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }
      return;
    }
    if (this.klDrag) return;
    this.klDrag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    this.klTrack = null; // seret = lihat sekeliling secara bebas
    e.stopPropagation();
    e.preventDefault();
    this.renderer.domElement.style.cursor = "grabbing";
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.klDrag || e.pointerId !== this.klDrag.id) return;
    const k = (this.klFov * DEG) / Math.max(1, this.o.host.clientHeight); // rad per piksel
    this.klYaw = wrapPi(this.klYaw - (e.clientX - this.klDrag.x) * k);
    this.klPitch = THREE.MathUtils.clamp(this.klPitch + (e.clientY - this.klDrag.y) * k, -30 * DEG, 89.5 * DEG);
    this.klDrag.x = e.clientX;
    this.klDrag.y = e.clientY;
  };

  private onPointerUp = (e?: PointerEvent) => {
    const cd = this.clickDown;
    this.clickDown = null;
    if (cd && e && e.type === "pointerup" && e.pointerId === cd.id && Math.hypot(e.clientX - cd.x, e.clientY - cd.y) < 5 && this.hoverGeo) {
      this.goToLocation(this.hoverGeo.lat, this.hoverGeo.lonTex);
      return;
    }
    if (!this.klDrag) return;
    this.klDrag = null;
    this.renderer.domElement.style.cursor = "";
  };

  // ---------- hover & klik pada permukaan Bumi ----------
  /** Sinar dari kedudukan penuding ke Bumi; jika kena Bumi (dan bukan Bulan di hadapan), simpan latitud/longitud geodetik titik itu. */
  private pickEarth(clientX: number, clientY: number): boolean {
    this.hoverGeo = null;
    if (this.preset === "klsky" || this.insideEarth || !this.earthMesh.visible) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    this.hoverNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.hoverRay.setFromCamera(this.hoverNdc, this.camera);
    const objs: THREE.Object3D[] = [this.earthMesh];
    if (this.moonMesh.visible) objs.push(this.moonMesh);
    const hit = this.hoverRay.intersectObjects(objs, false)[0];
    if (!hit || hit.object !== this.earthMesh) return false;
    // titik dunia → bingkai khatulistiwa (nyah-condong) → latitud geodetik & longitud relatif kepada tekstur
    const q = this.hoverUp.copy(hit.point).multiplyScalar(1 / this.earthK).applyAxisAngle(AXIS_X, EARTH.obliquity);
    const rho = Math.hypot(q.x, q.z);
    let lat = Math.atan2(q.y, rho * (1 - WGS84_E2));
    for (let i = 0; i < 5; i++) {
      const sp = Math.sin(lat);
      const N = EARTH_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
      lat = Math.atan2(q.y + WGS84_E2 * N * sp, rho);
    }
    const lonTex = wrapPi(Math.atan2(-q.z, q.x) - this.earthMesh.rotation.y) / DEG;
    this.hoverGeo = { lat, lonTex };
    return true;
  }

  private onHover = (e: PointerEvent) => {
    if (e.buttons !== 0) {
      this.hoverGeo = null; // sedang seret/putar
      return;
    }
    if (this.pickEarth(e.clientX, e.clientY)) this.renderer.domElement.style.cursor = "crosshair";
    else if (!this.klDrag) this.renderer.domElement.style.cursor = "";
  };

  private onHoverLeave = () => {
    this.hoverGeo = null;
    if (!this.klDrag) this.renderer.domElement.style.cursor = "";
  };

  /** Letakkan penanda hijau pada titik hover (mengikut putaran Bumi); saiz tetap pada skrin. */
  private updateHoverMark() {
    const g = this.hoverGeo;
    const show = !!g && this.preset !== "klsky" && !this.insideEarth && this.earthMesh.visible && !this.tween;
    this.hoverMark.visible = show;
    if (!show || !g) return;
    const a = this.earthMesh.rotation.y + g.lonTex * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cp = Math.cos(g.lat);
    const sp = Math.sin(g.lat);
    const N = EARTH_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
    const up = this.hoverUp.set(cp * ca, sp, -cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    this.hoverMark.position
      .set(N * cp * ca, N * (1 - WGS84_E2) * sp, -N * cp * sa)
      .applyAxisAngle(AXIS_X, -EARTH.obliquity)
      .multiplyScalar(this.earthK)
      .addScaledVector(up, 0.02 * this.earthK);
    this.hoverMark.quaternion.setFromUnitVectors(AXIS_Z, up);
    const dist = this.camera.position.distanceTo(this.hoverMark.position);
    const unitPerPx = (2 * Math.tan((this.camera.fov * DEG) / 2) * dist) / Math.max(1, this.o.host.clientHeight);
    this.hoverMark.scale.setScalar(Math.max(unitPerPx * 4.5, 1e-4));
  }

  /**
   * Pindah kamera (Free View biasa, bukan Sky View) ke permukaan Bumi di (lat, lonTex) dan menghadap tegak ke zenit.
   * Kamera "melekat" pada titik itu: ia berputar bersama Bumi supaya kekal di lokasi yang sama.
   */
  goToLocation(latRad: number, lonTex: number) {
    if (this.analemmaLocked()) return; // kamera dikunci semasa jejak analema
    this.hoverGeo = null;
    this.hoverMark.visible = false;
    this.setPreset("free");
    this.tween = null;
    const a = this.earthMesh.rotation.y + lonTex * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cp = Math.cos(latRad);
    const sp = Math.sin(latRad);
    const N = EARTH_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
    const up = this.hoverUp.set(cp * ca, sp, -cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    const pos = this.tmp
      .set(N * cp * ca, N * (1 - WGS84_E2) * sp, -N * cp * sa)
      .applyAxisAngle(AXIS_X, -EARTH.obliquity)
      .multiplyScalar(this.earthK)
      .addScaledVector(up, 0.02 * this.earthK); // sedikit di atas permukaan (satah dekat kamera 10 km)
    this.camera.position.copy(pos);
    this.controls.target.copy(pos).addScaledVector(up, 0.05);
    if (Math.abs(up.y) > 0.9999) this.controls.target.x += 0.002; // elak singulariti OrbitControls di kutub
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.pinned = true;
  }

  /**
   * Zum linear di dalam Bumi: kamera & sasaran digerakkan bersama sepanjang arah pandangan dengan langkah tetap
   * (berkadar dengan jejari Bumi), jadi kamera boleh melintasi pusat dan menembusi keluar di sebelah lain.
   * Zum masuk (deltaY < 0) = maju; zum keluar = mundur.
   */
  private zoomInsideEarth(deltaY: number) {
    const dir = this.camera.getWorldDirection(this.pivotDir);
    const step = -deltaY * 0.001 * this.earthR;
    this.camera.position.addScaledVector(dir, step);
    this.controls.target.addScaledVector(dir, step);
    this.controls.update();
  }

  private onWheel = (e: WheelEvent) => {
    if (this.preset === "klsky") {
      e.preventDefault();
      this.klZoom(Math.exp(e.deltaY * 0.0012));
      return;
    }
    if (this.insideEarth) {
      e.preventDefault();
      this.zoomInsideEarth(e.deltaY);
      return;
    }
    if (this.preset !== "earth") return;
    e.preventDefault();
    this.earthZoom = THREE.MathUtils.clamp(this.earthZoom * Math.exp(e.deltaY * 0.0012), 0.2, 8);
  };
}