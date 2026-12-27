-- Tüm veritabanını sırayla kurar.
-- Kullanım:  createdb icomfort
--            (parolalar için önce ICOMFORT_PAROLA_* ortam değişkenleri, bkz. 19_rol_parolalari.sql)
--            psql -d icomfort -f kurulum.sql
\set ON_ERROR_STOP on
\echo '>> 01 Şema ve tablolar'
\i 01_sema.sql
\echo '>> 02 Performans (partition + indeks)'
\i 02_performans.sql
\echo '>> 03 Fonksiyonlar'
\i 03_fonksiyonlar.sql
\echo '>> 04 View ve materialized view'
\i 04_viewler.sql
\echo '>> 05 Stored procedure'
\i 05_prosedurler.sql
\echo '>> 06 Tetikleyiciler'
\i 06_tetikleyiciler.sql
\echo '>> 07 Güvenlik (rol, yetki, RLS, maskeleme)'
\i 07_guvenlik.sql
\echo '>> 08 Örnek veri'
\i 08_ornek_veri.sql
\echo '>> Üye 3 fonksiyon ve view''leri'
\i functions.sql
\i views.sql
\echo '>> 15 Yetkilendirme tamamlama (varsayılan yetkiler, yetki matrisi)'
\i 15_roles.sql
\echo '>> 10 Canlı konum katmanı'
\i 10_canli_konum.sql
\echo '>> 11 Konum prosedürleri'
\i 11_konum_prosedurler.sql
\echo '>> 12 Konum yetkileri'
\i 12_konum_yetki.sql
\echo '>> 17 Gateway analiz ve yönetim okuma yetkisi'
\i 17_gateway_okuma.sql
\echo '>> 19 Rol parolaları (ortam değişkenlerinden)'
\i 19_rol_parolalari.sql
\echo '>> 21 Yolcu katkıları: değerlendirme, hat yorumu, XP ve rozetler'
\i 21_topluluk.sql
\echo '>> 22 Haftalık sıralama ve bildirim-tahmin özeti'
\i 22_siralama_karsilastirma.sql
\echo '>> 23 Durak yorumları'
\i 23_durak_yorum.sql

-- 13 (performans ölçümü), 14 (indeksler) ve 18 (sentetik dolgu) bilinçli
-- olarak burada DEĞİLDİR. İndeksler kurulumla birlikte oluşturulsaydı
-- "önce" ölçümü hiç alınamazdı. Ölçüm sırası docs/performans.md'dedir.

\echo ''
\echo '>> Kurulum tamamlandı.'
\echo '>> Testler:    psql -d icomfort -f 09_testler.sql'
\echo '>>             psql -d icomfort -f 16_roles_test.sql'
\echo '>>             psql -d icomfort -f 21_topluluk_test.sql'