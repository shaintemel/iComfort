-- =====================================================================
--  07_guvenlik.sql : Yetkilendirme, satır seviyesi güvenlik ve maskeleme
--
--  Grup rolleri (NOLOGIN)          Giriş rolleri (LOGIN)
--  ------------------------        -----------------------------------
--  rol_admin                       db_admin
--  rol_operator                    operator_kullanici
--  rol_uygulama  (Node gateway)    gateway_app
--  rol_ml_servis (gRPC tahmin)     ml_servis
--  rol_analist   (raporlama)       analist_kullanici
--
--  İlke: EN AZ YETKİ. Kimse tablolara varsayılan erişime sahip değildir;
--  her rol yalnızca işi için gereken nesneye, gerekiyorsa yalnızca belirli
--  kolonlara erişir. Hassas kişisel veriler view üzerinden maskelenir,
--  kullanıcıya ait satırlar RLS ile izole edilir.
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 1) Roller (küme genelinde tanımlıdır; tekrar çalıştırılabilir)
-- ---------------------------------------------------------------------
DO $$
DECLARE r text;
BEGIN
    FOREACH r IN ARRAY ARRAY['rol_admin','rol_operator','rol_uygulama','rol_ml_servis','rol_analist'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', r);
        END IF;
    END LOOP;
END $$;

-- Giriş rolleri parolasız oluşturulur (parolasız rol giriş yapamaz).
-- Parolalar koda yazılmaz; kurulumun sonunda 19_rol_parolalari.sql
-- ortam değişkenlerinden atar.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_admin') THEN
        CREATE ROLE db_admin LOGIN IN ROLE rol_admin;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'operator_kullanici') THEN
        CREATE ROLE operator_kullanici LOGIN IN ROLE rol_operator;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gateway_app') THEN
        CREATE ROLE gateway_app LOGIN IN ROLE rol_uygulama
               CONNECTION LIMIT 50;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_servis') THEN
        CREATE ROLE ml_servis LOGIN IN ROLE rol_ml_servis
               CONNECTION LIMIT 5;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analist_kullanici') THEN
        CREATE ROLE analist_kullanici LOGIN IN ROLE rol_analist;
    END IF;
END $$;

-- Oturum ayarları: arama yolu ve kaçak sorgulara karşı zaman aşımı
ALTER ROLE gateway_app       SET search_path = durak, public;
ALTER ROLE gateway_app       SET statement_timeout = '5s';
ALTER ROLE ml_servis         SET search_path = durak, public;
ALTER ROLE analist_kullanici SET search_path = durak, public;
ALTER ROLE analist_kullanici SET statement_timeout = '60s';
ALTER ROLE analist_kullanici SET default_transaction_read_only = on;
ALTER ROLE operator_kullanici SET search_path = durak, public;
ALTER ROLE db_admin          SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 2) Varsayılan yetkileri kapat
-- ---------------------------------------------------------------------
REVOKE ALL     ON SCHEMA public FROM PUBLIC;
GRANT  USAGE   ON SCHEMA public TO rol_admin, rol_operator, rol_uygulama, rol_ml_servis, rol_analist; -- eklenti fonksiyonları
REVOKE ALL     ON SCHEMA durak FROM PUBLIC;
REVOKE ALL     ON ALL TABLES     IN SCHEMA durak FROM PUBLIC;
REVOKE ALL     ON ALL SEQUENCES  IN SCHEMA durak FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS  IN SCHEMA durak FROM PUBLIC;   -- fonksiyonlar varsayılan PUBLIC'tir!
REVOKE EXECUTE ON ALL PROCEDURES IN SCHEMA durak FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA durak REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

GRANT USAGE ON SCHEMA durak TO rol_admin, rol_operator, rol_uygulama, rol_ml_servis, rol_analist;

-- ---------------------------------------------------------------------
-- 3) ADMIN – tam yetki
-- ---------------------------------------------------------------------
GRANT ALL ON ALL TABLES    IN SCHEMA durak TO rol_admin;
GRANT ALL ON ALL SEQUENCES IN SCHEMA durak TO rol_admin;
GRANT EXECUTE ON ALL FUNCTIONS  IN SCHEMA durak TO rol_admin;
GRANT EXECUTE ON ALL PROCEDURES IN SCHEMA durak TO rol_admin;

-- ---------------------------------------------------------------------
-- 4) UYGULAMA (Node.js gateway) – yolcuya hizmet eden API
-- ---------------------------------------------------------------------
GRANT SELECT ON ilce, durak, hat, hat_durak, arac, sefer,
                hava_kosulu, hava_durumu, doluluk_tahmini,
                mv_durak_saatlik_doluluk TO rol_uygulama;
GRANT SELECT ON v_hat_guzergah, v_yaklasan_seferler, v_durak_yogunluk_ozeti,
                v_benim_favorilerim TO rol_uygulama;

-- Kolon seviyesinde yetki: e-posta, telefon ve sifre_hash OKUNAMAZ
GRANT SELECT (kullanici_id, ad_soyad, rol, kayit_tarihi) ON kullanici TO rol_uygulama;
GRANT UPDATE (ad_soyad, telefon)                          ON kullanici TO rol_uygulama;

GRANT SELECT, INSERT, DELETE ON favori        TO rol_uygulama;
GRANT SELECT, INSERT         ON sorgu_gecmisi TO rol_uygulama;

