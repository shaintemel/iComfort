-- =====================================================================
--  08_ornek_veri.sql : Demo / test verisi
--  Duraklar gerçek İstanbul konumlarına yakındır; hatlar, araçlar, sayımlar
--  ve hava durumu SENTETİKTİR (İETT / Open-Meteo entegrasyonu gelene kadar).
--  Veri, betiğin çalıştığı ana göre üretilir: son 28 gün geçmiş + 2 gün ileri.
-- =====================================================================
SET search_path = durak, public;
SET TIME ZONE 'Europe/Istanbul';
SELECT setseed(0.42);   -- tekrarlanabilir rastgelelik

-- ---------------------------------------------------------------------
-- İlçe, hava koşulu sözlüğü
-- ---------------------------------------------------------------------
INSERT INTO ilce (ilce_adi) VALUES
 ('Kadıköy'),('Üsküdar'),('Ataşehir'),('Beşiktaş'),('Şişli'),
 ('Beyoğlu'),('Fatih'),('Zeytinburnu'),('Bakırköy');

INSERT INTO hava_kosulu (wmo_kodu, aciklama, kategori) VALUES
 (0,'Açık','acik'), (1,'Çoğunlukla açık','acik'), (2,'Parçalı bulutlu','bulutlu'),
 (3,'Kapalı','bulutlu'), (45,'Sis','sisli'), (51,'Çisenti','yagmurlu'),
 (61,'Hafif yağmur','yagmurlu'), (63,'Orta yağmur','yagmurlu'), (65,'Şiddetli yağmur','yagmurlu'),
 (71,'Hafif kar','karli'), (73,'Orta kar','karli'), (95,'Gök gürültülü fırtına','firtina');

-- ---------------------------------------------------------------------
-- Duraklar
-- ---------------------------------------------------------------------
INSERT INTO durak (durak_kodu, durak_adi, ilce_id, enlem, boylam)
SELECT v.kod, v.ad, i.ilce_id, v.lat, v.lon
FROM (VALUES
 ('KDK01','Kadıköy İskele',   'Kadıköy',    40.990600, 29.023600),
 ('KDK02','Söğütlüçeşme',     'Kadıköy',    40.992500, 29.036700),
 ('KDK05','Fikirtepe',        'Kadıköy',    40.997200, 29.050500),
 ('KDK03','Göztepe',          'Kadıköy',    40.979000, 29.060000),
 ('KDK04','Kozyatağı',        'Kadıköy',    40.976000, 29.100000),
 ('ATS01','Ataşehir Bulvar',  'Ataşehir',   40.992300, 29.118000),
 ('USK01','Acıbadem',         'Üsküdar',    41.001000, 29.044000),
 ('USK02','Altunizade',       'Üsküdar',    41.022500, 29.044700),
 ('USK03','Üsküdar Meydan',   'Üsküdar',    41.026200, 29.015500),
 ('BSK01','Zincirlikuyu',     'Beşiktaş',   41.068000, 29.011000),
 ('BSK02','Beşiktaş İskele',  'Beşiktaş',   41.042000, 29.006000),
 ('SSL01','Mecidiyeköy',      'Şişli',      41.067000, 28.995000),
 ('BYO01','Taksim',           'Beyoğlu',    41.037000, 28.985000),
 ('FTH01','Eminönü',          'Fatih',      41.017000, 28.972000),
 ('FTH02','Aksaray',          'Fatih',      41.011000, 28.950000),
 ('ZYT01','Cevizlibahçe',     'Zeytinburnu',41.013500, 28.926000),
 ('ZYT02','Zeytinburnu',      'Zeytinburnu',40.996000, 28.905000),
 ('BKR01','Bakırköy',         'Bakırköy',   40.979000, 28.872000)
) AS v(kod, ad, ilce, lat, lon)
JOIN ilce i ON i.ilce_adi = v.ilce;

-- ---------------------------------------------------------------------
-- Hatlar ve güzergâhlar (G = listelenen sıra, D = ters sıra)
-- ---------------------------------------------------------------------
CREATE TEMP TABLE tmp_hat_def (hat_kodu text, hat_adi text, duraklar text[], aralik_dk int,
                               tip arac_tipi, oturma int, toplam int, plaka_on text);
