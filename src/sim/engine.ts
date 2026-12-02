import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import earthDayUrl from "../assets/earth_atmos_2048.jpg";
import earthNightUrl from "../assets/earth_lights_2048.png";
import earthSpecUrl from "../assets/earth_specular_2048.jpg";
import moonUrl from "../assets/moon_1024.jpg";
import {
  DEG,
  EARTH,
  EARTH_R,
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
export type CameraPreset = "earth" | "moonview" | "top" | "side" | "sun" | "free" | "moon" | "earthclose" | "klsky";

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
}

export interface SimOptions {
  host: HTMLElement;
  miniEl: HTMLElement;
  onInfo: (info: SimInfo) => void;
  onPreset: (p: CameraPreset) => void;
}

export interface ToggleState {
  rotateEarth: boolean;
  terminator: boolean;
  guides: boolean;
  labels: boolean;
  ecliptic: boolean;
  inclination: boolean; // sudut condong orbit Bulan terhadap satah ekliptik
}

// Pemerhati rujukan untuk masa Bulan terbit/terbenam: Kuala Lumpur (MYT = UTC+8)
const OBS_LAT = 3.139 * DEG;
const OBS_LON_E = 101.6869; // darjah Timur
const MYT_OFFSET_MS = 8 * 3_600_000;
const EARTH_EQ_R_KM = 6378.137;
const KL_EYE = 0.0002; // ketinggian mata pemerhati di atas permukaan (unit = 1000 km → 200 m)
const SKY_NIGHT = new THREE.Color(0x02030a);
const SKY_DAY = new THREE.Color(0x4f8fe0);

const INCL_STEPS = 24;
const ORBIT_SAMPLES = 360;
const MS_PER_DAY = 86_400_000;

type LabelKey = "sun" | "earth" | "moon" | "sunarrow" | "inclAngle" | "inclEcl" | "inclMoon" | "inclNode";

const ENH = { sizeMul: 7, sunDist: 3000, sunR: 70 };
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

