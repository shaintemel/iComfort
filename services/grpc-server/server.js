// iComfort gRPC sunucusu: doluluk tahmini + sefer onerisi
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { Pool } = require('pg');
try { require('dotenv').config(); } catch (_) { /* dotenv opsiyonel */ }
const dolulukModeli = require('./model');

const PORT = process.env.GRPC_PORT || '50051';
const CACHE_TTL_MS = (Number(process.env.CACHE_TTL_SN) || 60) * 1000;
const VARSAYILAN_ESIK = 60;

// ---- .proto sozlesmesini yukle ------------------------------------------
const PROTO_PATH = path.join(__dirname, '..', '..', 'proto', 'icomfort.proto');
const def = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true, longs: String, defaults: true, oneofs: true,
});
const icomfort = grpc.loadPackageDefinition(def).icomfort.v1;

// ---- veritabani baglantisi ------------------------------------------------
if (!process.env.PGPASSWORD) {
  console.error('HATA: PGPASSWORD ortam degiskeni tanimli degil.');
  process.exit(1);
}

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT) || 5432,
  database: process.env.PGDATABASE || 'icomfort',
  user: process.env.PGUSER || 'ml_servis',
  password: process.env.PGPASSWORD,
  max: 5,
});

// ---- doluluk modeli (ml/egit.py -> model/doluluk_gbr_v1.json) ---------------
const MODEL = dolulukModeli.yukle();
console.log(MODEL
  ? `Doluluk modeli yuklendi: ${MODEL.surum} (${MODEL.agaclar.length} agac, egitim ${MODEL.egitim.baslangic}..${MODEL.egitim.bitis})`
  : 'Doluluk modeli yok ya da MODEL_KULLAN=0: kayitli tahmin / fn_tahmini_doluluk kullanilacak');

// Modelin girdileri: seferin duraga varis ani (yerel saat), gecmis ortalama ve o saatteki ilce havasi.
// ml_servis rolunun mevcut SELECT yetkileri (07_guvenlik.sql) yeterlidir.
const MODEL_GIRDI_SQL = `
  SELECT h.hat_kodu,
         to_char(v.yerel, 'YYYY-MM-DD')          AS yerel_tarih,
         extract(hour   FROM v.yerel)::int        AS saat,
         extract(isodow FROM v.yerel)::int        AS hg,
         extract(month  FROM v.yerel)::int        AS ay,
         m.ort_oran::float8                       AS taban,
         hv.sicaklik_c::float8                    AS sicaklik,
         hv.yagis_mm::float8                      AS yagis,
         hv.ruzgar_kmh::float8                    AS ruzgar,
         hk.kategori::text                        AS kategori,
         hk.aciklama                              AS aciklama
    FROM sefer s
    JOIN hat h        ON h.hat_id = s.hat_id
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon AND hd.durak_id = $2
    JOIN durak d      ON d.durak_id = $2
    CROSS JOIN LATERAL (SELECT s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS varis) z
    CROSS JOIN LATERAL (SELECT z.varis AT TIME ZONE 'Europe/Istanbul' AS yerel) v
    LEFT JOIN mv_durak_saatlik_doluluk m
           ON m.hat_id = s.hat_id AND m.yon = s.yon AND m.durak_id = $2
          AND m.gun_tipi = CASE WHEN extract(isodow FROM v.yerel) >= 6 THEN 'hafta_sonu' ELSE 'hafta_ici' END
          AND m.saat = extract(hour FROM v.yerel)::smallint
    LEFT JOIN hava_durumu hv ON hv.ilce_id = d.ilce_id AND hv.olcum_zamani = date_trunc('hour', z.varis)
    LEFT JOIN hava_kosulu hk ON hk.wmo_kodu = hv.wmo_kodu
   WHERE s.sefer_id = $1`;

async function modelTahmini(tripId, stopId) {
  if (!MODEL) return null;
  const r = await pool.query(MODEL_GIRDI_SQL, [tripId, stopId]);
  const g = r.rows[0];
  if (!g || g.taban === null) return null;     // gecmis ortalama yoksa eski akisa dus
  const hava = g.sicaklik === null ? null
    : { sicaklik: g.sicaklik, yagis: g.yagis || 0, ruzgar: g.ruzgar || 0, kategori: g.kategori };
  const t = dolulukModeli.tahmin(MODEL, {
    hatKodu: g.hat_kodu, yerelTarih: g.yerel_tarih, saat: g.saat, hg: g.hg, ay: g.ay, taban: g.taban, hava,
  });
  return {
    occupancy_percent: t.oran,
    confidence: MODEL.guven,
    model_version: MODEL.surum,
    percent_without_weather: t.havasiz,
    weather_effect_percent: t.havaEtkisi,
    weather_condition: hava
      ? `${g.aciklama}, ${Math.round(hava.sicaklik)}°C${hava.yagis > 0 ? `, ${String(hava.yagis).replace('.', ',')} mm` : ''}` : '',
    has_weather: !!hava,
  };
}

// ---- basit bellek ici cache (anahtar: sefer:durak) --------------------------
const cache = new Map();
function cacheGet(key) {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() > e.bitis) { cache.delete(key); return null; }
  return e.deger;
}
function cacheSet(key, deger) {
  cache.set(key, { deger, bitis: Date.now() + CACHE_TTL_MS });
}

// ---- gecikme olcumu ---------------------------------------------------------
function sureMs(baslangic) {
  return Number(process.hrtime.bigint() - baslangic) / 1e6;
}
function logla(ad, ms, ek) {
  console.log(`[${new Date().toISOString()}] ${ad} ${ms.toFixed(2)} ms ${ek || ''}`);
}

