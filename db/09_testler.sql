-- =====================================================================
--  09_testler.sql : Her isteri çalışır halde gösteren test/demo betiği
--  psql -d icomfort -f 09_testler.sql
-- =====================================================================
SET search_path = durak, public;
\pset footer off

\echo '=================================================================='
\echo ' A) KISITLAR – hatalı veri reddediliyor mu? (hepsi HATA vermeli)'
\echo '=================================================================='
DO $$
DECLARE
    testler text[][] := ARRAY[
      ['CHECK  (koordinat)',      $q$INSERT INTO durak(durak_kodu,durak_adi,ilce_id,enlem,boylam) VALUES ('X1','Ankara',1,39.9,32.8)$q$],
      ['CHECK  (kapasite)',       $q$INSERT INTO arac(plaka,arac_tipi,oturma_kapasitesi,toplam_kapasite) VALUES ('34 ZZ 999','solo',50,40)$q$],
      ['CHECK  (plaka formatı)',  $q$INSERT INTO arac(plaka,arac_tipi,oturma_kapasitesi,toplam_kapasite) VALUES ('06ABC12','solo',30,90)$q$],
      ['UNIQUE (hat kodu)',       $q$INSERT INTO hat(hat_kodu,hat_adi) VALUES ('34','Kopya')$q$],
      ['FOREIGN KEY',             $q$INSERT INTO hat_durak VALUES (1,'G',99,9999,10)$q$],
      ['NOT NULL',                $q$INSERT INTO hat(hat_kodu,hat_adi) VALUES ('99',NULL)$q$],
      ['DOMAIN (e-posta)',        $q$INSERT INTO kullanici(ad_soyad,eposta,sifre_hash) VALUES ('Test Kişi','gecersiz-eposta','$2a$x')$q$],
      ['DOMAIN (telefon)',        $q$UPDATE kullanici SET telefon='5551234' WHERE kullanici_id=3$q$],
      ['DOMAIN (oran 0-150)',     $q$INSERT INTO doluluk_tahmini(sefer_id,durak_id,tahmini_oran,model_surumu) VALUES (1,1,180,'x')$q$],
      ['EXCLUDE (araç çakışma)',  $q$INSERT INTO sefer(hat_id,yon,arac_id,planlanan_kalkis,tahmini_bitis)
                                     SELECT hat_id,yon,arac_id,planlanan_kalkis+interval '10 min',tahmini_bitis+interval '10 min'
                                     FROM sefer WHERE durum<>'iptal' ORDER BY sefer_id DESC LIMIT 1$q$],
      ['UNIQUE NULLS NOT DISTINCT',$q$INSERT INTO favori(kullanici_id,durak_id,hat_id) SELECT kullanici_id,durak_id,hat_id FROM favori WHERE hat_id IS NULL LIMIT 1$q$],
      ['CHECK  (bcrypt hash)',    $q$INSERT INTO kullanici(ad_soyad,eposta,sifre_hash) VALUES ('Düz Şifre','duz@example.com','123456')$q$]
    ];
    i int;
BEGIN
    FOR i IN 1 .. array_length(testler, 1) LOOP
        BEGIN
            EXECUTE testler[i][2];
            RAISE NOTICE '  [BAŞARISIZ] % -> kayıt kabul edildi!', testler[i][1];
        EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE '  [OK] % -> %', rpad(testler[i][1], 26), left(SQLERRM, 85);
        END;
    END LOOP;
END $$;

\echo ''
\echo '=================================================================='
\echo ' B) FONKSİYONLAR'
\echo '=================================================================='
SELECT fn_doluluk_seviyesi(25) AS f1_25, fn_doluluk_seviyesi(72) AS f1_72,
       fn_maske_eposta('ayse.demir@example.com') AS maske_eposta,
       fn_maske_telefon('05321234567') AS maske_tel, fn_maske_ad('Ayşe Demir') AS maske_ad,
       fn_mesafe_km(40.9906, 29.0236, 41.0262, 29.0155) AS kadikoy_uskudar_km;

\echo '-- fn_yakin_duraklar: Kadıköy rıhtımı çevresi 2 km'
SELECT durak_adi, mesafe_km, hatlar FROM fn_yakin_duraklar(40.9910, 29.0250, 2.0);

