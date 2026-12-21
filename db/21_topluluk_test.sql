-- =====================================================================
--  21_topluluk_test.sql : 21_topluluk.sql'in test betiği
--  psql -d icomfort -f 21_topluluk_test.sql
--  Her satır [OK] yazmalı; [BAŞARISIZ] bir hata olduğunu gösterir.
--  Tüm değişiklikler en sonda geri alınır (ROLLBACK); veritabanı kirlenmez.
-- =====================================================================
SET search_path = durak, public;
SET client_min_messages = notice;
\pset footer off
BEGIN;

-- Test kullanıcıları ve test için gereken seferler (yönetici olarak hazırlanır)
CREATE TEMP TABLE t_ortam AS
SELECT
  (SELECT fn_kullanici_kaydet('Test Yolcu Bir', 'test.bir@example.com', 'TestSifre123')) AS k1,
  (SELECT fn_kullanici_kaydet('Test Yolcu Iki', 'test.iki@example.com', 'TestSifre123')) AS k2;

CREATE TEMP TABLE t_sefer AS
SELECT s.sefer_id, hd.durak_id, s.hat_id,
       s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS varis
FROM sefer s
JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
WHERE s.durum <> 'iptal';

CREATE TEMP TABLE t_secim AS
SELECT
  (SELECT row(sefer_id, durak_id)::text FROM t_sefer WHERE varis BETWEEN now() - interval '3 hours' AND now() ORDER BY varis DESC LIMIT 1) AS gecmis,
  (SELECT row(sefer_id, durak_id)::text FROM t_sefer WHERE varis > now() + interval '1 hour' ORDER BY varis LIMIT 1) AS gelecek,
  (SELECT sefer_id FROM t_sefer WHERE varis BETWEEN now() - interval '3 hours' AND now() ORDER BY varis DESC LIMIT 1) AS gecmis_sefer,
  (SELECT durak_id FROM t_sefer WHERE varis BETWEEN now() - interval '3 hours' AND now() ORDER BY varis DESC LIMIT 1) AS gecmis_durak,
  (SELECT sefer_id FROM t_sefer WHERE varis > now() + interval '1 hour' ORDER BY varis LIMIT 1) AS gelecek_sefer,
  (SELECT durak_id FROM t_sefer WHERE varis > now() + interval '1 hour' ORDER BY varis LIMIT 1) AS gelecek_durak;
GRANT SELECT ON t_ortam, t_secim TO rol_uygulama;

\echo '=================================================================='
\echo ' 1) Uygulama rolü: geçerli değerlendirme, XP ve rozet'
\echo '=================================================================='
SET LOCAL ROLE gateway_app;
SELECT set_config('app.kullanici_id', (SELECT k1::text FROM t_ortam), true);
DO $$
DECLARE v_xp integer; v_rozet boolean; v_seviye integer;
BEGIN
    INSERT INTO durak.yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan, yorum)
    SELECT k1, gecmis_sefer, gecmis_durak, 3, 2, 4, '  Ayakta ama idare eder  ' FROM t_ortam, t_secim;
    RAISE NOTICE '  [OK] geçmiş sefer değerlendirildi';

    SELECT toplam_xp, seviye INTO v_xp, v_seviye FROM durak.v_benim_profilim;
    IF v_xp = 15 THEN RAISE NOTICE '  [OK] XP = 15 (10 yolculuk + 5 günün ilk katkısı)';
    ELSE RAISE NOTICE '  [BAŞARISIZ] XP beklenen 15, gelen %', v_xp; END IF;
    IF v_seviye = 1 THEN RAISE NOTICE '  [OK] seviye 1'; ELSE RAISE NOTICE '  [BAŞARISIZ] seviye %', v_seviye; END IF;

    SELECT kazanildi INTO v_rozet FROM durak.v_benim_rozetlerim WHERE rozet_kodu = 'ilk_yolculuk';
    IF v_rozet THEN RAISE NOTICE '  [OK] "İlk yolculuk" rozeti kazanıldı';
    ELSE RAISE NOTICE '  [BAŞARISIZ] rozet verilmedi'; END IF;

    IF (SELECT yorum FROM durak.yolculuk_degerlendirme) = 'Ayakta ama idare eder' THEN
        RAISE NOTICE '  [OK] yorumun baş ve sonundaki boşluk temizlendi';
    ELSE RAISE NOTICE '  [BAŞARISIZ] yorum temizlenmedi'; END IF;
