import { useEffect, useRef, useState } from "react";
import { MoonSimulator, REALTIME_DPS, type CameraPreset, type ScaleMode, type SimInfo, type ToggleState } from "./sim/engine";
import { MOON, PHASES } from "./sim/astro";

const PHASE_ICON = ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"];
const MAX_DPS = 20; // hari / saat
// Skala logaritma: 0 = masa nyata (1×, paling perlahan) … 100 = 20 hari/s
const speedFromV = (v: number) => REALTIME_DPS * Math.pow(MAX_DPS / REALTIME_DPS, v / 100);
const V0 = 47; // ≈ 0.01 hari/s (14.4 minit/s), kelajuan lalai asal

const PRESETS: { id: CameraPreset; label: string; hint: string }[] = [
  { id: "earth", label: "Earth View", hint: "Pandangan dari permukaan Bumi ke arah Bulan (roda tetikus = zum)" },
  { id: "moonview", label: "Moon View", hint: "Pandangan dari Bulan ke arah Bumi (songsang Earth View; roda tetikus = zum)" },
  { id: "top", label: "Top View", hint: "Orbit dilihat dari atas" },
  { id: "side", label: "Side View", hint: "Orbit dilihat dari sisi (inklinasi 5.145°)" },
  { id: "sun", label: "Sun View", hint: "Sistem dilihat dari arah Matahari" },
  { id: "free", label: "Free View", hint: "Kawalan kamera bebas" },
  { id: "moon", label: "Moon Close-up", hint: "Dekati Bulan dan ikut pergerakannya" },
  { id: "klsky", label: "KL Sky View", hint: "Pandangan langit dari permukaan Bumi di Kuala Lumpur: Matahari & Bulan pada kedudukan sebenar (altitud/azimut)" },
  { id: "earthclose", label: "Earth Close-up", hint: "Dekati Bumi dari sisi Bulan dan ikut arah Bulan (songsang Moon Close-up)" },
];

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

const DATE_FMT = new Intl.DateTimeFormat("ms-MY", { timeZone: MYT, dateStyle: "medium" });
const CLOCK_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: MYT, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const formatDateMYT = (ms: number) => DATE_FMT.format(new Date(ms));
const formatClockMYT = (ms: number | null) => (ms === null ? "—" : CLOCK_FMT.format(new Date(ms)));