\echo '-- fn_alternatif_seferler: Söğütlüçeşme durağı, kullanıcı 34 hattını bekliyor'
SELECT hat_kodu, yon, to_char(varis_zamani,'HH24:MI') AS varis, bekleme_dk,
       tahmini_oran, seviye, ayni_hat, konfor_puani, onerilen
FROM fn_alternatif_seferler(
        (SELECT durak_id FROM durak WHERE durak_kodu='KDK02'),
        (SELECT hat_id FROM hat WHERE hat_kodu='34'),
        now(), 45);

\echo '-- fn_sefer_puani: bekleme + 0.3 * doluluk; düşük puan daha iyi'
SELECT fn_sefer_puani(10, 20) AS ortak_puan;

\echo '-- Doğrudan rota: canlı örnekten geçerli durak çifti seçilir'
DO $$
DECLARE
    v_baslangic integer;
    v_varis integer;
    v_zaman timestamptz;
    v_sonuc record;
BEGIN
    SELECT hd1.durak_id, hd2.durak_id,
           s.planlanan_kalkis + make_interval(mins => hd1.ort_varis_dk) - interval '1 minute'
      INTO v_baslangic, v_varis, v_zaman
    FROM sefer s
    JOIN hat_durak hd1 ON hd1.hat_id = s.hat_id AND hd1.yon = s.yon
    JOIN hat_durak hd2 ON hd2.hat_id = hd1.hat_id AND hd2.yon = hd1.yon
                      AND hd1.sira_no < hd2.sira_no
    WHERE s.durum IN ('planlandi', 'yolda')
      AND s.planlanan_kalkis + make_interval(mins => hd1.ort_varis_dk) >= now()
    ORDER BY s.planlanan_kalkis, hd1.sira_no
    LIMIT 1;

    IF v_baslangic IS NULL THEN
        RAISE EXCEPTION 'Doğrudan rota testi için yaklaşan örnek sefer yok';
    END IF;

    SELECT * INTO v_sonuc
    FROM fn_rota_dogrudan(v_baslangic, v_varis, v_zaman, 5)
    LIMIT 1;

    IF v_sonuc.sefer_id IS NULL
       OR v_sonuc.durak_sayisi < 1
       OR v_sonuc.sure_dk < 1
       OR jsonb_array_length(v_sonuc.doluluk_profili) <> v_sonuc.durak_sayisi + 1 THEN
        RAISE EXCEPTION 'Geçerli rota veya durak doluluk profili dönmedi';
    END IF;
    RAISE NOTICE '  [OK] doğrudan rota: sefer %, % durak, % dakika',
        v_sonuc.sefer_id, v_sonuc.durak_sayisi, v_sonuc.sure_dk;

    IF EXISTS (SELECT 1 FROM fn_rota_dogrudan(v_baslangic, v_baslangic, v_zaman, 5)) THEN
        RAISE EXCEPTION 'Aynı başlangıç ve varış durağı rota döndürdü';
    END IF;
    IF EXISTS (SELECT 1 FROM fn_rota_dogrudan(-1, v_varis, v_zaman, 5)) THEN
        RAISE EXCEPTION 'Olmayan durak rota döndürdü';
    END IF;
    IF EXISTS (SELECT 1 FROM fn_rota_dogrudan(v_baslangic, v_varis, '2100-01-01+03', 5)) THEN
        RAISE EXCEPTION 'Sefer olmayan ileri tarih için rota döndü';
    END IF;
    RAISE NOTICE '  [OK] aynı/olmayan durak ve sefersiz zaman sonuç döndürmedi';
END $$;

\echo '-- Tek aktarma: KDK04 -> KDK02 -> BKR01, 14M ve 34'
DO $$
DECLARE
    v_baslangic integer;
    v_aktarma integer;
    v_varis integer;
    v_zaman timestamptz;
    v_sonuc record;
