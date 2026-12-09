-- =====================================================================
--  16_roles_test.sql : 15_roles.sql'in etkisini gösteren test betiği
--  psql -d icomfort -f 16_roles_test.sql
--  Her satır [OK] yazmalı; [BAŞARISIZ] bir açık olduğunu gösterir.
-- =====================================================================
SET search_path = durak, public;
\pset footer off

\echo '=================================================================='
\echo ' 1) PUBLIC: yetkisi olmayan bir rol hiçbir fonksiyonu çalıştıramaz'
\echo '=================================================================='
DROP ROLE IF EXISTS yabanci_test;
CREATE ROLE yabanci_test NOLOGIN;
GRANT USAGE ON SCHEMA durak TO yabanci_test;
SET ROLE yabanci_test;
DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'SELECT durak.fn_doluluk_orani(1)',
        'SELECT * FROM durak.fn_sonraki_bos_sefer(1, 1)',
        'SELECT durak.fn_doluluk_seviyesi(50)'] LOOP
        BEGIN
            EXECUTE f;
            RAISE NOTICE '  [BAŞARISIZ] PUBLIC çalıştırabildi: %', f;
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE '  [OK] engellendi: %', f;
        END;
    END LOOP;
END $$;
RESET ROLE;

\echo '-- Yeni yazılacak bir fonksiyon da PUBLIC''e kapalı doğar:'
CREATE FUNCTION durak.fn_test_yeni() RETURNS int LANGUAGE sql AS 'SELECT 1';
SET ROLE yabanci_test;
DO $$ BEGIN
    PERFORM durak.fn_test_yeni();
    RAISE NOTICE '  [BAŞARISIZ] yeni fonksiyon PUBLIC''e açık';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] yeni fonksiyon PUBLIC''e kapalı';
END $$;
RESET ROLE;
SET ROLE db_admin;
DO $$ BEGIN
    PERFORM durak.fn_test_yeni();
    RAISE NOTICE '  [OK] yönetici yeni fonksiyonu varsayılan yetkiyle çalıştırabilir';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [BAŞARISIZ] yönetici yeni fonksiyona erişemedi';
END $$;
RESET ROLE;
DROP FUNCTION durak.fn_test_yeni();
REVOKE USAGE ON SCHEMA durak FROM yabanci_test;
DROP ROLE yabanci_test;

\echo '=================================================================='
\echo ' 2) Üye 3 view''leri: doğru rol okur, yanlış rol okuyamaz'
\echo '=================================================================='
SET ROLE analist_kullanici;
SELECT 'analist' AS rol, count(*) AS v_sefer_doluluk_ozeti FROM v_sefer_doluluk_ozeti;
DO $$ BEGIN
    PERFORM * FROM durak.v_arac_son_konum LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ] analist araç konumunu okudu';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] analist v_arac_son_konum okuyamaz (görevi değil)';
END $$;
RESET ROLE;

SET ROLE gateway_app;
SELECT 'gateway' AS rol, count(*) AS v_hat_durak_sirasi FROM v_hat_durak_sirasi;
DO $$ BEGIN
    PERFORM * FROM durak.v_tahmin_gerceklesen LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ] gateway model başarım verisini okudu';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] gateway v_tahmin_gerceklesen okuyamaz';
END $$;
RESET ROLE;

SET ROLE ml_servis;
SELECT 'ml_servis' AS rol, fn_doluluk_orani((SELECT min(sefer_id) FROM durak.sefer WHERE durum = 'tamamlandi')) AS ilk_tamamlanan_sefer_doluluk;
RESET ROLE;

\echo '=================================================================='
\echo ' 3) REVOKE: verilen yetki geri alınınca erişim anında kesilir'
\echo '=================================================================='
REVOKE SELECT ON v_hat_durak_sirasi FROM rol_uygulama;
SET ROLE gateway_app;
DO $$ BEGIN
    PERFORM * FROM durak.v_hat_durak_sirasi LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ] REVOKE sonrası hâlâ okunuyor';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] REVOKE sonrası gateway okuyamıyor';
END $$;
RESET ROLE;
GRANT SELECT ON v_hat_durak_sirasi TO rol_uygulama;   -- eski hâline getir
\echo '-- (yetki geri verildi)'

\echo '=================================================================='
\echo ' 4) Maskeleme ve pgcrypto'
\echo '=================================================================='
SET ROLE analist_kullanici;
SELECT kullanici_id, ad_soyad, eposta, telefon FROM v_kullanici_maskeli ORDER BY 1 LIMIT 3;
RESET ROLE;
SET ROLE db_admin;
SELECT kullanici_id, ad_soyad, eposta, telefon FROM v_kullanici_maskeli ORDER BY 1 LIMIT 3;
RESET ROLE;
\echo '-- Şifreler bcrypt (pgcrypto) ile saklanır; düz metin yok:'
SELECT kullanici_id,
       left(sifre_hash, 7) || '…'          AS hash_basi,
       sifre_hash LIKE '$2a$10$%'          AS bcrypt_maliyet_10,
       sifre_hash = crypt('Yolcu1234!', sifre_hash) AS dogru_sifre_eslesir
FROM kullanici WHERE eposta = 'ayse.demir@example.com';

\echo '=================================================================='
\echo ' 5) Yetki matrisi (özet: rol başına nesne sayısı)'
\echo '=================================================================='
SELECT rol, tur, count(*) AS nesne_sayisi
FROM v_yetki_matrisi GROUP BY rol, tur ORDER BY rol, tur;

\echo '-- Kolon seviyesindeki yetkiler:'
SELECT rol, nesne, yetkiler FROM v_yetki_matrisi WHERE tur = 'kolon' ORDER BY rol, nesne;
