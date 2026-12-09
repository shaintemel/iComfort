-- tahmin_baseline.sql : geriye donuk karsilastirma icin baseline tahminler
SET search_path = durak, public;

INSERT INTO doluluk_tahmini (sefer_id, durak_id, tahmini_oran, guven_skoru, model_surumu)
SELECT x.sefer_id, x.durak_id,
       coalesce(fn_tahmini_doluluk(x.sefer_id, x.durak_id), 40),
       0.70, 'baseline-ortalama'
FROM (
    SELECT DISTINCT ys.sefer_id, ys.durak_id
    FROM yolcu_sayim ys
    JOIN sefer s ON s.sefer_id = ys.sefer_id
    WHERE s.durum = 'tamamlandi'
    LIMIT 1000
) x
ON CONFLICT DO NOTHING;
