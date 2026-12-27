// API Gateway — SOA mimarisinin 5. katmanı.
require("dotenv").config({ path: __dirname + "/../.env" });
const path = require("path");
const express = require("express");
const { sorgu, islem, havuz } = require("./db");
const { jetonUret, jetonOku, jetonGerekli } = require("./auth");
const { tahminEt, seferOner, ayaktaMi, ADRES: GRPC_ADRES, DURUM: GRPC_DURUM } = require("./grpc");

const swaggerUi = require("swagger-ui-express");
const YAML = require("yamljs");
const rateLimit = require("express-rate-limit");

const app = express();
app.use(express.json());

// CORS: arayüz başka bir porttan (ör. Live Server 5500) açıldığında tarayıcı
// isteklere izin versin. Kimlik çerez değil Bearer jetonla taşındığı için
// varsayılan "*" güvenlidir; dağıtımda CORS_ORIGIN ile daraltılabilir.
const IZINLI = (process.env.CORS_ORIGIN ?? "*").split(",").map((x) => x.trim());
app.use((istek, yanit, sonraki) => {
  const kaynak = istek.headers.origin;
  if (kaynak && (IZINLI.includes("*") || IZINLI.includes(kaynak))) {
    yanit.set("Access-Control-Allow-Origin", IZINLI.includes("*") ? "*" : kaynak);
    yanit.set("Vary", "Origin");
    yanit.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    yanit.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    yanit.set("Access-Control-Expose-Headers", "RateLimit, RateLimit-Policy, Retry-After");
  }
  if (istek.method === "OPTIONS") return yanit.status(204).end();
  sonraki();
});

app.use(jetonOku);

app.use((istek, _yanit, sonraki) => {
  istek.id = Math.random().toString(36).slice(2, 8);
  console.log(`[${istek.id}] ${istek.method} ${istek.originalUrl}`);
  sonraki();
});

const API = "/api/v1";
const sar = (f) => (i, y, s) => Promise.resolve(f(i, y, s)).catch(s);

