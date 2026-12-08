import { useEffect, useRef, useState } from "react";
import {
  MoonSimulator,
  REALTIME_DPS,
  type AnalemmaFreq,
  type CameraPreset,
  type CamBody,
  type EclipseEvent,
  type LunarKind,
  type ScaleMode,
  type SimInfo,
  type SolarKind,
  type ToggleState,
} from "./sim/engine";
import { MOON, PHASES } from "./sim/astro";

const PHASE_ICON = ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"];
// Kelajuan sebagai gandaan masa nyata: 1×, 2×, 3× … 9×, 10×, 20× … 90×, 100×, 200× … hingga 1,000,000×
const SPEED_STEPS: number[] = (() => {
  const s: number[] = [];
  for (let e = 0; e <= 5; e++) for (let m = 1; m <= 9; m++) s.push(m * 10 ** e);
  s.push(1_000_000);
  return s;
})();
const speedFromIdx = (i: number) => REALTIME_DPS * SPEED_STEPS[Math.min(Math.max(Math.round(i), 0), SPEED_STEPS.length - 1)];
const I0 = 0; // masa nyata (1×) sebagai kelajuan lalai

const PRESETS: { id: CameraPreset; label: string; hint: string }[] = [
  { id: "earth", label: "Earth View", hint: "Pandangan dari permukaan Bumi ke arah Bulan (roda tetikus = zum; zum masuk untuk menembusi ke dalam Bumi)" },
  { id: "moonview", label: "Moon View", hint: "Pandangan dari Bulan ke arah Bumi (songsang Earth View; roda tetikus = zum)" },
  { id: "top", label: "Top View", hint: "Orbit dilihat dari atas" },
  { id: "side", label: "Side View", hint: "Orbit dilihat dari sisi (inklinasi ≈ 5°)" },
  { id: "sun", label: "Sun View", hint: "Sistem dilihat dari arah Matahari" },
  { id: "free", label: "Free View", hint: "Kawalan kamera bebas (zum ke arah Bumi untuk menembusi permukaannya)" },
  { id: "moon", label: "Moon Close-up", hint: "Dekati Bulan dan ikut pergerakannya" },
  { id: "klsky", label: "KL Sky View", hint: "Pandangan langit dari permukaan Bumi di Kuala Lumpur: Matahari & Bulan pada kedudukan sebenar (altitud/azimut)" },
  { id: "earthclose", label: "Earth Close-up", hint: "Dekati Bumi dari sisi Bulan dan ikut arah Bulan (songsang Moon Close-up); zum masuk untuk menembusi ke dalam Bumi" },
  { id: "earthsun", label: "Earth Close-up (Sun)", hint: "Dekati Bumi dari sisi Matahari dan ikut arah Matahari: sentiasa melihat separuh siang Bumi; zum masuk untuk menembusi ke dalam Bumi" },
];

const BODIES: { id: CamBody; label: string }[] = [
  { id: "earth", label: "🌍 Bumi" },
  { id: "moon", label: "🌙 Bulan" },
  { id: "sun", label: "☀ Matahari" },
];
const bodyName = (b: CamBody) => BODIES.find((x) => x.id === b)?.label.replace(/^\S+\s/, "") ?? b;

const fmt = (n: number, d = 1) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Kelajuan simulasi (hari/saat) dalam unit yang mudah dibaca */
function formatSpeed(dps: number) {
  const x = dps * 86_400; // saat simulasi per saat sebenar
  if (x < 1.05) return "Masa nyata (1×)";
  if (x < 60) return `${fmt(x, 0)} saat/s`;
  if (x < 3600) return `${fmt(x / 60, 1)} minit/s`;
  if (dps < 1) return `${fmt(dps * 24, 1)} jam/s`;
  return `${fmt(dps, 2)} hari/s`;
}

function formatDuration(days: number) {
  const sign = days < 0 ? "−" : "";
  const total = Math.abs(days);
  const d = Math.floor(total);
  const hFloat = (total - d) * 24;
  const h = Math.floor(hFloat);
  const m = Math.floor((hFloat - h) * 60);
  return `${sign}${d} hari ${h} jam ${m} min`;
}

const MYT = "Asia/Kuala_Lumpur"; // UTC+8, tanpa waktu musim panas
const MYT_OFFSET_MS = 8 * 3_600_000;

