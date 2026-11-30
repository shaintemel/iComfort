-- =====================================================================
--  iComfort — VERİTABANI KATMANI (kalabalık tahminli akıllı durak asistanı)
--  01_sema.sql : Eklentiler, şema, tipler, domainler ve tablolar
--  RDBMS       : PostgreSQL 15+ (PostgreSQL 16 üzerinde test edildi)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0) Eklentiler
-- ---------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;    -- crypt()/gen_salt() ile şifre hash
CREATE EXTENSION IF NOT EXISTS btree_gist;  -- EXCLUDE kısıtında "=" + "&&" birlikte
CREATE EXTENSION IF NOT EXISTS pg_trgm;     -- durak adında hızlı ILIKE '%...%' arama
CREATE EXTENSION IF NOT EXISTS citext;      -- büyük/küçük harf duyarsız e-posta

-- ---------------------------------------------------------------------
-- 1) Şema
-- ---------------------------------------------------------------------
DROP SCHEMA IF EXISTS durak CASCADE;
CREATE SCHEMA durak;
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 2) Sayılabilir tipler (ENUM) – değer kümesini veritabanı seviyesinde sabitler
-- ---------------------------------------------------------------------
CREATE TYPE kullanici_rolu AS ENUM ('yolcu', 'operator', 'admin');
CREATE TYPE arac_tipi      AS ENUM ('minibus', 'solo', 'koruklu', 'metrobus');
CREATE TYPE sefer_durumu   AS ENUM ('planlandi', 'yolda', 'tamamlandi', 'iptal');
CREATE TYPE hava_kategori  AS ENUM ('acik', 'bulutlu', 'sisli', 'yagmurlu', 'karli', 'firtina');

-- ---------------------------------------------------------------------
-- 3) Domainler – birden çok tabloda tekrar kullanılan kurallı veri tipleri
-- ---------------------------------------------------------------------
CREATE DOMAIN d_eposta  AS citext
    CHECK (VALUE ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$');

CREATE DOMAIN d_telefon AS varchar(11)
    CHECK (VALUE ~ '^05[0-9]{9}$');                 -- 05XXXXXXXXX

CREATE DOMAIN d_oran    AS numeric(5,2)
    CHECK (VALUE BETWEEN 0 AND 150);                 -- % doluluk (ayakta aşım dahil)

-- =====================================================================
-- 4) TABLOLAR  (3NF – her tablo tek bir varlığı / ilişkiyi tutar)
-- =====================================================================

-- 4.1 İlçe (konum referansı; durak ve hava durumu buraya bağlanır)
CREATE TABLE ilce (
    ilce_id    smallint GENERATED ALWAYS AS IDENTITY,
    ilce_adi   varchar(50) NOT NULL,
    CONSTRAINT pk_ilce      PRIMARY KEY (ilce_id),
    CONSTRAINT uq_ilce_adi  UNIQUE (ilce_adi)
);

-- 4.2 Durak
CREATE TABLE durak (
    durak_id     integer GENERATED ALWAYS AS IDENTITY,
    durak_kodu   varchar(10)  NOT NULL,
    durak_adi    varchar(100) NOT NULL,
    ilce_id      smallint     NOT NULL,
    enlem        numeric(9,6) NOT NULL,
    boylam       numeric(9,6) NOT NULL,
    aktif        boolean      NOT NULL DEFAULT true,
    olusturma    timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_durak        PRIMARY KEY (durak_id),
    CONSTRAINT uq_durak_kodu   UNIQUE (durak_kodu),
    CONSTRAINT fk_durak_ilce   FOREIGN KEY (ilce_id) REFERENCES ilce(ilce_id)
                               ON UPDATE CASCADE ON DELETE RESTRICT,
    -- İstanbul il sınırı kaba sınırlayıcı kutusu
    CONSTRAINT ck_durak_enlem  CHECK (enlem  BETWEEN 40.80 AND 41.60),
    CONSTRAINT ck_durak_boylam CHECK (boylam BETWEEN 27.95 AND 29.95)
);

-- 4.3 Hat
CREATE TABLE hat (
    hat_id     integer GENERATED ALWAYS AS IDENTITY,
    hat_kodu   varchar(10)  NOT NULL,
    hat_adi    varchar(150) NOT NULL,
    aktif      boolean      NOT NULL DEFAULT true,
    CONSTRAINT pk_hat        PRIMARY KEY (hat_id),
    CONSTRAINT uq_hat_kodu   UNIQUE (hat_kodu),
    CONSTRAINT ck_hat_kodu   CHECK (hat_kodu ~ '^[0-9A-ZÇĞİÖŞÜ]{1,10}$')
);

