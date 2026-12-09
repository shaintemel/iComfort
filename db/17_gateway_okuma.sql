-- 17_gateway_okuma.sql : gateway'in analiz ve yönetim uçları için gereken okuma yetkisi
-- Çalıştırma: 07_guvenlik.sql ve 04_viewler.sql'den sonra.
SET search_path = durak, public;

-- Toplu (kişisel veri içermeyen) analiz görünümleri
GRANT SELECT ON v_hava_doluluk_etkisi, v_hat_gunluk_performans TO rol_uygulama;

-- Maskeli kullanıcı listesi: view içindeki pg_has_role(current_user,'rol_admin')
-- kontrolü gateway_app için hep false olur, yani e-posta/telefon/ad maskeli döner.
-- sifre_hash view'da hiç yoktur.
GRANT SELECT ON v_kullanici_maskeli TO rol_uygulama;

-- View içinde çağrılan fonksiyonları view'ı OKUYAN rol çalıştırır (tablo
-- yetkisinden farklı olarak view sahibinin yetkisi burada geçmez). Üçü de
-- yalnızca metin işler, tabloya erişmez.
GRANT EXECUTE ON FUNCTION fn_maske_ad(text), fn_maske_eposta(text), fn_maske_telefon(text)
   TO rol_uygulama;
