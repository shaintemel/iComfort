-- functions.sql : Uye 3 kullanici tanimli fonksiyonlari
SET search_path = durak, public;

-- F-A) Bir seferin tepe doluluk orani (yuzde)
--      Seferin en kalabalik anindaki yolcu sayisi / arac kapasitesi.
--      Sefer yoksa ya da hic sayim yoksa NULL doner.
CREATE OR REPLACE FUNCTION fn_doluluk_orani(p_sefer_id bigint)
RETURNS numeric
LANGUAGE sql STABLE
SET search_path = durak, public
AS $$
    SELECT round(100.0 * max(ys.aractaki_yolcu) / a.toplam_kapasite, 1)
    FROM sefer s
    JOIN arac a         ON a.arac_id = s.arac_id
    JOIN yolcu_sayim ys ON ys.sefer_id = s.sefer_id
    WHERE s.sefer_id = p_sefer_id
    GROUP BY a.toplam_kapasite;
$$;

-- F-B) Esigin altinda kalan seferler arasindan en iyi dengeyi veren sefer
--      p_esik: kabul edilen en yuksek tahmini doluluk (yuzde)
--      p_pencere_dk: en fazla kac dakika bekleme dikkate alinir (ust sinir)
--      Secim: skor = bekleme_dk + 0.3 * tahmini_oran, en dusuk skor kazanir.
--      0.3 anlami: doluluk 10 puan azalirsa 3 dakika fazla beklemeye deger.
--      Daha cok bekleme pahasina bos arac isteniyorsa 0.3 degerini buyutun,
--      hizli binmek isteniyorsa kucultun (alttaki ORDER BY satirinda).
--      Esigi asan seferler elenir. Uygun sefer yoksa bos doner.
CREATE OR REPLACE FUNCTION fn_sonraki_bos_sefer(
    p_durak_id    integer,
    p_hat_id      integer,
    p_esik        numeric     DEFAULT 60,
    p_zaman       timestamptz DEFAULT now(),
    p_pencere_dk  integer     DEFAULT 120)
RETURNS TABLE (
    sefer_id      bigint,
    hat_kodu      varchar,
    varis_zamani  timestamptz,
    bekleme_dk    integer,
    tahmini_oran  numeric)
LANGUAGE sql STABLE
SET search_path = durak, public, pg_temp
AS $$
    SELECT a.sefer_id, a.hat_kodu, a.varis_zamani, a.bekleme_dk, a.tahmini_oran
    FROM fn_alternatif_seferler(p_durak_id, p_hat_id, p_zaman, p_pencere_dk) a
    WHERE a.ayni_hat
      AND a.tahmini_oran <= p_esik
    ORDER BY fn_sefer_puani(a.bekleme_dk, a.tahmini_oran), a.varis_zamani
    LIMIT 1;
$$;

-- Tek hatla gidilebilen rotaları ve yol üzerindeki doluluk profilini döndürür.
CREATE OR REPLACE FUNCTION fn_rota_dogrudan(
    p_baslangic_durak integer,
    p_varis_durak      integer,
    p_zaman            timestamptz DEFAULT now(),
    p_limit            integer     DEFAULT 5)
RETURNS TABLE (
    hat_id              integer,
    hat_kodu            varchar,
    yon                 char(1),
    binis_durak_id      integer,
    inis_durak_id       integer,
    durak_sayisi        integer,
    sure_dk             integer,
    sefer_id            bigint,
    kalkis              timestamptz,
    bekleme_dk          integer,
    en_yuksek_doluluk   numeric,
    seviye              text,
    doluluk_profili     jsonb)