-- 4.4 Hat–Durak (çoktan-çoğa ilişki + güzergâh sırası)
CREATE TABLE hat_durak (
    hat_id        integer  NOT NULL,
    yon           char(1)  NOT NULL,          -- G: gidiş, D: dönüş
    sira_no       smallint NOT NULL,
    durak_id      integer  NOT NULL,
    ort_varis_dk  smallint NOT NULL,          -- sefer kalkışından bu durağa ortalama dakika
    CONSTRAINT pk_hat_durak        PRIMARY KEY (hat_id, yon, sira_no),
    CONSTRAINT uq_hat_durak_durak  UNIQUE (hat_id, yon, durak_id),   -- aynı yönde durak tekrar edemez
    CONSTRAINT fk_hd_hat           FOREIGN KEY (hat_id)   REFERENCES hat(hat_id)     ON DELETE CASCADE,
    CONSTRAINT fk_hd_durak         FOREIGN KEY (durak_id) REFERENCES durak(durak_id) ON DELETE RESTRICT,
    CONSTRAINT ck_hd_yon           CHECK (yon IN ('G','D')),
    CONSTRAINT ck_hd_sira          CHECK (sira_no > 0),
    CONSTRAINT ck_hd_varis         CHECK (ort_varis_dk >= 0)
);

-- 4.5 Araç
CREATE TABLE arac (
    arac_id            integer GENERATED ALWAYS AS IDENTITY,
    plaka              varchar(12) NOT NULL,
    arac_tipi          arac_tipi   NOT NULL,
    oturma_kapasitesi  smallint    NOT NULL,
    toplam_kapasite    smallint    NOT NULL,
    aktif              boolean     NOT NULL DEFAULT true,
    CONSTRAINT pk_arac           PRIMARY KEY (arac_id),
    CONSTRAINT uq_arac_plaka     UNIQUE (plaka),
    CONSTRAINT ck_arac_plaka     CHECK (plaka ~ '^34 [A-Z]{1,3} [0-9]{2,4}$'),
    CONSTRAINT ck_arac_oturma    CHECK (oturma_kapasitesi > 0),
    CONSTRAINT ck_arac_kapasite  CHECK (toplam_kapasite >= oturma_kapasitesi)  -- tablo seviyesi CHECK
);

-- 4.6 Sefer
CREATE TABLE sefer (
    sefer_id          bigint GENERATED ALWAYS AS IDENTITY,
    hat_id            integer      NOT NULL,
    yon               char(1)      NOT NULL,
    arac_id           integer      NOT NULL,
    planlanan_kalkis  timestamptz  NOT NULL,
    tahmini_bitis     timestamptz  NOT NULL,
    durum             sefer_durumu NOT NULL DEFAULT 'planlandi',
    CONSTRAINT pk_sefer        PRIMARY KEY (sefer_id),
    CONSTRAINT fk_sefer_hat    FOREIGN KEY (hat_id)  REFERENCES hat(hat_id)   ON DELETE RESTRICT,
    CONSTRAINT fk_sefer_arac   FOREIGN KEY (arac_id) REFERENCES arac(arac_id) ON DELETE RESTRICT,
    CONSTRAINT ck_sefer_yon    CHECK (yon IN ('G','D')),
    CONSTRAINT ck_sefer_sure   CHECK (tahmini_bitis > planlanan_kalkis),
    -- Aynı araç, iptal edilmemiş iki seferde zaman olarak ÇAKIŞAMAZ
    CONSTRAINT ex_sefer_arac_cakisma EXCLUDE USING gist (
        arac_id WITH =,
        tstzrange(planlanan_kalkis, tahmini_bitis) WITH &&
    ) WHERE (durum <> 'iptal')
);

-- 4.7 Hava koşulu sözlüğü (WMO kodları) – tekrar eden açıklamaları ayırır (3NF)
CREATE TABLE hava_kosulu (
    wmo_kodu   smallint      NOT NULL,
    aciklama   varchar(60)   NOT NULL,
    kategori   hava_kategori NOT NULL,
    CONSTRAINT pk_hava_kosulu PRIMARY KEY (wmo_kodu),
    CONSTRAINT ck_wmo_kodu    CHECK (wmo_kodu BETWEEN 0 AND 99)
);

