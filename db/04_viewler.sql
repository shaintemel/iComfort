-- =====================================================================
--  04_viewler.sql : View'lar ve materialized view
--    V1 v_hat_guzergah            – hatların sıralı durak listesi (harita çizimi)
--    V2 mv_durak_saatlik_doluluk  – geçmiş doluluğun saatlik özeti (MATERIALIZED)
--    V3 v_yaklasan_seferler       – önümüzdeki 2 saat, durak bazlı tahmini doluluk
--    V4 v_durak_yogunluk_ozeti    – durakların en yoğun saatleri
--    V5 v_hava_doluluk_etkisi     – hava kategorisine göre doluluk karşılaştırması
--    V6 v_arac_kullanim_ozeti     – araç başına sefer sayısı / ortalama doluluk
--    V7 v_hat_gunluk_performans   – hat-gün bazlı yolcu ve doluluk
--    V8 v_kullanici_maskeli       – dinamik veri maskeleme (rol bazlı)
--    V9 v_benim_favorilerim       – RLS ile sadece oturumdaki kullanıcının favorileri
-- =====================================================================
SET search_path = durak, public;

-- V1 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_hat_guzergah AS
SELECT h.hat_id, h.hat_kodu, h.hat_adi,
       hd.yon, hd.sira_no, hd.ort_varis_dk,
       d.durak_id, d.durak_kodu, d.durak_adi, d.enlem, d.boylam,
       i.ilce_adi
FROM hat h
JOIN hat_durak hd ON hd.hat_id = h.hat_id
JOIN durak d      ON d.durak_id = hd.durak_id
JOIN ilce i       ON i.ilce_id  = d.ilce_id
WHERE h.aktif;

-- V2 ------------------------------------------------------------------
-- Ağır toplama sorgusu bir kez hesaplanır, tahmin fonksiyonu buradan okur.
CREATE MATERIALIZED VIEW mv_durak_saatlik_doluluk AS
SELECT s.hat_id, s.yon, ys.durak_id,
       CASE WHEN extract(isodow FROM ys.olcum_zamani AT TIME ZONE 'Europe/Istanbul') >= 6
            THEN 'hafta_sonu' ELSE 'hafta_ici' END                         AS gun_tipi,
       extract(hour FROM ys.olcum_zamani AT TIME ZONE 'Europe/Istanbul')::smallint AS saat,
       round(avg(100.0 * ys.aractaki_yolcu / a.toplam_kapasite), 2)         AS ort_oran,
       round((percentile_cont(0.9) WITHIN GROUP
             (ORDER BY 100.0 * ys.aractaki_yolcu / a.toplam_kapasite))::numeric, 2) AS p90_oran,
       count(*)                                                             AS ornek_sayisi
FROM yolcu_sayim ys
JOIN sefer s ON s.sefer_id = ys.sefer_id
JOIN arac  a ON a.arac_id  = s.arac_id
GROUP BY 1, 2, 3, 4, 5
WITH NO DATA;

-- CONCURRENTLY yenileme için benzersiz indeks şart
CREATE UNIQUE INDEX ux_mv_doluluk ON mv_durak_saatlik_doluluk (hat_id, yon, durak_id, gun_tipi, saat);

-- V3 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_yaklasan_seferler AS
SELECT s.sefer_id, h.hat_id, h.hat_kodu, s.yon,
       d.durak_id, d.durak_adi, a.plaka, a.arac_tipi,
       s.planlanan_kalkis,
       s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS varis_zamani,
       fn_tahmini_doluluk(s.sefer_id, d.durak_id)                  AS tahmini_oran,
       fn_doluluk_seviyesi(fn_tahmini_doluluk(s.sefer_id, d.durak_id)) AS seviye
FROM sefer s
JOIN hat h        ON h.hat_id = s.hat_id
JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
JOIN durak d      ON d.durak_id = hd.durak_id
JOIN arac a       ON a.arac_id = s.arac_id
WHERE s.durum IN ('planlandi','yolda')
  AND s.planlanan_kalkis BETWEEN now() - interval '1 hour' AND now() + interval '2 hours'
  AND s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) >= now()
  -- son durak (herkesin indiği yer) yolcu için anlamsız
  AND hd.sira_no < (SELECT max(x.sira_no) FROM hat_durak x
                    WHERE x.hat_id = hd.hat_id AND x.yon = hd.yon);

-- V4 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_durak_yogunluk_ozeti AS
SELECT d.durak_id, d.durak_adi, h.hat_kodu, m.yon, m.gun_tipi,
       m.saat, m.ort_oran, m.p90_oran, fn_doluluk_seviyesi(m.ort_oran) AS seviye,
       rank() OVER (PARTITION BY m.durak_id, m.hat_id, m.yon, m.gun_tipi
                    ORDER BY m.ort_oran DESC) AS yogunluk_sirasi
