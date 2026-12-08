
// API Gateway — SOA mimarisinin 5. katmanı.
const express = require("express");
const { sorgu, islem, havuz } = require("./db");
const { jetonUret, jetonOku, jetonGerekli } = require("./auth");
const { tahminEt, seferOner, ayaktaMi, ADRES: GRPC_ADRES } = require("./grpc");

const swaggerUi = require("swagger-ui-express");
const YAML = require("yamljs");
const rateLimit = require("express-rate-limit");

const app = express();
app.use(express.json());
app.use(jetonOku);

app.use((istek, _yanit, sonraki) => {
  istek.id = Math.random().toString(36).slice(2, 8);
  console.log(`[${istek.id}] ${istek.method} ${istek.originalUrl}`);
  sonraki();
});

const API = "/api/v1";
const sar = (f) => (i, y, s) => Promise.resolve(f(i, y, s)).catch(s);

// Sözleşmeyi gezilebilir hale getir: http://localhost:8080/docs
app.use("/docs", swaggerUi.serve, swaggerUi.setup(YAML.load(__dirname + "/../openapi.yaml")));

// Hız sınırı: tek bir istemcinin veritabanını ve İETT kotasını tüketmesini engeller.
app.use(API, rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { hata: "Çok fazla istek, biraz bekleyin" },
}));

// --- Sağlık ---------------------------------------------------------
app.get(`${API}/health`, sar(async (_i, y) => {
  await sorgu("SELECT 1");
  y.json({
    durum: "ayakta",
    veritabani: true,
    grpc: await ayaktaMi(),
    grpc_adres: GRPC_ADRES,
  });
}));

// --- Kimlik ---------------------------------------------------------
app.post(`${API}/auth/register`, sar(async (i, y) => {
  const { ad_soyad, eposta, sifre, telefon } = i.body ?? {};
  if (!ad_soyad || !eposta || !sifre) {
    return y.status(400).json({ hata: "ad_soyad, eposta ve sifre zorunlu" });
  }
  const r = await sorgu(
    "SELECT durak.fn_kullanici_kaydet($1, $2, $3, $4) AS kullanici_id",
    [ad_soyad, eposta, sifre, telefon ?? null]
  );
  y.status(201).json({ kullanici_id: r[0].kullanici_id });
}));

app.post(`${API}/auth/login`, sar(async (i, y) => {
  const { eposta, sifre } = i.body ?? {};
  if (!eposta || !sifre) {
    return y.status(400).json({ hata: "eposta ve sifre zorunlu" });
  }
  const r = await sorgu("SELECT * FROM durak.fn_kullanici_dogrula($1, $2)", [eposta, sifre]);
  if (r.length === 0) return y.status(401).json({ hata: "E-posta veya şifre hatalı" });
  y.json({ token: jetonUret(r[0]), kullanici: r[0] });
}));

// --- Duraklar -------------------------------------------------------
app.get(`${API}/stops`, sar(async (i, y) => {
  const { lat, lng, r } = i.query;
  if (!lat || !lng) return y.status(400).json({ hata: "lat ve lng zorunlu" });
  y.json(await sorgu(
    "SELECT * FROM durak.fn_yakin_duraklar($1, $2, $3)",
    [Number(lat), Number(lng), Number(r ?? 1.0)]
  ));
}));

app.get(`${API}/stops/:durak_id/arrivals`, sar(async (i, y) => {
  y.json(await sorgu(
    `SELECT sefer_id, hat_kodu, yon, plaka, varis_zamani, tahmini_oran, seviye
       FROM durak.v_yaklasan_seferler
      WHERE durak_id = $1
      ORDER BY varis_zamani
      LIMIT 20`,
    [Number(i.params.durak_id)]
  ));
}));

// --- Hatlar ---------------------------------------------------------
app.get(`${API}/lines`, sar(async (_i, y) => {
  y.json(await sorgu(
    "SELECT hat_id, hat_kodu, hat_adi FROM durak.hat WHERE aktif ORDER BY hat_kodu"
  ));
}));