GRANT EXECUTE ON FUNCTION
      fn_alternatif_seferler(integer, integer, timestamptz, integer),
      fn_tahmini_doluluk(bigint, integer),
      fn_doluluk_seviyesi(numeric),
      fn_mesafe_km(numeric, numeric, numeric, numeric),
      fn_yakin_duraklar(numeric, numeric, numeric),
      fn_kullanici_kaydet(text, text, text, text),
      fn_kullanici_dogrula(text, text)
   TO rol_uygulama;

-- ---------------------------------------------------------------------
-- 5) OPERATÖR – hat/durak/araç/sefer yönetimi, sayım girişi
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON ilce, durak, hat, hat_durak, arac, sefer TO rol_operator;
GRANT DELETE ON hat_durak TO rol_operator;                -- güzergâh düzenleme
GRANT SELECT, INSERT ON yolcu_sayim TO rol_operator;
GRANT SELECT ON hava_kosulu, hava_durumu, doluluk_tahmini, mv_durak_saatlik_doluluk TO rol_operator;
GRANT SELECT ON v_hat_guzergah, v_yaklasan_seferler, v_durak_yogunluk_ozeti,
                v_arac_kullanim_ozeti, v_hat_gunluk_performans,
                v_kullanici_maskeli TO rol_operator;
GRANT EXECUTE ON PROCEDURE
      sp_sefer_planla(integer, char, integer, timestamptz, timestamptz, integer, integer),
      sp_yolcu_sayim_kaydet(bigint, integer, integer, integer, timestamptz),
      sp_istatistik_yenile(integer)
   TO rol_operator;
GRANT EXECUTE ON FUNCTION fn_tahmini_doluluk(bigint, integer), fn_doluluk_seviyesi(numeric),
                          fn_maske_ad(text), fn_maske_eposta(text), fn_maske_telefon(text)
   TO rol_operator;

-- ---------------------------------------------------------------------
-- 6) ML SERVİSİ – eğitim verisini okur, tahmin ve hava verisi yazar
-- ---------------------------------------------------------------------
GRANT SELECT ON ilce, durak, hat_durak, arac, sefer, yolcu_sayim,
                hava_kosulu, mv_durak_saatlik_doluluk TO rol_ml_servis;
GRANT SELECT, INSERT, UPDATE ON hava_durumu, doluluk_tahmini TO rol_ml_servis;
GRANT EXECUTE ON PROCEDURE sp_tahminleri_kaydet(jsonb, varchar, integer) TO rol_ml_servis;

-- ---------------------------------------------------------------------
-- 7) ANALİST – salt okunur rapor; kişisel veri yalnızca maskeli
-- ---------------------------------------------------------------------
GRANT SELECT ON v_hat_guzergah, v_durak_yogunluk_ozeti, v_hava_doluluk_etkisi,
                v_arac_kullanim_ozeti, v_hat_gunluk_performans,
                v_kullanici_maskeli, mv_durak_saatlik_doluluk TO rol_analist;
GRANT SELECT ON sorgu_gecmisi TO rol_analist;
GRANT EXECUTE ON FUNCTION fn_doluluk_seviyesi(numeric),
                          fn_maske_ad(text), fn_maske_eposta(text), fn_maske_telefon(text)
   TO rol_analist;

-- ---------------------------------------------------------------------
-- 8) SATIR SEVİYESİ GÜVENLİK (RLS)
--    Node gateway her istekte JWT'deki kullanıcıyı şu şekilde bildirir:
--       BEGIN; SET LOCAL app.kullanici_id = '42'; ... COMMIT;
-- ---------------------------------------------------------------------
ALTER TABLE favori        ENABLE ROW LEVEL SECURITY;
ALTER TABLE sorgu_gecmisi ENABLE ROW LEVEL SECURITY;
ALTER TABLE kullanici     ENABLE ROW LEVEL SECURITY;

-- Favori: kullanıcı yalnızca kendi kayıtlarını görür / ekler / siler
CREATE POLICY p_favori_sahip ON favori
    FOR ALL TO rol_uygulama
    USING      (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer)
    WITH CHECK (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);

CREATE POLICY p_favori_admin ON favori
    FOR ALL TO rol_admin USING (true) WITH CHECK (true);

-- Sorgu geçmişi: kendi geçmişi; anonim (NULL) sorgu eklenebilir
CREATE POLICY p_sorgu_okuma ON sorgu_gecmisi
    FOR SELECT TO rol_uygulama
    USING (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);

CREATE POLICY p_sorgu_ekleme ON sorgu_gecmisi
    FOR INSERT TO rol_uygulama
    WITH CHECK (kullanici_id IS NULL
                OR kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);

CREATE POLICY p_sorgu_analist ON sorgu_gecmisi
    FOR SELECT TO rol_analist, rol_admin USING (true);

-- Kullanıcı: uygulama yalnızca oturumdaki kullanıcının satırını görür/günceller
CREATE POLICY p_kullanici_kendi ON kullanici
    FOR ALL TO rol_uygulama
    USING      (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer)
    WITH CHECK (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);

CREATE POLICY p_kullanici_admin ON kullanici
    FOR ALL TO rol_admin USING (true) WITH CHECK (true);

-- Not: kullanici tablosunun sahibi (şemayı kuran rol) RLS'e tabi değildir.
-- Bu sayede SECURITY DEFINER fonksiyonlar (kayıt/giriş) ve maskeli view
-- tüm satırlara erişebilir; diğer roller erişemez.