function formatDateTime(ms: number) {
  return new Intl.DateTimeFormat("ms-MY", {
    timeZone: MYT,
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(ms)) + " MYT";
}

/** Tarikh (Melayu) + masa 12 jam dengan AM/PM (untuk panel tajuk). */
function formatHeaderDateTime(ms: number) {
  const d = new Date(ms);
  const date = new Intl.DateTimeFormat("ms-MY", { timeZone: MYT, dateStyle: "medium" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: MYT, hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }).format(d);
  return `${date}, ${time.replace(/\u202f/g, " ")} MYT`;
}

const DATE_FMT = new Intl.DateTimeFormat("ms-MY", { timeZone: MYT, dateStyle: "medium" });
const CLOCK_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: MYT, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const formatDateMYT = (ms: number) => DATE_FMT.format(new Date(ms));
const formatClockMYT = (ms: number | null) => (ms === null ? "—" : CLOCK_FMT.format(new Date(ms)));

function toLocalInputValue(ms: number) {
  const d = new Date(ms + MYT_OFFSET_MS); // baca komponen UTC bagi masa yang sudah dianjak ke MYT
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const AN_FREQS: { id: AnalemmaFreq; label: string; step: string }[] = [
  { id: "daily", label: "Harian", step: "+1 hari" },
  { id: "weekly", label: "Mingguan", step: "+1 minggu" },
  { id: "monthly", label: "Bulanan", step: "+1 bulan" },
];
const AN_SPEEDS = [1, 2, 3, 4, 5];
const fmtLat = (v: number) => `${fmt(Math.abs(v), 2)}°${v >= 0 ? "U" : "S"}`;
const fmtLon = (v: number) => `${fmt(Math.abs(v), 2)}°${v >= 0 ? "T" : "B"}`;
const fmtEot = (m: number) => `${m >= 0 ? "+" : "−"}${fmt(Math.abs(m), 1)} min`;

const COMPASS = ["Utara", "Timur Laut", "Timur", "Tenggara", "Selatan", "Barat Daya", "Barat", "Barat Laut"];
const compassName = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

function SkyRow({ icon, name, alt, az }: { icon: string; name: string; alt: number; az: number }) {
  const up = alt >= 0;
  return (
    <div className="flex items-baseline justify-between gap-2 py-0.5">
      <span className="text-slate-200">
        {icon} {name}
      </span>
      <span className="text-right tabular-nums">
        <span className={up ? "text-sky-300 font-semibold" : "text-slate-500"}>
          {fmt(alt, 1)}° {up ? "" : "(bawah ufuk)"}
        </span>
        <span className="text-slate-400">
          {" "}
          · {fmt(az, 0)}° {compassName(az)}
        </span>
      </span>
    </div>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-white/5 last:border-0">
      <span className="text-[12px] text-slate-400">{label}</span>
      <span className="text-right">
        <span className="text-[13px] font-semibold tabular-nums text-slate-100">{value}</span>
        {sub && <span className="block text-[10px] text-slate-500 tabular-nums">{sub}</span>}
      </span>
    </div>
  );
}

const VISIBILITY: { when: string; where: string }[] = [
  { when: "Hampir tidak kelihatan", where: "Bulan sejajar dengan Matahari; berada di langit siang dan sisi gelapnya menghadap Bumi." },
  { when: "Awal malam (selepas Matahari terbenam)", where: "Di langit barat, rendah, dan terbenam beberapa jam selepas senja." },
  { when: "Petang hingga tengah malam", where: "Tinggi di langit selatan/atas kepala pada waktu senja, terbenam sekitar tengah malam." },
  { when: "Petang hingga lewat malam / awal pagi", where: "Naik pada petang, paling tinggi sekitar 9 malam, terbenam menjelang subuh." },
  { when: "Sepanjang malam", where: "Naik ketika Matahari terbenam, paling tinggi tengah malam, terbenam ketika Matahari terbit." },
  { when: "Lewat malam hingga awal pagi", where: "Naik selepas awal malam, paling tinggi sekitar 3 pagi, terbenam pada waktu pagi." },
  { when: "Tengah malam hingga pagi", where: "Naik sekitar tengah malam, paling tinggi ketika subuh, masih kelihatan di langit pagi." },
  { when: "Awal pagi (sebelum Matahari terbit)", where: "Di langit timur, rendah, naik beberapa jam sebelum subuh." },
];

const wrap24 = (h: number) => ((h % 24) + 24) % 24;
function fmtClock(h: number) {
  const t = Math.round(wrap24(h) * 60) % 1440;
  const hh = Math.floor(t / 60);
  const mm = t % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function moonVisibility(info: SimInfo) {
  const D = wrap24((info.moonAge / MOON.synodic) * 24) * 15;
  const rise = wrap24(6 + D / 15);
  const transit = wrap24(12 + D / 15);
  const set = wrap24(18 + D / 15);
  return { rise, transit, set, ...VISIBILITY[info.phaseIndex] };
}

const SOLAR_TXT: Record<SolarKind, string> = {
  none: "Tiada gerhana Matahari",
  partial: "Gerhana Matahari sebahagian",
  annular: "Gerhana Matahari anulus",
  total: "Gerhana Matahari penuh",
};
const LUNAR_TXT: Record<LunarKind, string> = {
  none: "Tiada gerhana Bulan",
  penumbral: "Gerhana Bulan penumbra",
  partial: "Gerhana Bulan sebahagian",
  total: "Gerhana Bulan penuh",
};

interface EclipseCtl {
  evt: EclipseEvent | null;
  miss: boolean;
  onFind: (kind: "solar" | "lunar", dir: 1 | -1) => void;
  onGoMs: (ms: number) => void;
}

function EclipseCard({ info, ec }: { info: SimInfo; ec: EclipseCtl }) {
  const e = info.eclipse;
  const solarOn = e.solarKind !== "none";
  const lunarOn = e.lunarKind !== "none";
  const evt = ec.evt;
  const evtName = evt ? (evt.kind === "solar" ? SOLAR_TXT[evt.type as SolarKind] : LUNAR_TXT[evt.type as LunarKind]) : "";
  return (
    <div className="mt-3 rounded-xl bg-white/5 border border-white/10 p-2.5 text-[11px] leading-relaxed text-slate-300">
      <div className="font-semibold text-slate-100 mb-1">Gerhana</div>

      <div className="py-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <span>☀️ Matahari</span>
          <span className={`text-right font-semibold ${solarOn ? "text-amber-300" : "text-slate-500"}`}>{SOLAR_TXT[e.solarKind]}</span>
        </div>
        {solarOn && (
          <div className="text-[10px] text-slate-400 text-right tabular-nums">
            bayang Bulan menyentuh Bumi · γ = {fmt(e.solarGamma, 2)}
            <br />
            {e.localObsc > 0.0005
              ? `KL: magnitud ${fmt(e.localMag, 2)} · ${fmt(e.localObsc * 100, 0)}% cakera dilitupi`
              : e.localSunUp
                ? "KL: tiada litupan"
                : "KL: Matahari di bawah ufuk"}
          </div>
        )}
      </div>

      <div className="py-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <span>🌕 Bulan</span>
          <span className={`text-right font-semibold ${lunarOn ? "text-amber-300" : "text-slate-500"}`}>{LUNAR_TXT[e.lunarKind]}</span>
        </div>
        {lunarOn && (
          <div className="text-[10px] text-slate-400 text-right tabular-nums">
            magnitud umbra {fmt(e.umbralMag, 2)} · penumbra {fmt(e.penumbralMag, 2)}
            <br />
            {e.moonUp ? "Bulan di atas ufuk KL" : "Bulan di bawah ufuk KL"}
          </div>
        )}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <button className="btn !min-h-[32px] !px-1 !text-[11px]" onClick={() => ec.onFind("solar", -1)} title="Gerhana Matahari sebelumnya">
          ◀ Gerhana Matahari
        </button>
        <button className="btn !min-h-[32px] !px-1 !text-[11px]" onClick={() => ec.onFind("solar", 1)} title="Gerhana Matahari seterusnya">
          Gerhana Matahari ▶
        </button>
        <button className="btn !min-h-[32px] !px-1 !text-[11px]" onClick={() => ec.onFind("lunar", -1)} title="Gerhana Bulan sebelumnya">
          ◀ Gerhana Bulan
        </button>
        <button className="btn !min-h-[32px] !px-1 !text-[11px]" onClick={() => ec.onFind("lunar", 1)} title="Gerhana Bulan seterusnya">
          Gerhana Bulan ▶
        </button>
      </div>

      {ec.miss && <p className="mt-1.5 text-[10px] text-slate-500">Tiada gerhana ditemui dalam julat carian.</p>}
      {evt && (
        <div className="mt-2 rounded-lg bg-black/20 border border-white/10 p-2">
          <div className="text-[12px] font-semibold text-amber-300">{evtName}</div>
          <div className="text-[11px] text-slate-200 tabular-nums">{formatDateTime(evt.tMs)}</div>
          <div className="text-[10px] text-slate-400 tabular-nums">
            {evt.kind === "solar"
              ? `γ = ${fmt(evt.gamma, 3)}`
              : `magnitud umbra ${fmt(evt.umbralMag, 3)} · penumbra ${fmt(evt.penumbralMag, 3)}`}
          </div>
          {evt.kind === "solar" ? (
            evt.klVisible ? (
              <div className="mt-1 text-[10px] text-slate-300">
                Di Kuala Lumpur: litupan maksimum {fmt(evt.klObsc * 100, 0)}% (magnitud {fmt(evt.klMag, 2)}) pada {formatClockMYT(evt.klMaxMs)} MYT.
                <button className="btn !min-h-[28px] !px-2 !text-[10px] mt-1 w-full" onClick={() => ec.onGoMs(evt.klMaxMs)}>
                  Lompat ke puncak di KL
                </button>
              </div>
            ) : (
              <div className="mt-1 text-[10px] text-slate-500">Tidak kelihatan dari Kuala Lumpur (Matahari di bawah ufuk atau tiada litupan).</div>
            )
          ) : (
            <div className="mt-1 text-[10px] text-slate-300">
              {evt.klVisible ? "Bulan di atas ufuk Kuala Lumpur ketika maksimum." : "Bulan di bawah ufuk Kuala Lumpur ketika maksimum."}
            </div>
          )}
        </div>
      )}
      <p className="mt-1.5 text-[10px] text-slate-500">
        Status ialah geometri semasa simulasi (bukan ramalan rasmi). Lihat litupan dari KL dalam KL Sky View; bayang Bulan di Bumi paling jelas dalam mod Enhanced + Earth Close-up (umbra sebenar hanya ≈ 100–270 km lebar).
      </p>
    </div>
  );
}

function InfoPanel({ info, onJump, ec }: { info: SimInfo | null; onJump: (a: number) => void; ec: EclipseCtl }) {
  if (!info) return null;
  const ph = PHASES[info.phaseIndex];
  const vis = moonVisibility(info);
  return (
    <div className="p-3 sm:p-4 text-slate-100">
      <div className="mb-2">
        <div className="text-[10px] uppercase tracking-widest text-sky-300/80">Fasa semasa</div>
        <div className="text-xl font-bold leading-tight">
          {PHASE_ICON[info.phaseIndex]} {ph.en}
        </div>
        <div className="text-[12px] text-slate-400">{ph.ms}</div>
      </div>
      <Row label="Tarikh & masa" value={formatDateTime(info.timestampMs)} sub={formatDuration(info.days)} />
      <Row
        label="Matahari tepat di atas"
        value={`${fmt(Math.abs(info.subsolarLon))}°${info.subsolarLon >= 0 ? "T" : "B"}`}
        sub="longitud subsolar mengikut tarikh & masa"
      />
      <Row label="Elongasi Bulan–Matahari" value={`${fmt(info.elongation)}°`} sub={`elongasi ekliptik ${fmt(info.eclipticElongation)}°`} />
      <Row label="Permukaan bercahaya" value={`${fmt(info.illumination)} %`} sub={`umur Bulan ≈ ${fmt(info.moonAge)} hari`} />
      <Row label="Jarak Bumi–Bulan" value={`${fmt(info.moonDistanceKm, 0)} km`} sub={`perigee 362 600 · apogee 405 400 km`} />
      <Row label="Jarak Bumi–Matahari" value={`${fmt(info.sunDistanceKm / 1e6, 3)} juta km`} sub={`${fmt(info.sunDistanceKm / 149597870.7, 4)} AU`} />
      <Row label="Longitud ekliptik Bulan" value={`${fmt(info.orbitAngle)}°`} sub={`anomali benar (dari perigee) ${fmt(info.trueAnomaly)}°`} />
      <Row label="Tempoh simulasi" value={`${fmt(info.days, 2)} hari`} sub={formatDuration(info.days)} />

      <div className="mt-3 rounded-xl bg-white/5 border border-white/10 p-2.5 text-[11px] leading-relaxed text-slate-300">
        <div className="font-semibold text-slate-100 mb-1">Waktu kelihatan dari Bumi</div>
        <div className="text-[13px] font-semibold text-amber-300">{vis.when}</div>
        <p className="text-slate-400 mb-1.5">{vis.where}</p>
        <div className="flex justify-between">
          <span>Bulan naik</span>
          <span className="tabular-nums text-sky-300">≈ {fmtClock(vis.rise)}</span>
        </div>
        <div className="flex justify-between">
          <span>Paling tinggi</span>
          <span className="tabular-nums text-sky-300">≈ {fmtClock(vis.transit)}</span>
        </div>
        <div className="flex justify-between">
          <span>Bulan terbenam</span>
          <span className="tabular-nums text-sky-300">≈ {fmtClock(vis.set)}</span>
        </div>
        <p className="mt-1 text-[10px] text-slate-500">Anggaran waktu suria tempatan (Matahari: 06:00 terbit, 12:00 tengah hari, 18:00 terbenam); berubah mengikut latitud dan musim.</p>
      </div>

      <EclipseCard info={info} ec={ec} />

      <div className="mt-3 rounded-xl bg-white/5 border border-white/10 p-2.5 text-[11px] leading-relaxed text-slate-300">
        <div className="font-semibold text-slate-100 mb-1">Sidereal vs Sinodik</div>
        <div className="flex justify-between">
          <span>Orbit sidereal ({MOON.sidereal} h)</span>
          <span className="tabular-nums text-sky-300">{fmt(info.siderealCycles, 2)}×</span>
        </div>
        <div className="flex justify-between">
          <span>Kitaran fasa sinodik ({MOON.synodic} h)</span>
          <span className="tabular-nums text-amber-300">{fmt(info.synodicCycles, 2)}×</span>
        </div>
        <p className="mt-1 text-[10px] text-slate-400">
          Bulan melengkapkan satu orbit terhadap bintang dalam 27.32 hari, tetapi Bumi turut bergerak mengelilingi Matahari, jadi Bulan perlu ≈ 2.2 hari lagi untuk kembali ke fasa yang sama (29.53 hari).
        </p>
      </div>

      <div className="mt-3">
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">Lompat ke fasa</div>
        <div className="grid grid-cols-4 gap-1.5">
          {PHASES.map((p) => (
            <button
              key={p.id}
              onClick={() => onJump(p.angle)}
              title={`${p.en} – ${p.ms}`}
              className={`btn !min-h-[34px] !px-1 !text-[11px] flex-col !gap-0 ${info.phaseIndex === p.id ? "active" : ""}`}
            >
              <span className="text-base leading-none">{PHASE_ICON[p.id]}</span>
              <span className="leading-tight text-center">{p.en.replace(" Moon", "").replace("Waxing", "Wax.").replace("Waning", "Wan.")}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const miniRef = useRef<HTMLDivElement>(null);
  const simRef = useRef<MoonSimulator | null>(null);

  const [info, setInfo] = useState<SimInfo | null>(null);
  const [preset, setPreset] = useState<CameraPreset>("earth");
  const [camPivot, setCamPivot] = useState<CamBody>("earth"); // pusat putaran kamera tersuai
  const [camFace, setCamFace] = useState<CamBody>("moon"); // jasad yang dihadap kamera tersuai
  const [scale, setScale] = useState<ScaleMode>("real");
  const [speedIdx, setSpeedIdx] = useState(I0);
  const [toggles, setToggles] = useState<ToggleState>({
    rotateEarth: true,
    terminator: true,
    guides: true,
    labels: false,
    ecliptic: false,
    inclination: false,
    earthLines: false,
    klFlag: true,
    moonOrbit: true,
    earthOrbit: true,
    eclipseLines: true,
    xray: false,
  });
  const [tab, setTab] = useState<"controls" | "info" | null>(null);
  const [anStart, setAnStart] = useState(() => toLocalInputValue(Date.now()));
  const [anFreq, setAnFreq] = useState<AnalemmaFreq>("weekly");
  const [anFollow, setAnFollow] = useState(true); // true = mula pada waktu simulasi semasa; false = pilih sendiri
  const [eclipseEvt, setEclipseEvt] = useState<EclipseEvent | null>(null);
  const [eclipseMiss, setEclipseMiss] = useState(false);
  const [fs, setFs] = useState(false);
  const [webglError, setWebglError] = useState(false);
  const [toast, setToast] = useState<{ mode: ScaleMode; show: boolean } | null>(null);
  const prevScale = useRef<ScaleMode>(scale);

  useEffect(() => {
    if (!hostRef.current || !miniRef.current) return;
    let sim: MoonSimulator;
    try {
      sim = new MoonSimulator({ host: hostRef.current, miniEl: miniRef.current, onInfo: setInfo, onPreset: setPreset, onPivot: setCamPivot });
    } catch (e) {
      console.error(e);
      setWebglError(true);
      return;
    }
    simRef.current = sim;
    return () => {
      sim.dispose();
      simRef.current = null;
    };
  }, []);

  useEffect(() => simRef.current?.setScale(scale), [scale]);

  useEffect(() => {
    if (prevScale.current === scale) return;
    prevScale.current = scale;
    setToast({ mode: scale, show: false });
    const raf = requestAnimationFrame(() => setToast({ mode: scale, show: true }));
    const t1 = setTimeout(() => setToast((t) => (t ? { ...t, show: false } : t)), 2600);
    const t2 = setTimeout(() => setToast(null), 3000);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [scale]);

  useEffect(() => simRef.current?.setSpeed(speedFromIdx(speedIdx)), [speedIdx]);
  useEffect(() => simRef.current?.setToggles(toggles), [toggles]);
  useEffect(() => {
    const h = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  const sim = () => simRef.current;
  const ec: EclipseCtl = {
    evt: eclipseEvt,
    miss: eclipseMiss,
    onFind: (kind, dir) => {
      const ev = simRef.current?.goToEclipse(kind, dir) ?? null;
      setEclipseEvt(ev);
      setEclipseMiss(!ev);
    },
    onGoMs: (ms) => simRef.current?.setTimestamp(ms),
  };
  const speed = speedFromIdx(speedIdx);
  const speedMul = SPEED_STEPS[speedIdx];
  const canFs = typeof document !== "undefined" && document.fullscreenEnabled;
  const tg = (k: keyof ToggleState) => setToggles((t) => ({ ...t, [k]: !t[k] }));
  const ph = info ? PHASES[info.phaseIndex] : PHASES[0];
  const an = info?.analemma;
  const anLocked = !!an?.active && !an.complete; // kamera dikunci pada Earth Close-up (Sun) semasa jejak analema
  const anStep = AN_FREQS.find((f) => f.id === (an?.active ? an.freq : anFreq))!.step;
  const anSpeedBtns = (
    <>
      <div className="text-[11px] text-slate-400 mt-2 mb-1">Kelajuan jejak (1× = 1 titik / saat)</div>
      <div className="grid grid-cols-5 gap-1.5">
        {AN_SPEEDS.map((m) => (
          <button key={m} className={`btn !px-1 !text-[11px] ${an?.speedMul === m ? "active" : ""}`} onClick={() => sim()?.analemmaSetSpeed(m)}>
            {m}×
          </button>
        ))}
      </div>
    </>
  );
  const startAnalemma = () => {
    if (anFollow) {
      if (info) sim()?.analemmaStart(info.timestampMs, anFreq); // waktu simulasi semasa (tepat)
      return;
    }
    if (!anStart) return;
    const parsed = new Date(`${anStart}+08:00`).getTime(); // jam MYT
    if (!Number.isNaN(parsed)) sim()?.analemmaStart(parsed, anFreq);
  };

  const controls = (
    <div className="p-3 sm:p-4 space-y-4 text-slate-100">
      <section>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[10px] uppercase tracking-widest text-slate-500">Tarikh &amp; masa</span>
          <button type="button" className="btn !min-h-[26px] !px-2 !py-0.5 !text-[11px]" onClick={() => sim()?.setTimestamp(Date.now())}>
            Kini
          </button>
        </div>
        <div className="text-[12px] font-semibold tabular-nums text-sky-300 mb-1.5">
          {info ? formatDateTime(info.timestampMs) : "—"}
        </div>
        <input
          type="datetime-local"
          className="w-full rounded-lg bg-white/5 border border-white/15 px-2.5 py-1.5 text-[11px] text-slate-100 tabular-nums"
          value={info ? toLocalInputValue(info.timestampMs) : ""}
          onChange={(e) => {
            if (!e.target.value) return;
            const parsed = new Date(`${e.target.value}+08:00`).getTime();
            if (!Number.isNaN(parsed)) sim()?.setTimestamp(parsed);
          }}
        />
      </section>

      <section>
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">Kawalan masa</div>
        <div className="grid grid-cols-4 gap-1.5">
          <button className={`btn ${info?.playing ? "active" : ""}`} onClick={() => sim()?.play()} aria-label="Play">
            ▶ <span className="hidden sm:inline">Play</span>
          </button>
          <button className={`btn ${info && !info.playing ? "active" : ""}`} onClick={() => sim()?.pause()} aria-label="Pause">
            ⏸ <span className="hidden sm:inline">Pause</span>
          </button>
          <button className={`btn warn ${info?.direction === -1 ? "active" : ""}`} onClick={() => sim()?.toggleReverse()} aria-label="Reverse">
            ⇄ <span className="hidden sm:inline">Reverse</span>
          </button>
          <button className="btn" onClick={() => sim()?.reset()} aria-label="Reset">
            ↺ <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
        <div className="text-[11px] text-slate-500 mt-1">Arah: {info?.direction === -1 ? "mundur (retrograde)" : "ke hadapan"}</div>
      </section>

      <section>
        <div className="flex justify-between text-[12px] mb-0.5">
          <label htmlFor="orbit" className="text-slate-300 font-medium">
            Kedudukan Bulan dalam orbit
          </label>
          <span className="tabular-nums text-sky-300">{fmt(info?.orbitAngle ?? 0)}°</span>
        </div>
        <input id="orbit" type="range" min={0} max={360} step={0.1} value={info?.orbitAngle ?? 0} onChange={(e) => sim()?.setOrbitAngle(parseFloat(e.target.value))} />
        <div className="flex justify-between text-[10px] text-slate-500">
          <span>0° (arah ekuinoks vernal)</span>
          <span>360°</span>
        </div>
      </section>

      <section>
        <div className="flex justify-between text-[12px] mb-0.5">
          <label htmlFor="speed" className="text-slate-300 font-medium">
            Kelajuan simulasi
          </label>
          <span className="tabular-nums text-sky-300">
            {speedMul.toLocaleString("en-US")}×{speedMul > 1 && <span className="text-slate-400"> · {formatSpeed(speed)}</span>}
          </span>
        </div>
        <input
          id="speed"
          type="range"
          min={0}
          max={SPEED_STEPS.length - 1}
          step={1}
          value={speedIdx}
          onChange={(e) => setSpeedIdx(parseInt(e.target.value, 10))}
        />
        <div className="flex justify-between text-[10px] text-slate-500">
          <span>1× (masa nyata)</span>
          <span>1,000,000×</span>
        </div>
        {speed > 2 && <div className="text-[11px] text-amber-300/90 mt-0.5">Putaran Bumi kelihatan pantas kerana kelajuan tinggi.</div>}
      </section>

      <section>
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">Kamera</div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.id} title={anLocked ? "Dikunci semasa jejak analema" : p.hint} disabled={anLocked && p.id !== "earthsun"} className={`btn ${preset === p.id ? "active" : ""}`} onClick={() => sim()?.setPreset(p.id)}>
              {p.label}
            </button>
          ))}
          <button className="btn" disabled={anLocked} onClick={() => sim()?.resetView()}>
            ⟲ Reset View
          </button>
        </div>
        <div className="text-[11px] text-slate-500 mt-1 leading-snug">
          Seret = putar · Roda / cubit = zum · Klik kanan / dua jari = pan · Hover Bumi = penanda hijau; klik = kamera ke titik itu menghadap zenit.
          {preset === "earth" && <span className="text-sky-300"> Earth View: kamera di Bumi menjejak Bulan; roda = zum.</span>}
          {preset === "moonview" && <span className="text-sky-300"> Moon View: kamera di Bulan menjejak Bumi; roda = zum.</span>}
          {preset === "klsky" && <span className="text-sky-300"> KL Sky View: seret = lihat sekeliling; roda = zum.</span>}
          {preset === "custom" && (
            <span className="text-sky-300">
              {" "}
              Kamera tersuai: seret = orbit mengelilingi {bodyName(camPivot)}, sentiasa menghala ke {bodyName(camFace)}; roda = zum; pan dimatikan.
            </span>
          )}
        </div>
        <div className="mt-2 rounded-lg bg-white/5 border border-white/10 p-2">
          <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1">Pusat putaran & arah pandang</div>
          <div className="text-[11px] text-slate-400 mb-0.5">Pusat putaran kamera</div>
          <div className="grid grid-cols-3 gap-1">
            {BODIES.map((b) => (
              <button
                key={b.id}
                title={`Jadikan ${bodyName(b.id)} pusat putaran kamera (kedudukan kamera tidak berubah)`}
                className={`btn ${preset !== "klsky" && camPivot === b.id ? "active" : ""}`}
                disabled={preset === "klsky"}
                onClick={() => sim()?.setPivot(b.id)}
              >
                {b.label}
              </button>
            ))}
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5 mb-0.5">Kamera menghala ke</div>
          <div className="grid grid-cols-3 gap-1">
            {BODIES.map((b) => (
              <button
                key={b.id}
                title={`Kamera sentiasa menghadap ${bodyName(b.id)}`}
                disabled={anLocked}
                className={`btn ${preset === "custom" && camFace === b.id ? "active" : ""}`}
                onClick={() => {
                  setCamFace(b.id);
                  sim()?.setCustomCamera(camPivot, b.id);
                }}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>
        {preset === "klsky" && info && (
          <div className="mt-1.5 rounded-lg bg-white/5 border border-white/10 p-2 text-[11px] leading-snug text-slate-300">
            <div className="font-semibold text-slate-100 mb-0.5">📍 Kuala Lumpur · langit sekarang</div>
            <SkyRow icon="☀" name="Matahari" alt={info.sunAlt} az={info.sunAz} />
            <SkyRow icon="🌙" name="Bulan" alt={info.moonAlt} az={info.moonAz} />
            <div className="mt-1 text-slate-400">
              Menghadap {compassName(info.viewAz)} ({fmt(info.viewAz, 0)}°) · altitud {fmt(info.viewAlt, 0)}° · medan {fmt(info.viewFov, 1)}°
            </div>
            <div className="grid grid-cols-3 gap-1 mt-1.5">
              <button className="btn" onClick={() => sim()?.klAim("moon")}>
                🌙 Bulan
              </button>
              <button className="btn" onClick={() => sim()?.klAim("sun")}>
                ☀ Matahari
              </button>
              <button className="btn" onClick={() => sim()?.klAim("both")}>
                ☀+🌙
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1 mt-1">
              <button className="btn" onClick={() => sim()?.klZoom(0.7)}>
                ＋ Zum masuk
              </button>
              <button className="btn" onClick={() => sim()?.klZoom(1 / 0.7)}>
                － Zum keluar
              </button>
            </div>
            <div className="mt-1 text-[10px] text-slate-500">Gunakan Real Scale untuk saiz sudut sebenar (≈ 0.5°). Mod Enhanced membesarkan Matahari & Bulan.</div>
          </div>
        )}
      </section>

      <section>
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">Paparan</div>
        <div className="grid grid-cols-2 gap-1.5">
          <button className={`btn ${toggles.rotateEarth ? "active" : ""}`} onClick={() => tg("rotateEarth")}>
            Putaran Bumi
          </button>
          <button className={`btn ${toggles.terminator ? "active" : ""}`} onClick={() => tg("terminator")}>
            Garis terminator
          </button>
          <button className={`btn ${toggles.guides ? "active" : ""}`} onClick={() => tg("guides")}>
            Garis panduan
          </button>
          <button className={`btn ${toggles.labels ? "active" : ""}`} onClick={() => tg("labels")}>
            Label
          </button>
          <button className={`btn ${toggles.moonOrbit ? "active" : ""}`} onClick={() => tg("moonOrbit")} title="Garis orbit Bulan mengelilingi Bumi">
            Orbit Bulan
          </button>
          <button className={`btn ${toggles.earthOrbit ? "active" : ""}`} onClick={() => tg("earthOrbit")} title="Garis orbit Bumi mengelilingi Matahari">
            Orbit Bumi
          </button>
          <button
            className={`btn col-span-2 ${toggles.xray ? "active" : ""}`}
            onClick={() => tg("xray")}
            title="Tunjuk jasad yang terlindung: Matahari & Bulan di sebalik Bumi, serta Bumi & Matahari di sebalik Bulan — bayang lut sinar dan garis panduan yang menembusi"
          >
            X-ray Bumi & Bulan
          </button>
          <button
            className={`btn col-span-2 ${toggles.earthLines ? "active" : ""}`}
            onClick={() => tg("earthLines")}
            title="Khatulistiwa, Garisan Sartan & Jadi, Bulatan Artik & Antartik, meridian perdana & 180°, serta garis paksi putaran Bumi"
          >
            Garis Bumi & paksi putaran
          </button>
          <button
            className={`btn col-span-2 ${toggles.klFlag ? "active" : ""}`}
            onClick={() => tg("klFlag")}
            title="Jalur Gemilang bersaiz sebenar (tinggi kain 100 km, panjang 200 km) dipacak di Kuala Lumpur — saiz tetap mengikut skala Bumi"
          >
            Bendera Malaysia di KL
          </button>
          <button className={`btn col-span-2 ${toggles.ecliptic ? "active" : ""}`} onClick={() => tg("ecliptic")}>
            Satah ekliptik
          </button>
          <button
            className={`btn col-span-2 ${toggles.inclination ? "active" : ""}`}
            onClick={() => tg("inclination")}
            title="Sudut antara satah orbit Bulan dan satah ekliptik (orbit Bumi–Matahari)"
          >
            Sudut condong orbit Bulan
          </button>
          <button
            className={`btn col-span-2 ${toggles.eclipseLines ? "active" : ""}`}
            onClick={() => tg("eclipseLines")}
            title="Paksi bayang, kon umbra/penumbra dan bintik bayang di Bumi (Matahari); gelang umbra/penumbra pada satah Bulan (Bulan). Hanya muncul semasa gerhana."
          >
            Garisan gerhana
          </button>
        </div>
        {toggles.inclination && (
          <div className="text-[11px] text-slate-500 mt-1 leading-snug">
            Orbit Bulan condong ≈ 5° (purata 5.145°, berubah ≈ 4.99°–5.30°) terhadap satah ekliptik; nilai semasa ditunjukkan pada label; sudut ditunjukkan di bawah garis Bumi–Matahari. <span className="text-sky-300">Side View</span> memberi sudut paling jelas.
          </div>
        )}
        {toggles.eclipseLines && (
          <div className="text-[11px] text-slate-500 mt-1 leading-snug">
            Garisan gerhana muncul apabila gerhana berlaku: paksi bayang, kon <span className="text-amber-300">penumbra</span> &amp; <span className="text-red-400">umbra</span> (Matahari); gelang <span className="text-orange-300">penumbra</span> &amp; <span className="text-red-400">umbra</span> pada Bulan (Bulan). Guna butang gerhana untuk melompat ke gerhana seterusnya.
          </div>
        )}
      </section>

      <section>
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">Analema suria</div>
        {!an?.active ? (
          <>
            <div className="text-[11px] text-slate-400 mb-1">Tarikh &amp; masa mula (MYT)</div>
            <div className="grid grid-cols-2 gap-1.5 mb-1.5">
              <button
                className={`btn !px-1 !text-[11px] ${anFollow ? "active" : ""}`}
                onClick={() => setAnFollow(true)}
                title="Mula pada tarikh & masa yang sedang dipaparkan dalam simulasi"
              >
                Ikut waktu simulasi
              </button>
              <button
                className={`btn !px-1 !text-[11px] ${!anFollow ? "active" : ""}`}
                onClick={() => {
                  if (info) setAnStart(toLocalInputValue(info.timestampMs)); // permulaan: waktu simulasi semasa
                  setAnFollow(false);
                }}
              >
                Pilih sendiri
              </button>
            </div>
            {anFollow ? (
              <div className="rounded-lg bg-white/5 border border-white/15 px-2.5 py-1.5 text-[11px] tabular-nums text-sky-300">
                {info ? formatDateTime(info.timestampMs) : "—"}
              </div>
            ) : (
              <input
                id="an-start"
                type="datetime-local"
                className="w-full rounded-lg bg-white/5 border border-white/15 px-2.5 py-1.5 text-[11px] text-slate-100 tabular-nums"
                value={anStart}
                onChange={(e) => setAnStart(e.target.value)}
              />
            )}
            <div className="text-[11px] text-slate-400 mt-2 mb-1">Kekerapan jejak</div>
            <div className="grid grid-cols-3 gap-1.5">
              {AN_FREQS.map((f) => (
                <button key={f.id} className={`btn !px-1 !text-[11px] ${anFreq === f.id ? "active" : ""}`} onClick={() => setAnFreq(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
            {anSpeedBtns}
            <button className="btn w-full mt-2" disabled={anFollow ? !info : !anStart} onClick={startAnalemma}>
              ◎ Mula jejak analema
            </button>
            <div className="text-[11px] text-slate-500 mt-1 leading-snug">
              Masa dihentikan dan jam yang sama dikekalkan; tarikh dianjak setiap 1 saat mengikut kekerapan dipilih. Titik ditinggalkan di tempat Matahari tegak sehingga cukup setahun.
            </div>
          </>
        ) : (
          <>
            <div className="flex justify-between text-[11px] text-slate-400 mb-1">
              <span>
                {AN_FREQS.find((f) => f.id === an.freq)!.label} · mula {formatDateMYT(an.startMs)} {formatClockMYT(an.startMs)}
              </span>
              <span className="tabular-nums text-sky-300">{an.count} titik</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-rose-400 transition-all" style={{ width: `${Math.min(100, (an.spanDays / 365) * 100)}%` }} />
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">{fmt(an.spanDays, 0)} / 365 hari</div>

            {an.last && (
              <div className="mt-1.5 rounded-lg bg-white/5 border border-white/10 p-2 text-[11px] leading-snug text-slate-300">
                <div className="flex justify-between">
                  <span>Matahari tegak di</span>
                  <span className="tabular-nums text-amber-300 font-semibold">
                    {fmtLat(an.last.lat)} · {fmtLon(an.last.lon)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Persamaan masa</span>
                  <span className="tabular-nums text-sky-300">{fmtEot(an.last.eotMin)}</span>
                </div>
              </div>
            )}

            {an.complete ? (
              <div className="mt-2 rounded-lg bg-emerald-500/10 border border-emerald-400/30 p-2 text-[11px] leading-snug text-emerald-200">
                ✔ Setahun lengkap ({an.count} titik). Perhatikan sama ada titik membentuk angka 8 (analema) di permukaan Bumi.
              </div>
            ) : (
              <button className="btn w-full mt-2" onClick={() => (an.running ? sim()?.analemmaPause() : sim()?.analemmaNext())} title={an.nextMs ? formatDateTime(an.nextMs) : ""}>
                {an.running ? "⏸ Jeda" : "▶ Sambung"} <span className="text-slate-400 text-[11px]">({anStep} / saat)</span>
              </button>
            )}
            {!an.complete && anSpeedBtns}
            {!an.complete && an.nextMs && <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">{an.running ? "Menuju" : "Seterusnya"}: {formatDateTime(an.nextMs)}</div>}

            <div className="grid grid-cols-2 gap-1.5 mt-2">
              <button className={`btn !text-[11px] ${an.showLine ? "active" : ""}`} onClick={() => sim()?.analemmaSetLine(!an.showLine)}>
                Sambung titik
              </button>
              <button className="btn warn !text-[11px]" onClick={() => sim()?.analemmaClear()}>
                ✕ Padam jejak
              </button>
            </div>
            <div className="text-[10px] text-slate-500 mt-1 leading-snug">
              Kamera dikunci pada Earth Close-up (Sun) sehingga analema selesai (seret = orbit, roda = zum). Masa dihentikan; tarikh dianjak setiap 1 saat (jam kekal). Tekan "Jeda" / "Sambung" untuk mengawal.
            </div>
          </>
        )}
      </section>
    </div>
  );

  const phaseCard = (
  <div className="panel px-2 py-1 lg:px-3 lg:py-2 lg:flex-1 min-w-0 text-right lg:text-left max-w-[6.5rem] sm:max-w-none lg:max-w-none">
    <div className="hidden lg:block text-[10px] uppercase tracking-widest text-sky-300/80">Dilihat dari Bumi</div>
    <div className="text-[11px] sm:text-sm font-bold leading-tight">
      {PHASE_ICON[ph.id]} {ph.en}
    </div>
    <div className="hidden lg:block text-[11px] text-slate-400">{ph.ms}</div>
    <div className="text-[11px] lg:text-[12px] lg:mt-1 tabular-nums">
      <span className="text-amber-300 font-semibold">{fmt(info?.illumination ?? 0, 0)}%</span> bercahaya
    </div>
    {info && (
      <div className="mt-1 pt-1 border-t border-white/10 text-[10px] lg:text-[11px] leading-snug tabular-nums text-slate-300">
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">
            <span className="lg:hidden">📅</span>
            <span className="hidden lg:inline">Tarikh</span>
          </span>
          <span className="font-semibold text-slate-100">{formatDateMYT(info.timestampMs)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">
            ↑<span className="hidden lg:inline"> Terbit</span>
          </span>
          <span className="font-semibold text-sky-300">{formatClockMYT(info.moonrise)}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-400">
            ↓<span className="hidden lg:inline"> Terbenam</span>
          </span>
          <span className="font-semibold text-sky-300">{formatClockMYT(info.moonset)}</span>
        </div>
        <div className="hidden lg:block text-[9px] text-slate-500">Waktu Malaysia (MYT) · Kuala Lumpur</div>
      </div>
    )}
  </div>
  );

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#02030a] text-slate-100 select-none lg:flex">
      {/* kawasan canvas: mobil = penuh skrin (panel overlay); desktop = lajur tengah antara dua panel */}
      <div className="absolute inset-0 overflow-hidden lg:relative lg:inset-auto lg:flex-1 lg:min-w-0">
      <div ref={hostRef} className="absolute inset-0" />

      {webglError && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="panel p-6 max-w-sm">WebGL tidak tersedia pada peranti/pelayar ini. Sila gunakan pelayar yang menyokong WebGL.</div>
        </div>
      )}

      {toast && (
        <div className="absolute inset-0 z-30 grid place-items-center p-6 pointer-events-none" role="status" aria-live="polite">
          <div
            className={`panel px-5 py-4 max-w-sm text-center transition-all duration-300 ${
              toast.show ? "opacity-100 scale-100" : "opacity-0 scale-95"
            } ${toast.mode === "enhanced" ? "!border-amber-400/60" : "!border-sky-400/50"}`}
          >
            {toast.mode === "real" ? (
              <>
                <div className="text-sm font-bold text-sky-300">Real Scale</div>
                <p className="mt-1 text-[12px] leading-snug text-slate-300">
                  Saiz &amp; jarak mengikut nisbah sebenar. Bumi &amp; Bulan kelihatan sangat kecil; Matahari berada jauh di luar paparan.
                </p>
              </>
            ) : (
              <>
                <div className="text-sm font-bold text-amber-300">⚠ Enhanced Visibility</div>
                <p className="mt-1 text-[12px] leading-snug text-amber-100">
                  Bumi &amp; Bulan diperbesar 7× dan Matahari didekatkan. Bukan skala sebenar — orbit, jarak Bumi–Bulan serta arah cahaya kekal tepat.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      <header className="absolute top-0 inset-x-0 p-2 sm:p-3 flex items-start justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex flex-col gap-2 min-w-0">
          <div className="panel px-3 py-2 w-fit max-w-full lg:absolute lg:left-1/2 lg:top-3 lg:-translate-x-1/2 lg:w-max lg:text-center">
            <div className="flex items-center gap-3 flex-wrap lg:flex-col lg:gap-0.5 lg:flex-nowrap">
              <h1 className="text-base sm:text-lg font-bold tracking-wide leading-tight truncate">🌍 Spherical Earth Simulation</h1>
              <span className="text-xs sm:text-sm font-semibold tabular-nums text-sky-300">
                {info ? formatHeaderDateTime(info.timestampMs) : "—"}
              </span>
              <span className="text-xs sm:text-sm font-semibold tabular-nums text-amber-300" title="Kelajuan simulasi">
                ⏱ {info?.direction === -1 ? "−" : ""}
                {speedMul.toLocaleString("en-US")}×{speedMul === 1 && " (masa nyata)"}
                {info && !info.playing && <span className="text-slate-400"> · dijeda</span>}
              </span>
            </div>
            <p className="hidden sm:block text-xs text-slate-400">Matahari · Bumi · Bulan — skala &amp; orbit Kepler</p>
          </div>
          <div
            className={`panel px-3 py-2 text-[11px] leading-snug w-[calc(100vw-10.5rem)] sm:w-auto sm:max-w-md lg:w-80 ${
              scale === "enhanced" ? "!border-amber-400/60 text-amber-100" : "text-slate-300"
            }`}
          >
            {scale === "real" ? (
              <>
                <b className="text-sky-300">Real Scale</b> — saiz &amp; jarak mengikut nisbah sebenar. Bumi &amp; Bulan sangat kecil berbanding orbit; Matahari (150 juta km) jauh di luar paparan.
              </>
            ) : (
              <>
                <b className="text-amber-300">⚠ Enhanced Visibility — bukan skala sebenar.</b> Bumi &amp; Bulan diperbesar 7×; Matahari dilukis pada 3 juta km (jejari 380 000 km). Orbit &amp; jarak Bumi–Bulan, serta arah cahaya, kekal tepat.
              </>
            )}
          </div>
        </div>

        <div className="pointer-events-auto flex flex-col sm:flex-row gap-1.5 items-end">
          <div className="panel p-1 flex gap-1">
            <button className={`btn !min-h-[34px] ${scale === "real" ? "active" : ""}`} onClick={() => setScale("real")}>
              Real<span className="hidden sm:inline"> Scale</span>
            </button>
            <button className={`btn warn !min-h-[34px] ${scale === "enhanced" ? "active" : ""}`} onClick={() => setScale("enhanced")}>
              Enhanced
            </button>
          </div>
          {canFs && (
            <button className="panel btn !min-h-[42px]" onClick={() => sim()?.toggleFullscreen()} aria-label="Fullscreen" title="Fullscreen">
              {fs ? "⤡ Keluar" : "⤢ Fullscreen"}
            </button>
          )}
        </div>
      </header>

      {/* mini-paparan Bulan dilukis pada canvas utama (scissor), jadi kekal di dalam kawasan canvas */}
      <div className="absolute right-2 top-[7.4rem] sm:top-[8.6rem] lg:top-[4.6rem] lg:right-3 flex flex-col items-end gap-1.5">
        <div
          ref={miniRef}
          className="shrink-0 w-24 h-24 sm:w-28 sm:h-28 lg:w-32 lg:h-32 rounded-sm border-2 border-white/25"
          title="Bulan dilihat dari Bumi"
        />
        <div className="lg:hidden">{phaseCard}</div>
      </div>
    </div>

      <aside
        className={`${tab === "controls" ? "block" : "hidden"} lg:block panel scroll-thin overflow-y-auto absolute left-2 right-2 bottom-14 max-h-[48vh] lg:static lg:order-first lg:w-80 lg:shrink-0 lg:my-3 lg:ml-3 lg:mr-0 lg:max-h-none`}
      >
        {controls}
      </aside>

      <div className="hidden lg:flex lg:order-last flex-col gap-1.5 w-80 shrink-0 min-h-0 my-3 mr-3 ml-0">
        <div className="shrink-0">{phaseCard}</div>
        <aside className="panel scroll-thin overflow-y-auto flex-1 min-h-0">
          <InfoPanel info={info} onJump={(a) => sim()?.jumpToPhase(a)} ec={ec} />
        </aside>
      </div>

      <aside className={`${tab === "info" ? "block" : "hidden"} lg:hidden panel scroll-thin overflow-y-auto absolute left-2 right-2 bottom-14 max-h-[48vh]`}>
        <InfoPanel info={info} onJump={(a) => sim()?.jumpToPhase(a)} ec={ec} />
      </aside>

      <nav className="lg:hidden absolute bottom-0 inset-x-0 p-2 flex gap-1.5">
        <button className={`btn flex-1 ${info?.playing ? "active" : ""}`} onClick={() => (info?.playing ? sim()?.pause() : sim()?.play())}>
          {info?.playing ? "⏸ Pause" : "▶ Play"}
        </button>
        <button className={`btn flex-1 ${tab === "controls" ? "active" : ""}`} onClick={() => setTab(tab === "controls" ? null : "controls")}>
          ⚙ Kawalan
        </button>
        <button className={`btn flex-1 ${tab === "info" ? "active" : ""}`} onClick={() => setTab(tab === "info" ? null : "info")}>
          ℹ Maklumat
        </button>
      </nav>
    </div>
  );
}