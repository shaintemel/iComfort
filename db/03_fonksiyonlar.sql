-- =====================================================================
--  03_fonksiyonlar.sql : Kullanıcı tanımlı fonksiyonlar
--    fn_doluluk_seviyesi     – oranı etikete çevirir            (skaler, IMMUTABLE)
--    fn_mesafe_km            – iki koordinat arası haversine     (skaler, IMMUTABLE)
--    fn_maske_eposta / fn_maske_telefon / fn_maske_ad – veri maskeleme
--    fn_tahmini_doluluk      – sefer+durak için doluluk tahmini  (skaler, STABLE)
--    fn_alternatif_seferler  – daha boş alternatif sefer önerisi (tablo döndüren)
--    fn_yakin_duraklar       – konuma yakın duraklar             (tablo döndüren)
--    fn_kullanici_kaydet / fn_kullanici_dogrula – SECURITY DEFINER kimlik işlemleri
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- F1) Doluluk oranı -> seviye etiketi
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_doluluk_seviyesi(p_oran numeric)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
    SELECT CASE
             WHEN p_oran IS NULL  THEN 'Bilinmiyor'
             WHEN p_oran <  35    THEN 'Boş'
             WHEN p_oran <  60    THEN 'Rahat'
             WHEN p_oran <  85    THEN 'Kalabalık'
             ELSE                      'Çok Kalabalık'
           END;
$$;

-- ---------------------------------------------------------------------
-- F2) Haversine mesafe (km)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_mesafe_km(lat1 numeric, lon1 numeric, lat2 numeric, lon2 numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
    SELECT round((6371 * 2 * asin(sqrt(
              power(sin(radians(lat2 - lat1) / 2), 2) +
              cos(radians(lat1)) * cos(radians(lat2)) *
              power(sin(radians(lon2 - lon1) / 2), 2))))::numeric, 3);
$$;

-- ---------------------------------------------------------------------
-- F3) Maskeleme fonksiyonları
-- ---------------------------------------------------------------------
-- ahmet.yilmaz@mail.com -> ah**********@mail.com
CREATE OR REPLACE FUNCTION fn_maske_eposta(p_eposta text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
    SELECT CASE WHEN p_eposta IS NULL THEN NULL
                ELSE left(split_part(p_eposta, '@', 1), 2)
                     || repeat('*', greatest(length(split_part(p_eposta, '@', 1)) - 2, 3))
                     || '@' || split_part(p_eposta, '@', 2)
           END;
$$;

-- 05321234567 -> 0532*****67
CREATE OR REPLACE FUNCTION fn_maske_telefon(p_tel text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
    SELECT CASE WHEN p_tel IS NULL THEN NULL
                ELSE left(p_tel, 4) || repeat('*', 5) || right(p_tel, 2)
           END;
$$;

-- Ahmet Yılmaz -> A**** Y*****
CREATE OR REPLACE FUNCTION fn_maske_ad(p_ad text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
    SELECT string_agg(left(k, 1) || repeat('*', greatest(length(k) - 1, 1)), ' ')
    FROM regexp_split_to_table(p_ad, '\s+') AS k;
$$;

-- ---------------------------------------------------------------------
-- F4) Sefer + durak için tahmini doluluk (%)
--     1. öncelik : ML modelinin (gRPC servis) yazdığı en güncel tahmin
--     2. yedek   : geçmiş verinin saatlik ortalaması (materialized view)
--                  x hava durumu düzeltme katsayısı
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_tahmini_doluluk(p_sefer_id bigint, p_durak_id integer)
RETURNS numeric
LANGUAGE plpgsql STABLE
SET search_path = durak, public, pg_temp
AS $$
DECLARE
    v_oran      numeric;
    v_hat       integer;
    v_yon       char(1);
    v_varis     timestamptz;
    v_ilce      smallint;
    v_kategori  hava_kategori;
    v_katsayi   numeric := 1.0;
    v_yerel     timestamp;
BEGIN
    -- 1) Model tahmini
    SELECT t.tahmini_oran INTO v_oran
    FROM doluluk_tahmini t
    WHERE t.sefer_id = p_sefer_id AND t.durak_id = p_durak_id
    ORDER BY t.olusturma DESC
    LIMIT 1;

    IF v_oran IS NOT NULL THEN
        RETURN v_oran;
    END IF;

    -- 2) Seferin bu durağa varış zamanı
    SELECT s.hat_id, s.yon, s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk), d.ilce_id
      INTO v_hat, v_yon, v_varis, v_ilce
    FROM sefer s
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon AND hd.durak_id = p_durak_id
    JOIN durak d      ON d.durak_id = p_durak_id
    WHERE s.sefer_id = p_sefer_id;

    IF NOT FOUND THEN
        RETURN NULL;   -- durak bu seferin güzergâhında değil
    END IF;

    v_yerel := v_varis AT TIME ZONE 'Europe/Istanbul';

    -- 3) Geçmiş ortalama (gün tipi + saat)
    SELECT m.ort_oran INTO v_oran
    FROM mv_durak_saatlik_doluluk m
    WHERE m.hat_id = v_hat AND m.yon = v_yon AND m.durak_id = p_durak_id
      AND m.gun_tipi = CASE WHEN extract(isodow FROM v_yerel) >= 6 THEN 'hafta_sonu' ELSE 'hafta_ici' END
      AND m.saat = extract(hour FROM v_yerel)::smallint;

    IF v_oran IS NULL THEN
        RETURN NULL;
    END IF;

    -- 4) Hava durumu düzeltmesi
    SELECT hk.kategori INTO v_kategori
    FROM hava_durumu h
    JOIN hava_kosulu hk ON hk.wmo_kodu = h.wmo_kodu
    WHERE h.ilce_id = v_ilce
      AND h.olcum_zamani = date_trunc('hour', v_varis);

    v_katsayi := CASE v_kategori
                    WHEN 'yagmurlu' THEN 1.18
                    WHEN 'karli'    THEN 1.25
                    WHEN 'firtina'  THEN 1.20
                    WHEN 'sisli'    THEN 1.05
                    ELSE 1.0
                 END;

    RETURN round(least(v_oran * v_katsayi, 150), 2);