FROM mv_durak_saatlik_doluluk m
JOIN durak d ON d.durak_id = m.durak_id
JOIN hat   h ON h.hat_id   = m.hat_id;

-- V5 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_hava_doluluk_etkisi AS
WITH olcum AS (
    SELECT hk.kategori,
           100.0 * ys.aractaki_yolcu / a.toplam_kapasite AS oran
    FROM yolcu_sayim ys
    JOIN sefer s        ON s.sefer_id = ys.sefer_id
    JOIN arac a         ON a.arac_id  = s.arac_id
    JOIN durak d        ON d.durak_id = ys.durak_id
    JOIN hava_durumu hv ON hv.ilce_id = d.ilce_id
                       AND hv.olcum_zamani = date_trunc('hour', ys.olcum_zamani)
    JOIN hava_kosulu hk ON hk.wmo_kodu = hv.wmo_kodu
)
SELECT kategori,
       count(*)                       AS olcum_sayisi,
       round(avg(oran), 2)            AS ort_doluluk,
       round(avg(oran) / (SELECT avg(oran) FROM olcum), 3) AS genel_ortalamaya_orani
FROM olcum
GROUP BY kategori;

-- V6 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_arac_kullanim_ozeti AS
SELECT a.arac_id, a.plaka, a.arac_tipi, a.toplam_kapasite,
       count(DISTINCT s.sefer_id)                                        AS sefer_sayisi,
       count(DISTINCT s.sefer_id) FILTER (WHERE s.durum = 'tamamlandi')  AS tamamlanan,
       round(avg(100.0 * ys.aractaki_yolcu / a.toplam_kapasite), 2)       AS ort_doluluk,
       max(ys.aractaki_yolcu)                                            AS en_yuksek_yolcu
FROM arac a
LEFT JOIN sefer s        ON s.arac_id  = a.arac_id
LEFT JOIN yolcu_sayim ys ON ys.sefer_id = s.sefer_id
GROUP BY a.arac_id;

-- V7 ------------------------------------------------------------------
CREATE OR REPLACE VIEW v_hat_gunluk_performans AS
SELECT h.hat_kodu,
       (s.planlanan_kalkis AT TIME ZONE 'Europe/Istanbul')::date      AS gun,
       count(DISTINCT s.sefer_id)                                     AS sefer_sayisi,
       sum(ys.binen)                                                  AS toplam_binen,
       round(avg(100.0 * ys.aractaki_yolcu / a.toplam_kapasite), 2)    AS ort_doluluk,
       count(*) FILTER (WHERE 100.0 * ys.aractaki_yolcu / a.toplam_kapasite >= 85) AS asiri_kalabalik_olcum
FROM sefer s
JOIN hat h          ON h.hat_id   = s.hat_id
JOIN arac a         ON a.arac_id  = s.arac_id
JOIN yolcu_sayim ys ON ys.sefer_id = s.sefer_id
GROUP BY h.hat_kodu, gun;

-- V8 ------------------------------------------------------------------
-- DİNAMİK MASKELEME: admin rolü açık veriyi, diğer herkes maskeli veriyi görür.
-- View sahibi yetkisiyle çalıştığı için alttaki tabloya doğrudan yetki gerekmez;
-- current_user ise sorguyu çalıştıran gerçek rolü döndürür.
CREATE OR REPLACE VIEW v_kullanici_maskeli AS
SELECT k.kullanici_id,
       CASE WHEN pg_has_role(current_user, 'rol_admin', 'MEMBER')
            THEN k.ad_soyad::text ELSE fn_maske_ad(k.ad_soyad) END        AS ad_soyad,
       CASE WHEN pg_has_role(current_user, 'rol_admin', 'MEMBER')
            THEN k.eposta::text   ELSE fn_maske_eposta(k.eposta) END      AS eposta,
       CASE WHEN pg_has_role(current_user, 'rol_admin', 'MEMBER')
            THEN k.telefon::text  ELSE fn_maske_telefon(k.telefon) END    AS telefon,
       k.rol, k.kayit_tarihi::date AS kayit_tarihi, k.aktif
FROM kullanici k;
-- Not: sifre_hash hiçbir view'da yer almaz.

-- V9 ------------------------------------------------------------------
-- security_invoker: view'ı ÇAĞIRAN rolün yetkisi ve RLS politikaları uygulanır.
CREATE OR REPLACE VIEW v_benim_favorilerim WITH (security_invoker = true) AS
SELECT f.favori_id, f.etiket, f.kullanici_id,
       d.durak_id, d.durak_adi, d.enlem, d.boylam,
       h.hat_id, h.hat_kodu
FROM favori f
JOIN durak d    ON d.durak_id = f.durak_id
LEFT JOIN hat h ON h.hat_id   = f.hat_id;