BEGIN
    SELECT durak_id INTO v_baslangic FROM durak WHERE durak_kodu = 'KDK04';
    SELECT durak_id INTO v_aktarma FROM durak WHERE durak_kodu = 'KDK02';
    SELECT durak_id INTO v_varis FROM durak WHERE durak_kodu = 'BKR01';
    SELECT s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) - interval '1 minute'
      INTO v_zaman
    FROM sefer s
    JOIN hat h ON h.hat_id = s.hat_id AND h.hat_kodu = '14M'
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
                     AND hd.durak_id = v_baslangic
    WHERE s.durum IN ('planlandi', 'yolda')
      AND s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) >= now()
    ORDER BY s.planlanan_kalkis
    LIMIT 1;

    IF v_zaman IS NULL THEN
        RAISE EXCEPTION 'Aktarmalı rota testi için yaklaşan 14M seferi yok';
    END IF;
    IF EXISTS (SELECT 1 FROM fn_rota_dogrudan(v_baslangic, v_varis, v_zaman, 5)) THEN
        RAISE EXCEPTION 'Test durakları arasında doğrudan rota bulundu';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM fn_rota_dogrudan(v_baslangic, v_aktarma, v_zaman, 5))
       OR NOT EXISTS (SELECT 1 FROM fn_rota_dogrudan(v_aktarma, v_baslangic, v_zaman, 5)) THEN
        RAISE EXCEPTION 'Hatların iki yönlü güzergâhı beklenen rotaları vermedi';
    END IF;

    SELECT * INTO v_sonuc
    FROM fn_rota_aktarmali(v_baslangic, v_varis, v_zaman, 3)
    WHERE hat1_kodu = '14M' AND hat2_kodu = '34'
      AND aktarma_durak_id = v_aktarma
    LIMIT 1;

    IF v_sonuc.aktarma_durak_id IS NULL
       OR jsonb_array_length(v_sonuc.ayrintilar) <> 2
       OR v_sonuc.aktarma_bekleme_dk > 30 THEN
        RAISE EXCEPTION '14M/34 tek aktarma rotası veya bacak ayrıntıları dönmedi';
    END IF;
    RAISE NOTICE '  [OK] aktarmalı rota: % dk, aktarma beklemesi % dk',
        v_sonuc.toplam_sure_dk, v_sonuc.aktarma_bekleme_dk;
END $$;

\echo '-- Aynı durak-hat girdilerinde arayüz ve gRPC aynı seferi seçmeli'
DO $$
DECLARE
    v_cift record;
    v_grpc bigint;
    v_arayuz bigint;
    v_test_sayisi integer := 0;
BEGIN
    FOR v_cift IN
        SELECT DISTINCT hd.durak_id, hd.hat_id
        FROM hat_durak hd
        JOIN sefer s ON s.hat_id = hd.hat_id AND s.yon = hd.yon
        WHERE s.durum IN ('planlandi', 'yolda')
          AND s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk)
                BETWEEN now() AND now() + interval '120 minutes'
          AND fn_tahmini_doluluk(s.sefer_id, hd.durak_id) IS NOT NULL
        ORDER BY hd.durak_id, hd.hat_id
    LOOP
        SELECT sefer_id INTO v_grpc
        FROM fn_sonraki_bos_sefer(v_cift.durak_id, v_cift.hat_id, 150, now(), 120);

        SELECT sefer_id INTO v_arayuz
        FROM fn_alternatif_seferler(v_cift.durak_id, v_cift.hat_id, now(), 120)
        WHERE onerilen
        LIMIT 1;

        IF v_grpc IS NOT NULL AND v_arayuz IS DISTINCT FROM v_grpc THEN
            RAISE EXCEPTION 'Durak %, hat %: gRPC % seçti, arayüz % seçti',
                v_cift.durak_id, v_cift.hat_id, v_grpc, v_arayuz;
        END IF;
        IF v_grpc IS NOT NULL THEN
            v_test_sayisi := v_test_sayisi + 1;
        END IF;
    END LOOP;

    IF v_test_sayisi < 10 THEN
        RAISE EXCEPTION 'Aynı sefer karşılaştırması için yalnızca % girdi bulundu', v_test_sayisi;
    END IF;
    RAISE NOTICE '  [OK] % durak-hat girdisinde aynı sefer seçildi', v_test_sayisi;
END $$;

\echo '-- Rota sorgu plani: dogrudan rota'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT *
FROM fn_rota_dogrudan(
    (SELECT durak_id FROM durak WHERE durak_kodu = 'KDK04'),
    (SELECT durak_id FROM durak WHERE durak_kodu = 'KDK02'),
    (SELECT s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) - interval '1 minute'
       FROM sefer s
       JOIN hat h ON h.hat_id = s.hat_id AND h.hat_kodu = '14M'
       JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
                        AND hd.durak_id = (SELECT durak_id FROM durak WHERE durak_kodu = 'KDK04')
      WHERE s.durum IN ('planlandi', 'yolda')
        AND s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) >= now()
      ORDER BY s.planlanan_kalkis
      LIMIT 1),
    5);