// Masa Sidereal Greenwich (GMST) dalam radian — sudut meridian Greenwich daripada
// arah ekuinoks vernal, bagi cap masa UTC (UT1 ≈ UTC). Formula IAU/Meeus.
function gmstRad(ms: number): number {
  const d = (ms - J2000_MS) / MS_PER_DAY;
  const deg = (((280.46061837 + 360.98564736629 * d) % 360) + 360) % 360;
  return deg * DEG;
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
  private moonRing: THREE.LineLoop;
  private earthRing: THREE.LineLoop;
  private eclipticDisc: THREE.Group;
  private sunLine: THREE.Line;
  private moonLine: THREE.Line;
  private orbitLine: THREE.LineLoop;
  // laluan orbit sebenar Bulan (disampel daripada moonState supaya Bulan sentiasa tepat pada garis)
  private orbitPosAttr!: THREE.BufferAttribute;
  private orbitBuiltT = Number.NaN;
  private orbitTmp = new THREE.Vector3();
  // cache masa terbit/terbenam Bulan bagi satu hari MYT
  private riseSetDay = Number.NaN;
  private riseSetVal: { rise: number | null; set: number | null } = { rise: null, set: null };
  private riseTmp = new THREE.Vector3();

  // KL Sky View: pandangan dari permukaan Bumi di Kuala Lumpur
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
  // anak panah 3D pada garis Bumi–Matahari
  private sunArrow3D: THREE.Group;
  private arrowP = new THREE.Vector3();
  private arrowP2 = new THREE.Vector3();
  // sudut condong orbit Bulan (5.145°) terhadap satah ekliptik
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
  private speed = 0.5; // hari / saat
  private scaleMode: ScaleMode = "real";
  private toggles: ToggleState = { rotateEarth: true, terminator: true, guides: true, labels: true, ecliptic: true, inclination: false };

  // kamera
  private preset: CameraPreset = "free";
  private tween: { t: number; dur: number; p0: THREE.Vector3; t0: THREE.Vector3; f0: number; preset: CameraPreset } | null = null;
  private earthZoom = 1;
  private lastSunLon = 0;
  private lastMoonU = new THREE.Vector3();
  // Earth View: kunci kedudukan Bulan pada skrin
  private lockPrev = new THREE.Vector3();
  private lockCur = new THREE.Vector3();
  private lockQ = new THREE.Quaternion();

  // seretan
  private dragging = false;
  private wasPlaying = false;
  private dragOffset = 0;
  private raycaster = new THREE.Raycaster();
  private orbitPlane = new THREE.Plane();
  // bingkai orbit purata Bulan pada masa semasa: P = arah perigee, Q = +90°, N = normal satah
  private oP = new THREE.Vector3();
  private oQ = new THREE.Vector3();
  private oN = new THREE.Vector3(0, 1, 0);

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
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 600_000;
    this.controls.zoomToCursor = true;
    this.controls.screenSpacePanning = true;
    this.controls.zoomSpeed = 1.1;
    this.controls.addEventListener("start", () => {
      if (this.preset === "top" || this.preset === "side" || this.preset === "sun") {
        this.preset = "free";
        this.o.onPreset("free");
      }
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
    const specTex = load(earthSpecUrl, false);
    const moonTex = load(moonUrl, true);

    // ---- Bumi ----
    this.earthMat = new THREE.ShaderMaterial({
      uniforms: {
        uDay: { value: dayTex },
        uNight: { value: nightTex },
        uSpec: { value: specTex },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      },
      vertexShader: earthVert,
      fragmentShader: earthFrag,
    });
    const earthGroup = new THREE.Group();
    earthGroup.rotation.x = -EARTH.obliquity; // paksi condong 23.44°
    this.earthMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), this.earthMat);
    earthGroup.add(this.earthMesh);
    this.scene.add(earthGroup);

    // ---- Bulan ----
    const makeMoonMat = () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: moonTex },
          uSunDir: { value: new THREE.Vector3(1, 0, 0) },
          uMoonCenter: { value: new THREE.Vector3() },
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

    // ---- anak panah 3D "ke arah Matahari" ----
    {
      const mat = () => new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, depthTest: false, depthWrite: false });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 10).translate(0, 0.36, 0), mat());
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 16).translate(0, 0.86, 0), mat());
      this.sunArrow3D = new THREE.Group();
      this.sunArrow3D.add(shaft, head);
      this.sunArrow3D.renderOrder = 999;
      shaft.renderOrder = head.renderOrder = 999;
      shaft.frustumCulled = head.frustumCulled = false;
      this.sunArrow3D.visible = false;
      this.scene.add(this.sunArrow3D);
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
      sunarrow: mk("sunarrow"),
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
    this.labels.sunarrow.style.color = "#ffb347";
    this.labels.sunarrow.style.whiteSpace = "nowrap";
    host.appendChild(this.labelWrap);

    // ---- interaksi ----
    host.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    host.addEventListener("pointermove", this.onHover);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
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
    this.emit(true);

    this.raf = requestAnimationFrame(this.frame);
  }

  // ================= API awam =================
  play() {
    this.playing = true;
    this.emit(true);
  }
  pause() {
    this.playing = false;
    this.emit(true);
  }
  toggleReverse() {
    this.dir = this.dir === 1 ? -1 : 1;
    this.emit(true);
  }
  reset() {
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
    this.t = (ms - EPOCH_MS) / MS_PER_DAY;
    this.step(0);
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
    if (p === "earth" || p === "earthclose") {
      // Bumi di asal
      this.camera.position.multiplyScalar(kEarth);
      this.controls.target.multiplyScalar(kEarth);
    } else if (p === "moon" || p === "moonview") {
      // skala relatif kepada pusat Bulan
      const rc = this.camera.position.clone().sub(this.moonU).multiplyScalar(kMoon);
      const rt = this.controls.target.clone().sub(this.moonU).multiplyScalar(kMoon);
      this.camera.position.copy(this.moonU).add(rc);
      this.controls.target.copy(this.moonU).add(rt);
    } else {
      return;
    }
    this.camera.updateMatrixWorld();
    this.controls.update();
    this.updateNearPlane();
  }
  setToggles(t: ToggleState) {
    this.toggles = t;
    this.step(0);
  }
  setPreset(p: CameraPreset) {
    const prev = this.preset;
    this.preset = p;
    this.controls.enabled = true;
    this.controls.zoomToCursor = p !== "moon" && p !== "moonview" && p !== "earthclose";
    if (p === "earth") this.earthZoom = 1;
    this.o.onPreset(p);
    if (p === "klsky") {
      this.enterKlSky();
      return;
    }
    if (p === "free" && prev !== "earth" && prev !== "moon" && prev !== "moonview" && prev !== "klsky") return;
    this.startTween(p);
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
    this.camera.updateProjectionMatrix();
  }
  resetView() {
    this.preset = "free";
    this.controls.enabled = true;
    this.controls.zoomToCursor = true;
    this.o.onPreset("free");
    this.startTween("free");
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
    host.removeEventListener("pointermove", this.onHover);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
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

  private get earthR() {
    return this.scaleMode === "real" ? EARTH_R : EARTH_R * ENH.sizeMul;
  }
  private get moonR() {
    return this.scaleMode === "real" ? MOON_R : MOON_R * ENH.sizeMul;
  }

  private applyScale() {
    this.earthMesh.scale.setScalar(this.earthR);
    this.moonMesh.scale.setScalar(this.moonR);
    this.earthRing.scale.setScalar(this.earthR * 1.012);
    this.moonRing.scale.setScalar(this.moonR * 1.03);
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
      default:
        pos.set(-0.36 * D, 0.4 * D, 0.82 * D);
    }
    return { pos, target, fov };
  }

  private startTween(p: CameraPreset) {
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
    this.oN.crossVectors(this.oP, this.oQ).normalize();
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
    for (let k = 0; k < ORBIT_SAMPLES; k++) {
      moonState(t + (k - half) * dtStep, v);
      this.orbitPosAttr.setXYZ(k, v.x / KM_PER_UNIT, v.y / KM_PER_UNIT, v.z / KM_PER_UNIT);
    }
    this.orbitPosAttr.needsUpdate = true;
    this.orbitLine.geometry.computeBoundingSphere();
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
    if (this.playing && !this.dragging) this.t += this.dir * this.speed * adv;
    this.step(dt);
    this.render();
    if (now - this.lastEmit > 80) this.emit(false);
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
    this.sunGlow.position.copy(this.sunMesh.position);
    this.sunGlow.scale.setScalar(sunR * 7);
    this.sunMat.uniforms.uTime.value += dt;

    // Bumi: putaran mengikut GMST sebenar bagi tarikh & masa simulasi.
    // Paksi +x = ekuinoks vernal; meridian Greenwich (lon 0 tekstur) berada pada +x
    // apabila rotation.y = 0, jadi rotation.y = GMST meletakkan Greenwich dengan betul
    // terhadap Matahari (yang berada pada longitud ekliptik sebenar).
    if (this.toggles.rotateEarth) {
      this.earthMesh.rotation.y = gmstRad(EPOCH_MS + t * MS_PER_DAY);
    }
    (this.earthMat.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDir);

    this.updateKlBodies();

    // Bulan: putaran segerak (tidal locking)
    const spin = ms.meanLon + Math.PI; // putaran seragam = longitud min Bulan; libration timbul daripada orbit sebenar
    this.moonMesh.position.copy(this.moonU);
    this.moonMesh.rotation.y = spin;
    this.miniMoon.rotation.y = spin;
    for (const m of [this.moonMat, this.miniMat]) {
      (m.uniforms.uSunDir.value as THREE.Vector3).copy(this.toSun);
      (m.uniforms.uMoonCenter.value as THREE.Vector3).copy(this.moonU);
    }

    // garis bantu
    this.moonRing.position.copy(this.moonU);
    this.moonRing.quaternion.setFromUnitVectors(AXIS_Z, this.toSun);
    this.earthRing.quaternion.setFromUnitVectors(AXIS_Z, this.sunDir);
    this.moonRing.visible = this.earthRing.visible = this.toggles.terminator;
    this.eclipticDisc.visible = this.toggles.ecliptic;
    this.inclGroup.visible = this.toggles.inclination;
    if (this.toggles.inclination) this.updateInclAngle();
    this.sunLine.visible = this.moonLine.visible = this.toggles.guides;
    if (this.toggles.guides) {
      const sa = this.sunLine.geometry.attributes.position as THREE.BufferAttribute;
      sa.setXYZ(1, this.sunMesh.position.x, this.sunMesh.position.y, this.sunMesh.position.z);
      sa.needsUpdate = true;
      const ma = this.moonLine.geometry.attributes.position as THREE.BufferAttribute;
      ma.setXYZ(1, this.moonU.x, this.moonU.y, this.moonU.z);
      ma.needsUpdate = true;
    }

    // KL Sky View: sembunyikan Bumi & alat bantu angkasa, tunjukkan tanah/kompas
    {
      const kl = this.preset === "klsky";
      this.earthMesh.visible = !kl;
      this.klGround.visible = kl;
      for (const sp of this.klCompass) sp.visible = kl;
      this.orbitLine.visible = !kl;
      if (kl) {
        this.moonRing.visible = this.earthRing.visible = this.eclipticDisc.visible = false;
        this.sunLine.visible = this.moonLine.visible = this.inclGroup.visible = false;
      }
      if (kl !== this.klWasActive) {
        this.klWasActive = kl;
        if (!kl) this.renderer.setClearColor(0x02030a, 1);
      }
    }

    // ---- kamera ----
    const sunLon = ss.lon;
    const dLon = wrapPi(sunLon - this.lastSunLon);
    this.lastSunLon = sunLon;
    const moonDelta = this.tmp2.subVectors(this.moonU, this.lastMoonU);
    const moonDeltaOk = this.lastMoonU.lengthSq() > 0;
    const md = moonDeltaOk ? moonDelta.clone() : new THREE.Vector3();
    const prevMoonU = this.lockPrev.copy(this.lastMoonU);
    this.lastMoonU.copy(this.moonU);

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
      if ((tw.preset === "earth" || tw.preset === "moonview") && !this.tween) this.camera.lookAt(this.controls.target);
      else this.controls.update();
    } else if (this.preset === "klsky") {
      this.updateKlSky();
    } else if (this.preset === "earth") {
      if (moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        this.camera.position.applyQuaternion(this.lockQ);
      }
      this.controls.update();
    } else if (this.preset === "earthclose") {
      // Bumi tetap di asal; kamera berputar mengelilingi Bumi mengikut arah Bulan
      if (moonDeltaOk && prevMoonU.lengthSq() > 0 && this.moonU.lengthSq() > 0) {
        this.lockCur.copy(this.moonU).normalize();
        prevMoonU.normalize();
        this.lockQ.setFromUnitVectors(prevMoonU, this.lockCur);
        this.camera.position.applyQuaternion(this.lockQ);
      }
      this.controls.update();
    } else if (this.preset === "moonview") {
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
      } else if (this.preset === "moon") {
        this.camera.position.add(md);
        this.controls.target.add(md);
      }
      this.controls.update();
    }
    this.updateNearPlane();
    this.camera.updateMatrixWorld();

    this.updateLabels();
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
    if (this.labelText[key] !== text) {
      el.innerHTML = text;
      this.labelText[key] = text;
    }
    el.style.display = "block";
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
  }

  private updateLabels() {
    const w = this.o.host.clientWidth;
    const h = this.o.host.clientHeight;
    const halfFov = Math.tan((this.camera.fov * DEG) / 2);
    const pxPerUnit = (depth: number) => (h / 2) / (halfFov * depth);

    {
      const p = this.proj(this.sunMesh.position);
      let nx = p.x;
      let ny = p.y;
      if (p.behind) {
        nx = -nx;
        ny = -ny;
      }
      const rad = Math.min(this.sunMesh.scale.x * pxPerUnit(p.depth), 400);
      const off = p.behind || Math.abs(nx) > 0.92 || Math.abs(ny) > 0.88;
      let text = "☀ Matahari <span>Sun</span>";
      if (off) {
        const m = Math.max(Math.abs(nx) / 0.9, Math.abs(ny) / 0.86, 1e-6);
        nx /= m;
        ny /= m;
        const horiz = Math.abs(nx) / 0.9 > Math.abs(ny) / 0.86;
        const arrow = horiz ? (nx > 0 ? "→" : "←") : ny > 0 ? "↑" : "↓";
        text = nx > 0 && horiz ? `☀ Matahari ${arrow}` : `${arrow} ☀ Matahari`;
      }
      const sx = (nx * 0.5 + 0.5) * w;
      const sy = (-ny * 0.5 + 0.5) * h + (off ? 0 : rad + 8);
      this.setLabel("sun", text, sx, sy, !(this.preset === "klsky" && this.klSunAlt < 0));
    }

    this.updateSunArrow(w, h);
    this.updateInclLabels(w, h);

    {
      const p = this.proj(this.tmp.set(0, 0, 0));
      const rad = Math.min(this.earthR * pxPerUnit(p.depth), 400);
      const vis = this.preset !== "earth" && this.preset !== "klsky" && !p.behind && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      this.setLabel("earth", "🌍 Bumi <span>Earth</span>", (p.x * 0.5 + 0.5) * w, (-p.y * 0.5 + 0.5) * h + rad + 6, vis);
    }
    {
      const p = this.proj(this.moonU);
      const rad = Math.min(this.moonR * pxPerUnit(p.depth), 400);
      const vis = this.preset !== "moonview" && !(this.preset === "klsky" && this.klMoonAlt < 0) && !p.behind && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
      this.setLabel("moon", "🌙 Bulan <span>Moon</span>", (p.x * 0.5 + 0.5) * w, (-p.y * 0.5 + 0.5) * h + rad + 6, vis);
    }
  }

  private updateSunArrow(w: number, h: number) {
    const arrow = this.sunArrow3D;
    if (!this.toggles.guides || !this.toggles.labels || this.preset === "klsky") {
      arrow.visible = false;
      this.setLabel("sunarrow", "", 0, 0, false);
      return;
    }
    const halfFov = Math.tan((this.camera.fov * DEG) / 2);
    const depth = Math.max(this.camera.position.length(), 1e-3);
    const unitPerPx = (2 * halfFov * depth) / h;
    const lenPx = w < 520 ? 52 : 72;
    const len = lenPx * unitPerPx;
    const gap = 6 * unitPerPx;

    const startD = this.earthR + gap;
    arrow.position.copy(this.sunDir).multiplyScalar(startD);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.sunDir);
    arrow.scale.setScalar(len);
    arrow.visible = true;

    const ps = this.proj(this.arrowP.copy(this.sunDir).multiplyScalar(startD));
    const pm = this.proj(this.arrowP2.copy(this.sunDir).multiplyScalar(startD + len / 2));
    if (ps.behind || pm.behind || Math.abs(pm.x) > 1 || Math.abs(pm.y) > 1) {
      this.setLabel("sunarrow", "", 0, 0, false);
      return;
    }
    const sx = (pm.x * 0.5 + 0.5) * w;
    const sy = (-pm.y * 0.5 + 0.5) * h;
    const dx = ((pm.x - ps.x) * w) / 2;
    const dy = (-(pm.y - ps.y) * h) / 2;
    const dl = Math.hypot(dx, dy);
    let nx = 0;
    let ny = -1;
    if (dl > 1) {
      nx = -dy / dl;
      ny = dx / dl;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    const off = 16 + Math.abs(nx) * 80;
    this.setLabel("sunarrow", "☀ Ke arah Matahari <span>To the Sun</span>", sx + nx * off, sy + ny * off - 8, true);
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
    const a = gmstRad(ms) + OBS_LON_E * DEG; // RA zenit = masa sidereal tempatan
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const cp = Math.cos(OBS_LAT);
    const sp = Math.sin(OBS_LAT);
    const up = this.klUp.set(cp * ca, sp, -cp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    const east = this.klEast.set(-sa, 0, -ca).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    const north = this.klNorth.set(-sp * ca, cp, sp * sa).applyAxisAngle(AXIS_X, -EARTH.obliquity);
    this.klPos.copy(up).multiplyScalar(this.earthR + KL_EYE);
    this.klMoonDir.subVectors(this.moonU, this.klPos).normalize();
    this.klSunDir.subVectors(this.sunMesh.position, this.klPos).normalize();
    const m = this.klMoonDir;
    const s = this.klSunDir;
    this.klMoonAlt = Math.asin(THREE.MathUtils.clamp(m.dot(up), -1, 1)) / DEG;
    this.klMoonAz = wrap360(Math.atan2(m.dot(east), m.dot(north)) / DEG);
    this.klSunAlt = Math.asin(THREE.MathUtils.clamp(s.dot(up), -1, 1)) / DEG;
    this.klSunAz = wrap360(Math.atan2(s.dot(east), s.dot(north)) / DEG);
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
    this.klPitch = THREE.MathUtils.clamp(this.klPitch, -30 * DEG, 89.5 * DEG);

    const cpch = Math.cos(this.klPitch);
    const dir = this.klDir
      .copy(north)
      .multiplyScalar(cpch * Math.cos(this.klYaw))
      .addScaledVector(east, cpch * Math.sin(this.klYaw))
      .addScaledVector(up, Math.sin(this.klPitch));
    const r = this.klR.crossVectors(dir, up).normalize();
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
    this.klGround.position.copy(up).multiplyScalar(this.earthR);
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
    const f = THREE.MathUtils.smoothstep(this.klSunAlt, -12, 8);
    this.skyCol.copy(SKY_NIGHT).lerp(SKY_DAY, f);
    this.renderer.setClearColor(this.skyCol, 1);
  }

  /** Altitud Bulan (darjah) relatif kepada ufuk terbit/terbenam (positif = di atas ufuk) bagi pemerhati di OBS_*. */
  private moonAltAboveHorizon(ms: number): number {
    const v = this.riseTmp;
    moonState((ms - EPOCH_MS) / MS_PER_DAY, v); // kedudukan geosentrik (km), bingkai ekliptik: x = ekuinoks vernal, y = utara, -z = longitud 90°
    const r = v.length();
    const xe = v.x;
    const ye = -v.z;
    const ze = v.y;
    const ce = Math.cos(EARTH.obliquity);
    const se = Math.sin(EARTH.obliquity);
    const X = xe;
    const Y = ye * ce - ze * se;
    const Z = ye * se + ze * ce;
    const ra = Math.atan2(Y, X);
    const dec = Math.asin(Z / r);
    const H = gmstRad(ms) + OBS_LON_E * DEG - ra;
    const sinAlt = Math.sin(OBS_LAT) * Math.sin(dec) + Math.cos(OBS_LAT) * Math.cos(dec) * Math.cos(H);
    const alt = Math.asin(THREE.MathUtils.clamp(sinAlt, -1, 1)) / DEG;
    const parallax = Math.asin(EARTH_EQ_R_KM / r) / DEG;
    const h0 = 0.7275 * parallax - 0.5667; // piawai: bahagian atas cakera + biasan atmosfera + paralaks
    return alt - h0;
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
      playing: this.playing,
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
    };
  }

  private emit(force: boolean) {
    const now = performance.now();
    if (!force && now - this.lastEmit < 80) return;
    this.lastEmit = now;
    this.o.onInfo(this.computeInfo());
  }

  // ---------- seret Bulan ----------
  private pointerNdc(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  }

  /** Longitud ekliptik bagi titik di mana pointer menyilang satah orbit Bulan. */
  private planeLon(e: PointerEvent): number | null {
    this.raycaster.setFromCamera(this.pointerNdc(e), this.camera);
    this.orbitPlane.set(this.oN, 0);
    const hit = this.raycaster.ray.intersectPlane(this.orbitPlane, new THREE.Vector3());
    if (!hit) return null;
    return eclLon(hit);
  }

  private nearMoon(e: PointerEvent) {
    if (this.preset === "earth" || this.preset === "moonview" || this.preset === "klsky") return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = this.proj(this.moonU);
    if (p.behind) return false;
    const sx = (p.x * 0.5 + 0.5) * rect.width + rect.left;
    const sy = (-p.y * 0.5 + 0.5) * rect.height + rect.top;
    const halfFov = Math.tan((this.camera.fov * DEG) / 2);
    const radPx = (this.moonR / p.depth) * (rect.height / 2 / halfFov);
    const thr = Math.max(radPx + 8, e.pointerType === "touch" ? 38 : 22);
    return Math.hypot(e.clientX - sx, e.clientY - sy) < thr;
  }

  private onHover = (e: PointerEvent) => {
    if (this.dragging || e.pointerType === "touch") return;
    this.renderer.domElement.style.cursor = this.nearMoon(e) ? "grab" : "";
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (this.preset === "klsky") {
      if (this.klDrag) return;
      this.klDrag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      this.klTrack = null; // seret = lihat sekeliling secara bebas
      e.stopPropagation();
      e.preventDefault();
      this.renderer.domElement.style.cursor = "grabbing";
      return;
    }
    if (!this.nearMoon(e)) return;
    const u = this.planeLon(e);
    e.stopPropagation();
    e.preventDefault();
    this.dragging = true;
    this.wasPlaying = this.playing;
    this.playing = false;
    this.controls.enabled = false;
    this.dragOffset = u === null ? 0 : wrapPi(eclLon(this.moonU) - u);
    this.renderer.domElement.style.cursor = "grabbing";
    this.emit(true);
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.klDrag) {
      if (e.pointerId !== this.klDrag.id) return;
      const k = (this.klFov * DEG) / Math.max(1, this.o.host.clientHeight); // rad per piksel
      this.klYaw = wrapPi(this.klYaw - (e.clientX - this.klDrag.x) * k);
      this.klPitch = THREE.MathUtils.clamp(this.klPitch + (e.clientY - this.klDrag.y) * k, -30 * DEG, 89.5 * DEG);
      this.klDrag.x = e.clientX;
      this.klDrag.y = e.clientY;
      return;
    }
    if (!this.dragging) return;
    const u = this.planeLon(e);
    if (u === null) return;
    this.setLon(u + this.dragOffset);
    this.emit(false);
  };

  private onPointerUp = () => {
    if (this.klDrag) {
      this.klDrag = null;
      this.renderer.domElement.style.cursor = "";
      return;
    }
    if (!this.dragging) return;
    this.dragging = false;
    this.playing = this.wasPlaying;
    this.controls.enabled = this.preset !== "earth";
    this.renderer.domElement.style.cursor = "";
    this.emit(true);
  };

  private onWheel = (e: WheelEvent) => {
    if (this.preset === "klsky") {
      e.preventDefault();
      this.klZoom(Math.exp(e.deltaY * 0.0012));
      return;
    }
    if (this.preset !== "earth") return;
    e.preventDefault();
    this.earthZoom = THREE.MathUtils.clamp(this.earthZoom * Math.exp(e.deltaY * 0.0012), 0.2, 8);
  };
}