LANGUAGE sql STABLE
SET search_path = durak, public, pg_temp
AS $$
WITH rota AS (
    SELECT h.hat_id, h.hat_kodu, hd1.yon,
           hd1.durak_id AS binis_durak_id,
           hd2.durak_id AS inis_durak_id,
           (hd2.sira_no - hd1.sira_no)::integer AS durak_sayisi,
           (hd2.ort_varis_dk - hd1.ort_varis_dk)::integer AS sure_dk,
           s.sefer_id, s.kalkis,
           greatest(ceil(extract(epoch FROM (s.kalkis - p_zaman)) / 60), 0)::integer AS bekleme_dk,
           hd1.sira_no AS binis_sira,
           hd2.sira_no AS inis_sira
    FROM hat_durak hd1
    JOIN hat_durak hd2
      ON hd2.hat_id = hd1.hat_id
     AND hd2.yon = hd1.yon
     AND hd1.sira_no < hd2.sira_no
    JOIN hat h ON h.hat_id = hd1.hat_id AND h.aktif
    JOIN LATERAL (
        SELECT sf.sefer_id,
               sf.planlanan_kalkis + make_interval(mins => hd1.ort_varis_dk) AS kalkis
        FROM sefer sf
        WHERE sf.hat_id = hd1.hat_id
          AND sf.yon = hd1.yon
          AND sf.durum <> 'iptal'
          AND sf.planlanan_kalkis + make_interval(mins => hd1.ort_varis_dk) >= p_zaman
        ORDER BY sf.planlanan_kalkis + make_interval(mins => hd1.ort_varis_dk)
        LIMIT 1
    ) s ON true
    WHERE hd1.durak_id = p_baslangic_durak
      AND hd2.durak_id = p_varis_durak
),
profil AS (
    SELECT r.hat_id, r.yon, r.sefer_id,
           max(t.oran) AS en_yuksek_doluluk,
           jsonb_agg(jsonb_build_object('durak_id', hd.durak_id, 'oran', t.oran)
                     ORDER BY hd.sira_no) AS doluluk_profili
    FROM rota r
    JOIN hat_durak hd
      ON hd.hat_id = r.hat_id
     AND hd.yon = r.yon
     AND hd.sira_no BETWEEN r.binis_sira AND r.inis_sira
    CROSS JOIN LATERAL (
        SELECT fn_tahmini_doluluk(r.sefer_id, hd.durak_id) AS oran
    ) t
    GROUP BY r.hat_id, r.yon, r.sefer_id
)
SELECT r.hat_id, r.hat_kodu, r.yon,
       r.binis_durak_id, r.inis_durak_id, r.durak_sayisi, r.sure_dk,
       r.sefer_id, r.kalkis, r.bekleme_dk,
       p.en_yuksek_doluluk, fn_doluluk_seviyesi(p.en_yuksek_doluluk),
       p.doluluk_profili
FROM rota r
JOIN profil p USING (hat_id, yon, sefer_id)
ORDER BY r.bekleme_dk + r.sure_dk,
         p.en_yuksek_doluluk NULLS LAST,
         r.kalkis
LIMIT greatest(coalesce(p_limit, 5), 0);
$$;

-- Doğrudan hat bulunmadığında tek aktarmalı rotaları ve iki bacak özetini döndürür.
CREATE OR REPLACE FUNCTION fn_rota_aktarmali(
    p_baslangic_durak integer,
    p_varis_durak      integer,
    p_zaman            timestamptz DEFAULT now(),
    p_limit            integer     DEFAULT 3)
RETURNS TABLE (
    hat1_kodu            varchar,
    hat2_kodu            varchar,
    aktarma_durak_id     integer,
    aktarma_durak_adi    varchar,
    toplam_sure_dk       integer,
    aktarma_bekleme_dk   integer,
    en_yuksek_doluluk    numeric,
    seviye               text,
    ayrintilar           jsonb)
