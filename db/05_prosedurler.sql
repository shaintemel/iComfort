-- =====================================================================
--  05_prosedurler.sql : Stored procedure'ler
--    P1 sp_sefer_planla        – belirli aralıkla toplu sefer üretir (araç çakışma kontrolü)
--    P2 sp_yolcu_sayim_kaydet  – duraktaki binen/inen sayımını işler, araç yükünü hesaplar
--    P3 sp_tahminleri_kaydet   – gRPC ML servisinden gelen JSON tahminleri toplu upsert eder
--    P4 sp_istatistik_yenile   – materialized view yenileme + eski tahmin temizliği
--    (P0 sp_partition_olustur  – 02_performans.sql içinde)
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- P1) Sefer planlama
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_sefer_planla(
    p_hat_id     integer,
    p_yon        char(1),
    p_arac_id    integer,
    p_baslangic  timestamptz,
    p_bitis      timestamptz,
    p_aralik_dk  integer,
    INOUT p_olusan integer DEFAULT 0)
LANGUAGE plpgsql
SET search_path = durak, public
AS $$
DECLARE
    v_sure_dk  integer;
    v_kalkis   timestamptz;
BEGIN
    IF p_aralik_dk < 5 THEN
        RAISE EXCEPTION 'Sefer aralığı en az 5 dakika olmalı (verilen: %)', p_aralik_dk;
    END IF;
    IF p_bitis <= p_baslangic THEN
        RAISE EXCEPTION 'Bitiş zamanı başlangıçtan sonra olmalı';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM arac WHERE arac_id = p_arac_id AND aktif) THEN
        RAISE EXCEPTION 'Araç bulunamadı veya pasif: %', p_arac_id;
    END IF;

    -- Sefer süresi = güzergâhın son durağına varış + 5 dk tampon
    SELECT max(ort_varis_dk) + 5 INTO v_sure_dk
    FROM hat_durak WHERE hat_id = p_hat_id AND yon = p_yon;

    IF v_sure_dk IS NULL THEN
        RAISE EXCEPTION 'Hat % için % yönünde güzergâh tanımlı değil', p_hat_id, p_yon;
    END IF;

    IF v_sure_dk > p_aralik_dk THEN
        RAISE EXCEPTION 'Tek araçla % dk aralık mümkün değil; sefer süresi % dk', p_aralik_dk, v_sure_dk;
    END IF;

    p_olusan := 0;
    v_kalkis := p_baslangic;
    WHILE v_kalkis <= p_bitis LOOP
        BEGIN
            INSERT INTO sefer (hat_id, yon, arac_id, planlanan_kalkis, tahmini_bitis)
            VALUES (p_hat_id, p_yon, p_arac_id, v_kalkis, v_kalkis + make_interval(mins => v_sure_dk));
            p_olusan := p_olusan + 1;
        EXCEPTION WHEN exclusion_violation THEN
            -- Aracın o saatte başka seferi var: bu seferi atla, devam et
            RAISE NOTICE 'Araç % için % saatinde çakışma, atlandı', p_arac_id, v_kalkis;
        END;
        v_kalkis := v_kalkis + make_interval(mins => p_aralik_dk);
    END LOOP;
END;
$$;

-- ---------------------------------------------------------------------
-- P2) Yolcu sayımı kaydetme (sahadaki sayaç / IoT cihazı çağırır)
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_yolcu_sayim_kaydet(
    p_sefer_id  bigint,
    p_durak_id  integer,
    p_binen     integer,
    p_inen      integer,
    p_zaman     timestamptz DEFAULT now())
LANGUAGE plpgsql
SET search_path = durak, public
AS $$
DECLARE
    v_sefer     sefer%ROWTYPE;
    v_sira      smallint;
    v_son_sira  smallint;
    v_onceki    integer;
    v_yeni      integer;
    v_kapasite  smallint;
