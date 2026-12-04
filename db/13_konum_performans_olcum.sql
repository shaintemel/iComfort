-- =====================================================================
--  13_konum_performans_olcum.sql : arac_konum sorgu performansı ölçümü
--
--  Kullanım:
--    1) Bu betiği indeksler OLMADAN çalıştır  -> "önce" ölçümü
--    2) 14_konum_indeksler.sql çalıştır
--    3) Bu betiği tekrar çalıştır             -> "sonra" ölçümü
-- =====================================================================

\echo ''
\echo '===== VERI HACMI ====='
SELECT count(*)          AS satir,
       min(olcum_zamani) AS en_eski,
       max(olcum_zamani) AS en_yeni
  FROM durak.arac_konum;

SELECT pg_size_pretty(sum(pg_total_relation_size(inhrelid))) AS toplam_boyut
  FROM pg_inherits
 WHERE inhparent = 'durak.arac_konum'::regclass;

\echo ''
\echo '===== Q1: Bir hattin son 10 dakikadaki araclari ====='
EXPLAIN (ANALYZE, BUFFERS)
SELECT DISTINCT ON (kapino) kapino, enlem, boylam, olcum_zamani
  FROM durak.arac_konum
 WHERE hat_kodu = '34G'
   AND olcum_zamani > now() - interval '10 minutes'
 ORDER BY kapino, olcum_zamani DESC;

\echo ''
\echo '===== Q2: Belirli bir duragin yakinindaki olcumler ====='
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*)
  FROM durak.arac_konum
 WHERE yakin_durak_kodu = '900192';

\echo ''
\echo '===== Q3: Gunluk sayim (bolum budama / partition pruning) ====='
EXPLAIN (ANALYZE, BUFFERS)
SELECT count(*)
  FROM durak.arac_konum
 WHERE olcum_zamani >= date_trunc('day', now())
   AND olcum_zamani <  date_trunc('day', now()) + interval '1 day';

\echo ''
\echo '===== Q4: Hat bazli gunluk ozet ====='
EXPLAIN (ANALYZE, BUFFERS)
SELECT hat_kodu,
       count(*)              AS olcum,
       count(DISTINCT kapino) AS arac
  FROM durak.arac_konum
 WHERE olcum_zamani > now() - interval '24 hours'
 GROUP BY hat_kodu
 ORDER BY olcum DESC;