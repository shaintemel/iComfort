// =====================================================================
//  Akıllı Durak Asistanı — Entegrasyon katmanı (REST/JSON Gateway)
//  Tüm iş kuralları veritabanındaki view / fonksiyon / prosedürlerdedir;
//  gateway yalnızca kimlik doğrular, parametreleri doğrular ve aktarır.
// =====================================================================
require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { uygulamaHavuzu: db, analistHavuzu, kullaniciIle } = require('./db');
const { tokenUret, istegeBagli, zorunlu, rol } = require('./auth');

const app = express();
app.use(cors());
app.use(express.json({ limit: '100kb' }));

const tamsayi = (v) => (/^\d+$/.test(String(v ?? '')) ? Number(v) : null);
const sar = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------------------------------------------------------------------
app.get('/api/saglik', sar(async (_req, res) => {
  await db.query('SELECT 1');
  res.json({ durum: 'ok', mod: 'canli' });
}));

// ---------------------------------------------------------------------
// Kimlik doğrulama (şifre kontrolü veritabanında, bcrypt + SECURITY DEFINER)
// ---------------------------------------------------------------------
app.post('/api/auth/kayit', sar(async (req, res) => {
  const { ad_soyad, eposta, sifre, telefon } = req.body || {};
  if (!ad_soyad || !eposta || !sifre) return res.status(400).json({ hata: 'Eksik alan' });
  const { rows } = await db.query(
    'SELECT fn_kullanici_kaydet($1, $2, $3, $4) AS id',
    [ad_soyad, eposta, sifre, telefon || null]
  );
  res.status(201).json({ kullanici_id: rows[0].id });
}));

app.post('/api/auth/giris', sar(async (req, res) => {
  const { eposta, sifre } = req.body || {};
  const { rows } = await db.query('SELECT * FROM fn_kullanici_dogrula($1, $2)', [eposta || '', sifre || '']);
  if (!rows.length) return res.status(401).json({ hata: 'E-posta veya şifre hatalı' });
  res.json({ token: tokenUret(rows[0]), kullanici: rows[0] });
}));

// ---------------------------------------------------------------------
// 1. adım: Hat ve durak seçimi
// ---------------------------------------------------------------------
app.get('/api/duraklar', sar(async (req, res) => {
  const q = (req.query.q || '').trim();
  const { rows } = await db.query(
    `SELECT d.durak_id, d.durak_kodu, d.durak_adi, i.ilce_adi,
            d.enlem::float AS enlem, d.boylam::float AS boylam,
            array_agg(DISTINCT h.hat_kodu ORDER BY h.hat_kodu) AS hatlar
       FROM durak d
       JOIN ilce i USING (ilce_id)
       LEFT JOIN hat_durak hd ON hd.durak_id = d.durak_id
       LEFT JOIN hat h ON h.hat_id = hd.hat_id
      WHERE d.aktif AND ($1 = '' OR d.durak_adi ILIKE '%' || $1 || '%')   -- GIN trigram indeksi
      GROUP BY d.durak_id, i.ilce_adi
      ORDER BY d.durak_adi`, [q]);
  res.json(rows);
}));

app.get('/api/duraklar/yakin', sar(async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon), r = Number(req.query.r || 1);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ hata: 'lat/lon gerekli' });
  const { rows } = await db.query('SELECT * FROM fn_yakin_duraklar($1, $2, $3)', [lat, lon, Math.min(r, 5)]);
  res.json(rows);
}));

app.get('/api/hatlar', sar(async (_req, res) => {
  const { rows } = await db.query(
    `SELECT hat_id, hat_kodu, hat_adi, yon,
            array_agg(durak_id ORDER BY sira_no) AS duraklar,
            array_agg(ort_varis_dk ORDER BY sira_no) AS varis_dk
       FROM v_hat_guzergah
      GROUP BY hat_id, hat_kodu, hat_adi, yon
      ORDER BY hat_kodu, yon`);
  const hatlar = {};
  for (const r of rows) {
    hatlar[r.hat_id] ??= { hat_id: r.hat_id, hat_kodu: r.hat_kodu, hat_adi: r.hat_adi, guzergah: {} };
    hatlar[r.hat_id].guzergah[r.yon] = { duraklar: r.duraklar, varis_dk: r.varis_dk };
  }
  res.json(Object.values(hatlar));
}));

// ---------------------------------------------------------------------
// 2. ve 3. adım: Kalabalık analizi + alternatif öneri
// ---------------------------------------------------------------------
app.get('/api/duraklar/:id/alternatifler', istegeBagli, sar(async (req, res) => {
  const durakId = tamsayi(req.params.id);
  const hatId = tamsayi(req.query.hat);
  const pencere = Math.min(tamsayi(req.query.pencere) || 60, 180);
  if (!durakId) return res.status(400).json({ hata: 'Geçersiz durak' });

  const sonuc = await kullaniciIle(req.kullanici?.sub, async (c) => {
    const { rows } = await c.query(
      'SELECT * FROM fn_alternatif_seferler($1, $2, now(), $3)', [durakId, hatId, pencere]);
    const oneri = rows.find((r) => r.onerilen);
    // Uygulama akışı kaydı (RLS: yalnızca kendi adına veya anonim)
    await c.query(
      `INSERT INTO sorgu_gecmisi (kullanici_id, durak_id, hat_id, onerilen_sefer_id)
       VALUES (nullif(current_setting('app.kullanici_id', true), '')::int, $1, $2, $3)`,
      [durakId, hatId, oneri ? oneri.sefer_id : null]);
    return rows;
  });
  res.json(sonuc);
}));