// ---- RPC 1: PredictOccupancy ------------------------------------------------
async function predictOccupancy(call, callback) {
  const t0 = process.hrtime.bigint();
  const tripId = call.request.trip_id;      // long -> string
  const stopId = call.request.stop_id;

  if (!tripId || tripId === '0' || !stopId) {
    return callback({ code: grpc.status.INVALID_ARGUMENT,
                      message: 'trip_id ve stop_id zorunlu' });
  }

  const key = `${tripId}:${stopId}`;
  const onbellek = cacheGet(key);
  if (onbellek) {
    logla('PredictOccupancy', sureMs(t0), `cache=HIT ${key}`);
    return callback(null, { ...onbellek, from_cache: true });
  }

  try {
    // 1) model (gbr-v1): gecmis ortalama x ogrenilmis saat/gun/tatil/hava duzeltmesi
    const m = await modelTahmini(tripId, stopId);
    if (m) {
      cacheSet(key, m);
      logla('PredictOccupancy', sureMs(t0), `cache=MISS model=${m.model_version} ${key}`);
      return callback(null, { ...m, from_cache: false });
    }

    // 2) en yeni kayitli tahmin (ix_tahmin_sefer_durak indeksi bu sorgu icin)
    let r = await pool.query(
      `SELECT tahmini_oran::float8 AS oran, coalesce(guven_skoru, 0)::float8 AS guven, model_surumu
         FROM doluluk_tahmini
        WHERE sefer_id = $1 AND durak_id = $2
        ORDER BY olusturma DESC LIMIT 1`, [tripId, stopId]);

    let cevap;
    if (r.rows.length) {
      const s = r.rows[0];
      cevap = { occupancy_percent: s.oran, confidence: s.guven, model_version: s.model_surumu };
    } else {
      // 3) kayitli tahmin yok: gecmis ortalama fonksiyonuna dus
      r = await pool.query('SELECT fn_tahmini_doluluk($1, $2)::float8 AS oran', [tripId, stopId]);
      const oran = r.rows[0] && r.rows[0].oran;
      if (oran === null || oran === undefined) {
        logla('PredictOccupancy', sureMs(t0), `NOT_FOUND ${key}`);
        return callback({ code: grpc.status.NOT_FOUND,
                          message: 'bu sefer/durak icin tahmin yok' });
      }
      cevap = { occupancy_percent: oran, confidence: 0.5, model_version: 'fn-ortalama' };
    }

    cacheSet(key, cevap);
    logla('PredictOccupancy', sureMs(t0), `cache=MISS ${key}`);
    callback(null, { ...cevap, from_cache: false });
  } catch (err) {
    console.error('PredictOccupancy hata:', err.message);
    callback({ code: grpc.status.INTERNAL, message: 'veritabani hatasi' });
  }
}

// ---- RPC 2: RecommendTrip ---------------------------------------------------
async function recommendTrip(call, callback) {
  const t0 = process.hrtime.bigint();
  const { stop_id, line_id, at_time } = call.request;
  const esik = call.request.threshold_percent > 0
    ? call.request.threshold_percent : VARSAYILAN_ESIK;

  if (!stop_id || !line_id) {
    return callback({ code: grpc.status.INVALID_ARGUMENT,
                      message: 'stop_id ve line_id zorunlu' });
  }
  let zaman = null;
  const kaynakZaman = at_time || process.env.SIMULATED_NOW || '';  // istek > ortam degiskeni > su an
  if (kaynakZaman) {
    const d = new Date(kaynakZaman);
    if (isNaN(d.getTime())) {
      return callback({ code: grpc.status.INVALID_ARGUMENT,
                        message: 'at_time ISO-8601 olmali' });
    }
    zaman = d.toISOString();
  }

  try {
    const r = await pool.query(
      `SELECT sefer_id::text AS sefer_id, hat_kodu, bekleme_dk, tahmini_oran::float8 AS oran
         FROM fn_sonraki_bos_sefer($1, $2, $3, coalesce($4::timestamptz, now()))`,
      [stop_id, line_id, esik, zaman]);

    logla('RecommendTrip', sureMs(t0), `stop=${stop_id} line=${line_id} esik=${esik}`);
    if (!r.rows.length) return callback(null, { found: false });
    const s = r.rows[0];
    callback(null, {
      found: true, trip_id: s.sefer_id, wait_minutes: s.bekleme_dk,
      predicted_percent: s.oran, line_code: s.hat_kodu,
    });
  } catch (err) {
    console.error('RecommendTrip hata:', err.message);
    callback({ code: grpc.status.INTERNAL, message: 'veritabani hatasi' });
  }
}

// ---- sunucuyu baslat --------------------------------------------------------
// Acilista veritabani baglantisini dogrula ve isit (ilk cagri 800 ms zaman asimina takilmasin)
pool.query('SELECT 1').then(() => console.log('Veritabani baglantisi hazir'))
  .catch((e) => console.error('UYARI: veritabanina baglanilamadi:', e.message));

const server = new grpc.Server();
server.addService(icomfort.OccupancyService.service, {
  PredictOccupancy: predictOccupancy,
  RecommendTrip: recommendTrip,
});
server.bindAsync(`0.0.0.0:${PORT}`, grpc.ServerCredentials.createInsecure(), (err, port) => {
  if (err) { console.error('Sunucu baslamadi:', err); process.exit(1); }
  console.log(`iComfort gRPC sunucusu ${port} portunda calisiyor`);
});

process.on('SIGINT', () => { server.forceShutdown(); pool.end().then(() => process.exit(0)); });
