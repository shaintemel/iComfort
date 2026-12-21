// Open-Meteo saatlik hava verisini (geçmiş 1 gün + 3 gün tahmin) ilçe bazında
// durak.hava_durumu tablosuna yazar. Doluluk modeli (gRPC, gbr-v1) seferin varış
// saatindeki bu satırı okuyup hava etkisini hesaplar.
//
//   node hava.js              tek sefer çalışır
//   node hava.js --surekli    her saat başı yeniler (HAVA_ARALIK_DK ile değişir)
//   node hava.js --dosya x.json   ağa çıkmadan kayıtlı bir Open-Meteo yanıtını yükler (test)
//
// Veritabanına ml_servis rolüyle bağlanır; bu rolün hava_durumu üzerinde SELECT/INSERT/UPDATE
// yetkisi 07_guvenlik.sql'de zaten tanımlıdır. Anahtar gerektirmez.
const fs = require("fs");
const { Pool } = require("pg");
try { require("dotenv").config({ path: __dirname + "/.env" }); } catch (_) { /* dotenv opsiyonel */ }

const UC_NOKTA = "https://api.open-meteo.com/v1/forecast";
const ARALIK_MS = (Number(process.env.HAVA_ARALIK_DK) || 60) * 60 * 1000;

if (!process.env.PGPASSWORD) {
  console.error("HATA: PGPASSWORD tanımlı değil (.env.example'a bakın).");
  process.exit(1);
}
const havuz = new Pool({
  host: process.env.PGHOST || "localhost",
  port: Number(process.env.PGPORT) || 5432,
  database: process.env.PGDATABASE || "icomfort",
  user: process.env.PGUSER || "ml_servis",
  password: process.env.PGPASSWORD,
  max: 2,
});

// WMO kodu -> uygulamanın hava_kategori değeri (ml/egit.py ile aynı kural)
function kategori(kod) {
  if (kod <= 1) return "acik";
  if (kod <= 3) return "bulutlu";
  if (kod === 45 || kod === 48) return "sisli";
  if ((kod >= 71 && kod <= 77) || kod === 85 || kod === 86) return "karli";
  if (kod >= 95) return "firtina";
  return "yagmurlu";
}

// hava_kosulu sözlüğünde olmayan bir kod gelirse aynı kategorideki en yakın kodu kullan
// (ml_servis sözlüğe yazamaz; FK ihlali olmasın).
function kodEsle(kod, sozluk) {
  if (sozluk.has(kod)) return kod;
  const ayni = [...sozluk.entries()].filter(([, k]) => k === kategori(kod)).map(([c]) => c);
  const aday = ayni.length ? ayni : [...sozluk.keys()];
  return aday.reduce((en, c) => (Math.abs(c - kod) < Math.abs(en - kod) ? c : en), aday[0]);
}

async function ilceler() {
  const r = await havuz.query(
    `SELECT i.ilce_id, i.ilce_adi, avg(d.enlem)::float8 AS enlem, avg(d.boylam)::float8 AS boylam
       FROM durak.ilce i JOIN durak.durak d ON d.ilce_id = i.ilce_id
      WHERE d.aktif
      GROUP BY i.ilce_id, i.ilce_adi
      ORDER BY i.ilce_id`);
  return r.rows;
}

async function openMeteo(liste) {
  const q = new URLSearchParams({
    latitude: liste.map((x) => x.enlem.toFixed(4)).join(","),
    longitude: liste.map((x) => x.boylam.toFixed(4)).join(","),
    hourly: "temperature_2m,precipitation,wind_speed_10m,weather_code",
    past_days: "1",
    forecast_days: "3",
    timeformat: "unixtime",
    timezone: "UTC",
  });
  const y = await fetch(`${UC_NOKTA}?${q}`, { signal: AbortSignal.timeout(30000) });
  if (!y.ok) throw new Error(`Open-Meteo HTTP ${y.status}: ${(await y.text()).slice(0, 200)}`);
  return y.json();
}

async function tur(dosya) {
  const t0 = Date.now();
  const liste = await ilceler();
  if (!liste.length) throw new Error("Hiç aktif durak/ilçe yok");
  const sozluk = new Map((await havuz.query(
    "SELECT wmo_kodu, kategori::text AS kategori FROM durak.hava_kosulu")).rows.map((r) => [r.wmo_kodu, r.kategori]));

  let yanit = dosya ? JSON.parse(fs.readFileSync(dosya, "utf8")) : await openMeteo(liste);
  if (!Array.isArray(yanit)) yanit = [yanit];          // tek konumda nesne döner
  if (yanit.length !== liste.length) throw new Error(`Beklenen ${liste.length} konum, gelen ${yanit.length}`);

  const satir = [];
  yanit.forEach((konum, i) => {
    const h = konum.hourly;
    h.time.forEach((ts, j) => {
      const sic = h.temperature_2m[j], kod = h.weather_code[j];
      if (sic == null || kod == null) return;
      satir.push([liste[i].ilce_id, new Date(ts * 1000).toISOString(),
        Math.round(sic * 10) / 10, Math.max(h.precipitation[j] ?? 0, 0),
        Math.max(h.wind_speed_10m[j] ?? 0, 0), kodEsle(kod, sozluk)]);
    });
  });

  // Tek ifadeyle toplu upsert: aynı ilçe+saat varsa günceller (uq_hava_ilce_saat)
  const c = await havuz.connect();
  try {
    await c.query("BEGIN");
    const r = await c.query(
      `INSERT INTO durak.hava_durumu (ilce_id, olcum_zamani, sicaklik_c, yagis_mm, ruzgar_kmh, wmo_kodu)
       SELECT * FROM unnest($1::smallint[], $2::timestamptz[], $3::numeric[], $4::numeric[], $5::numeric[], $6::smallint[])
       ON CONFLICT (ilce_id, olcum_zamani) DO UPDATE
         SET sicaklik_c = EXCLUDED.sicaklik_c, yagis_mm = EXCLUDED.yagis_mm,
             ruzgar_kmh = EXCLUDED.ruzgar_kmh, wmo_kodu = EXCLUDED.wmo_kodu`,
      [0, 1, 2, 3, 4, 5].map((k) => satir.map((s) => s[k])));
    await c.query("COMMIT");
    console.log(`[${new Date().toISOString()}] ${liste.length} ilçe, ${r.rowCount} saatlik hava satırı yazıldı (${Date.now() - t0} ms)`);
  } catch (e) {
    await c.query("ROLLBACK"); throw e;
  } finally { c.release(); }
}

async function main() {
  const arg = process.argv.slice(2);
  const dosya = arg.includes("--dosya") ? arg[arg.indexOf("--dosya") + 1] : null;
  if (!arg.includes("--surekli")) {
    await tur(dosya);
    return havuz.end();
  }
  for (;;) {
    try { await tur(null); } catch (e) { console.error("Hava turu başarısız:", e.message); }
    await new Promise((r) => setTimeout(r, ARALIK_MS));
  }
}

main().catch((e) => { console.error("HATA:", e.message); process.exit(1); });