BEGIN
    -- Seferi kilitle: aynı sefere eşzamanlı iki sayım tutarsız yük üretmesin
    SELECT * INTO v_sefer FROM sefer WHERE sefer_id = p_sefer_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sefer bulunamadı: %', p_sefer_id;
    END IF;
    IF v_sefer.durum IN ('iptal','tamamlandi') THEN
        RAISE EXCEPTION 'Sefer % durumunda, sayım eklenemez', v_sefer.durum;
    END IF;

    -- Durak bu seferin güzergâhında mı?
    SELECT sira_no INTO v_sira FROM hat_durak
    WHERE hat_id = v_sefer.hat_id AND yon = v_sefer.yon AND durak_id = p_durak_id;
    IF v_sira IS NULL THEN
        RAISE EXCEPTION 'Durak % bu seferin güzergâhında değil', p_durak_id;
    END IF;

    IF EXISTS (SELECT 1 FROM yolcu_sayim WHERE sefer_id = p_sefer_id AND durak_id = p_durak_id) THEN
        RAISE EXCEPTION 'Bu sefer için durak % sayımı zaten girilmiş', p_durak_id;
    END IF;

    -- Araçtaki mevcut yük = son kaydedilen sayım
    SELECT aractaki_yolcu INTO v_onceki FROM yolcu_sayim
    WHERE sefer_id = p_sefer_id
    ORDER BY olcum_zamani DESC LIMIT 1;
    v_onceki := coalesce(v_onceki, 0);

    IF p_inen > v_onceki THEN
        RAISE EXCEPTION 'İnen yolcu (%) araçtaki yolcudan (%) fazla olamaz', p_inen, v_onceki;
    END IF;

    v_yeni := v_onceki + p_binen - p_inen;

    SELECT toplam_kapasite INTO v_kapasite FROM arac WHERE arac_id = v_sefer.arac_id;
    IF v_yeni > v_kapasite * 1.5 THEN
        RAISE EXCEPTION 'Araç yükü (%) fiziksel sınırı aşıyor (kapasite %)', v_yeni, v_kapasite;
    ELSIF v_yeni > v_kapasite THEN
        RAISE WARNING 'Sefer % kapasite üstü: % / %', p_sefer_id, v_yeni, v_kapasite;
    END IF;

    INSERT INTO yolcu_sayim (sefer_id, durak_id, olcum_zamani, binen, inen, aractaki_yolcu)
    VALUES (p_sefer_id, p_durak_id, p_zaman, p_binen, p_inen, v_yeni);

    -- Sefer durumunu ilerlet
    SELECT max(sira_no) INTO v_son_sira FROM hat_durak
    WHERE hat_id = v_sefer.hat_id AND yon = v_sefer.yon;

    UPDATE sefer
       SET durum = CASE WHEN v_sira = v_son_sira THEN 'tamamlandi'::sefer_durumu
                        ELSE 'yolda'::sefer_durumu END
     WHERE sefer_id = p_sefer_id;
END;
$$;

-- ---------------------------------------------------------------------
-- P3) ML tahminlerini toplu kaydet
--     Girdi örneği:
--     '[{"sefer_id":10,"durak_id":3,"oran":72.5,"guven":0.81}, ...]'
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_tahminleri_kaydet(
    p_tahminler     jsonb,
    p_model_surumu  varchar,
    INOUT p_islenen integer DEFAULT 0)
LANGUAGE plpgsql
SET search_path = durak, public
AS $$
BEGIN
    IF jsonb_typeof(p_tahminler) <> 'array' THEN
        RAISE EXCEPTION 'Tahmin verisi JSON dizisi olmalı';
    END IF;

    INSERT INTO doluluk_tahmini (sefer_id, durak_id, tahmini_oran, guven_skoru, model_surumu)
    SELECT t.sefer_id, t.durak_id,
           least(greatest(t.oran, 0), 150),          -- aralık dışı değerleri kırp
           t.guven, p_model_surumu
    FROM jsonb_to_recordset(p_tahminler)
         AS t(sefer_id bigint, durak_id integer, oran numeric, guven numeric)
    -- Sadece güzergâhta gerçekten olan sefer-durak çiftleri
    WHERE EXISTS (SELECT 1 FROM sefer s
                  JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon
                  WHERE s.sefer_id = t.sefer_id AND hd.durak_id = t.durak_id)
    ON CONFLICT (sefer_id, durak_id, model_surumu)
    DO UPDATE SET tahmini_oran = EXCLUDED.tahmini_oran,
                  guven_skoru  = EXCLUDED.guven_skoru,
                  olusturma    = now();

    GET DIAGNOSTICS p_islenen = ROW_COUNT;
END;
$$;

-- ---------------------------------------------------------------------
-- P4) Periyodik bakım: istatistik yenileme
-- ---------------------------------------------------------------------
-- REFRESH yalnızca MV sahibine izinli olduğundan SECURITY DEFINER:
-- operatör/zamanlayıcı rolü sahibin yetkisiyle sadece BU işi yapabilir.
CREATE OR REPLACE PROCEDURE sp_istatistik_yenile(p_tahmin_saklama_gun integer DEFAULT 7)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
DECLARE v_silinen integer;
BEGIN
    -- Gelecek ay bölümü yoksa oluştur
    CALL sp_partition_olustur((date_trunc('month', now()) + interval '1 month')::date);

    -- İlk doldurmada CONCURRENTLY kullanılamaz
    IF (SELECT ispopulated FROM pg_matviews
        WHERE schemaname = 'durak' AND matviewname = 'mv_durak_saatlik_doluluk') THEN
        REFRESH MATERIALIZED VIEW CONCURRENTLY mv_durak_saatlik_doluluk;  -- okumaları kilitlemez
    ELSE
        REFRESH MATERIALIZED VIEW mv_durak_saatlik_doluluk;
    END IF;

    DELETE FROM doluluk_tahmini t
    USING sefer s
    WHERE s.sefer_id = t.sefer_id
      AND s.planlanan_kalkis < now() - make_interval(days => p_tahmin_saklama_gun);
    GET DIAGNOSTICS v_silinen = ROW_COUNT;

    RAISE NOTICE 'İstatistikler yenilendi, % eski tahmin silindi', v_silinen;
END;
$$;