INSERT INTO tmp_hat_def VALUES
 ('34',  'Söğütlüçeşme - Bakırköy (Metrobüs)',
         ARRAY['KDK02','USK01','USK02','BSK01','SSL01','ZYT01','ZYT02','BKR01'], 6, 'metrobus', 52, 190, 'MB'),
 ('14M', 'Kadıköy - Ataşehir',
         ARRAY['KDK01','KDK02','KDK05','KDK03','KDK04','ATS01'], 7, 'solo',     30, 100, 'KA'),
 ('12',  'Kadıköy - Üsküdar',
         ARRAY['KDK01','KDK02','USK01','USK02','USK03'],        6, 'solo',     30, 100, 'KU'),
 ('T4',  'Beşiktaş - Cevizlibahçe',
         ARRAY['BSK02','BYO01','FTH01','FTH02','ZYT01'],        8, 'koruklu',  45, 150, 'BC');

INSERT INTO hat (hat_kodu, hat_adi) SELECT hat_kodu, hat_adi FROM tmp_hat_def;

INSERT INTO hat_durak (hat_id, yon, sira_no, durak_id, ort_varis_dk)
SELECT h.hat_id, y.yon,
       CASE y.yon WHEN 'G' THEN u.ord ELSE cardinality(t.duraklar) - u.ord + 1 END,
       d.durak_id,
       CASE y.yon WHEN 'G' THEN (u.ord - 1) ELSE (cardinality(t.duraklar) - u.ord) END * t.aralik_dk
FROM tmp_hat_def t
JOIN hat h ON h.hat_kodu = t.hat_kodu
CROSS JOIN unnest(t.duraklar) WITH ORDINALITY AS u(kod, ord)
JOIN durak d ON d.durak_kodu = u.kod
CROSS JOIN (VALUES ('G'),('D')) AS y(yon);

-- ---------------------------------------------------------------------
-- Araçlar: her hatta 10 araç
-- ---------------------------------------------------------------------
INSERT INTO arac (plaka, arac_tipi, oturma_kapasitesi, toplam_kapasite)
SELECT format('34 %s %s', t.plaka_on, 1000 + g), t.tip, t.oturma, t.toplam
FROM tmp_hat_def t CROSS JOIN generate_series(1, 10) g;

-- ---------------------------------------------------------------------
-- Seferler: 06:00–23:45 arası her 15 dk'da bir, iki yönde
-- Araç ataması döngüsel (aynı araç 75 dk sonra tekrar kullanılır -> EXCLUDE ihlali yok)
-- ---------------------------------------------------------------------
INSERT INTO sefer (hat_id, yon, arac_id, planlanan_kalkis, tahmini_bitis, durum)
SELECT h.hat_id, y.yon, a.arac_id, k.kalkis,
       k.kalkis + make_interval(mins => sure.dk),
       CASE WHEN k.kalkis + make_interval(mins => sure.dk) < now() THEN 'tamamlandi'
            WHEN k.kalkis <= now()                                 THEN 'yolda'
            ELSE 'planlandi' END::sefer_durumu
FROM tmp_hat_def t
JOIN hat h ON h.hat_kodu = t.hat_kodu
CROSS JOIN generate_series(current_date - 28, current_date + 1, interval '1 day') AS gun(g)
CROSS JOIN generate_series(0, 71) AS slot(n)
CROSS JOIN (VALUES ('G', 0), ('D', 1)) AS y(yon, yon_no)
CROSS JOIN LATERAL (SELECT (gun.g::date + time '06:00' + make_interval(mins => 15 * slot.n))
                           AT TIME ZONE 'Europe/Istanbul' AS kalkis) k
CROSS JOIN LATERAL (SELECT max(ort_varis_dk) + 5 AS dk FROM hat_durak
                    WHERE hat_id = h.hat_id AND yon = y.yon) sure
JOIN LATERAL (SELECT arac_id FROM arac
              WHERE plaka LIKE '34 ' || t.plaka_on || ' %'
              ORDER BY arac_id
              OFFSET ((slot.n * 2 + y.yon_no) % 10) LIMIT 1) a ON true;

-- ---------------------------------------------------------------------
-- Hava durumu: saatlik, ilçe bazlı (sentetik Kasım-Aralık İstanbul havası)
-- ---------------------------------------------------------------------
CREATE TEMP TABLE tmp_hava AS
SELECT s.saat,
       random() AS r,
       -- günlük senaryo: ~%35 yağmurlu gün, her 11. gün karlı/soğuk
       CASE WHEN (s.saat::date - current_date) % 11 = 5 THEN 'kar'
            WHEN random() < 0.35                         THEN 'yagmur'
            ELSE 'normal' END AS gun_tipi
FROM generate_series(date_trunc('day', now()) - interval '28 days',
                     date_trunc('day', now()) + interval '2 days 23 hours',
                     interval '1 hour') AS s(saat);