-- 4.8 Hava durumu ölçümü (Open-Meteo'dan saatlik)
CREATE TABLE hava_durumu (
    olcum_id      bigint GENERATED ALWAYS AS IDENTITY,
    ilce_id       smallint     NOT NULL,
    olcum_zamani  timestamptz  NOT NULL,
    sicaklik_c    numeric(4,1) NOT NULL,
    yagis_mm      numeric(5,1) NOT NULL DEFAULT 0,
    ruzgar_kmh    numeric(5,1) NOT NULL DEFAULT 0,
    wmo_kodu      smallint     NOT NULL,
    kaynak        varchar(30)  NOT NULL DEFAULT 'open-meteo',
    CONSTRAINT pk_hava_durumu    PRIMARY KEY (olcum_id),
    CONSTRAINT uq_hava_ilce_saat UNIQUE (ilce_id, olcum_zamani),
    CONSTRAINT fk_hava_ilce      FOREIGN KEY (ilce_id)  REFERENCES ilce(ilce_id),
    CONSTRAINT fk_hava_kosul     FOREIGN KEY (wmo_kodu) REFERENCES hava_kosulu(wmo_kodu),
    CONSTRAINT ck_hava_sicaklik  CHECK (sicaklik_c BETWEEN -30 AND 55),
    CONSTRAINT ck_hava_yagis     CHECK (yagis_mm >= 0),
    CONSTRAINT ck_hava_ruzgar    CHECK (ruzgar_kmh >= 0)
);

-- 4.9 Yolcu sayımı (geçmiş doluluk verisi) – AYLIK RANGE PARTITION
--     Zaman serisi büyüdükçe sorgular sadece ilgili ayın bölümünü tarar.
CREATE TABLE yolcu_sayim (
    sayim_id        bigint GENERATED ALWAYS AS IDENTITY,
    sefer_id        bigint      NOT NULL,
    durak_id        integer     NOT NULL,
    olcum_zamani    timestamptz NOT NULL,
    binen           smallint    NOT NULL DEFAULT 0,
    inen            smallint    NOT NULL DEFAULT 0,
    aractaki_yolcu  smallint    NOT NULL,
    CONSTRAINT pk_yolcu_sayim    PRIMARY KEY (sayim_id, olcum_zamani),   -- bölüm anahtarı PK'ye dahil
    CONSTRAINT fk_sayim_sefer    FOREIGN KEY (sefer_id) REFERENCES sefer(sefer_id) ON DELETE CASCADE,
    CONSTRAINT fk_sayim_durak    FOREIGN KEY (durak_id) REFERENCES durak(durak_id),
    CONSTRAINT ck_sayim_binen    CHECK (binen >= 0),
    CONSTRAINT ck_sayim_inen     CHECK (inen  >= 0),
    CONSTRAINT ck_sayim_yolcu    CHECK (aractaki_yolcu >= 0)
) PARTITION BY RANGE (olcum_zamani);

CREATE TABLE yolcu_sayim_varsayilan PARTITION OF yolcu_sayim DEFAULT;

-- 4.10 Doluluk tahmini (gRPC tahmin servisi / ML modeli yazar)
CREATE TABLE doluluk_tahmini (
    tahmin_id     bigint GENERATED ALWAYS AS IDENTITY,
    sefer_id      bigint       NOT NULL,
    durak_id      integer      NOT NULL,
    tahmini_oran  d_oran       NOT NULL,
    guven_skoru   numeric(3,2),
    model_surumu  varchar(20)  NOT NULL,
    olusturma     timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_doluluk_tahmini PRIMARY KEY (tahmin_id),
    CONSTRAINT uq_tahmin          UNIQUE (sefer_id, durak_id, model_surumu),
    CONSTRAINT fk_tahmin_sefer    FOREIGN KEY (sefer_id) REFERENCES sefer(sefer_id) ON DELETE CASCADE,
    CONSTRAINT fk_tahmin_durak    FOREIGN KEY (durak_id) REFERENCES durak(durak_id),
    CONSTRAINT ck_tahmin_guven    CHECK (guven_skoru BETWEEN 0 AND 1)
);

-- 4.11 Kullanıcı
CREATE TABLE kullanici (
    kullanici_id  integer GENERATED ALWAYS AS IDENTITY,
    ad_soyad      varchar(100)   NOT NULL,
    eposta        d_eposta       NOT NULL,
    telefon       d_telefon,
    sifre_hash    text           NOT NULL,
    rol           kullanici_rolu NOT NULL DEFAULT 'yolcu',
    kayit_tarihi  timestamptz    NOT NULL DEFAULT now(),
    son_giris     timestamptz,
    aktif         boolean        NOT NULL DEFAULT true,
    CONSTRAINT pk_kullanici        PRIMARY KEY (kullanici_id),
    CONSTRAINT uq_kullanici_eposta UNIQUE (eposta),
    CONSTRAINT ck_kullanici_ad     CHECK (length(trim(ad_soyad)) >= 3),
    CONSTRAINT ck_kullanici_hash   CHECK (sifre_hash LIKE '$2%')        -- bcrypt formatı zorunlu
);

-- 4.12 Favori durak / hat
CREATE TABLE favori (
    favori_id     integer GENERATED ALWAYS AS IDENTITY,
    kullanici_id  integer     NOT NULL,
    durak_id      integer     NOT NULL,
    hat_id        integer,                       -- NULL: durağın tüm hatları
    etiket        varchar(30),
    eklenme       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_favori          PRIMARY KEY (favori_id),
    CONSTRAINT uq_favori          UNIQUE NULLS NOT DISTINCT (kullanici_id, durak_id, hat_id),
    CONSTRAINT fk_favori_kullanici FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    CONSTRAINT fk_favori_durak     FOREIGN KEY (durak_id)     REFERENCES durak(durak_id)         ON DELETE CASCADE,
    CONSTRAINT fk_favori_hat       FOREIGN KEY (hat_id)       REFERENCES hat(hat_id)             ON DELETE CASCADE
);

-- 4.13 Sorgu geçmişi (Uygulama akışı: durak/hat seçimi -> analiz -> öneri)
CREATE TABLE sorgu_gecmisi (
    sorgu_id           bigint GENERATED ALWAYS AS IDENTITY,
    kullanici_id       integer,
    durak_id           integer     NOT NULL,
    hat_id             integer,
    onerilen_sefer_id  bigint,
    sorgu_zamani       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_sorgu_gecmisi  PRIMARY KEY (sorgu_id),
    CONSTRAINT fk_sorgu_kullanici FOREIGN KEY (kullanici_id)      REFERENCES kullanici(kullanici_id) ON DELETE SET NULL,
    CONSTRAINT fk_sorgu_durak     FOREIGN KEY (durak_id)          REFERENCES durak(durak_id)         ON DELETE CASCADE,
    CONSTRAINT fk_sorgu_hat       FOREIGN KEY (hat_id)            REFERENCES hat(hat_id)             ON DELETE SET NULL,
    CONSTRAINT fk_sorgu_sefer     FOREIGN KEY (onerilen_sefer_id) REFERENCES sefer(sefer_id)         ON DELETE SET NULL
);

-- 4.14 Denetim (audit) kaydı – tetikleyicilerle doldurulur
CREATE TABLE denetim_log (
    log_id      bigint GENERATED ALWAYS AS IDENTITY,
    tablo_adi   text        NOT NULL,
    islem       varchar(6)  NOT NULL,
    kayit_id    text,
    eski_deger  jsonb,
    yeni_deger  jsonb,
    db_kullanici text       NOT NULL DEFAULT current_user,
    uyg_kullanici integer,                         -- JWT'den gelen kullanıcı (app.kullanici_id)
    zaman       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_denetim_log PRIMARY KEY (log_id),
    CONSTRAINT ck_denetim_islem CHECK (islem IN ('INSERT','UPDATE','DELETE'))
);

COMMENT ON TABLE yolcu_sayim      IS 'Durak bazlı yolcu sayımları; aylık partition. Doluluk oranı saklanmaz, araç kapasitesinden türetilir (3NF).';
COMMENT ON TABLE doluluk_tahmini  IS 'gRPC tahmin servisinin (ML) ürettiği sefer-durak doluluk tahminleri.';
COMMENT ON COLUMN kullanici.sifre_hash IS 'bcrypt (pgcrypto crypt/gen_salt bf). Uygulama rolü bu kolonu OKUYAMAZ.';