END;
$$;

-- Bekleme ve doluluk arasında ortak puan; düşük puan daha iyi seferdir.
CREATE OR REPLACE FUNCTION fn_sefer_puani(p_bekleme_dk integer, p_oran numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = durak, public
AS $$
    SELECT coalesce(p_bekleme_dk, 0) + 0.3 * coalesce(p_oran, 70);
$$;

-- ---------------------------------------------------------------------
-- F5) Alternatif sefer önerisi (uygulama akışının 3. adımı)
--     Durağa önümüzdeki p_pencere_dk içinde gelecek TÜM hatların seferlerini
--     doluluk tahminiyle listeler, konfor puanına göre en iyisini işaretler.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_alternatif_seferler(
    p_durak_id    integer,
    p_hat_id      integer     DEFAULT NULL,   -- kullanıcının bineceği hat (yoksa tümü)
    p_zaman       timestamptz DEFAULT now(),
    p_pencere_dk  integer     DEFAULT 60)
RETURNS TABLE (
    sefer_id      bigint,
    hat_kodu      varchar,
    hat_adi       varchar,
    yon           char(1),
    varis_zamani  timestamptz,
    bekleme_dk    integer,
    tahmini_oran  numeric,
    seviye        text,
    ayni_hat      boolean,
    konfor_puani  numeric,
    onerilen      boolean)
LANGUAGE plpgsql STABLE
SET search_path = durak, public, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM durak d WHERE d.durak_id = p_durak_id AND d.aktif) THEN
        RAISE EXCEPTION 'Durak bulunamadı veya pasif: %', p_durak_id USING ERRCODE = 'P0002';
    END IF;

    RETURN QUERY
    WITH aday AS (
        SELECT s.sefer_id,
               h.hat_kodu, h.hat_adi, s.yon,
               s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS varis,
               (p_hat_id IS NULL OR s.hat_id = p_hat_id)                   AS ayni
        FROM hat_durak hd
        JOIN hat   h ON h.hat_id = hd.hat_id AND h.aktif
        JOIN sefer s ON s.hat_id = hd.hat_id AND s.yon = hd.yon
                    AND s.durum IN ('planlandi','yolda')
                    -- kalkış aralığını sınırlayarak ix_sefer_hat_kalkis kullanılır
                    AND s.planlanan_kalkis BETWEEN p_zaman - make_interval(mins => hd.ort_varis_dk)
                                               AND p_zaman + make_interval(mins => p_pencere_dk)
        WHERE hd.durak_id = p_durak_id
          -- son durakta binmenin anlamı yok
          AND hd.sira_no < (SELECT max(x.sira_no) FROM hat_durak x
                            WHERE x.hat_id = hd.hat_id AND x.yon = hd.yon)
    ),
    puanli AS (
        SELECT a.*,
               greatest(ceil(extract(epoch FROM (a.varis - p_zaman)) / 60), 0)::int AS bekle,
               fn_tahmini_doluluk(a.sefer_id, p_durak_id)                          AS oran
        FROM aday a
        WHERE a.varis BETWEEN p_zaman AND p_zaman + make_interval(mins => p_pencere_dk)
    )
    SELECT p.sefer_id, p.hat_kodu, p.hat_adi, p.yon, p.varis, p.bekle,
           p.oran, fn_doluluk_seviyesi(p.oran), p.ayni,
           round(100 - fn_sefer_puani(p.bekle, p.oran)
                 - CASE WHEN p.ayni THEN 0 ELSE 5 END, 1) AS puan,
           (row_number() OVER (
               ORDER BY p.ayni DESC,
                        fn_sefer_puani(p.bekle, p.oran)
                          + CASE WHEN p.ayni THEN 0 ELSE 5 END,
                        p.varis) = 1) AS onerilen
    FROM puanli p
    ORDER BY p.varis;
