-- iComfort – diğer katmanlara açılan hazır görünümler
SET search_path TO icomfort;
DROP VIEW IF EXISTS v_hat_saat_profil, v_saat_profil, v_egitim, v_planli_sefer_saatlik CASCADE;

CREATE OR REPLACE FUNCTION gun_tipi(d date) RETURNS char(1) LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE extract(isodow FROM d) WHEN 6 THEN 'C' WHEN 7 THEN 'P' ELSE 'I' END
$$;

-- 1) Hat × tarih × saat bazında biniş (ham, hat kodu düzeyinde) (kart tipleri toplanmış)
CREATE OR REPLACE VIEW v_hat_saat_binis AS
SELECT  tarih,
        saat,
        hat_kodu,
        gun_tipi(tarih)                                        AS gun_tipi,
        sum(binis)::int                                        AS binis,
        sum(binis) FILTER (WHERE aktarma_tipi = 'Aktarma')::int AS aktarma_binis,
        sum(yolcu)::int                                        AS yolcu
FROM    saatlik_yolcu
GROUP BY tarih, saat, hat_kodu;

-- 2) Güncel tarifeye göre grup × gün tipi × saat planlı sefer sayısı (iki yön toplam)
CREATE OR REPLACE VIEW v_planli_sefer_saatlik AS
SELECT  h.grup,
        p.gun_tipi,
        extract(hour FROM p.kalkis)::smallint AS saat,
        count(*)::int                         AS sefer_sayisi
FROM    planli_sefer p
JOIN    hat h USING (hat_kodu)
GROUP BY h.grup, p.gun_tipi, extract(hour FROM p.kalkis);

-- 3) MODEL EĞİTİM TABLOSU (grup bazında: METROBUS, 500T, 14M, 15F)
--    hedef      : binis (o saatte o gruba yapılan İstanbulkart binişi)
--    özellikler : zaman, hava, planlı sefer arzı
--    sefer_basi_binis = binis / planlı sefer
--    doluluk_tahmini  = sefer_basi_binis / (kapasite × devir_katsayisi)
--      Metrobüste binişler turnikede okunup çoğunlukla '34'e yazılır; araçlar 34AS/34BZ/34G... olarak
--      çalışır, bu yüzden hepsi METROBUS grubunda birleştirilir.
--      kapasite ve devir_katsayisi VARSAYIMDIR (hat tablosundan güncellenebilir).
CREATE OR REPLACE VIEW v_egitim AS
WITH g AS (
    SELECT  grup,
            min(arac_tipi)        AS arac_tipi,
            min(kapasite)         AS kapasite,
            min(devir_katsayisi)  AS devir_katsayisi,
            min(hava_noktasi)     AS hava_noktasi
    FROM    hat GROUP BY grup
), b AS (
    SELECT  s.tarih, s.saat, h.grup,
            sum(s.binis)::int                                          AS binis,
            sum(s.binis) FILTER (WHERE s.aktarma_tipi = 'Aktarma')::int AS aktarma_binis,
            sum(s.yolcu)::int                                          AS yolcu
    FROM    saatlik_yolcu s JOIN hat h USING (hat_kodu)
    GROUP BY s.tarih, s.saat, h.grup
)
SELECT  b.tarih,
        b.saat,
        b.grup,
        gun_tipi(b.tarih)                       AS gun_tipi,
        extract(isodow FROM b.tarih)::smallint  AS haftanin_gunu,
        extract(month  FROM b.tarih)::smallint  AS ay,
        g.arac_tipi, g.kapasite, g.devir_katsayisi,
        b.binis, b.aktarma_binis, b.yolcu,
        w.sicaklik, w.hissedilen, w.nem, w.yagis_mm, w.kar_cm, w.ruzgar_kmh, w.hava_kodu, w.bulut,
        p.sefer_sayisi                                                   AS planli_sefer_sayisi,
        round(b.binis::numeric / NULLIF(p.sefer_sayisi, 0), 1)           AS sefer_basi_binis,
        round(b.binis::numeric / NULLIF(p.sefer_sayisi * g.kapasite * g.devir_katsayisi, 0), 3) AS doluluk_tahmini
FROM    b
JOIN    g                           ON g.grup = b.grup
LEFT JOIN hava_saatlik w            ON w.nokta = g.hava_noktasi
                                   AND w.zaman = b.tarih + make_interval(hours => b.saat)
LEFT JOIN v_planli_sefer_saatlik p  ON p.grup = b.grup
                                   AND p.gun_tipi = gun_tipi(b.tarih)
                                   AND p.saat = b.saat;

-- 4) Grup × gün tipi × saat ortalama profil (hızlı tahmin / grafik / model yokken yedek)
CREATE OR REPLACE VIEW v_saat_profil AS
SELECT  grup, gun_tipi, saat,
        count(*)                          AS gun_sayisi,
        round(avg(binis))::int            AS ort_binis,
        percentile_cont(0.9) WITHIN GROUP (ORDER BY binis)::int AS p90_binis,
        round(avg(doluluk_tahmini), 3)    AS ort_doluluk
FROM    v_egitim
GROUP BY grup, gun_tipi, saat;

-- 5) Canlı: her aracın son 10 dakikadaki son konumu
CREATE OR REPLACE VIEW v_canli_son_konum AS
SELECT DISTINCT ON (kapi_no)
        kapi_no, hat_kodu, guzergah_kodu, yon, lat, lon, yakin_durak_kodu, son_konum_zamani
FROM    canli_arac_konum
WHERE   son_konum_zamani > localtimestamp - interval '10 minutes'
ORDER BY kapi_no, son_konum_zamani DESC;

-- 6) Canlı: hat başına aktif araç sayısı
CREATE OR REPLACE VIEW v_canli_hat_ozet AS
SELECT  hat_kodu,
        count(*)               AS aktif_arac,
        max(son_konum_zamani)  AS son_guncelleme
FROM    v_canli_son_konum
GROUP BY hat_kodu;

-- 7) Sefer arşivinden gecikme (dk): gerçek başlama − planlanan başlangıç
CREATE OR REPLACE VIEW v_sefer_gecikme AS
SELECT  tarih, hat_kodu, guzergah_kodu, kapi_no, durum,
        planlanan_baslangic, baslama, bitis,
        round(extract(epoch FROM baslama - planlanan_baslangic) / 60.0, 1) AS gecikme_dk,
        round(extract(epoch FROM bitis - baslama) / 60.0, 1)               AS sefer_suresi_dk
FROM    sefer_arsiv
WHERE   baslama IS NOT NULL AND planlanan_baslangic IS NOT NULL;