END $$;

\echo '-- Aynı sefer ikinci kez değerlendirilemez:'
DO $$ BEGIN
    INSERT INTO durak.yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan)
    SELECT k1, gecmis_sefer, gecmis_durak, 1, 1, 5 FROM t_ortam, t_secim;
    RAISE NOTICE '  [BAŞARISIZ] mükerrer kayıt kabul edildi';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE '  [OK] mükerrer kayıt reddedildi';
END $$;

\echo '-- Henüz gelmemiş sefer değerlendirilemez:'
DO $$ BEGIN
    INSERT INTO durak.yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan)
    SELECT k1, gelecek_sefer, gelecek_durak, 1, 1, 5 FROM t_ortam, t_secim;
    RAISE NOTICE '  [BAŞARISIZ] gelecekteki sefer kabul edildi';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '  [OK] reddedildi: %', SQLERRM;
END $$;

\echo '-- Güzergâhta olmayan durak reddedilir:'
DO $$ BEGIN
    INSERT INTO durak.yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan)
    SELECT k1, gecmis_sefer,
           (SELECT d.durak_id FROM durak.durak d
             WHERE NOT EXISTS (SELECT 1 FROM durak.hat_durak hd JOIN durak.sefer s ON s.hat_id = hd.hat_id AND s.yon = hd.yon
                               WHERE s.sefer_id = gecmis_sefer AND hd.durak_id = d.durak_id) LIMIT 1),
           1, 1, 5 FROM t_ortam, t_secim;
    RAISE NOTICE '  [BAŞARISIZ] güzergâh dışı durak kabul edildi';
EXCEPTION WHEN invalid_parameter_value THEN RAISE NOTICE '  [OK] reddedildi: %', SQLERRM;
END $$;

\echo '-- Başkası adına kayıt açılamaz (RLS):'
DO $$ BEGIN
    INSERT INTO durak.yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan)
    SELECT k2, gecmis_sefer, gecmis_durak, 1, 1, 5 FROM t_ortam, t_secim;
    RAISE NOTICE '  [BAŞARISIZ] başkası adına kayıt açıldı';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] RLS engelledi';
END $$;

\echo '-- Kendine XP ya da rozet yazamaz:'
DO $$ BEGIN
    INSERT INTO durak.xp_hareket (kullanici_id, kaynak, xp) SELECT k1, 'yolculuk', 100 FROM t_ortam;
    RAISE NOTICE '  [BAŞARISIZ] uygulama XP yazabildi';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] xp_hareket yazma engellendi';
END $$;
DO $$ BEGIN
    INSERT INTO durak.kullanici_rozet (kullanici_id, rozet_kodu) SELECT k1, 'deneyimli' FROM t_ortam;
    RAISE NOTICE '  [BAŞARISIZ] uygulama rozet yazabildi';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] kullanici_rozet yazma engellendi';
END $$;

\echo '=================================================================='
\echo ' 2) Hat yorumu: XP yalnızca ilk kez, güncelleme serbest, ad maskeli'
\echo '=================================================================='
DO $$
DECLARE v_xp integer; v_yazar text; v_benim boolean;
BEGIN
    INSERT INTO durak.hat_yorum (kullanici_id, hat_id, puan, metin)
    SELECT k1, (SELECT hat_id FROM durak.hat ORDER BY hat_id LIMIT 1), 4, 'Genelde rahat' FROM t_ortam;
    SELECT toplam_xp INTO v_xp FROM durak.v_benim_profilim;
    IF v_xp = 20 THEN RAISE NOTICE '  [OK] hat yorumu +5 XP (toplam 20; günlük bonus ikinci kez verilmedi)';
    ELSE RAISE NOTICE '  [BAŞARISIZ] XP beklenen 20, gelen %', v_xp; END IF;

    UPDATE durak.hat_yorum SET puan = 2, metin = 'Fikrim değişti' WHERE kullanici_id = (SELECT k1 FROM t_ortam);
    SELECT toplam_xp INTO v_xp FROM durak.v_benim_profilim;
    IF v_xp = 20 THEN RAISE NOTICE '  [OK] güncelleme XP vermedi';
    ELSE RAISE NOTICE '  [BAŞARISIZ] güncelleme XP verdi (%)', v_xp; END IF;

    SELECT yazar, benim INTO v_yazar, v_benim FROM durak.v_hat_yorumlari WHERE metin = 'Fikrim değişti';
    IF v_yazar = 'T*** Y**** B**' THEN RAISE NOTICE '  [OK] yazar maskeli: %', v_yazar;
    ELSE RAISE NOTICE '  [BAŞARISIZ] yazar maskesiz ya da farklı: %', v_yazar; END IF;
    IF v_benim THEN RAISE NOTICE '  [OK] kendi yorumu "benim" olarak işaretli'; ELSE RAISE NOTICE '  [BAŞARISIZ] benim işareti yok'; END IF;
