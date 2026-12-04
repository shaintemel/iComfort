-- =====================================================================
--  14_konum_indeksler.sql : arac_konum indeksleri
--  13_konum_performans_olcum.sql ile "önce" ölçümü alındıktan SONRA
--  çalıştırılır. Her indeksin gerekçesi yanında yazılıdır.
-- =====================================================================

-- Q1: hat bazlı erişim + zaman aralığı. Eşitlik kolonu önce, aralık/sıralama
-- kolonu sonra; DESC sıralama ORDER BY ile aynı yönde olsun diye.
CREATE INDEX ix_konum_hat_zaman
    ON durak.arac_konum (hat_kodu, olcum_zamani DESC);

-- Q2: durak bazlı erişim. Kayıtların bir kısmında yakin_durak_kodu boş
-- olduğundan kısmi (partial) indeks: daha küçük, daha hızlı.
CREATE INDEX ix_konum_durak_zaman
    ON durak.arac_konum (yakin_durak_kodu, olcum_zamani DESC)
    WHERE yakin_durak_kodu IS NOT NULL;

-- Q3/Q4: zaman serisi. Veri sıralı eklendiği için BRIN çok küçük yer kaplar
-- ve geniş zaman aralıklarında blok eleme yapar.
CREATE INDEX ix_konum_zaman_brin
    ON durak.arac_konum USING brin (olcum_zamani);

ANALYZE durak.arac_konum;