\echo '-- Yakın durak sorgusu: fonksiyon süresi ve konum filtresi planı'
DO $$
DECLARE
    v_sayi integer;
    v_uzaklik numeric;
BEGIN
    SELECT count(*), max(mesafe_km)
      INTO v_sayi, v_uzaklik
    FROM fn_yakin_duraklar(40.9910, 29.0250, 2.0);
    IF v_sayi = 0 OR v_uzaklik > 2.0 THEN
        RAISE EXCEPTION 'Yakın durak fonksiyonu yarıçapı doğru uygulamadı';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_indexes
                   WHERE schemaname = 'durak' AND indexname = 'ix_durak_konum') THEN
        RAISE EXCEPTION 'ix_durak_konum kurulum indeksi bulunamadı';
    END IF;
    RAISE NOTICE '  [OK] % durak yarıçap içinde; ix_durak_konum mevcut', v_sayi;
END $$;
SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'durak' AND indexname = 'ix_durak_konum';
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT * FROM fn_yakin_duraklar(40.9910, 29.0250, 2.0);

\echo ''
\echo '=================================================================='
\echo ' C) VIEWLER'
\echo '=================================================================='
\echo '-- V1 v_hat_guzergah (14M gidiş)'
SELECT sira_no, durak_adi, ilce_adi, ort_varis_dk FROM v_hat_guzergah WHERE hat_kodu='14M' AND yon='G' ORDER BY sira_no;

\echo '-- V3 v_yaklasan_seferler (Söğütlüçeşme, ilk 8)'
SELECT hat_kodu, yon, plaka, to_char(varis_zamani,'HH24:MI') varis, tahmini_oran, seviye
FROM v_yaklasan_seferler WHERE durak_adi='Söğütlüçeşme' ORDER BY varis_zamani LIMIT 8;

\echo '-- V4 v_durak_yogunluk_ozeti (hafta içi en yoğun 5 durak-saat)'
SELECT durak_adi, hat_kodu, yon, saat, ort_oran, p90_oran, seviye
FROM v_durak_yogunluk_ozeti WHERE gun_tipi='hafta_ici' ORDER BY ort_oran DESC LIMIT 5;

\echo '-- V5 v_hava_doluluk_etkisi'
SELECT * FROM v_hava_doluluk_etkisi ORDER BY ort_doluluk DESC;

\echo '-- V6 v_arac_kullanim_ozeti (ilk 5)'
SELECT plaka, arac_tipi, sefer_sayisi, ort_doluluk, en_yuksek_yolcu FROM v_arac_kullanim_ozeti ORDER BY ort_doluluk DESC LIMIT 5;

\echo '-- V7 v_hat_gunluk_performans (son 3 gün)'
SELECT * FROM v_hat_gunluk_performans WHERE gun >= current_date - 2 ORDER BY gun DESC, hat_kodu;

\echo ''
\echo '=================================================================='
\echo ' D) STORED PROCEDURE'
\echo '=================================================================='
BEGIN;
\echo '-- P1 sp_sefer_planla: yarın 07:00-09:00 arası ek sefer (yeni araçla)'
INSERT INTO arac (plaka, arac_tipi, oturma_kapasitesi, toplam_kapasite) VALUES ('34 EK 500','solo',30,100);
DO $$
DECLARE v_n int; v_hat int; v_arac int;
BEGIN
    SELECT hat_id  INTO v_hat  FROM hat  WHERE hat_kodu = '12';
    SELECT arac_id INTO v_arac FROM arac WHERE plaka = '34 EK 500';
    CALL sp_sefer_planla(v_hat, 'G', v_arac,
                         (current_date + 1 + time '07:00') AT TIME ZONE 'Europe/Istanbul',
                         (current_date + 1 + time '09:00') AT TIME ZONE 'Europe/Istanbul', 30, v_n);
    RAISE NOTICE 'Oluşturulan sefer: %', v_n;
    BEGIN
        CALL sp_sefer_planla(v_hat, 'G', v_arac, now(), now() + interval '1 hour', 10, v_n);
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE '  [OK] Gerçekçi olmayan aralık reddedildi: %', SQLERRM;
    END;
