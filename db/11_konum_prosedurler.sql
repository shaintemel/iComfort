-- =====================================================================
--  11_konum_prosedurler.sql : Canlı konum prosedürleri
--    sp_konum_toplu_yaz – bir SOAP turunun tamamını tek çağrıda yazar
--    sp_konum_arsivle   – eski aylık bölümleri arşiv şemasına taşır
-- =====================================================================
SET search_path = durak, public;

CREATE SCHEMA IF NOT EXISTS arsiv;

ALTER TABLE toplama_log ADD COLUMN IF NOT EXISTS not_metni text;


-- ---------------------------------------------------------------------
--  P1) Toplu yazma: bir hattın SOAP yanıtının tamamını işler.
--      Doğrulama, tekrar kontrolü ve loglama tek yerde toplanır.
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE sp_konum_toplu_yaz(
    p_hat_kodu      varchar,
    p_payload       jsonb,
    p_sure_ms       integer DEFAULT NULL,
    INOUT p_eklenen integer DEFAULT 0)
LANGUAGE plpgsql
SET search_path = durak, public
AS $$
DECLARE
    v_gelen    integer := 0;
    v_gecersiz integer := 0;
BEGIN
    IF jsonb_typeof(p_payload) <> 'array' THEN
        RAISE EXCEPTION 'Konum verisi JSON dizisi olmalı' USING ERRCODE = '22023';
    END IF;

    -- Gelen ham veri önce geçici tabloya alınır, orada temizlenir.
    CREATE TEMP TABLE IF NOT EXISTS tmp_konum (
        kapino           varchar(10),
        olcum_zamani     timestamptz,
        enlem            numeric,
        boylam           numeric,
        hat_kodu         varchar(10),
        guzergah_kodu    varchar(20),
        hat_adi          varchar(100),
        yon              varchar(60),
        yakin_durak_kodu varchar(10)
    ) ON COMMIT DROP;
    TRUNCATE tmp_konum;

    -- İETT her alanı metin olarak döndürür; tip dönüşümü burada yapılır.
    INSERT INTO tmp_konum
    SELECT left(nullif(trim(x.kapino), ''), 10),
           to_timestamp(x.son_konum_zamani, 'YYYY-MM-DD HH24:MI:SS'),
           nullif(trim(x.enlem),  '')::numeric,
           nullif(trim(x.boylam), '')::numeric,
           left(coalesce(nullif(trim(x.hatkodu), ''), p_hat_kodu), 10),
           left(nullif(trim(x.guzergahkodu), ''), 20),
           left(nullif(trim(x.hatad), ''), 100),
           left(nullif(trim(x.yon), ''), 60),
           left(nullif(trim(x."yakinDurakKodu"), ''), 10)
    FROM jsonb_to_recordset(p_payload) AS x(
           kapino text, son_konum_zamani text, enlem text, boylam text,
           hatkodu text, guzergahkodu text, hatad text, yon text,
           "yakinDurakKodu" text);

    SELECT count(*) INTO v_gelen FROM tmp_konum;

    -- Eksik, bozuk ve İstanbul dışı ölçümler elenir
    DELETE FROM tmp_konum
    WHERE kapino IS NULL OR olcum_zamani IS NULL
       OR enlem  IS NULL OR boylam IS NULL
       OR enlem  NOT BETWEEN 40.60 AND 41.80
       OR boylam NOT BETWEEN 27.70 AND 30.20
       OR olcum_zamani > now() + interval '15 minutes';   -- saati bozuk cihaz

    v_gecersiz := v_gelen - (SELECT count(*) FROM tmp_konum);

    -- Aynı aracın aynı ölçüm zamanı iki turda gelirse tekrar yazılmaz.
    WITH ins AS (
        INSERT INTO arac_konum (kapino, arac_id, olcum_zamani, enlem, boylam,
                                hat_kodu, guzergah_kodu, hat_adi, yon, yakin_durak_kodu)
        SELECT t.kapino, e.arac_id, t.olcum_zamani, t.enlem, t.boylam,
               t.hat_kodu, t.guzergah_kodu, t.hat_adi, t.yon, t.yakin_durak_kodu
        FROM tmp_konum t
        LEFT JOIN arac_dis_eslesme e ON e.kapino = t.kapino
        ON CONFLICT (kapino, olcum_zamani) DO NOTHING
        RETURNING 1
    )
    SELECT count(*) INTO p_eklenen FROM ins;

    INSERT INTO toplama_log (kaynak, hat_kodu, gelen, eklenen, gecersiz, sure_ms)
    VALUES ('GetHatOtoKonum_json', p_hat_kodu, v_gelen, p_eklenen, v_gecersiz, p_sure_ms);

    RAISE NOTICE 'hat=% gelen=% eklenen=% gecersiz=%',
                 p_hat_kodu, v_gelen, p_eklenen, v_gecersiz;
