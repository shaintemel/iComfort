-- =====================================================================
--  15_roles.sql : Yetkilendirme tamamlama (Üye 4 · roles.sql)
--
--  07_guvenlik.sql temel rolleri, kolon yetkilerini, RLS'i ve maskelemeyi
--  kurar. Bu betik onun ÜSTÜNE çalışır ve üç açığı kapatır:
--
--   1) Varsayılan yetki açığı: 07'deki
--        ALTER DEFAULT PRIVILEGES IN SCHEMA durak REVOKE EXECUTE ... FROM PUBLIC
--      satırı etkisizdir; şema düzeyindeki varsayılan yetkiler genel
--      varsayılanlara yalnızca EKLEME yapabilir, kaldıramaz. Sonuç olarak
--      07'den sonra yazılan her fonksiyon PUBLIC'e açık kalıyordu.
--      Burada genel (şemasız) varsayılan kaldırılır.
--
--   2) Sonradan eklenen nesneler: functions.sql ve views.sql (Üye 3)
--      07'den sonra çalıştığı için hiçbir role yetki verilmemişti;
--      analist ve gateway bu view'larda "erişim engellendi" alıyordu.
--
--   3) Görünür yetki matrisi: v_yetki_matrisi, hangi rolün hangi nesnede
--      hangi yetkiye sahip olduğunu katalogdan okur (arayüzdeki Yönetim
--      ekranı ve sunum için).
--
--  Görevlendirme belgesindeki rol adları ile veritabanındaki karşılıkları:
--      uygulama_rolu  → rol_uygulama   (giriş rolü: gateway_app)
--      analist_rolu   → rol_analist    (giriş rolü: analist_kullanici)
--      yonetici       → rol_admin      (giriş rolü: db_admin)
--  Ek olarak rol_operator ve rol_ml_servis vardır (07_guvenlik.sql).
--  Canlı konum tablolarının yetkileri 12_konum_yetki.sql'dedir (Üye 2).
--
--  Tekrar çalıştırılabilir. Sıra: 07_guvenlik.sql, functions.sql ve
--  views.sql'den SONRA.
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 1) Varsayılan yetkiler
-- ---------------------------------------------------------------------
-- Genel varsayılan: bu betiği çalıştıran rolün (şema sahibi) bundan sonra
-- oluşturacağı fonksiyonlar PUBLIC'e AÇIK OLMAZ.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Şimdiye kadar oluşmuş, PUBLIC'e açık kalmış fonksiyonları kapat
-- (functions.sql'deki fn_doluluk_orani, fn_sonraki_bos_sefer dahil)
REVOKE EXECUTE ON ALL FUNCTIONS  IN SCHEMA durak FROM PUBLIC;
REVOKE EXECUTE ON ALL PROCEDURES IN SCHEMA durak FROM PUBLIC;
REVOKE ALL     ON ALL TABLES     IN SCHEMA durak FROM PUBLIC;

-- Yönetici gelecekte eklenecek her nesneye de tam yetkili olsun;
-- yeni bir view yazan üye ayrıca yetki betiği güncellemeyi unutsa bile
-- yönetici erişimi kopmaz.
ALTER DEFAULT PRIVILEGES IN SCHEMA durak GRANT ALL     ON TABLES    TO rol_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA durak GRANT ALL     ON SEQUENCES TO rol_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA durak GRANT EXECUTE ON FUNCTIONS TO rol_admin;

-- Mevcut her nesnede yöneticiyi güncelle (07'den sonra eklenenler dahil)
GRANT ALL     ON ALL TABLES     IN SCHEMA durak TO rol_admin;
GRANT ALL     ON ALL SEQUENCES  IN SCHEMA durak TO rol_admin;
GRANT EXECUTE ON ALL FUNCTIONS  IN SCHEMA durak TO rol_admin;
GRANT EXECUTE ON ALL PROCEDURES IN SCHEMA durak TO rol_admin;

-- ---------------------------------------------------------------------
-- 2) Üye 3 view ve fonksiyonlarının yetkileri
--    View'lar sahibinin yetkisiyle çalışır (security_invoker değil), bu
--    yüzden alttaki tablolara ayrıca yetki gerekmez; kişisel veri içermezler.
-- ---------------------------------------------------------------------
-- Uygulama (gateway): yolcuya gösterilen bilgiler
GRANT SELECT ON v_hat_durak_sirasi, v_durak_gunluk_yogunluk, v_arac_son_konum TO rol_uygulama;

-- Operatör: işletme ekranları
GRANT SELECT ON v_hat_durak_sirasi, v_sefer_doluluk_ozeti, v_durak_gunluk_yogunluk,
                v_tahmin_gerceklesen, v_arac_son_konum TO rol_operator;

-- Analist: salt okunur rapor
GRANT SELECT ON v_hat_durak_sirasi, v_sefer_doluluk_ozeti, v_durak_gunluk_yogunluk,
                v_tahmin_gerceklesen TO rol_analist;

-- ML servisi (gRPC): modelin başarımını ölçmek için tahmin/gerçekleşen
GRANT SELECT ON v_sefer_doluluk_ozeti, v_tahmin_gerceklesen TO rol_ml_servis;

-- fn_doluluk_orani yolcu_sayim tablosunu çağıranın yetkisiyle okur
-- (SECURITY INVOKER); bu tabloyu okuyabilen roller çalıştırabilir.
GRANT EXECUTE ON FUNCTION fn_doluluk_orani(bigint) TO rol_operator, rol_ml_servis;

-- fn_sonraki_bos_sefer, fn_alternatif_seferler üzerinden çalışır; öneri
-- motoru (gRPC RecommendTrip) ve gateway kullanır.
GRANT EXECUTE ON FUNCTION fn_sonraki_bos_sefer(integer, integer, numeric, timestamptz, integer)
   TO rol_uygulama, rol_ml_servis;
GRANT EXECUTE ON FUNCTION fn_alternatif_seferler(integer, integer, timestamptz, integer),
                          fn_tahmini_doluluk(bigint, integer)
   TO rol_ml_servis;

-- ---------------------------------------------------------------------
-- 3) Yetki matrisi (katalogdan okunan canlı GRANT listesi)
--    Tablo/view yetkileri, kolon seviyesindeki yetkiler ve fonksiyon
--    yetkileri tek listede. Sahibin yetkisiyle çalışır; okuyan rol yalnızca
--    matrisi görür, nesnelere erişim kazanmaz.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW v_yetki_matrisi AS
WITH roller AS (
    SELECT oid, rolname FROM pg_roles
    WHERE rolname IN ('rol_admin','rol_operator','rol_uygulama','rol_ml_servis','rol_analist')
),
nesne AS (
    SELECT CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized view' ELSE 'tablo' END AS tur,
           c.relname::text AS ad, NULL::text AS kolon, a.grantee, a.privilege_type
    FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.relnamespace = 'durak'::regnamespace AND c.relkind IN ('r','p','v','m')
  UNION ALL
    SELECT 'kolon', c.relname::text, att.attname::text, a.grantee, a.privilege_type
    FROM pg_attribute att
    JOIN pg_class c ON c.oid = att.attrelid
    CROSS JOIN LATERAL aclexplode(att.attacl) a
    WHERE c.relnamespace = 'durak'::regnamespace AND att.attacl IS NOT NULL
  UNION ALL
    SELECT CASE p.prokind WHEN 'p' THEN 'prosedür' ELSE 'fonksiyon' END,
           p.proname::text, NULL, a.grantee, a.privilege_type
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(p.proacl) a
    WHERE p.pronamespace = 'durak'::regnamespace
)
SELECT r.rolname::text                                   AS rol,
       n.tur,
       n.ad || coalesce('.' || n.kolon, '')               AS nesne,
       string_agg(DISTINCT n.privilege_type, ', ' ORDER BY n.privilege_type) AS yetkiler