-- Gün tipi gün içinde sabit olsun
UPDATE tmp_hava t SET gun_tipi = g.gun_tipi
FROM (SELECT DISTINCT ON (saat::date) saat::date AS gun, gun_tipi
      FROM tmp_hava ORDER BY saat::date, saat) g
WHERE t.saat::date = g.gun;

INSERT INTO hava_durumu (ilce_id, olcum_zamani, sicaklik_c, yagis_mm, ruzgar_kmh, wmo_kodu)
SELECT i.ilce_id, t.saat,
       round((CASE t.gun_tipi WHEN 'kar' THEN 1 ELSE 11 END
              + 4 * sin(pi() * (extract(hour FROM t.saat) - 9) / 12)
              + (random() - 0.5) * 2)::numeric, 1),
       CASE WHEN t.gun_tipi = 'yagmur' AND t.r < 0.7 THEN round((0.5 + random() * 6)::numeric, 1)
            WHEN t.gun_tipi = 'kar'    AND t.r < 0.6 THEN round((0.3 + random() * 3)::numeric, 1)
            ELSE 0 END,
       round((5 + random() * 25)::numeric, 1),
       CASE WHEN t.gun_tipi = 'yagmur' AND t.r < 0.05 THEN 95
            WHEN t.gun_tipi = 'yagmur' AND t.r < 0.30 THEN 63
            WHEN t.gun_tipi = 'yagmur' AND t.r < 0.70 THEN 61
            WHEN t.gun_tipi = 'kar'    AND t.r < 0.60 THEN 71
            WHEN extract(hour FROM t.saat) BETWEEN 5 AND 8 AND t.r > 0.9 THEN 45
            WHEN t.r < 0.75 THEN 3
            WHEN t.r < 0.88 THEN 2
            ELSE 0 END
FROM tmp_hava t CROSS JOIN ilce i;

-- ---------------------------------------------------------------------
-- Yolcu sayımları: geçmiş / yoldaki seferlerin geçilmiş durakları
-- Doluluk = saat (sabah/akşam zirvesi) x durak konumu x hafta sonu
--           x yön x hava durumu x gürültü
-- ---------------------------------------------------------------------
INSERT INTO yolcu_sayim (sefer_id, durak_id, olcum_zamani, binen, inen, aractaki_yolcu)
WITH ham AS (
    SELECT s.sefer_id, hd.durak_id, hd.sira_no,
           max(hd.sira_no) OVER (PARTITION BY s.sefer_id) AS son_sira,
           s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk, secs => (random() * 90)::int) AS varis,
           a.toplam_kapasite AS kap, s.yon, d.ilce_id
    FROM sefer s
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
    JOIN arac a       ON a.arac_id = s.arac_id
    JOIN durak d      ON d.durak_id = hd.durak_id
    WHERE s.durum IN ('tamamlandi','yolda')
),
yuk AS (
    SELECT h.*,
           extract(hour FROM h.varis) + extract(minute FROM h.varis) / 60.0 AS st,
           extract(isodow FROM h.varis) AS gun,
           coalesce(hk.kategori, 'acik') AS hava
    FROM ham h
    LEFT JOIN hava_durumu hv ON hv.ilce_id = h.ilce_id AND hv.olcum_zamani = date_trunc('hour', h.varis)
    LEFT JOIN hava_kosulu hk ON hk.wmo_kodu = hv.wmo_kodu
    WHERE h.varis <= now()
),
oran AS (
    SELECT y.*,
           CASE WHEN y.sira_no = y.son_sira THEN 0
           ELSE round(y.kap * least(1.35,
                  (0.18 + 0.70 * exp(-power(y.st - 8.0, 2) / 1.8)
                        + 0.60 * exp(-power(y.st - 18.0, 2) / 2.5))
                * (0.50 + 0.50 * sin(pi() * y.sira_no / (y.son_sira + 0.5)))
                * CASE WHEN y.gun >= 6 THEN 0.65 ELSE 1.0 END
                * CASE WHEN (y.yon = 'G' AND y.st < 12) OR (y.yon = 'D' AND y.st >= 12) THEN 1.12 ELSE 0.90 END
                * CASE y.hava WHEN 'yagmurlu' THEN 1.20 WHEN 'karli' THEN 1.30
                              WHEN 'firtina'  THEN 1.25 ELSE 1.0 END
                * (0.85 + random() * 0.30)))
           END::int AS yolcu
    FROM yuk y
),
fark AS (
    SELECT o.*, o.yolcu - coalesce(lag(o.yolcu) OVER (PARTITION BY o.sefer_id ORDER BY o.sira_no), 0) AS d,
           (random() * 6)::int AS devir    -- hem inen hem binen yolcu
    FROM oran o
)
SELECT sefer_id, durak_id, varis,
       greatest(d, 0) + CASE WHEN sira_no = 1 OR sira_no = son_sira THEN 0 ELSE devir END,
       greatest(-d, 0) + CASE WHEN sira_no = 1 OR sira_no = son_sira THEN 0 ELSE devir END,
       yolcu
