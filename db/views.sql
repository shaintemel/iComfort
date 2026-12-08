-- views.sql : Uye 3 view'lari
SET search_path = durak, public;

-- V-A) Hat-durak sirasi (her durak icin bir sonraki durak da gorunur)
CREATE OR REPLACE VIEW v_hat_durak_sirasi AS
SELECT h.hat_kodu, hd.yon, hd.sira_no, d.durak_id, d.durak_adi,
       lead(d.durak_adi) OVER (PARTITION BY hd.hat_id, hd.yon
                               ORDER BY hd.sira_no) AS sonraki_durak,
       hd.ort_varis_dk
FROM hat_durak hd
JOIN hat   h ON h.hat_id   = hd.hat_id
JOIN durak d ON d.durak_id = hd.durak_id;

-- V-B) Sefer doluluk ozeti (sefer basina tepe ve ortalama doluluk)
CREATE OR REPLACE VIEW v_sefer_doluluk_ozeti AS
SELECT s.sefer_id, h.hat_kodu, s.yon, a.plaka, s.durum, s.planlanan_kalkis,
       a.toplam_kapasite,
       max(ys.aractaki_yolcu)                                        AS tepe_yolcu,
       round(avg(ys.aractaki_yolcu), 1)                              AS ortalama_yolcu,
       round(100.0 * max(ys.aractaki_yolcu) / a.toplam_kapasite, 1)  AS tepe_doluluk_yuzde,
       count(*)                                                      AS olcum_sayisi
FROM sefer s
JOIN hat         h  ON h.hat_id   = s.hat_id
JOIN arac        a  ON a.arac_id  = s.arac_id
JOIN yolcu_sayim ys ON ys.sefer_id = s.sefer_id
GROUP BY s.sefer_id, h.hat_kodu, s.yon, a.plaka, s.durum,
         s.planlanan_kalkis, a.toplam_kapasite;

-- V-C) Durak gunluk yogunlugu (durak ve gun bazinda binen/inen ve yolcu)
CREATE OR REPLACE VIEW v_durak_gunluk_yogunluk AS
SELECT d.durak_id, d.durak_adi,
       (ys.olcum_zamani AT TIME ZONE 'Europe/Istanbul')::date AS gun,
       sum(ys.binen)                     AS toplam_binen,
       sum(ys.inen)                      AS toplam_inen,
       round(avg(ys.aractaki_yolcu), 1)  AS ort_aractaki_yolcu,
       max(ys.aractaki_yolcu)            AS en_yuksek_yolcu,
       count(*)                          AS sayim_sayisi
FROM yolcu_sayim ys
JOIN durak d ON d.durak_id = ys.durak_id
GROUP BY d.durak_id, d.durak_adi,
         (ys.olcum_zamani AT TIME ZONE 'Europe/Istanbul')::date;

-- V-D) Tahmin ile gerceklesen karsilastirmasi (yuzde cinsinden)
--      hata > 0 : model gercekten fazla tahmin etmis
CREATE OR REPLACE VIEW v_tahmin_gerceklesen AS
SELECT t.sefer_id, t.durak_id, d.durak_adi, h.hat_kodu, t.model_surumu,
       t.tahmini_oran,
       round(100.0 * ys.aractaki_yolcu / a.toplam_kapasite, 2)  AS gerceklesen_oran,
       round(t.tahmini_oran
             - 100.0 * ys.aractaki_yolcu / a.toplam_kapasite, 2) AS hata,
       round(abs(t.tahmini_oran
             - 100.0 * ys.aractaki_yolcu / a.toplam_kapasite), 2) AS mutlak_hata
FROM doluluk_tahmini t
JOIN yolcu_sayim ys ON ys.sefer_id = t.sefer_id AND ys.durak_id = t.durak_id
JOIN sefer s ON s.sefer_id = t.sefer_id
JOIN arac  a ON a.arac_id  = s.arac_id
JOIN hat   h ON h.hat_id   = s.hat_id
JOIN durak d ON d.durak_id = t.durak_id;

-- V-E) Araclarin son konumu (GPS yok: en son sayim yapilan durak konum sayilir)
CREATE OR REPLACE VIEW v_arac_son_konum AS
SELECT DISTINCT ON (a.arac_id)
       a.arac_id, a.plaka, h.hat_kodu, s.sefer_id, s.durum,
       d.durak_id AS son_durak_id, d.durak_adi AS son_durak,
       d.enlem, d.boylam,
       ys.olcum_zamani AS son_olcum, ys.aractaki_yolcu
FROM arac a
JOIN sefer       s  ON s.arac_id   = a.arac_id
JOIN yolcu_sayim ys ON ys.sefer_id = s.sefer_id
JOIN durak       d  ON d.durak_id  = ys.durak_id
JOIN hat         h  ON h.hat_id    = s.hat_id
WHERE a.aktif
ORDER BY a.arac_id, ys.olcum_zamani DESC;