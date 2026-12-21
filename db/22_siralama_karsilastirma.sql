-- =====================================================================
--  22_siralama_karsilastirma.sql : Haftalık katkı sıralaması ve
--                                  bildirim-tahmin karşılaştırma özeti
--
--  21_topluluk.sql'e dokunmaz; yalnızca iki yeni view ekler. Var olan bir
--  veritabanına tek başına uygulanabilir:
--      psql -U postgres -d icomfort -f 22_siralama_karsilastirma.sql
--
--  v_haftalik_siralama
--    Son 7 günde kazanılan XP'ye göre ilk sıralar. Kişi bilgisi yoktur:
--    ad fn_maske_ad ile maskelenir, kullanici_id dönmez. "benim" yalnızca
--    oturumdaki kullanıcının satırını işaretler.
--
--  v_bildirim_tahmin_ozet
--    Yolcu bildirimi ile tahminin uyumu, hat bazında toplu sayılarla
--    (kayıt tek tek görünmez). Küçük örneklem yanıltmasın diye sayı da döner.
-- =====================================================================
SET search_path = durak, public;

CREATE OR REPLACE VIEW v_haftalik_siralama AS
SELECT row_number() OVER (ORDER BY t.xp DESC, t.son DESC)::integer AS sira,
       fn_maske_ad(k.ad_soyad)                                       AS ad,
       t.xp::integer                                                 AS haftalik_xp,
       (t.kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer) AS benim
FROM (SELECT kullanici_id, sum(xp) AS xp, max(olusturma) AS son
        FROM xp_hareket
       WHERE olusturma > now() - interval '7 days'
       GROUP BY kullanici_id) t
JOIN kullanici k ON k.kullanici_id = t.kullanici_id;

CREATE OR REPLACE VIEW v_bildirim_tahmin_ozet AS
SELECT hat_kodu,
       count(*)::integer                                       AS bildirim_sayisi,
       count(*) FILTER (WHERE uyumlu)::integer                 AS uyumlu_sayisi,
       round(100.0 * count(*) FILTER (WHERE uyumlu) / count(*), 1) AS uyum_yuzdesi
FROM v_bildirim_tahmin_karsilastirma
WHERE tahmin_seviyesi IS NOT NULL
GROUP BY hat_kodu;

REVOKE ALL ON v_haftalik_siralama, v_bildirim_tahmin_ozet FROM PUBLIC;
GRANT SELECT ON v_haftalik_siralama, v_bildirim_tahmin_ozet TO rol_uygulama, rol_admin;
GRANT SELECT ON v_bildirim_tahmin_ozet TO rol_analist, rol_ml_servis;