END $$;

\echo '-- P2 sp_yolcu_sayim_kaydet: planlanmış bir seferin ilk iki durağı'
DO $$
DECLARE v_sefer bigint; v_d1 int; v_d2 int;
BEGIN
    SELECT s.sefer_id INTO v_sefer FROM sefer s JOIN hat h USING (hat_id)
    WHERE h.hat_kodu='12' AND s.yon='G' AND s.durum='planlandi' ORDER BY planlanan_kalkis LIMIT 1;
    SELECT durak_id INTO v_d1 FROM hat_durak hd JOIN hat h USING (hat_id) WHERE h.hat_kodu='12' AND yon='G' AND sira_no=1;
    SELECT durak_id INTO v_d2 FROM hat_durak hd JOIN hat h USING (hat_id) WHERE h.hat_kodu='12' AND yon='G' AND sira_no=2;
    CALL sp_yolcu_sayim_kaydet(v_sefer, v_d1, 40, 0);
    CALL sp_yolcu_sayim_kaydet(v_sefer, v_d2, 25, 10);
    RAISE NOTICE 'Sefer % yükü: %, durum: %', v_sefer,
        (SELECT aractaki_yolcu FROM yolcu_sayim WHERE sefer_id=v_sefer ORDER BY olcum_zamani DESC LIMIT 1),
        (SELECT durum FROM sefer WHERE sefer_id=v_sefer);
    BEGIN
        CALL sp_yolcu_sayim_kaydet(v_sefer, v_d2, 5, 0);
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE '  [OK] Mükerrer sayım reddedildi: %', SQLERRM;
    END;
    SELECT durak_id INTO v_d1 FROM durak WHERE durak_kodu = 'BKR01';
    BEGIN
        CALL sp_yolcu_sayim_kaydet(v_sefer, v_d1, 5, 0);
    EXCEPTION WHEN OTHERS THEN RAISE NOTICE '  [OK] Güzergâh dışı durak reddedildi: %', SQLERRM;
    END;
END $$;

\echo '-- P3 sp_tahminleri_kaydet: ML servisinden JSON (1 geçerli, 1 güzergâh dışı)'
DO $$
DECLARE v_n int; v_s bigint; v_d int; v_json jsonb;
BEGIN
    SELECT sefer_id INTO v_s FROM sefer WHERE durum='planlandi' ORDER BY planlanan_kalkis LIMIT 1;
    SELECT hd.durak_id INTO v_d FROM hat_durak hd JOIN sefer s ON s.hat_id=hd.hat_id AND s.yon=hd.yon
    WHERE s.sefer_id = v_s LIMIT 1;
    v_json := jsonb_build_array(
            jsonb_build_object('sefer_id', v_s, 'durak_id', v_d,  'oran', 66.4, 'guven', 0.88),
            jsonb_build_object('sefer_id', v_s, 'durak_id', 9999, 'oran', 50,   'guven', 0.5));
    CALL sp_tahminleri_kaydet(v_json, 'xgb-v1.3', v_n);
    RAISE NOTICE 'İşlenen tahmin: % (geçersiz satır elendi)', v_n;
END $$;

\echo '-- P4 sp_istatistik_yenile'
CALL sp_istatistik_yenile();
ROLLBACK;

\echo ''
\echo '=================================================================='
\echo ' E) YETKİLENDİRME, RLS ve MASKELEME'
\echo '=================================================================='
\echo '-- Admin maskesiz görür:'
SET ROLE db_admin;
SELECT kullanici_id, ad_soyad, eposta, telefon, rol FROM v_kullanici_maskeli ORDER BY 1 LIMIT 3;
RESET ROLE;

\echo '-- Analist aynı view''de MASKELİ görür:'
SET ROLE analist_kullanici;
SELECT kullanici_id, ad_soyad, eposta, telefon, rol FROM v_kullanici_maskeli ORDER BY 1 LIMIT 3;
DO $$ BEGIN
    PERFORM * FROM durak.kullanici LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ] analist ham tabloyu okudu';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] Analist ham kullanici tablosunu okuyamaz: %', SQLERRM;