FROM fark;

-- ---------------------------------------------------------------------
-- İstatistikleri hesapla (materialized view ilk doldurma)
-- ---------------------------------------------------------------------
CALL sp_istatistik_yenile();

-- ---------------------------------------------------------------------
-- ML servisi simülasyonu: önümüzdeki 6 saatteki seferlerin YARISI için
-- model tahmini gönder (diğer yarısı geçmiş ortalama + hava fallback'i kullanır)
-- ---------------------------------------------------------------------
DO $$
DECLARE v_json jsonb; v_n integer;
BEGIN
    SELECT jsonb_agg(jsonb_build_object(
               'sefer_id', s.sefer_id,
               'durak_id', hd.durak_id,
               'oran',     round(coalesce(fn_tahmini_doluluk(s.sefer_id, hd.durak_id), 40)
                                 * (0.9 + random() * 0.2)::numeric, 2),
               'guven',    round((0.70 + random() * 0.25)::numeric, 2)))
      INTO v_json
    FROM sefer s
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
    WHERE s.durum = 'planlandi'
      AND s.planlanan_kalkis < now() + interval '6 hours'
      AND extract(minute FROM s.planlanan_kalkis) IN (0, 30);   -- seferlerin yarısı

    CALL sp_tahminleri_kaydet(coalesce(v_json, '[]'), 'xgb-v1.2', v_n);
    RAISE NOTICE 'ML tahmini yazıldı: % satır', v_n;
END $$;

-- ---------------------------------------------------------------------
-- Kullanıcılar (şifreler pgcrypto bcrypt ile hash'lenir)
-- ---------------------------------------------------------------------
SELECT fn_kullanici_kaydet('Sistem Yöneticisi', 'admin@durakasistani.com', 'Admin1234!', '05001112233');
SELECT fn_kullanici_kaydet('Mehmet Operatör',   'mehmet.op@durakasistani.com', 'Operator123!', '05334445566');
SELECT fn_kullanici_kaydet('Ayşe Demir',        'ayse.demir@example.com',  'Yolcu1234!', '05321234567');
SELECT fn_kullanici_kaydet('Can Yıldız',        'can.yildiz@example.com',  'Yolcu1234!', '05447654321');
SELECT fn_kullanici_kaydet('Elif Kaya',         'elif.kaya@example.com',   'Yolcu1234!', NULL);

UPDATE kullanici SET rol = 'admin'    WHERE eposta = 'admin@durakasistani.com';
UPDATE kullanici SET rol = 'operator' WHERE eposta = 'mehmet.op@durakasistani.com';

-- Favoriler
INSERT INTO favori (kullanici_id, durak_id, hat_id, etiket)
SELECT k.kullanici_id, d.durak_id, h.hat_id, v.etiket
FROM (VALUES
  ('ayse.demir@example.com', 'KDK02', '34',  'İşe gidiş'),
  ('ayse.demir@example.com', 'BKR01', NULL,  'Ev'),
  ('can.yildiz@example.com', 'KDK01', '14M', 'Okul'),
  ('elif.kaya@example.com',  'BSK02', 'T4',  NULL)
) AS v(eposta, durak, hat, etiket)
JOIN kullanici k ON k.eposta = v.eposta
JOIN durak d     ON d.durak_kodu = v.durak
LEFT JOIN hat h  ON h.hat_kodu = v.hat;

-- Örnek sorgu geçmişi
INSERT INTO sorgu_gecmisi (kullanici_id, durak_id, hat_id, sorgu_zamani)
SELECT k.kullanici_id, d.durak_id, h.hat_id, now() - (random() * interval '7 days')
FROM kullanici k
CROSS JOIN generate_series(1, 6) g
JOIN durak d ON d.durak_kodu = (ARRAY['KDK02','KDK01','USK01','BSK02'])[1 + (g % 4)]
JOIN hat h   ON h.hat_kodu   = (ARRAY['34','14M','12','T4'])[1 + (g % 4)]
WHERE k.rol = 'yolcu';

DROP TABLE tmp_hat_def, tmp_hava;

ANALYZE;