app.get('/api/duraklar/:id/profil', sar(async (req, res) => {
  const durakId = tamsayi(req.params.id), hatId = tamsayi(req.query.hat);
  const gun = req.query.gun === 'hafta_sonu' ? 'hafta_sonu' : 'hafta_ici';
  const { rows } = await db.query(
    `SELECT saat, round(avg(ort_oran), 1)::float AS ort_oran, round(max(p90_oran), 1)::float AS p90_oran
       FROM mv_durak_saatlik_doluluk
      WHERE durak_id = $1 AND gun_tipi = $2 AND ($3::int IS NULL OR hat_id = $3)
      GROUP BY saat ORDER BY saat`, [durakId, gun, hatId]);
  res.json(rows);
}));

app.get('/api/duraklar/:id/hava', sar(async (req, res) => {
  const { rows } = await db.query(
    `SELECT hk.aciklama, hk.kategori, h.sicaklik_c::float AS sicaklik_c, h.yagis_mm::float AS yagis_mm
       FROM durak d
       JOIN hava_durumu h  ON h.ilce_id = d.ilce_id AND h.olcum_zamani = date_trunc('hour', now())
       JOIN hava_kosulu hk ON hk.wmo_kodu = h.wmo_kodu
      WHERE d.durak_id = $1`, [tamsayi(req.params.id)]);
  res.json(rows[0] || null);
}));

// ---------------------------------------------------------------------
// Favoriler (JWT zorunlu, satır izolasyonu veritabanında RLS ile)
// ---------------------------------------------------------------------
app.get('/api/favoriler', zorunlu, sar(async (req, res) => {
  const rows = await kullaniciIle(req.kullanici.sub, (c) =>
    c.query('SELECT * FROM v_benim_favorilerim ORDER BY favori_id').then((r) => r.rows));
  res.json(rows);
}));

app.post('/api/favoriler', zorunlu, sar(async (req, res) => {
  const { durak_id, hat_id, etiket } = req.body || {};
  const row = await kullaniciIle(req.kullanici.sub, (c) =>
    c.query(
      `INSERT INTO favori (kullanici_id, durak_id, hat_id, etiket)
       VALUES ($1, $2, $3, $4) RETURNING favori_id`,
      [req.kullanici.sub, tamsayi(durak_id), tamsayi(hat_id), etiket || null]
    ).then((r) => r.rows[0]));
  res.status(201).json(row);
}));

app.delete('/api/favoriler/:id', zorunlu, sar(async (req, res) => {
  const silinen = await kullaniciIle(req.kullanici.sub, (c) =>
    c.query('DELETE FROM favori WHERE favori_id = $1', [tamsayi(req.params.id)]).then((r) => r.rowCount));
  res.status(silinen ? 204 : 404).end();
}));

// ---------------------------------------------------------------------
// Analiz & yönetim (salt okunur analist bağlantısı, kişisel veri maskeli)
// ---------------------------------------------------------------------
app.get('/api/analiz/hava', sar(async (_req, res) => {
  const { rows } = await analistHavuzu.query('SELECT * FROM v_hava_doluluk_etkisi ORDER BY ort_doluluk DESC');
  res.json(rows);
}));

app.get('/api/analiz/hat-performans', sar(async (req, res) => {
  const gun = Math.min(tamsayi(req.query.gun) || 7, 60);
  const { rows } = await analistHavuzu.query(
    `SELECT hat_kodu, gun, sefer_sayisi, toplam_binen, ort_doluluk::float, asiri_kalabalik_olcum
       FROM v_hat_gunluk_performans WHERE gun >= current_date - $1::int ORDER BY gun, hat_kodu`, [gun]);
  res.json(rows);
}));

app.get('/api/yonetim/kullanicilar', rol('operator', 'admin'), sar(async (_req, res) => {
  const { rows } = await analistHavuzu.query('SELECT * FROM v_kullanici_maskeli ORDER BY kullanici_id');
  res.json(rows);
}));

// ---------------------------------------------------------------------
// Ön yüz (Vue.js) ve hata yönetimi
// ---------------------------------------------------------------------
app.use(express.static(path.join(__dirname, '..', '..', 'frontend')));

app.use((err, _req, res, _next) => {
  const pgKod = err.code || '';
  // Veritabanı kısıt / iş kuralı hatalarını kullanıcıya anlamlı ilet
  if (['23505', '23503', '23514', '22023', 'P0001', 'P0002'].includes(pgKod) || pgKod.startsWith('23')) {
    return res.status(400).json({ hata: err.message, kod: pgKod });
  }
  if (pgKod === '42501') return res.status(403).json({ hata: 'Veritabanı yetkisi reddedildi' });
  if (pgKod === '57014') return res.status(503).json({ hata: 'Sorgu zaman aşımı' });
  console.error(err);
  res.status(500).json({ hata: 'Sunucu hatası' });
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => console.log(`Durak Asistanı gateway http://localhost:${PORT}`));
