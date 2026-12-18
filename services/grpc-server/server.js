// iComfort gRPC sunucusu: doluluk tahmini + sefer onerisi
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { Pool } = require('pg');
try { require('dotenv').config(); } catch (_) { /* dotenv opsiyonel */ }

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
    // en yeni tahmin (ix_tahmin_sefer_durak indeksi bu sorgu icin)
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
      // kayitli tahmin yok: gecmis ortalama fonksiyonuna dus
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
