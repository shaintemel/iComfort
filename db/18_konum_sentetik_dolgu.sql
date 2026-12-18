-- =====================================================================
--  18_konum_sentetik_dolgu.sql : Performans ölçümü için hacim üretir
--
--  NEDEN: arac_konum'daki gerçek İETT verisi (~29 bin satır) indeks ve
--  bölümleme etkisini ölçmek için yeterli hacimde değil. Bu betik aynı
--  biçimde SENTETİK satır üretir.
--
--  Üretilen kayıtların kapı numarası 'ZZ' ile başlar; gerçek İETT
--  verisinden her zaman ayırt edilebilir. Geri almak için:
--      DELETE FROM durak.arac_konum WHERE kapino LIKE 'ZZ%';
--
--  Ölçüm sırası:
--    13 (gerçek veri, önce) -> 18 -> 13 (büyük, önce) -> 14 -> 13 (büyük, sonra)
-- =====================================================================
SET search_path = durak, public;

INSERT INTO arac_konum
  (kapino, olcum_zamani, enlem, boylam,
   hat_kodu, guzergah_kodu, hat_adi, yon, yakin_durak_kodu)
SELECT
  'ZZ' || lpad(v::text, 4, '0'),
  timestamptz '2026-11-01 05:00:00+03' + (t * interval '25 minutes'),
  40.95 + (v % 50) * 0.008 + (t % 7) * 0.001,
  28.80 + (v % 60) * 0.010 + (t % 5) * 0.001,
  (ARRAY['34G','34BZ','34AS','34Z','500T','12','14M'])[1 + v % 7],
  (ARRAY['34G','34BZ','34AS','34Z','500T','12','14M'])[1 + v % 7] || '_G_D' || (v % 20),
  'SENTETIK HAT',
  CASE WHEN v % 2 = 0 THEN 'ZINCIRLIKUYU' ELSE 'AVCILAR' END,
  (900000 + (v * 7 + t) % 400)::text
FROM generate_series(1, 400) AS v,
     generate_series(0, 2499) AS t;

ANALYZE arac_konum;