function toLocalInputValue(ms: number) {
  const d = new Date(ms + MYT_OFFSET_MS); // baca komponen UTC bagi masa yang sudah dianjak ke MYT
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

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

function InfoPanel({ info, onJump }: { info: SimInfo | null; onJump: (a: number) => void }) {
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
  const [preset, setPreset] = useState<CameraPreset>("free");
  const [scale, setScale] = useState<ScaleMode>("real");
  const [speedV, setSpeedV] = useState(V0);
  const [toggles, setToggles] = useState<ToggleState>({
    rotateEarth: true,
    terminator: true,
    guides: true,
    labels: false,
    ecliptic: false,
    inclination: false,
  });
  const [tab, setTab] = useState<"controls" | "info" | null>(null);
  const [fs, setFs] = useState(false);
  const [webglError, setWebglError] = useState(false);
  const [toast, setToast] = useState<{ mode: ScaleMode; show: boolean } | null>(null);
  const prevScale = useRef<ScaleMode>(scale);

  useEffect(() => {
    if (!hostRef.current || !miniRef.current) return;
    let sim: MoonSimulator;
    try {
      sim = new MoonSimulator({ host: hostRef.current, miniEl: miniRef.current, onInfo: setInfo, onPreset: setPreset });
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

  useEffect(() => simRef.current?.setSpeed(speedFromV(speedV)), [speedV]);
  useEffect(() => simRef.current?.setToggles(toggles), [toggles]);
  useEffect(() => {
    const h = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", h);
    return () => document.removeEventListener("fullscreenchange", h);
  }, []);

  const sim = () => simRef.current;
  const speed = speedFromV(speedV);
  const canFs = typeof document !== "undefined" && document.fullscreenEnabled;
  const tg = (k: keyof ToggleState) => setToggles((t) => ({ ...t, [k]: !t[k] }));
  const ph = info ? PHASES[info.phaseIndex] : PHASES[0];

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
        <div className="text-[11px] text-slate-500 mt-0.5">Atau seret Bulan terus pada paparan 3D.</div>
      </section>

      <section>
        <div className="flex justify-between text-[12px] mb-0.5">
          <label htmlFor="speed" className="text-slate-300 font-medium">
            Kelajuan simulasi
          </label>
          <span className="tabular-nums text-sky-300">{formatSpeed(speed)}</span>
        </div>
        <input id="speed" type="range" min={0} max={100} step={0.5} value={speedV} onChange={(e) => setSpeedV(parseFloat(e.target.value))} />
        <div className="flex justify-between text-[10px] text-slate-500">
          <span>Masa nyata (1×)</span>
          <span>20 hari/s</span>
        </div>
        {speed > 2 && <div className="text-[11px] text-amber-300/90 mt-0.5">Putaran Bumi kelihatan pantas kerana kelajuan tinggi.</div>}
      </section>

      <section>
        <div className="text-[10px] uppercase tracking-widest text-slate-500 mb-1.5">Kamera</div>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.id} title={p.hint} className={`btn ${preset === p.id ? "active" : ""}`} onClick={() => sim()?.setPreset(p.id)}>
              {p.label}
            </button>
          ))}
          <button className="btn" onClick={() => sim()?.resetView()}>
            ⟲ Reset View
          </button>
        </div>
        <div className="text-[11px] text-slate-500 mt-1 leading-snug">
          Seret = putar · Roda / cubit = zum · Klik kanan / dua jari = pan.
          {preset === "earth" && <span className="text-sky-300"> Earth View: kamera di Bumi menjejak Bulan; roda = zum.</span>}
          {preset === "moonview" && <span className="text-sky-300"> Moon View: kamera di Bulan menjejak Bumi; roda = zum.</span>}
          {preset === "klsky" && <span className="text-sky-300"> KL Sky View: seret = lihat sekeliling; roda = zum.</span>}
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
        </div>
        {toggles.inclination && (
          <div className="text-[11px] text-slate-500 mt-1 leading-snug">
            Orbit Bulan condong ≈ 5.145° terhadap satah ekliptik; sudut ditunjukkan di bawah garis Bumi–Matahari. <span className="text-sky-300">Side View</span> memberi sudut paling jelas.
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#02030a] text-slate-100 select-none">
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
              <h1 className="text-sm sm:text-base font-bold tracking-wide leading-tight truncate">🌙 3D Moon Phase Simulator</h1>
              <span className="text-[11px] sm:text-xs font-semibold tabular-nums text-sky-300">
                {info ? formatDateTime(info.timestampMs) : "—"}
              </span>
            </div>
            <p className="hidden sm:block text-[11px] text-slate-400">Matahari · Bumi · Bulan — skala &amp; orbit Kepler</p>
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

      <div className="absolute right-2 top-[7.4rem] sm:top-[8.6rem] lg:top-[4.6rem] lg:right-3 lg:w-80 flex flex-col items-end lg:flex-row lg:items-stretch gap-1.5">
        <div
          ref={miniRef}
          className="shrink-0 w-24 h-24 sm:w-28 sm:h-28 lg:w-32 lg:h-32 rounded-sm border-2 border-white/25"
          title="Bulan dilihat dari Bumi"
        />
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
      </div>

      <aside
        className={`${tab === "controls" ? "block" : "hidden"} lg:block panel scroll-thin overflow-y-auto absolute left-2 right-2 bottom-14 max-h-[48vh] lg:left-3 lg:right-auto lg:w-80 lg:bottom-3 lg:top-[9rem] lg:max-h-none`}
      >
        {controls}
      </aside>

      <aside className="hidden lg:block panel scroll-thin overflow-y-auto absolute right-3 w-80 top-[13.6rem] bottom-3">
        <InfoPanel info={info} onJump={(a) => sim()?.jumpToPhase(a)} />
      </aside>

      <aside className={`${tab === "info" ? "block" : "hidden"} lg:hidden panel scroll-thin overflow-y-auto absolute left-2 right-2 bottom-14 max-h-[48vh]`}>
        <InfoPanel info={info} onJump={(a) => sim()?.jumpToPhase(a)} />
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