FROM nesne n
JOIN roller r ON r.oid = n.grantee
GROUP BY r.rolname, n.tur, n.ad, n.kolon;

COMMENT ON VIEW v_yetki_matrisi IS 'Rol bazlı GRANT listesi (katalogdan). 15_roles.sql';
-- v_yetki_matrisi'nin kendisi de ALTER DEFAULT PRIVILEGES sayesinde rol_admin'e açıldı
GRANT SELECT ON v_yetki_matrisi TO rol_operator, rol_analist;

-- ---------------------------------------------------------------------
-- 4) Rol açıklamaları (\du+ ve pgAdmin'de görünür)
-- ---------------------------------------------------------------------
COMMENT ON ROLE rol_uygulama  IS 'uygulama_rolu: Node.js gateway. Okuma, kendi favorileri (RLS), giriş fonksiyonları. E-posta/telefon/şifre okuyamaz.';
COMMENT ON ROLE rol_analist   IS 'analist_rolu: salt okunur raporlama. Kişisel veri yalnızca v_kullanici_maskeli üzerinden, maskeli.';
COMMENT ON ROLE rol_admin     IS 'yonetici: tüm nesneler, maskesiz görünüm.';
COMMENT ON ROLE rol_operator  IS 'Operatör: hat/durak/araç/sefer yönetimi, sayım girişi. Ham kullanıcı tablosuna erişemez.';
COMMENT ON ROLE rol_ml_servis IS 'gRPC tahmin servisi: eğitim verisini okur, tahmin ve hava verisi yazar. Kullanıcı verisine erişemez.';