END $$;

\echo '-- Durak bildirimi yalnızca toplu sayı döner:'
DO $$
DECLARE r record;
BEGIN
    SELECT * INTO r FROM durak.fn_durak_yolcu_bildirimi((SELECT gecmis_durak FROM t_secim), 240) LIMIT 1;
    IF r.bildirim_sayisi >= 1 THEN
        RAISE NOTICE '  [OK] % hattı: % bildirim, baskın "%", trafik "%"', r.hat_kodu, r.bildirim_sayisi, r.baskin_doluluk, r.baskin_trafik;
    ELSE RAISE NOTICE '  [BAŞARISIZ] bildirim bulunamadı'; END IF;
END $$;

\echo '-- İkinci kullanıcı birincinin kayıtlarını, XP''sini ve rozetini göremez:'
SELECT set_config('app.kullanici_id', (SELECT k2::text FROM t_ortam), true);
DO $$
DECLARE n1 integer; n2 integer; n3 integer; v_xp integer;
BEGIN
    SELECT count(*) INTO n1 FROM durak.yolculuk_degerlendirme;
    SELECT count(*) INTO n2 FROM durak.xp_hareket;
    SELECT count(*) INTO n3 FROM durak.kullanici_rozet;
    SELECT toplam_xp INTO v_xp FROM durak.v_benim_profilim;
    IF n1 = 0 AND n2 = 0 AND n3 = 0 AND v_xp = 0 THEN RAISE NOTICE '  [OK] hiçbiri görünmüyor, kendi XP''si 0';
    ELSE RAISE NOTICE '  [BAŞARISIZ] görünen: değerlendirme %, xp %, rozet %, profil xp %', n1, n2, n3, v_xp; END IF;

    IF (SELECT count(*) FROM durak.v_hat_yorumlari WHERE metin = 'Fikrim değişti' AND NOT benim) = 1 THEN
        RAISE NOTICE '  [OK] başkasının yorumu herkese açık listede maskeli görünüyor';
    ELSE RAISE NOTICE '  [BAŞARISIZ] açık yorum listesi beklenmedik'; END IF;

    UPDATE durak.hat_yorum SET metin = 'değiştirdim' WHERE metin = 'Fikrim değişti';
    IF NOT FOUND THEN RAISE NOTICE '  [OK] başkasının yorumunu değiştiremedi';
    ELSE RAISE NOTICE '  [BAŞARISIZ] başkasının yorumu değişti'; END IF;
END $$;
RESET ROLE;

\echo '=================================================================='
\echo ' 3) Analist: bildirim–tahmin karşılaştırması (kişi bilgisi yok)'
\echo '=================================================================='
SET LOCAL ROLE analist_kullanici;
DO $$
DECLARE n integer;
BEGIN
    SELECT count(*) INTO n FROM durak.v_bildirim_tahmin_karsilastirma;
    RAISE NOTICE '  [OK] karşılaştırma okunabiliyor (% satır)', n;
    BEGIN
        PERFORM 1 FROM durak.yolculuk_degerlendirme LIMIT 1;
        RAISE NOTICE '  [BAŞARISIZ] analist ham tabloyu okudu';
    EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] analist ham değerlendirme tablosunu okuyamaz';
    END;
END $$;
RESET ROLE;

ROLLBACK;
\echo ''
\echo 'Test değişiklikleri geri alındı.'
