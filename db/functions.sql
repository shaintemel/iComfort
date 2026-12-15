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
SECURITY DEFINER   -- sahibinin yetkisiyle calisir: ml_servis alttaki tablolari okuyamaz, sadece bunu calistirir
SET search_path = durak, public
AS $$
    SELECT a.sefer_id, a.hat_kodu, a.varis_zamani, a.bekleme_dk, a.tahmini_oran
    FROM fn_alternatif_seferler(p_durak_id, p_hat_id, p_zaman, p_pencere_dk) a
    WHERE a.ayni_hat
      AND a.tahmini_oran <= p_esik
    ORDER BY a.bekleme_dk + 0.3 * a.tahmini_oran, a.varis_zamani
    LIMIT 1;
$$;
-- Yetkilendirme: gRPC sunucusu (ml_servis) yalnizca bu fonksiyonlari calistirabilir.
-- (07_guvenlik.sql fonksiyonlari PUBLIC'ten geri aldigi icin acikca vermek gerekir.)
GRANT EXECUTE ON FUNCTION
    fn_doluluk_orani(bigint),
    fn_sonraki_bos_sefer(integer, integer, numeric, timestamptz, integer),
    fn_alternatif_seferler(integer, integer, timestamptz, integer),
    fn_tahmini_doluluk(bigint, integer)
TO rol_ml_servis;