app.get(`${API}/lines/:hat_kodu/route`, sar(async (i, y) => {
  y.json(await sorgu(
    `SELECT sira_no, durak_id, durak_adi, enlem, boylam, ort_varis_dk
       FROM durak.v_hat_guzergah
      WHERE hat_kodu = $1 AND yon = $2
      ORDER BY sira_no`,
    [i.params.hat_kodu, i.query.yon ?? "G"]
  ));
}));

// Projenin ana özelliği: alternatif sefer önerisi
app.get(`${API}/lines/:hat_kodu/alternatives`, sar(async (i, y) => {
  const durakId = Number(i.query.stop_id);
  if (!durakId) return y.status(400).json({ hata: "stop_id zorunlu" });
  const pencere = Number(i.query.pencere_dk ?? 45);

  const sonuc = await islem(i.kullanici?.sub, async (c) => {
    const hat = await c.query(
      "SELECT hat_id FROM durak.hat WHERE hat_kodu = $1 AND aktif", [i.params.hat_kodu]
    );
    if (hat.rows.length === 0) return null;

    const r = await c.query(
      "SELECT * FROM durak.fn_alternatif_seferler($1, $2, now(), $3)",
      [durakId, hat.rows[0].hat_id, pencere]
    );

    // Sorgu geçmişi RLS altında; app.kullanici_id islem() tarafından ayarlandı.
    const onerilen = r.rows.find((s) => s.onerilen) ?? null;
    await c.query(
      `INSERT INTO durak.sorgu_gecmisi (kullanici_id, durak_id, hat_id, onerilen_sefer_id)
       VALUES ($1, $2, $3, $4)`,
      [i.kullanici?.sub ?? null, durakId, hat.rows[0].hat_id, onerilen?.sefer_id ?? null]
    );
    return r.rows;
  });

  if (sonuc === null) return y.status(404).json({ hata: "Hat bulunamadı" });
  y.json(sonuc);
}));

// --- Canlı araç konumları (İETT) ------------------------------------
app.get(`${API}/live/vehicles`, sar(async (i, y) => {
  y.json(await sorgu(
    `SELECT DISTINCT ON (kapino)
            kapino, hat_kodu, hat_adi, yon,
            enlem, boylam, yakin_durak_kodu, olcum_zamani
       FROM durak.arac_konum
      WHERE ($1::text IS NULL OR hat_kodu = $1)
        AND olcum_zamani > now() - interval '30 minutes'
      ORDER BY kapino, olcum_zamani DESC`,
    [i.query.hat_kodu ?? null]
  ));
}));

// --- Favoriler (RLS ile korunuyor) ----------------------------------
app.get(`${API}/favorites`, jetonGerekli(), sar(async (i, y) => {
  y.json(await islem(i.kullanici.sub, async (c) =>
    (await c.query("SELECT * FROM durak.v_benim_favorilerim")).rows
  ));
}));

app.post(`${API}/favorites`, jetonGerekli(), sar(async (i, y) => {
  const { durak_id, hat_id, etiket } = i.body ?? {};
  if (!durak_id) return y.status(400).json({ hata: "durak_id zorunlu" });
  const satir = await islem(i.kullanici.sub, async (c) =>
    (await c.query(
      `INSERT INTO durak.favori (kullanici_id, durak_id, hat_id, etiket)
       VALUES ($1, $2, $3, $4) RETURNING favori_id`,
      [i.kullanici.sub, durak_id, hat_id ?? null, etiket ?? null]
    )).rows[0]
  );
  y.status(201).json(satir);
}));