END;
$$;

-- ---------------------------------------------------------------------
-- F6) Konuma yakın duraklar (Leaflet haritası için)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_yakin_duraklar(p_enlem numeric, p_boylam numeric, p_yaricap_km numeric DEFAULT 1.0)
RETURNS TABLE (durak_id integer, durak_kodu varchar, durak_adi varchar,
               enlem numeric, boylam numeric, mesafe_km numeric, hatlar text)
LANGUAGE sql STABLE
SET search_path = durak, public
AS $$
    SELECT d.durak_id, d.durak_kodu, d.durak_adi, d.enlem, d.boylam,
           fn_mesafe_km(p_enlem, p_boylam, d.enlem, d.boylam) AS mesafe,
           (SELECT string_agg(DISTINCT h.hat_kodu, ', ' ORDER BY h.hat_kodu)
              FROM hat_durak hd JOIN hat h ON h.hat_id = hd.hat_id
             WHERE hd.durak_id = d.durak_id)
    FROM durak d
    WHERE d.aktif
      -- 1 derece enlem ~ 111 km : kutu ön filtresi ix_durak_konum indeksini kullanır
      AND d.enlem  BETWEEN p_enlem  - p_yaricap_km / 111.0 AND p_enlem  + p_yaricap_km / 111.0
      AND d.boylam BETWEEN p_boylam - p_yaricap_km / 84.0  AND p_boylam + p_yaricap_km / 84.0
      AND fn_mesafe_km(p_enlem, p_boylam, d.enlem, d.boylam) <= p_yaricap_km
    ORDER BY mesafe;
$$;

-- ---------------------------------------------------------------------
-- F7) Kayıt ve kimlik doğrulama (SECURITY DEFINER)
--     Uygulama rolü kullanici.sifre_hash kolonunu göremez; doğrulamayı
--     tablo sahibinin yetkisiyle çalışan bu fonksiyonlar yapar.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_kullanici_kaydet(
    p_ad_soyad text, p_eposta text, p_sifre text, p_telefon text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
DECLARE v_id integer;
BEGIN
    IF length(p_sifre) < 8 THEN
        RAISE EXCEPTION 'Şifre en az 8 karakter olmalı' USING ERRCODE = '22023';
    END IF;

    INSERT INTO kullanici (ad_soyad, eposta, telefon, sifre_hash)
    VALUES (p_ad_soyad, p_eposta, p_telefon, crypt(p_sifre, gen_salt('bf', 10)))
    RETURNING kullanici_id INTO v_id;

    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'Bu e-posta zaten kayıtlı' USING ERRCODE = '23505';
END;
$$;

CREATE OR REPLACE FUNCTION fn_kullanici_dogrula(p_eposta text, p_sifre text)
RETURNS TABLE (kullanici_id integer, ad_soyad varchar, rol kullanici_rolu)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
BEGIN
    RETURN QUERY
    UPDATE kullanici k
       SET son_giris = now()
     WHERE k.eposta = p_eposta::citext
       AND k.aktif
       AND k.sifre_hash = crypt(p_sifre, k.sifre_hash)
    RETURNING k.kullanici_id, k.ad_soyad, k.rol;
END;
$$;
