-- iComfort – Katman 1 (Veri / Operasyonel) PostgreSQL şeması
-- Tüm zaman damgaları İstanbul yerel saati (timestamp without time zone).
-- Tekrar çalıştırılabilir: tablolar yoksa oluşturur, varsa dokunmaz.

CREATE SCHEMA IF NOT EXISTS icomfort;
SET search_path TO icomfort;

-- ---------------------------------------------------------------- referans
CREATE TABLE IF NOT EXISTS hat (
    hat_kodu          text PRIMARY KEY,           -- 34, 34A, 500T, 14M, 15F ...
    hat_adi           text,
    tarife            text,
    hat_uzunlugu_km   numeric(8,3),
    sefer_suresi_dk   numeric(8,2),
    grup              text NOT NULL,              -- METROBUS (tüm 34* varyantları) ya da hat kodunun kendisi
    arac_tipi         text NOT NULL,              -- metrobus | otobus
    kapasite          integer NOT NULL,           -- araç başına kişi (VARSAYIM, bkz. README)
    devir_katsayisi   numeric(4,2) NOT NULL,      -- bir sefer boyunca koltuğun kaç kez el değiştirdiği (VARSAYIM)
    hava_noktasi      text NOT NULL               -- hava_saatlik.nokta ile eşleşir
);

CREATE TABLE IF NOT EXISTS durak (
    gtfs_stop_id      text PRIMARY KEY,
    durak_kodu        text,                       -- İETT durak kodu (GTFS stop_code); benzersiz değil
    durak_adi         text,
    yon_aciklama      text,
    lat               double precision,
    lon               double precision
);
CREATE INDEX IF NOT EXISTS ix_durak_kodu ON durak (durak_kodu);

CREATE TABLE IF NOT EXISTS hat_durak (                -- İETT DurakDetay_GYY: hattın sıralı durakları
    hat_kodu          text NOT NULL REFERENCES hat,
    yon               char(1) NOT NULL,           -- G (gidiş) / D (dönüş)
    sira              integer NOT NULL,
    durak_kodu        text NOT NULL,
    durak_adi         text,
    lat               double precision,
    lon               double precision,
    durak_tipi        text,
    ilce              text,
    PRIMARY KEY (hat_kodu, yon, sira)
);

CREATE TABLE IF NOT EXISTS guzergah (                 -- GTFS routes (hat varyantları)
    route_id          text PRIMARY KEY,
    hat_kodu          text NOT NULL REFERENCES hat,
    guzergah_kodu     text NOT NULL,              -- ör. 500T_D_D0
    guzergah_adi      text,
    aciklama          text
);
CREATE INDEX IF NOT EXISTS ix_guzergah_hat ON guzergah (hat_kodu);

CREATE TABLE IF NOT EXISTS gtfs_takvim (
    service_id        text PRIMARY KEY,
    ad                text,
    gun_tipi          char(1),                    -- I / C / P
    baslangic         date,
    bitis             date
);

CREATE TABLE IF NOT EXISTS gtfs_sefer (
    trip_id           text PRIMARY KEY,
    route_id          text NOT NULL REFERENCES guzergah,
    service_id        text REFERENCES gtfs_takvim,
    hedef             text,
    yon               smallint
);
CREATE INDEX IF NOT EXISTS ix_gtfs_sefer_route ON gtfs_sefer (route_id);

CREATE TABLE IF NOT EXISTS gtfs_durak_saati (
    trip_id           text NOT NULL REFERENCES gtfs_sefer,
    sira              integer NOT NULL,
    gtfs_stop_id      text NOT NULL REFERENCES durak,
    varis             interval,                   -- GTFS 24:00 üstü saatlere izin verir
    kalkis            interval,
    zaman_noktasi     boolean,
    PRIMARY KEY (trip_id, sira)
);
CREATE INDEX IF NOT EXISTS ix_gds_stop ON gtfs_durak_saati (gtfs_stop_id);

