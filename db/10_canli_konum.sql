-- =====================================================================
--  10_canli_konum.sql : İETT canlı araç konumu katmanı    
--    arac_konum        – aylık RANGE partition; projenin en büyük tablosu
--    arac_dis_eslesme  – İETT kapı numarası  ->  filodaki arac_id
--    toplama_log       – her SOAP turunun denetim kaydı
--  Kaynak: SeferGerceklesme.asmx / GetHatOtoKonum_json
-- =====================================================================
SET search_path = durak, public;

-- Her toplama turu buraya bir satır yazar: kaç geldi, kaç yazıldı, hata var mı.
CREATE TABLE toplama_log (
    log_id         bigint GENERATED ALWAYS AS IDENTITY,
    kaynak         varchar(40) NOT NULL,
    hat_kodu       varchar(10),
    gelen          integer     NOT NULL DEFAULT 0,
    eklenen        integer     NOT NULL DEFAULT 0,
    gecersiz       integer     NOT NULL DEFAULT 0,
    sure_ms        integer,
    hata           text,
    calisma_zamani timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_toplama_log PRIMARY KEY (log_id)
);

CREATE INDEX ix_toplama_log_zaman ON toplama_log (calisma_zamani DESC);

-- İETT kapı numarası ile kendi filomuz arasındaki köprü.
-- Plaka günde bir kez GetFiloAracKonum_json'dan alınır.
CREATE TABLE arac_dis_eslesme (
    kapino     varchar(10) NOT NULL,
    plaka      varchar(12) NOT NULL,
    arac_id    integer,
    guncelleme timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_arac_dis_eslesme PRIMARY KEY (kapino),
    CONSTRAINT fk_ade_arac FOREIGN KEY (arac_id)
               REFERENCES arac(arac_id) ON DELETE SET NULL
);

-- Projenin en büyük tablosu. Aylık bölümlenir.
CREATE TABLE arac_konum (
    konum_id         bigint GENERATED ALWAYS AS IDENTITY,
    kapino           varchar(10)  NOT NULL,   -- İETT dış kimliği
    arac_id          integer,                 -- eşleşirse filodaki araç
    olcum_zamani     timestamptz  NOT NULL,
    enlem            numeric(9,6) NOT NULL,
    boylam           numeric(9,6) NOT NULL,
    hat_kodu         varchar(10)  NOT NULL,
    guzergah_kodu    varchar(20),
    hat_adi          varchar(100),
    yon              varchar(60),             -- varış noktası adı, G/D değil
    yakin_durak_kodu varchar(10),
    CONSTRAINT pk_arac_konum PRIMARY KEY (konum_id, olcum_zamani),  -- bölüm anahtarı PK'ye dahil
    CONSTRAINT uq_arac_konum UNIQUE (kapino, olcum_zamani),          -- aynı ölçüm iki kez yazılmaz
    CONSTRAINT fk_konum_arac FOREIGN KEY (arac_id)
               REFERENCES arac(arac_id) ON DELETE SET NULL,
    CONSTRAINT ck_konum_enlem  CHECK (enlem  BETWEEN 40.60 AND 41.80),
    CONSTRAINT ck_konum_boylam CHECK (boylam BETWEEN 27.70 AND 30.20)
) PARTITION BY RANGE (olcum_zamani);

CREATE TABLE arac_konum_varsayilan PARTITION OF arac_konum DEFAULT;

COMMENT ON TABLE arac_konum IS
  'İETT GetHatOtoKonum_json servisinden toplanan canlı araç konumları; aylık partition.';

-- 02_performans.sql'deki sp_partition_olustur yalnızca yolcu_sayim içindir.
CREATE OR REPLACE PROCEDURE sp_konum_partition_olustur(p_ay date)
LANGUAGE plpgsql AS $$
DECLARE
    v_bas date := date_trunc('month', p_ay)::date;
    v_bit date := (date_trunc('month', p_ay) + interval '1 month')::date;
    v_ad  text := format('arac_konum_%s', to_char(v_bas, 'YYYYMM'));
BEGIN
    IF to_regclass('durak.' || v_ad) IS NULL THEN
        EXECUTE format('CREATE TABLE durak.%I PARTITION OF durak.arac_konum
                          FOR VALUES FROM (%L) TO (%L)', v_ad, v_bas, v_bit);
        RAISE NOTICE 'Konum bölümü oluşturuldu: %', v_ad;
    END IF;
END;
$$;

-- Geçmiş 3 ay + bu ay + gelecek ay
DO $$
DECLARE i int;
BEGIN
    FOR i IN -3..1 LOOP
        CALL durak.sp_konum_partition_olustur(
             (date_trunc('month', current_date) + make_interval(months => i))::date);
    END LOOP;
END $$;