LANGUAGE sql STABLE
SET search_path = durak, public, pg_temp
AS $$
WITH ilk_rota AS (
    SELECT h1.hat_id, h1.hat_kodu, a.yon,
           a.durak_id AS binis_durak_id, x.durak_id AS aktarma_durak_id,
           a.sira_no AS binis_sira, x.sira_no AS aktarma_sira,
           a.ort_varis_dk AS binis_dk, x.ort_varis_dk AS aktarma_dk,
           sf.sefer_id AS sefer_id,
           sf.kalkis,
           sf.kalkis + make_interval(mins => x.ort_varis_dk - a.ort_varis_dk) AS aktarma_varis,
           greatest(ceil(extract(epoch FROM (sf.kalkis - p_zaman)) / 60), 0)::integer AS bekleme_dk,
           (x.ort_varis_dk - a.ort_varis_dk)::integer AS sure_dk
    FROM hat_durak a
    JOIN hat_durak x
      ON x.hat_id = a.hat_id
     AND x.yon = a.yon
     AND a.sira_no < x.sira_no
    JOIN hat h1 ON h1.hat_id = a.hat_id AND h1.aktif
    JOIN LATERAL (
        SELECT s.sefer_id,
               s.planlanan_kalkis + make_interval(mins => a.ort_varis_dk) AS kalkis
        FROM sefer s
        WHERE s.hat_id = a.hat_id
          AND s.yon = a.yon
          AND s.durum <> 'iptal'
          AND s.planlanan_kalkis + make_interval(mins => a.ort_varis_dk) >= p_zaman
        ORDER BY s.planlanan_kalkis + make_interval(mins => a.ort_varis_dk)
        LIMIT 1
    ) sf ON true
    WHERE a.durak_id = p_baslangic_durak
      AND x.durak_id <> p_varis_durak
      AND x.durak_id <> p_baslangic_durak
),
ilk_profil AS (
    SELECT i.*,
           p.en_yuksek_doluluk AS ilk_en_yuksek_doluluk,
           p.doluluk_profili AS ilk_doluluk_profili
    FROM ilk_rota i
    CROSS JOIN LATERAL (
        SELECT max(t.oran) AS en_yuksek_doluluk,
               jsonb_agg(jsonb_build_object('durak_id', hd.durak_id, 'oran', t.oran)
                         ORDER BY hd.sira_no) AS doluluk_profili
        FROM hat_durak hd
        CROSS JOIN LATERAL (
            SELECT fn_tahmini_doluluk(i.sefer_id, hd.durak_id) AS oran
        ) t
        WHERE hd.hat_id = i.hat_id
          AND hd.yon = i.yon
          AND hd.sira_no BETWEEN i.binis_sira AND i.aktarma_sira
    ) p
),
ikinci_rota AS (
    SELECT i.*,
           h2.hat_id AS ikinci_hat_id, h2.hat_kodu AS ikinci_hat_kodu, b.yon AS ikinci_yon,
           b.durak_id AS ikinci_binis_durak_id, d.durak_id AS ikinci_inis_durak_id,
           b.sira_no AS ikinci_binis_sira, d.sira_no AS ikinci_inis_sira,
           b.ort_varis_dk AS ikinci_binis_dk, d.ort_varis_dk AS ikinci_inis_dk,
           sf.sefer_id AS ikinci_sefer_id, sf.kalkis AS ikinci_kalkis,
           sf.son_varis AS ikinci_son_varis,
           greatest(ceil(extract(epoch FROM (sf.kalkis - i.aktarma_varis)) / 60), 0)::integer
             AS aktarma_bekleme_dk,
           (d.ort_varis_dk - b.ort_varis_dk)::integer AS ikinci_sure_dk
    FROM ilk_profil i
    JOIN hat_durak b ON b.durak_id = i.aktarma_durak_id
    JOIN hat_durak d
      ON d.hat_id = b.hat_id
     AND d.yon = b.yon
     AND b.sira_no < d.sira_no
    JOIN hat h2 ON h2.hat_id = b.hat_id AND h2.aktif AND h2.hat_id <> i.hat_id
    JOIN LATERAL (
        SELECT s.sefer_id,
               s.planlanan_kalkis + make_interval(mins => b.ort_varis_dk) AS kalkis,
               s.planlanan_kalkis + make_interval(mins => d.ort_varis_dk) AS son_varis
        FROM sefer s
        WHERE s.hat_id = b.hat_id
          AND s.yon = b.yon
          AND s.durum <> 'iptal'
          AND s.planlanan_kalkis + make_interval(mins => b.ort_varis_dk) >= i.aktarma_varis
          AND s.planlanan_kalkis + make_interval(mins => b.ort_varis_dk)
                <= i.aktarma_varis + interval '30 minutes'
        ORDER BY s.planlanan_kalkis + make_interval(mins => b.ort_varis_dk)
        LIMIT 1
    ) sf ON true
    WHERE d.durak_id = p_varis_durak
      AND d.durak_id <> i.binis_durak_id
),
ikinci_profil AS (
    SELECT i.*,
           p.en_yuksek_doluluk AS ikinci_en_yuksek_doluluk,
           p.doluluk_profili AS ikinci_doluluk_profili
    FROM ikinci_rota i
    CROSS JOIN LATERAL (
        SELECT max(t.oran) AS en_yuksek_doluluk,
               jsonb_agg(jsonb_build_object('durak_id', hd.durak_id, 'oran', t.oran)
                         ORDER BY hd.sira_no) AS doluluk_profili
        FROM hat_durak hd
        CROSS JOIN LATERAL (
            SELECT fn_tahmini_doluluk(i.ikinci_sefer_id, hd.durak_id) AS oran
        ) t
        WHERE hd.hat_id = i.ikinci_hat_id
          AND hd.yon = i.ikinci_yon
          AND hd.sira_no BETWEEN i.ikinci_binis_sira AND i.ikinci_inis_sira
    ) p
),
sonuc AS (
    SELECT i.*,
           greatest(i.ilk_en_yuksek_doluluk, i.ikinci_en_yuksek_doluluk) AS en_yuksek_doluluk,
           ceil(extract(epoch FROM (i.ikinci_son_varis - p_zaman)) / 60)::integer AS toplam_sure_dk
    FROM ikinci_profil i
)
SELECT s.hat_kodu, s.ikinci_hat_kodu, s.aktarma_durak_id, d.durak_adi,
       s.toplam_sure_dk, s.aktarma_bekleme_dk, s.en_yuksek_doluluk,
       fn_doluluk_seviyesi(s.en_yuksek_doluluk),
       jsonb_build_array(
           jsonb_build_object(
               'hat_id', s.hat_id, 'hat_kodu', s.hat_kodu, 'yon', s.yon,
               'binis_durak_id', s.binis_durak_id, 'inis_durak_id', s.aktarma_durak_id,
               'durak_sayisi', s.aktarma_sira - s.binis_sira, 'sure_dk', s.sure_dk,
               'sefer_id', s.sefer_id, 'kalkis', s.kalkis, 'bekleme_dk', s.bekleme_dk,
               'en_yuksek_doluluk', s.ilk_en_yuksek_doluluk,
               'doluluk_profili', s.ilk_doluluk_profili),
           jsonb_build_object(
               'hat_id', s.ikinci_hat_id, 'hat_kodu', s.ikinci_hat_kodu, 'yon', s.ikinci_yon,
               'binis_durak_id', s.aktarma_durak_id, 'inis_durak_id', s.ikinci_inis_durak_id,
               'durak_sayisi', s.ikinci_inis_sira - s.ikinci_binis_sira,
               'sure_dk', s.ikinci_sure_dk, 'sefer_id', s.ikinci_sefer_id,
               'kalkis', s.ikinci_kalkis, 'bekleme_dk', s.aktarma_bekleme_dk,
               'en_yuksek_doluluk', s.ikinci_en_yuksek_doluluk,
               'doluluk_profili', s.ikinci_doluluk_profili))