END;
$$;


-- ---------------------------------------------------------------------
--  P2) Arşivleme: eski aylık bölümleri ayırıp arsiv şemasına taşır.
--      DELETE yerine DETACH PARTITION kullanılır: satır başına
--      silme ve WAL maliyeti yoktur, tablo yalnızca kısa süre kilitlenir.
--
--      NOT: Bu prosedürde bilerek SET search_path yoktur. SET yan tümcesi
--      olan prosedürler atomik bağlamda çalışır ve COMMIT yapamaz; burada
--      her bölümü kendi işleminde taşıyabilmek için buna ihtiyacımız var.
--      Bu yüzden nesne adları tam nitelikli (durak.*) yazılmıştır.
-- ---------------------------------------------------------------------
CREATE OR REPLACE PROCEDURE durak.sp_konum_arsivle(p_ay_saklama integer DEFAULT 2)
LANGUAGE plpgsql
AS $$
DECLARE
    v_sinir    date := (date_trunc('month', now())
                        - make_interval(months => p_ay_saklama))::date;
    v_bolumler text[];
    v_ad       text;
    v_satir    bigint;
    v_toplam   bigint := 0;
BEGIN
    IF p_ay_saklama < 1 THEN
        RAISE EXCEPTION 'Saklama süresi en az 1 ay olmalı (verilen: %)', p_ay_saklama
              USING ERRCODE = '22023';
    END IF;

    -- Bölüm adları ÖNCE diziye alınır: açık bir sorgu imleci üzerinde COMMIT edilemez.
    SELECT array_agg(c.relname ORDER BY c.relname) INTO v_bolumler
    FROM pg_class c
    JOIN pg_inherits  i ON i.inhrelid = c.oid
    JOIN pg_class     p ON p.oid      = i.inhparent
    JOIN pg_namespace n ON n.oid      = p.relnamespace
    WHERE n.nspname = 'durak'
      AND p.relname = 'arac_konum'
      AND c.relname ~ '^arac_konum_[0-9]{6}$'
      AND to_date(right(c.relname, 6), 'YYYYMM') < v_sinir;

    IF v_bolumler IS NULL THEN
        RAISE NOTICE 'Arşivlenecek bölüm yok (sınır: %)', v_sinir;
        RETURN;
    END IF;

    FOREACH v_ad IN ARRAY v_bolumler LOOP
        EXECUTE format('SELECT count(*) FROM durak.%I', v_ad) INTO v_satir;

        EXECUTE format('ALTER TABLE durak.arac_konum DETACH PARTITION durak.%I', v_ad);
        EXECUTE format('ALTER TABLE durak.%I SET SCHEMA arsiv', v_ad);

        INSERT INTO durak.toplama_log (kaynak, eklenen, not_metni)
        VALUES ('arsivleme', v_satir, v_ad);

        v_toplam := v_toplam + v_satir;
        RAISE NOTICE 'Bölüm arşive taşındı: % (% satır)', v_ad, v_satir;

        COMMIT;   -- her bölüm kendi işleminde; PROCEDURE'da mümkün, FUNCTION'da değil
    END LOOP;

    RAISE NOTICE 'Toplam % satır arşivlendi', v_toplam;
END;
$$;