// "12" ve 12 kabul, "12abc", "1.5", "-3", "0" reddedilir (null döner).
const pozitifTamsayi = (x) => {
  if (typeof x !== "number" && !(typeof x === "string" && /^\d+$/.test(x.trim()))) return null;
  const n = Number(x);
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Vue arayüzü aynı porttan: http://localhost:8080/ (CORS'a gerek kalmaz)
app.use(express.static(path.join(__dirname, "../../frontend")));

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
  const { lat, lng, r, q } = i.query;
  // Konum yoksa tüm aktif duraklar (q verilirse ada göre arama)
  if (!lat && !lng) {
    return y.json(await sorgu(
      `SELECT d.durak_id, d.durak_kodu, d.durak_adi, d.enlem, d.boylam, i.ilce_adi,
              (SELECT string_agg(DISTINCT h.hat_kodu, ', ' ORDER BY h.hat_kodu)
                 FROM durak.hat_durak hd JOIN durak.hat h ON h.hat_id = hd.hat_id
                WHERE hd.durak_id = d.durak_id AND h.aktif) AS hatlar
         FROM durak.durak d
         LEFT JOIN durak.ilce i ON i.ilce_id = d.ilce_id
        WHERE d.aktif
          AND ($1::text IS NULL OR lower(d.durak_adi) LIKE '%' || lower($1) || '%')
        ORDER BY d.durak_adi`,
      [q?.trim() || null]
    ));
  }
  if (!lat || !lng) return y.status(400).json({ hata: "lat ve lng birlikte verilmeli" });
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

// Saatlik doluluk profili (geçmiş ölçümlerin özeti, mv_durak_saatlik_doluluk)
app.get(`${API}/stops/:durak_id/profile`, sar(async (i, y) => {
  const gun = i.query.gun ?? "hafta_ici";
  if (!["hafta_ici", "hafta_sonu"].includes(gun)) {
    return y.status(400).json({ hata: "gun hafta_ici ya da hafta_sonu olmalı" });
  }
  y.json(await sorgu(
    `SELECT m.saat::int AS saat,
            round(avg(m.ort_oran), 1)::float8 AS ort_oran,
            max(m.p90_oran)::float8           AS p90_oran
       FROM durak.mv_durak_saatlik_doluluk m
       JOIN durak.hat h ON h.hat_id = m.hat_id
      WHERE m.durak_id = $1 AND m.gun_tipi = $2 AND m.ort_oran > 0
        AND ($3::text IS NULL OR h.hat_kodu = $3)
      GROUP BY m.saat
      ORDER BY m.saat`,
    [Number(i.params.durak_id), gun, i.query.hat_kodu ?? null]
  ));
}));

// Durağın ilçesindeki son 3 saatin en güncel hava ölçümü
app.get(`${API}/stops/:durak_id/weather`, sar(async (i, y) => {
  const r = await sorgu(
    `SELECT hk.kategori::text AS kategori, hk.aciklama, hv.sicaklik_c::float8 AS sicaklik_c,
            hv.yagis_mm::float8 AS yagis_mm, hv.olcum_zamani
       FROM durak.durak d
       JOIN durak.hava_durumu hv ON hv.ilce_id = d.ilce_id
       JOIN durak.hava_kosulu hk ON hk.wmo_kodu = hv.wmo_kodu
      WHERE d.durak_id = $1
        AND hv.olcum_zamani <= now() AND hv.olcum_zamani > now() - interval '3 hours'
      ORDER BY hv.olcum_zamani DESC
      LIMIT 1`,
    [Number(i.params.durak_id)]
  );
  if (r.length === 0) return y.status(404).json({ hata: "Güncel hava ölçümü yok" });
  y.json(r[0]);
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
// --- Yolcu katkıları: değerlendirme, hat yorumu, XP ve rozetler ---------
// 21_topluluk.sql. Yazma RLS altında islem() ile; XP ve rozetleri veritabanı
// tetikleyicileri verir, burada yalnızca kazanılanlar okunup döndürülür.
const aralikta = (x, alt, ust) => { const n = pozitifTamsayi(x); return n && n >= alt && n <= ust ? n : null; };
const metinAl = (x, enFazla) => {
  if (x == null || x === "") return { deger: null };
  if (typeof x !== "string") return { hata: "Metin yazı olmalı" };
  const t = x.trim();
  return t.length > enFazla ? { hata: `Metin en fazla ${enFazla} karakter olabilir` } : { deger: t || null };
};
// Aynı işlemde (now() aynı) verilen XP ve rozetler
async function kazanilanlar(c, kaynaklar, kayitId) {
  const xp = await c.query(
    `SELECT coalesce(sum(xp), 0)::int AS xp FROM durak.xp_hareket
      WHERE kaynak_id = $1 AND kaynak = ANY($2) AND olusturma = now()`, [kayitId, kaynaklar]);
  const rozet = await c.query(
    `SELECT r.rozet_kodu, r.ad, r.aciklama FROM durak.kullanici_rozet kr
       JOIN durak.rozet r USING (rozet_kodu)
      WHERE kr.kazanma = now() ORDER BY r.sira`);
  const profil = await c.query("SELECT toplam_xp, seviye, seviye_ici_xp FROM durak.v_benim_profilim");
  return { kazanilan_xp: xp.rows[0].xp, yeni_rozetler: rozet.rows, profil: profil.rows[0] ?? null };
}

// Durakta son N dakikanın yolcu bildirimleri (yalnızca toplu sayılar)
app.get(`${API}/stops/:durak_id/reports`, sar(async (i, y) => {
  const durakId = pozitifTamsayi(i.params.durak_id);
  if (!durakId) return y.status(400).json({ hata: "durak_id pozitif tamsayı olmalı" });
  const dk = i.query.dk == null ? 30 : aralikta(i.query.dk, 5, 240);
  if (!dk) return y.status(400).json({ hata: "dk 5 ile 240 arasında olmalı" });
  const r = await sorgu(
    `SELECT hat_kodu, bildirim_sayisi, ort_doluluk::float8 AS ort_doluluk,
            baskin_doluluk, baskin_trafik, son_bildirim
       FROM durak.fn_durak_yolcu_bildirimi($1, $2)`, [durakId, dk]);
  y.json({ durak_id: durakId, dakika: dk, hatlar: r });
}));

// Bindiği seferi değerlendir: doluluk (1-4), trafik (1-3), puan (1-5), yorum
app.post(`${API}/trips/:sefer_id/review`, jetonGerekli(), sar(async (i, y) => {
  const seferId = pozitifTamsayi(i.params.sefer_id);
  const b = i.body ?? {};
  const durakId = pozitifTamsayi(b.durak_id);
  const doluluk = aralikta(b.doluluk, 1, 4), trafik = aralikta(b.trafik, 1, 3), puan = aralikta(b.puan, 1, 5);
  const yorum = metinAl(b.yorum, 280);
  if (!seferId || !durakId) return y.status(400).json({ hata: "sefer_id ve durak_id pozitif tamsayı olmalı" });
  if (!doluluk || !trafik || !puan) return y.status(400).json({ hata: "doluluk 1-4, trafik 1-3, puan 1-5 arasında olmalı" });
  if (yorum.hata) return y.status(400).json({ hata: yorum.hata });

  const sonuc = await islem(i.kullanici.sub, async (c) => {
    const r = await c.query(
      `INSERT INTO durak.yolculuk_degerlendirme
              (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan, yorum)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING degerlendirme_id`,
      [i.kullanici.sub, seferId, durakId, doluluk, trafik, puan, yorum.deger]);
    const id = r.rows[0].degerlendirme_id;
    return { degerlendirme_id: Number(id), ...(await kazanilanlar(c, ["yolculuk", "yolculuk_bonus"], id)) };
  });
  y.status(201).json(sonuc);
}));

// Hat yorumları: herkese açık (yazar maskeli); giriş yapılmışsa kendi yorumu işaretli
app.get(`${API}/lines/:hat_kodu/reviews`, sar(async (i, y) => {
  const sonuc = await islem(i.kullanici?.sub, async (c) => {
    const oz = await c.query(
      `SELECT hat_kodu, yorum_sayisi, ort_yorum_puani::float8 AS ort_yorum_puani,
              yolculuk_sayisi, ort_yolculuk_puani::float8 AS ort_yolculuk_puani
         FROM durak.v_hat_puan_ozeti WHERE hat_kodu = $1`, [i.params.hat_kodu]);
    if (oz.rows.length === 0) return null;
    const yorumlar = await c.query(
      `SELECT yorum_id, puan, metin, yazar, olusturma, guncelleme, benim
         FROM durak.v_hat_yorumlari WHERE hat_kodu = $1
        ORDER BY benim DESC, guncelleme DESC LIMIT 50`, [i.params.hat_kodu]);
    return { ozet: oz.rows[0], yorumlar: yorumlar.rows.map((r) => ({ ...r, yorum_id: Number(r.yorum_id) })) };
  });
  if (sonuc === null) return y.status(404).json({ hata: "Hat bulunamadı" });
  y.json(sonuc);
}));

// Kendi hat yorumunu yaz ya da güncelle (hatta bir yorum; XP yalnızca ilk yazışta)
app.put(`${API}/lines/:hat_kodu/reviews`, jetonGerekli(), sar(async (i, y) => {
  const puan = aralikta(i.body?.puan, 1, 5);
  const metin = metinAl(i.body?.metin, 500);
  if (!puan) return y.status(400).json({ hata: "puan 1-5 arasında olmalı" });
  if (metin.hata) return y.status(400).json({ hata: metin.hata });

  const sonuc = await islem(i.kullanici.sub, async (c) => {
    const hat = await c.query("SELECT hat_id FROM durak.hat WHERE hat_kodu = $1 AND aktif", [i.params.hat_kodu]);
    if (hat.rows.length === 0) return null;
    const r = await c.query(
      `INSERT INTO durak.hat_yorum (kullanici_id, hat_id, puan, metin)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (kullanici_id, hat_id) DO UPDATE SET puan = EXCLUDED.puan, metin = EXCLUDED.metin
       RETURNING yorum_id, (xmax = 0) AS yeni`,
      [i.kullanici.sub, hat.rows[0].hat_id, puan, metin.deger]);
    const { yorum_id, yeni } = r.rows[0];
    return { yorum_id: Number(yorum_id), yeni, ...(await kazanilanlar(c, ["hat_yorum", "hat_yorum_bonus"], yorum_id)) };
  });
  if (sonuc === null) return y.status(404).json({ hata: "Hat bulunamadı" });
  y.status(sonuc.yeni ? 201 : 200).json(sonuc);
}));

// Durak yorumları: herkese açık (yazar maskeli); 23_durak_yorum.sql
app.get(`${API}/stops/:durak_id/reviews`, sar(async (i, y) => {
  const durakId = pozitifTamsayi(i.params.durak_id);
  if (!durakId) return y.status(400).json({ hata: "durak_id pozitif tamsayı olmalı" });
  const sonuc = await islem(i.kullanici?.sub, async (c) => {
    const oz = await c.query(
      `SELECT durak_id, durak_adi, yorum_sayisi, ort_yorum_puani::float8 AS ort_yorum_puani
         FROM durak.v_durak_puan_ozeti WHERE durak_id = $1`, [durakId]);
    if (oz.rows.length === 0) return null;
    const yorumlar = await c.query(
      `SELECT yorum_id, puan, metin, yazar, olusturma, guncelleme, benim
         FROM durak.v_durak_yorumlari WHERE durak_id = $1
        ORDER BY benim DESC NULLS LAST, guncelleme DESC LIMIT 50`, [durakId]);
    return { ozet: oz.rows[0], yorumlar: yorumlar.rows.map((r) => ({ ...r, yorum_id: Number(r.yorum_id) })) };
  });
  if (sonuc === null) return y.status(404).json({ hata: "Durak bulunamadı" });
  y.json(sonuc);
}));

// Kendi durak yorumunu yaz ya da güncelle (durakta bir yorum; XP vermez)
app.put(`${API}/stops/:durak_id/reviews`, jetonGerekli(), sar(async (i, y) => {
  const durakId = pozitifTamsayi(i.params.durak_id);
  const puan = aralikta(i.body?.puan, 1, 5);
  const metin = metinAl(i.body?.metin, 500);
  if (!durakId) return y.status(400).json({ hata: "durak_id pozitif tamsayı olmalı" });
  if (!puan) return y.status(400).json({ hata: "puan 1-5 arasında olmalı" });
  if (metin.hata) return y.status(400).json({ hata: metin.hata });
  const sonuc = await islem(i.kullanici.sub, async (c) => {
    const d = await c.query("SELECT 1 FROM durak.durak WHERE durak_id = $1", [durakId]);
    if (d.rows.length === 0) return null;
    const r = await c.query(
      `INSERT INTO durak.durak_yorum (kullanici_id, durak_id, puan, metin)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (kullanici_id, durak_id) DO UPDATE SET puan = EXCLUDED.puan, metin = EXCLUDED.metin
       RETURNING yorum_id, (xmax = 0) AS yeni`, [i.kullanici.sub, durakId, puan, metin.deger]);
    return { yorum_id: Number(r.rows[0].yorum_id), yeni: r.rows[0].yeni };
  });
  if (sonuc === null) return y.status(404).json({ hata: "Durak bulunamadı" });
  y.status(sonuc.yeni ? 201 : 200).json(sonuc);
}));

// Profil: XP, seviye, rozetler ve son katkılar (yalnızca kendi verisi)
app.get(`${API}/me/profile`, jetonGerekli(), sar(async (i, y) => {
  y.json(await islem(i.kullanici.sub, async (c) => {
    const p = await c.query("SELECT * FROM durak.v_benim_profilim");
    const r = await c.query("SELECT rozet_kodu, ad, aciklama, kazanildi, kazanma FROM durak.v_benim_rozetlerim ORDER BY sira");
    const k = await c.query(
      `SELECT tur, kayit_id, hat_kodu, durak_adi, puan, doluluk, trafik, metin, olusturma, xp
         FROM durak.v_benim_katkilarim ORDER BY olusturma DESC LIMIT 20`);
    return { profil: p.rows[0] ?? null, rozetler: r.rows,
             katkilar: k.rows.map((x) => ({ ...x, kayit_id: Number(x.kayit_id) })) };
  }));
}));

// Haftalık XP sıralaması: adlar maskeli, kullanıcı kimliği dönmez
app.get(`${API}/leaderboard`, sar(async (i, y) => {
  y.json(await islem(i.kullanici?.sub, async (c) => {
    const r = await c.query(
      `SELECT sira, ad, haftalik_xp, benim FROM durak.v_haftalik_siralama ORDER BY sira LIMIT 10`);
    return r.rows;
  }));
}));

// Yolcu bildirimi ile tahmin uyumu (hat bazında toplu sayılar)
app.get(`${API}/analytics/report-vs-forecast`, sar(async (_i, y) => {
  y.json(await sorgu(
    `SELECT hat_kodu, bildirim_sayisi, uyumlu_sayisi, uyum_yuzdesi::float8 AS uyum_yuzdesi
       FROM durak.v_bildirim_tahmin_ozet ORDER BY hat_kodu`));
}));

// --- Analiz (salt okunur toplu veri; kişisel veri içermez) ------------
app.get(`${API}/analytics/weather`, sar(async (_i, y) => {
  y.json(await sorgu(
    `SELECT kategori::text AS kategori, olcum_sayisi::int AS olcum_sayisi,
            ort_doluluk::float8 AS ort_doluluk,
            genel_ortalamaya_orani::float8 AS genel_ortalamaya_orani
       FROM durak.v_hava_doluluk_etkisi
      ORDER BY genel_ortalamaya_orani DESC`
  ));
}));

app.get(`${API}/analytics/line-performance`, sar(async (i, y) => {
  const gun = Math.min(Math.max(Number(i.query.gun ?? 14) || 14, 1), 90);
  y.json(await sorgu(
    `SELECT hat_kodu, gun::text AS gun, sefer_sayisi::int AS sefer_sayisi,
            toplam_binen::int AS toplam_binen, ort_doluluk::float8 AS ort_doluluk,
            asiri_kalabalik_olcum::int AS asiri_kalabalik_olcum
       FROM durak.v_hat_gunluk_performans
      WHERE gun > current_date - $1::int AND gun <= current_date
      ORDER BY gun, hat_kodu`,
    [gun]
  ));
}));

// --- Yönetim: kullanıcı listesi MASKELİ -------------------------------
// v_kullanici_maskeli açık veriyi yalnızca rol_admin üyelerine gösterir.
// Gateway (gateway_app) admin değildir; JWT'deki rol admin olsa bile API
// maskeli döner. Maskesiz veri sadece doğrudan db_admin bağlantısıyla görülür.
app.get(`${API}/admin/users`, jetonGerekli(["operator", "admin"]), sar(async (_i, y) => {
  y.json(await sorgu(
    `SELECT kullanici_id, ad_soyad, eposta, telefon, rol, kayit_tarihi::text AS kayit_tarihi, aktif
       FROM durak.v_kullanici_maskeli
      ORDER BY kullanici_id`
  ));
}));

// --- Tahmin: gRPC, erişilemezse veritabanına düşer --------------------
// Durum kodları: geçersiz girdi 400, olmayan kayıt 404, gRPC ve veritabanı
// ikisi de yoksa 503 (veritabanı bağlantı hataları aşağıdaki eşlemede 503 olur).
app.post(`${API}/predict`, sar(async (i, y) => {
  const seferId = pozitifTamsayi(i.body?.sefer_id);
  const durakId = pozitifTamsayi(i.body?.durak_id);
  if (!seferId || !durakId) {
    return y.status(400).json({ hata: "sefer_id ve durak_id pozitif tamsayı olmalı" });
  }

  try {
    const r = await tahminEt({ trip_id: seferId, stop_id: durakId });
    const oran = Number(r.occupancy_percent);
    const s = await sorgu("SELECT durak.fn_doluluk_seviyesi($1) AS seviye", [oran]);
    // Model (gbr-v1) tahmininde gRPC hava etkisini de döndürür; eski yollarda alanlar boş gelir.
    const modelli = Number(r.percent_without_weather) > 0;
    return y.json({
      oran,
      seviye: s[0].seviye,
      guven: Number(r.confidence),
      model_surumu: r.model_version,
      onbellek: r.from_cache,
      kaynak: "grpc",
      hava: modelli ? {
        olcum_var: Boolean(r.has_weather),
        kosul: r.weather_condition || null,
        etki_yuzde: Number(r.weather_effect_percent),
        havasiz_oran: Number(r.percent_without_weather),
      } : null,
    });
  } catch (e) {
    // gRPC ayakta ve "yok" ya da "geçersiz" dediyse veritabanına düşmenin
    // anlamı yok: aynı fonksiyonu çağırıp aynı cevabı alırız.
    if (e.code === GRPC_DURUM.NOT_FOUND) {
      return y.status(404).json({ hata: await tahminYokNedeni(seferId, durakId) });
    }
    if (e.code === GRPC_DURUM.INVALID_ARGUMENT) {
      return y.status(400).json({ hata: e.details || "Geçersiz istek" });
    }
    if (typeof e.code !== "number") throw e;   // gRPC değil, veritabanı hatası
    console.warn(`[${i.id}] gRPC erisilemedi (${e.code}) -> veritabani`);
  }

  // Tahmin servisi yoksa sistem durmaz: fn_tahmini_doluluk geçmiş
  // ortalama + hava düzeltmesiyle bir değer üretir.
  const r = await sorgu(
    `SELECT o.oran, durak.fn_doluluk_seviyesi(o.oran) AS seviye
       FROM durak.fn_tahmini_doluluk($1, $2) AS o(oran)`,
    [seferId, durakId]
  );
  if (r[0]?.oran == null) {
    return y.status(404).json({ hata: await tahminYokNedeni(seferId, durakId) });
  }
  y.json({
    oran: Number(r[0].oran),
    seviye: r[0].seviye,
    guven: null,
    model_surumu: null,
    onbellek: false,
    kaynak: "veritabani",
    hava: null,
  });
}));

// fn_tahmini_doluluk üç farklı durumda da NULL döner; kullanıcıya hangisi
// olduğunu söylemek için tek sorguda ayırt edilir.
async function tahminYokNedeni(seferId, durakId) {
  const [r] = await sorgu(
    `SELECT EXISTS (SELECT 1 FROM durak.sefer WHERE sefer_id = $1) AS sefer,
            EXISTS (SELECT 1 FROM durak.durak WHERE durak_id = $2) AS durak,
            EXISTS (SELECT 1 FROM durak.sefer s
                      JOIN durak.hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
                     WHERE s.sefer_id = $1 AND hd.durak_id = $2)       AS guzergahta`,
    [seferId, durakId]
  );
  if (!r.sefer) return "Sefer bulunamadı";
  if (!r.durak) return "Durak bulunamadı";
  if (!r.guzergahta) return "Durak bu seferin güzergâhında değil";
  return "Bu sefer ve durak için tahmin verisi yok";
}

// --- Öneri: eşiğin altındaki ilk sefer (gRPC, yoksa veritabanı) -------
app.get(`${API}/recommend`, sar(async (i, y) => {
  const durakId = pozitifTamsayi(i.query.stop_id);
  const hatKodu = i.query.hat_kodu?.trim();
  const esik    = Number(i.query.esik ?? 70);
  if (!durakId || !hatKodu) {
    return y.status(400).json({ hata: "stop_id (pozitif tamsayı) ve hat_kodu zorunlu" });
  }
  if (!Number.isFinite(esik) || esik < 0 || esik > 150) {
    return y.status(400).json({ hata: "esik 0 ile 150 arasında olmalı" });
  }

  const [k] = await sorgu(
    `SELECT (SELECT hat_id FROM durak.hat WHERE hat_kodu = $1 AND aktif) AS hat_id,
            EXISTS (SELECT 1 FROM durak.durak WHERE durak_id = $2)        AS durak_var`,
    [hatKodu, durakId]
  );
  if (!k.hat_id)    return y.status(404).json({ hata: "Hat bulunamadı" });
  if (!k.durak_var) return y.status(404).json({ hata: "Durak bulunamadı" });

  try {
    const r = await seferOner({ stop_id: durakId, line_id: k.hat_id, threshold_percent: esik });
    if (!r.found) {
      return y.status(404).json({ hata: "Eşiğin altında sefer bulunamadı", esik, kaynak: "grpc" });
    }
    return y.json({
      sefer_id: Number(r.trip_id),
      bekleme_dk: r.wait_minutes,
      tahmini_oran: Number(r.predicted_percent),
      hat_kodu: r.line_code,
      kaynak: "grpc",
    });
  } catch (e) {
    if (e.code === GRPC_DURUM.INVALID_ARGUMENT) {
      return y.status(400).json({ hata: e.details || "Geçersiz istek" });
    }
    if (typeof e.code !== "number") throw e;
    console.warn(`[${i.id}] gRPC erisilemedi (${e.code}) -> veritabani`);
  }

  // gRPC sunucusunun çağırdığı fonksiyonun aynısı: iki yol aynı seferi önerir.
  const r = await sorgu(
    `SELECT sefer_id, bekleme_dk, tahmini_oran, hat_kodu
       FROM durak.fn_sonraki_bos_sefer($1, $2, $3)
      LIMIT 1`,
    [durakId, k.hat_id, esik]
  );
  if (r.length === 0) {
    return y.status(404).json({ hata: "Eşiğin altında sefer bulunamadı", esik, kaynak: "veritabani" });
  }
  y.json({
    sefer_id: Number(r[0].sefer_id),
    bekleme_dk: r[0].bekleme_dk,
    tahmini_oran: Number(r[0].tahmini_oran),
    hat_kodu: r[0].hat_kodu,
    kaynak: "veritabani",
  });
}));

// --- Rota: iki durak arası (önce doğrudan, yoksa tek aktarmalı) --------
// İş kuralı veritabanında (fn_rota_dogrudan, fn_rota_aktarmali); burada
// yalnızca girdi doğrulanır ve sonuç arayüzün beklediği biçime çevrilir.
app.get(`${API}/routes`, sar(async (i, y) => {
  const from = pozitifTamsayi(i.query.from);
  const to   = pozitifTamsayi(i.query.to);
  if (!from || !to) {
    return y.status(400).json({ hata: "from ve to pozitif tamsayı (durak_id) olmalı" });
  }
  if (from === to) {
    return y.status(400).json({ hata: "Başlangıç ve varış aynı durak olamaz" });
  }
  let zaman = new Date();
  if (i.query.at !== undefined) {
    zaman = new Date(i.query.at);
    if (Number.isNaN(zaman.getTime())) {
      return y.status(400).json({ hata: "at geçerli bir ISO tarih olmalı (örn. 2026-12-22T08:10:00+03:00)" });
    }
  }

  const [k] = await sorgu(
    `SELECT EXISTS (SELECT 1 FROM durak.durak WHERE durak_id = $1) AS bas,
            EXISTS (SELECT 1 FROM durak.durak WHERE durak_id = $2) AS varis`,
    [from, to]
  );
  if (!k.bas)   return y.status(404).json({ hata: "Başlangıç durağı bulunamadı" });
  if (!k.varis) return y.status(404).json({ hata: "Varış durağı bulunamadı" });

  const dogrudan = await sorgu(
    `SELECT * FROM durak.fn_rota_dogrudan($1, $2, $3)`,
    [from, to, zaman]
  );
  if (dogrudan.length > 0) {
    return y.json(dogrudan.map((r) => ({
      tip: "dogrudan",
      hat_kodu: r.hat_kodu,
      yon: r.yon,
      binis_durak_id: r.binis_durak_id,
      inis_durak_id: r.inis_durak_id,
      durak_sayisi: r.durak_sayisi,
      sure_dk: r.sure_dk,
      // Fonksiyon yalnızca yaklaşan seferi olan hatları döndürür; boş
      // gelme ihtimaline karşı yine de korunur.
      sonraki_sefer: r.sefer_id == null ? null : {
        sefer_id: Number(r.sefer_id),
        kalkis: r.kalkis,
        bekleme_dk: r.bekleme_dk,
      },
      en_yuksek_doluluk: r.en_yuksek_doluluk == null ? null : Number(r.en_yuksek_doluluk),
      seviye: r.seviye,
      doluluk_profili: r.doluluk_profili ?? [],
    })));
  }

  // Doğrudan hat yoksa tek aktarmalı rotalar; alan adları fonksiyonunkilerle aynı.
  const aktarmali = await sorgu(
    `SELECT * FROM durak.fn_rota_aktarmali($1, $2, $3)`,
    [from, to, zaman]
  );
  y.json(aktarmali.map((r) => ({
    tip: "aktarmali",
    hat1_kodu: r.hat1_kodu,
    hat2_kodu: r.hat2_kodu,
    aktarma_durak_id: r.aktarma_durak_id,
    aktarma_durak_adi: r.aktarma_durak_adi,
    toplam_sure_dk: r.toplam_sure_dk,
    aktarma_bekleme_dk: r.aktarma_bekleme_dk,
    en_yuksek_doluluk: r.en_yuksek_doluluk == null ? null : Number(r.en_yuksek_doluluk),
    seviye: r.seviye,
    ayrintilar: r.ayrintilar ?? [],
  })));
}));

// --- Hata -> HTTP eşlemesi ------------------------------------------
// Veritabanına hiç ulaşılamıyorsa (kapalı, parola yanlış, ağ yok) 503.
const BAGLANTI_HATASI = new Set([
  "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET",
  "57P01", "57P03", "28P01", "28000", "3D000",
]);
app.use((hata, istek, yanit, _sonraki) => {
  const esleme = {
    "23505": [409, "Bu kayıt zaten var"],
    "23514": [400, "Veri doğrulamadan geçmedi"],
    "22023": [400, hata.message],
    "22001": [400, "Metin çok uzun"],
    "22P02": [400, "Geçersiz parametre biçimi"],
    "22003": [400, "Sayı izin verilen aralığın dışında"],
    "22007": [400, "Geçersiz tarih biçimi"],
    "22008": [400, "Geçersiz tarih"],
    "42501": [403, "Veritabanı yetkisi yok"],
    "P0002": [404, hata.message],
    "57014": [504, "Sorgu zaman aşımına uğradı"],
  };
  let [kod, mesaj] = esleme[hata.code] ?? [500, "Sunucu hatası"];
  if (BAGLANTI_HATASI.has(hata.code) || String(hata.code).startsWith("08")) {
    [kod, mesaj] = [503, "Veritabanına ulaşılamıyor"];
  } else if (hata.type === "entity.parse.failed") {
    [kod, mesaj] = [400, "İstek gövdesi geçerli JSON değil"];
  } else if (!esleme[hata.code] && hata.status >= 400 && hata.status < 500) {
    [kod, mesaj] = [hata.status, hata.expose ? hata.message : "Geçersiz istek"];
  }
  console.error(`[${istek.id}] ${hata.code ?? "-"} ${hata.message}`);
  yanit.status(kod).json({ hata: mesaj });
});

// Barındırma hizmetleri (Render vb.) portu PORT ortam değişkeniyle verir.
const PORT = Number(process.env.PORT) || 8080;
app.listen(PORT, () => console.log(`Gateway ayakta: http://localhost:${PORT}${API}`));

process.on("SIGINT", async () => { await havuz.end(); process.exit(0); });