FROM sonuc s
JOIN durak d ON d.durak_id = s.aktarma_durak_id
ORDER BY s.toplam_sure_dk, s.en_yuksek_doluluk NULLS LAST
LIMIT greatest(coalesce(p_limit, 3), 0);
$$;

-- ML servisi hat bilgisini okuyabilir; kisi verisine veya diger hat tablolarina erisemez.
GRANT SELECT ON hat TO rol_ml_servis;

-- Yetkilendirme: gRPC sunucusu (ml_servis) yalnizca gerekli fonksiyonlari calistirir.
GRANT EXECUTE ON FUNCTION
    fn_doluluk_orani(bigint),
    fn_doluluk_seviyesi(numeric),
    fn_sonraki_bos_sefer(integer, integer, numeric, timestamptz, integer),
    fn_alternatif_seferler(integer, integer, timestamptz, integer),
    fn_tahmini_doluluk(bigint, integer),
    fn_sefer_puani(integer, numeric),
    fn_rota_dogrudan(integer, integer, timestamptz, integer),
    fn_rota_aktarmali(integer, integer, timestamptz, integer)
TO rol_ml_servis;

-- Gateway rota uçları iş kuralını doğrudan veritabanı fonksiyonundan alır.
GRANT EXECUTE ON FUNCTION
    fn_rota_dogrudan(integer, integer, timestamptz, integer),
    fn_rota_aktarmali(integer, integer, timestamptz, integer),
    fn_sefer_puani(integer, numeric)
TO rol_uygulama;