CREATE TABLE IF NOT EXISTS planli_sefer (             -- İETT PlanlananSeferSaati (güncel tarife)
    id                bigserial PRIMARY KEY,
    hat_kodu          text NOT NULL REFERENCES hat,
    guzergah_kodu     text,
    yon               char(1),
    gun_tipi          char(1) NOT NULL,           -- I / C / P
    servis_tipi       text,
    kalkis            time NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_planli_hat ON planli_sefer (hat_kodu, gun_tipi, kalkis);

-- ---------------------------------------------------------------- geçmiş
CREATE TABLE IF NOT EXISTS saatlik_yolcu (            -- İBB Saatlik Toplu Ulaşım (BELBİM), hatlara süzülmüş
    tarih             date NOT NULL,
    saat              smallint NOT NULL CHECK (saat BETWEEN 0 AND 23),
    hat_kodu          text NOT NULL,
    aktarma_tipi      text NOT NULL,              -- Normal / Aktarma
    kart_tipi         text NOT NULL,              -- TAM, INDIRIMLI1 ... (BILINMIYOR = kaynakta boş)
    binis             integer NOT NULL,           -- number_of_passage
    yolcu             integer NOT NULL,           -- number_of_passenger (tekil kart)
    PRIMARY KEY (tarih, saat, hat_kodu, aktarma_tipi, kart_tipi)
);
CREATE INDEX IF NOT EXISTS ix_saatlik_hat ON saatlik_yolcu (hat_kodu, tarih);

CREATE TABLE IF NOT EXISTS gunluk_yolculuk (          -- ibb360 GetIettYolculukHat (en yoğun 50 hat)
    tarih             date NOT NULL,
    hat_kodu          text NOT NULL,
    sira              smallint,
    yolculuk          integer NOT NULL,
    PRIMARY KEY (tarih, hat_kodu)
);

CREATE TABLE IF NOT EXISTS sefer_arsiv (              -- ibb360 GetIettArsivGorev
    gorev_id          bigint PRIMARY KEY,
    tarih             date NOT NULL,
    hat_kodu          text NOT NULL,
    guzergah_kodu     text,
    kapi_no           text,
    durum             text,                       -- T, I, YK, B
    planlanan_baslangic  timestamp,
    duzenlenen_baslangic timestamp,
    baslama           timestamp,
    bitis             timestamp
);
CREATE INDEX IF NOT EXISTS ix_sefer_arsiv_hat ON sefer_arsiv (hat_kodu, tarih);

CREATE TABLE IF NOT EXISTS hava_saatlik (             -- Open-Meteo archive + forecast
    nokta             text NOT NULL,
    zaman             timestamp NOT NULL,
    sicaklik          real,
    hissedilen        real,
    nem               smallint,
    yagis_mm          real,
    yagmur_mm         real,
    kar_cm            real,
    ruzgar_kmh        real,
    hava_kodu         smallint,                   -- WMO kodu
    bulut             smallint,
    PRIMARY KEY (nokta, zaman)
);

-- ---------------------------------------------------------------- canlı
CREATE TABLE IF NOT EXISTS canli_arac_konum (         -- GetHatOtoKonum_json, ~30 sn'de bir
    id                bigserial PRIMARY KEY,
    sorgu_zamani      timestamp NOT NULL,
    hat_kodu          text NOT NULL,
    kapi_no           text NOT NULL,
    lat               double precision,
    lon               double precision,
    guzergah_kodu     text,
    yon               text,
    son_konum_zamani  timestamp,
    yakin_durak_kodu  text,
    UNIQUE (kapi_no, son_konum_zamani)            -- aynı ölçümü iki kez yazma
);
CREATE INDEX IF NOT EXISTS ix_canli_konum_hat ON canli_arac_konum (hat_kodu, son_konum_zamani DESC);

CREATE TABLE IF NOT EXISTS canli_hava (
    sorgu_zamani      timestamp NOT NULL,
    nokta             text NOT NULL,
    olcum_zamani      timestamp,
    sicaklik          real,
    hissedilen        real,
    nem               smallint,
    yagis_mm          real,
    yagmur_mm         real,
    ruzgar_kmh        real,
    hava_kodu         smallint,
    bulut             smallint,
    PRIMARY KEY (nokta, sorgu_zamani)
);

CREATE TABLE IF NOT EXISTS duyuru (                   -- GetDuyurular_json
    id                bigserial PRIMARY KEY,
    ilk_gorulme       timestamp NOT NULL,
    hat_kodu          text,
    tip               text,
    guncelleme        text,
    mesaj             text NOT NULL,
    UNIQUE (hat_kodu, guncelleme, mesaj)
);
