-- =====================================================================
--  02_performans.sql : Sorgu performansı stratejileri
--    1) Bölümleme (partitioning)      – yolcu_sayim aylık
--    2) B-tree bileşik + kapsayan (INCLUDE) indeksler
--    3) Kısmi (partial) indeks
--    4) BRIN indeks (zaman serisi)
--    5) GIN trigram indeks (durak adı arama)
--    6) GiST (EXCLUDE kısıtının indeksi)
--    7) Materialized view (04_viewler.sql) + eşzamanlı yenileme
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 1) Aylık bölüm oluşturan yardımcı prosedür
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_partition_olustur(p_ay date)
LANGUAGE plpgsql
AS $$
DECLARE
    v_bas  date := date_trunc('month', p_ay)::date;
    v_bit  date := (date_trunc('month', p_ay) + interval '1 month')::date;
    v_ad   text := format('yolcu_sayim_%s', to_char(v_bas, 'YYYYMM'));
BEGIN
    IF to_regclass('durak.' || v_ad) IS NULL THEN
        EXECUTE format(
            'CREATE TABLE durak.%I PARTITION OF durak.yolcu_sayim
               FOR VALUES FROM (%L) TO (%L)', v_ad, v_bas, v_bit);
        RAISE NOTICE 'Bölüm oluşturuldu: %', v_ad;
    END IF;
END;
$$;

-- Geçmiş 2 ay + bu ay + gelecek 2 ay için bölümler
DO $$
DECLARE i int;
BEGIN
    FOR i IN -2..2 LOOP
        CALL durak.sp_partition_olustur((date_trunc('month', current_date) + make_interval(months => i))::date);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- 2) İndeksler
-- ---------------------------------------------------------------------

-- Bir duraktan geçen hatları bulmak (PK hat_id ile başladığı için ters yön indeksi)
CREATE INDEX ix_hat_durak_durak ON hat_durak (durak_id) INCLUDE (hat_id, yon, sira_no, ort_varis_dk);

-- Yaklaşan seferler: hat + yön + kalkış zamanına göre aralık taraması.
-- INCLUDE ile index-only scan; iptal seferler kısmi indeks dışında.
CREATE INDEX ix_sefer_hat_kalkis ON sefer (hat_id, yon, planlanan_kalkis)
    INCLUDE (arac_id, durum)
    WHERE durum <> 'iptal';

-- Zaman ekseninde genel tarama (aktif seferler)
CREATE INDEX ix_sefer_kalkis ON sefer (planlanan_kalkis) WHERE durum IN ('planlandi','yolda');

-- Yolcu sayımı: zaman serisi -> BRIN (çok küçük, sıralı eklenen veri için ideal)
CREATE INDEX ix_sayim_zaman_brin ON yolcu_sayim USING brin (olcum_zamani);
-- Sefer bazlı erişim (önceki durağın yolcu sayısını bulma vb.)
CREATE INDEX ix_sayim_sefer_durak ON yolcu_sayim (sefer_id, durak_id);

-- En güncel tahmini hızlı çekmek
CREATE INDEX ix_tahmin_sefer_durak ON doluluk_tahmini (sefer_id, durak_id, olusturma DESC)
    INCLUDE (tahmini_oran);

-- Durak adında "içerir" araması: ILIKE '%kadıköy%' -> GIN trigram
CREATE INDEX ix_durak_ad_trgm ON durak USING gin (durak_adi gin_trgm_ops);

-- Yakın durak sorgusu için sınırlayıcı kutu ön filtresi
CREATE INDEX ix_durak_konum ON durak (enlem, boylam) WHERE aktif;

-- FK indeksleri (JOIN ve ON DELETE kontrolleri için)
CREATE INDEX ix_durak_ilce         ON durak (ilce_id);
CREATE INDEX ix_favori_kullanici   ON favori (kullanici_id);
CREATE INDEX ix_sorgu_kullanici    ON sorgu_gecmisi (kullanici_id, sorgu_zamani DESC);
CREATE INDEX ix_hava_kosul         ON hava_durumu (wmo_kodu);
CREATE INDEX ix_denetim_tablo      ON denetim_log (tablo_adi, zaman DESC);

-- Not: uq_hava_ilce_saat (ilce_id, olcum_zamani) UNIQUE kısıtı aynı zamanda
--      "ilçenin şu saatteki hava durumu" sorgusunun indeksidir.
-- Not: ex_sefer_arac_cakisma EXCLUDE kısıtı bir GiST indeksi oluşturur;
--      araç bazlı sefer sorgularını da hızlandırır.