app.delete(`${API}/favorites/:favori_id`, jetonGerekli(), sar(async (i, y) => {
  await islem(i.kullanici.sub, async (c) =>
    c.query("DELETE FROM durak.favori WHERE favori_id = $1", [Number(i.params.favori_id)])
  );
  y.status(204).end();
}));
// --- Tahmin: gRPC, erişilemezse veritabanına düşer --------------------
app.post(`${API}/predict`, sar(async (i, y) => {
  const { sefer_id, durak_id } = i.body ?? {};
  if (!sefer_id || !durak_id) {
    return y.status(400).json({ hata: "sefer_id ve durak_id zorunlu" });
  }

  try {
    const r = await tahminEt({ trip_id: sefer_id, stop_id: durak_id });
    const oran = Number(r.occupancy_percent);
    const s = await sorgu("SELECT durak.fn_doluluk_seviyesi($1) AS seviye", [oran]);
    return y.json({
      oran,
      seviye: s[0].seviye,
      guven: Number(r.confidence),
      model_surumu: r.model_version,
      onbellek: r.from_cache,
      kaynak: "grpc",
    });
  } catch (e) {
    // Tahmin servisi yoksa sistem durmaz: fn_tahmini_doluluk geçmiş
    // ortalama + hava düzeltmesiyle bir değer üretir.
    console.warn(`[${i.id}] gRPC erisilemedi (${e.code ?? e.message}) -> veritabani`);
    const r = await sorgu(
      `SELECT o.oran, durak.fn_doluluk_seviyesi(o.oran) AS seviye
         FROM durak.fn_tahmini_doluluk($1, $2) AS o(oran)`,
      [sefer_id, durak_id]
    );
    if (r[0]?.oran == null) {
      return y.status(503).json({ hata: "Tahmin üretilemedi", kaynak: "yok" });
    }
    return y.json({
      oran: Number(r[0].oran),
      seviye: r[0].seviye,
      guven: null,
      model_surumu: null,
      onbellek: false,
      kaynak: "veritabani",
    });
  }
}));

// --- Öneri: eşiğin altındaki ilk sefer (gRPC) -------------------------
app.get(`${API}/recommend`, sar(async (i, y) => {
  const durakId = Number(i.query.stop_id);
  const hatKodu = i.query.hat_kodu;
  const esik    = Number(i.query.esik ?? 70);
  if (!durakId || !hatKodu) {
    return y.status(400).json({ hata: "stop_id ve hat_kodu zorunlu" });
  }

  const hat = await sorgu(
    "SELECT hat_id FROM durak.hat WHERE hat_kodu = $1 AND aktif", [hatKodu]
  );
  if (hat.length === 0) return y.status(404).json({ hata: "Hat bulunamadı" });

  try {
    const r = await seferOner({
      stop_id: durakId,
      line_id: hat[0].hat_id,
      threshold_percent: esik,
    });
    if (!r.found) {
      return y.status(404).json({ hata: "Eşiğin altında sefer bulunamadı", esik });
    }
    y.json({
      sefer_id: Number(r.trip_id),
      bekleme_dk: r.wait_minutes,
      tahmini_oran: Number(r.predicted_percent),
      hat_kodu: r.line_code,
      kaynak: "grpc",
    });
  } catch (e) {
    y.status(503).json({ hata: "Tahmin servisi erişilemez", kod: e.code });
  }
}));
// --- Hata -> HTTP eşlemesi ------------------------------------------
app.use((hata, istek, yanit, _sonraki) => {
  const esleme = {
    "23505": [409, "Bu kayıt zaten var"],
    "23514": [400, "Veri doğrulamadan geçmedi"],
    "22023": [400, hata.message],
    "42501": [403, "Veritabanı yetkisi yok"],
    "P0002": [404, hata.message],
    "57014": [504, "Sorgu zaman aşımına uğradı"],
  };
  const [kod, mesaj] = esleme[hata.code] ?? [500, "Sunucu hatası"];
  console.error(`[${istek.id}] ${hata.code ?? "-"} ${hata.message}`);
  yanit.status(kod).json({ hata: mesaj });
});

const PORT = 8080;
app.listen(PORT, () => console.log(`Gateway ayakta: http://localhost:${PORT}${API}`));

process.on("SIGINT", async () => { await havuz.end(); process.exit(0); });