END $$;
DO $$ BEGIN
    UPDATE durak.hat SET aktif = false;
    RAISE NOTICE '  [BAŞARISIZ] analist yazabildi';
EXCEPTION WHEN OTHERS THEN RAISE NOTICE '  [OK] Analist yazamaz: %', SQLERRM;
END $$;
RESET ROLE;

\echo '-- Uygulama rolü: kolon seviyesi yetki (sifre_hash / eposta okunamaz)'
SET ROLE gateway_app;
DO $$ BEGIN
    PERFORM sifre_hash FROM durak.kullanici LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ] sifre_hash okundu';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] sifre_hash okunamaz: %', SQLERRM;
END $$;

\echo '-- Uygulama rolü: giriş SECURITY DEFINER fonksiyonla'
SELECT * FROM fn_kullanici_dogrula('ayse.demir@example.com', 'Yolcu1234!');
SELECT count(*) AS yanlis_sifre_sonucu FROM fn_kullanici_dogrula('ayse.demir@example.com', 'yanlis');

\echo '-- RLS: oturum kullanıcısı belirtilmeden favori görünmez'
SELECT count(*) AS favori_sayisi_oturumsuz FROM favori;

BEGIN;
SET LOCAL app.kullanici_id = '3';   -- Node gateway JWT'den bunu yapar
\echo '-- RLS: kullanıcı 3 (Ayşe) sadece kendi favorilerini görür'
SELECT kullanici_id, durak_adi, hat_kodu, etiket FROM v_benim_favorilerim;
SELECT kullanici_id, ad_soyad, rol FROM kullanici;   -- yalnızca kendi satırı
DO $$ BEGIN
    INSERT INTO durak.favori (kullanici_id, durak_id) VALUES (4, 1);
    RAISE NOTICE '  [BAŞARISIZ] başkası adına favori eklendi';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] Başkası adına favori eklenemez: %', SQLERRM;
END $$;
ROLLBACK;
RESET ROLE;

\echo '-- ML servisi: tahmin yazabilir, kullanıcı verisine erişemez'
SET ROLE ml_servis;
DO $$ BEGIN
    PERFORM * FROM durak.v_kullanici_maskeli LIMIT 1;
    RAISE NOTICE '  [BAŞARISIZ]';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE '  [OK] ML servisi kullanıcı verisine erişemez';
END $$;
RESET ROLE;

\echo '-- Denetim log''u (şifre hash''i yok):'
SELECT tablo_adi, islem, kayit_id, yeni_deger ? 'sifre_hash' AS hash_loglandi_mi, db_kullanici
FROM denetim_log WHERE tablo_adi='kullanici' ORDER BY log_id LIMIT 3;

\echo ''
\echo '=================================================================='
\echo ' F) PERFORMANS – sorgu planları'
\echo '=================================================================='
\echo '-- Partition pruning: sadece ilgili ayın bölümü taranır'
EXPLAIN (COSTS OFF)
SELECT count(*) FROM yolcu_sayim
WHERE olcum_zamani >= date_trunc('month', now()) AND olcum_zamani < date_trunc('month', now()) + interval '3 days';

\echo '-- GIN trigram: durak adında içerir araması'
SET enable_seqscan = off;   -- küçük demo tablosunda indeksi göstermek için
EXPLAIN (COSTS OFF) SELECT durak_adi FROM durak WHERE durak_adi ILIKE '%köy%';
RESET enable_seqscan;

\echo '-- Kısmi + kapsayan indeks: hattın yaklaşan seferleri'
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT planlanan_kalkis, arac_id FROM sefer
WHERE hat_id = 1 AND yon = 'G' AND durum <> 'iptal'
  AND planlanan_kalkis BETWEEN now() AND now() + interval '2 hours';

\echo '-- Materialized view vs. ham toplama karşılaştırması'
\timing on
SELECT count(*) FROM mv_durak_saatlik_doluluk WHERE saat = 8;
SELECT count(*) FROM (
  SELECT s.hat_id, s.yon, ys.durak_id, avg(ys.aractaki_yolcu)
  FROM yolcu_sayim ys JOIN sefer s USING (sefer_id)
  WHERE extract(hour FROM ys.olcum_zamani AT TIME ZONE 'Europe/Istanbul') = 8
  GROUP BY 1,2,3) x;
\timing off
