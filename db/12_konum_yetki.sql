-- =====================================================================
--  12_konum_yetki.sql : Canlı konum katmanının yetkileri
--
--  07_guvenlik.sql'deki "GRANT ... ON ALL TABLES" yalnızca o an var olan
--  nesneleri kapsar. Sonradan eklenen arac_konum, arac_dis_eslesme ve
--  toplama_log için yetkiler burada açıkça verilir.
-- =====================================================================
SET search_path = durak, public;

-- Yönetici: tam yetki
GRANT ALL ON arac_konum, arac_dis_eslesme, toplama_log TO rol_admin;

-- Uygulama (Node gateway): yalnızca okuma
GRANT SELECT ON arac_konum TO rol_uygulama;

-- ML servisi: eğitim verisi olarak okur
GRANT SELECT ON arac_konum TO rol_ml_servis;

-- Analist: okuma + toplama kayıtları
GRANT SELECT ON arac_konum, toplama_log TO rol_analist;
GRANT SELECT ON toplama_log TO rol_operator;

-- Operatör: arşivlemeyi çalıştırabilir
GRANT USAGE   ON SCHEMA arsiv TO rol_admin, rol_analist;
GRANT EXECUTE ON PROCEDURE sp_konum_arsivle(integer) TO rol_operator;