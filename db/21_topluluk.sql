-- =====================================================================
--  21_topluluk.sql : Yolcu katkıları (yolculuk değerlendirmesi, hat yorumu)
--                    ve XP / rozet sistemi
--
--  Mevcut hiçbir tabloyu, fonksiyonu ya da yetkiyi değiştirmez; yalnızca
--  yeni nesneler ekler. Kurulumda kurulum.sql çalıştırır; var olan bir
--  veritabanına tek başına da uygulanabilir:
--      psql -U postgres -d icomfort -f 21_topluluk.sql
--
--  Tablolar
--    yolculuk_degerlendirme  Bindiği sefer için doluluk, trafik, puan, yorum
--    hat_yorum               Hat hakkında genel yorum (kullanıcı başına hatta bir)
--    rozet                   Rozet sözlüğü
--    kullanici_rozet         Kazanılan rozetler
--    xp_hareket              XP defteri (yalnızca tetikleyiciler yazar)
--
--  Güvenlik
--    * Uygulama rolü yalnızca kendi değerlendirme/yorumunu ekler (RLS).
--    * XP ve rozetleri SECURITY DEFINER tetikleyiciler yazar; uygulama
--      rolünün bu tablolara yazma yetkisi yoktur, kimse kendine XP veremez.
--    * Başkalarının yorumları maskeli adla (fn_maske_ad) görünür; durak
--      bildirimleri yalnızca toplu sayı olarak döner, kişi bilgisi içermez.
--
--  XP kuralları: yolculuk değerlendirmesi +10, hat yorumu (hatta ilk kez) +5,
--  günün ilk katkısı +5 bonus. Seviye = XP / 100 + 1.
-- =====================================================================
SET search_path = durak, public;

-- ---------------------------------------------------------------------
-- 1) Tablolar
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS yolculuk_degerlendirme (
    degerlendirme_id  bigint GENERATED ALWAYS AS IDENTITY,
    kullanici_id      integer      NOT NULL,
    sefer_id          bigint       NOT NULL,
    durak_id          integer      NOT NULL,          -- bindiği durak
    doluluk_seviyesi  smallint     NOT NULL,          -- 1 Boş, 2 Rahat, 3 Kalabalık, 4 Çok Kalabalık
    trafik_seviyesi   smallint     NOT NULL,          -- 1 Akıcı, 2 Yoğun, 3 Çok yoğun
    puan              smallint     NOT NULL,          -- 1–5
    yorum             varchar(280),
    olusturma         timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_yolculuk_degerlendirme PRIMARY KEY (degerlendirme_id),
    CONSTRAINT uq_degerlendirme_sefer    UNIQUE (kullanici_id, sefer_id),   -- bir sefer bir kez
    CONSTRAINT fk_degerlendirme_kullanici FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    CONSTRAINT fk_degerlendirme_sefer    FOREIGN KEY (sefer_id) REFERENCES sefer(sefer_id) ON DELETE CASCADE,
    CONSTRAINT fk_degerlendirme_durak    FOREIGN KEY (durak_id) REFERENCES durak(durak_id),
    CONSTRAINT ck_degerlendirme_doluluk  CHECK (doluluk_seviyesi BETWEEN 1 AND 4),
    CONSTRAINT ck_degerlendirme_trafik   CHECK (trafik_seviyesi BETWEEN 1 AND 3),
    CONSTRAINT ck_degerlendirme_puan     CHECK (puan BETWEEN 1 AND 5)
);
CREATE INDEX IF NOT EXISTS ix_degerlendirme_durak_zaman ON yolculuk_degerlendirme (durak_id, olusturma DESC);
CREATE INDEX IF NOT EXISTS ix_degerlendirme_kullanici   ON yolculuk_degerlendirme (kullanici_id, olusturma DESC);
CREATE INDEX IF NOT EXISTS ix_degerlendirme_sefer       ON yolculuk_degerlendirme (sefer_id);

CREATE TABLE IF NOT EXISTS hat_yorum (
    yorum_id      bigint GENERATED ALWAYS AS IDENTITY,
    kullanici_id  integer      NOT NULL,
    hat_id        integer      NOT NULL,
    puan          smallint     NOT NULL,
    metin         varchar(500),
    olusturma     timestamptz  NOT NULL DEFAULT now(),
    guncelleme    timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_hat_yorum           PRIMARY KEY (yorum_id),
    CONSTRAINT uq_hat_yorum_kullanici UNIQUE (kullanici_id, hat_id),        -- hatta bir yorum, güncellenebilir
    CONSTRAINT fk_hat_yorum_kullanici FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    CONSTRAINT fk_hat_yorum_hat       FOREIGN KEY (hat_id) REFERENCES hat(hat_id) ON DELETE CASCADE,
    CONSTRAINT ck_hat_yorum_puan      CHECK (puan BETWEEN 1 AND 5)
);
CREATE INDEX IF NOT EXISTS ix_hat_yorum_hat ON hat_yorum (hat_id, guncelleme DESC);

CREATE TABLE IF NOT EXISTS rozet (
    rozet_kodu  varchar(30)  NOT NULL,
    ad          varchar(60)  NOT NULL,
    aciklama    varchar(200) NOT NULL,
    sira        smallint     NOT NULL,
    CONSTRAINT pk_rozet PRIMARY KEY (rozet_kodu)
);

CREATE TABLE IF NOT EXISTS kullanici_rozet (
    kullanici_id  integer      NOT NULL,
    rozet_kodu    varchar(30)  NOT NULL,
    kazanma       timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_kullanici_rozet PRIMARY KEY (kullanici_id, rozet_kodu),
    CONSTRAINT fk_kr_kullanici    FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    CONSTRAINT fk_kr_rozet        FOREIGN KEY (rozet_kodu) REFERENCES rozet(rozet_kodu)
);

CREATE TABLE IF NOT EXISTS xp_hareket (
    hareket_id    bigint GENERATED ALWAYS AS IDENTITY,
    kullanici_id  integer      NOT NULL,
    kaynak        varchar(20)  NOT NULL,
    kaynak_id     bigint,
    xp            smallint     NOT NULL,
    olusturma     timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_xp_hareket   PRIMARY KEY (hareket_id),
    CONSTRAINT fk_xp_kullanici FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    -- *_bonus: günün ilk katkısı bonusu; kaynak_id o katkının kimliğidir (tablo, kaynak adından anlaşılır)
    CONSTRAINT ck_xp_kaynak    CHECK (kaynak IN ('yolculuk', 'hat_yorum', 'yolculuk_bonus', 'hat_yorum_bonus')),
    CONSTRAINT ck_xp_pozitif   CHECK (xp > 0)
);
CREATE INDEX IF NOT EXISTS ix_xp_kullanici ON xp_hareket (kullanici_id, olusturma DESC);

COMMENT ON TABLE yolculuk_degerlendirme IS 'Yolcunun bindiği sefer için bildirdiği doluluk, trafik, puan ve yorum.';
COMMENT ON TABLE hat_yorum              IS 'Hat hakkında genel yorum; kullanıcı başına hatta bir kayıt, güncellenebilir.';
COMMENT ON TABLE xp_hareket             IS 'XP defteri. Yalnızca fn_topluluk_odul tetikleyicisi yazar.';

INSERT INTO rozet (rozet_kodu, ad, aciklama, sira) VALUES
 ('ilk_yolculuk', 'İlk yolculuk',       'İlk yolculuk değerlendirmeni yaptın.',          1),
 ('ilk_yorum',    'İlk söz',            'İlk hat yorumunu yazdın.',                      2),
 ('kasif',        'Kâşif',              '5 farklı hatta yolculuk değerlendirdin.',        3),
 ('hafta_sonu',   'Hafta sonu gezgini', 'Hafta sonu 3 yolculuk değerlendirdin.',          4),
 ('duzenli',      'Düzenli yolcu',      '10 yolculuk değerlendirdin.',                    5),
 ('deneyimli',    'Deneyimli',          '5. seviyeye ulaştın (400 XP).',                  6)
ON CONFLICT (rozet_kodu) DO UPDATE SET ad = EXCLUDED.ad, aciklama = EXCLUDED.aciklama, sira = EXCLUDED.sira;

-- ---------------------------------------------------------------------
-- 2) Yardımcı fonksiyonlar
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_bildirim_seviye_adi(p_seviye smallint)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = durak, public
AS $$
    SELECT CASE p_seviye WHEN 1 THEN 'Boş' WHEN 2 THEN 'Rahat'
                         WHEN 3 THEN 'Kalabalık' WHEN 4 THEN 'Çok Kalabalık' END;
$$;

CREATE OR REPLACE FUNCTION fn_trafik_adi(p_seviye smallint)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = durak, public
AS $$
    SELECT CASE p_seviye WHEN 1 THEN 'Akıcı' WHEN 2 THEN 'Yoğun' WHEN 3 THEN 'Çok yoğun' END;
$$;

-- ---------------------------------------------------------------------
-- 3) Doğrulama: değerlendirme yalnızca gerçekten binilebilecek bir sefere
--    ve o seferin güzergâhındaki bir durağa yapılır.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_degerlendirme_dogrula()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
DECLARE
    v_varis  timestamptz;
    v_durum  sefer_durumu;
    v_bugun  integer;
BEGIN
    SELECT s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk), s.durum
      INTO v_varis, v_durum
    FROM sefer s
    JOIN hat_durak hd ON hd.hat_id = s.hat_id AND hd.yon = s.yon AND hd.durak_id = NEW.durak_id
    WHERE s.sefer_id = NEW.sefer_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Bu durak seçilen seferin güzergâhında değil' USING ERRCODE = '22023';
    END IF;
    IF v_durum = 'iptal' THEN
        RAISE EXCEPTION 'İptal edilen bir sefer değerlendirilemez' USING ERRCODE = '22023';
    END IF;
    IF v_varis > now() + interval '10 minutes' THEN
        RAISE EXCEPTION 'Sefer henüz durağa gelmedi; bindikten sonra değerlendirebilirsiniz' USING ERRCODE = '22023';
    END IF;
    IF v_varis < now() - interval '24 hours' THEN
        RAISE EXCEPTION 'Bu sefer değerlendirme için çok eski (en fazla 24 saat)' USING ERRCODE = '22023';
    END IF;

    -- XP toplamak için art arda kayıt açılmasın
    SELECT count(*) INTO v_bugun
    FROM yolculuk_degerlendirme
    WHERE kullanici_id = NEW.kullanici_id AND olusturma > now() - interval '24 hours';
    IF v_bugun >= 20 THEN
        RAISE EXCEPTION 'Son 24 saatte en fazla 20 yolculuk değerlendirilebilir' USING ERRCODE = '22023';
    END IF;

    NEW.olusturma := now();
    NEW.yorum := nullif(btrim(NEW.yorum), '');
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fn_hat_yorum_hazirla()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = durak, public, pg_temp
AS $$
BEGIN
    NEW.metin := nullif(btrim(NEW.metin), '');
    NEW.guncelleme := now();
    IF TG_OP = 'INSERT' THEN
        NEW.olusturma := now();
    ELSE
        NEW.olusturma := OLD.olusturma;
        NEW.kullanici_id := OLD.kullanici_id;   -- yorum başkasına devredilemez
        NEW.hat_id := OLD.hat_id;
    END IF;
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------
-- 4) Ödül: XP defterine yaz, günlük bonusu ve rozetleri ver
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_topluluk_odul()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
DECLARE
    v_kaynak  text;
    v_id      bigint;
    v_xp      smallint;
    v_k       integer := NEW.kullanici_id;
    v_bugun   date := (now() AT TIME ZONE 'Europe/Istanbul')::date;
    v_toplam  integer;
BEGIN
    -- NEW'in alanları tabloya göre değişir; olmayan alana dokunmamak için ayrı dallar
    IF TG_TABLE_NAME = 'yolculuk_degerlendirme' THEN
        v_kaynak := 'yolculuk';  v_id := NEW.degerlendirme_id; v_xp := 10;
    ELSE
        v_kaynak := 'hat_yorum'; v_id := NEW.yorum_id;         v_xp := 5;
    END IF;

    -- Günün ilk katkısı mı? (bu kayıttan önce bugün XP hareketi yoksa)
    IF NOT EXISTS (SELECT 1 FROM xp_hareket x
                   WHERE x.kullanici_id = v_k
                     AND (x.olusturma AT TIME ZONE 'Europe/Istanbul')::date = v_bugun) THEN
        INSERT INTO xp_hareket (kullanici_id, kaynak, kaynak_id, xp) VALUES (v_k, v_kaynak || '_bonus', v_id, 5);
    END IF;
    INSERT INTO xp_hareket (kullanici_id, kaynak, kaynak_id, xp) VALUES (v_k, v_kaynak, v_id, v_xp);

    -- Rozetler (kazanılmışsa tekrar verilmez)
    IF v_kaynak = 'yolculuk' THEN
        INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'ilk_yolculuk') ON CONFLICT DO NOTHING;

        IF (SELECT count(*) FROM yolculuk_degerlendirme WHERE kullanici_id = v_k) >= 10 THEN
            INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'duzenli') ON CONFLICT DO NOTHING;
        END IF;
        IF (SELECT count(DISTINCT s.hat_id) FROM yolculuk_degerlendirme y JOIN sefer s USING (sefer_id)
            WHERE y.kullanici_id = v_k) >= 5 THEN
            INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'kasif') ON CONFLICT DO NOTHING;
        END IF;
        IF (SELECT count(*) FROM yolculuk_degerlendirme
            WHERE kullanici_id = v_k
              AND extract(isodow FROM olusturma AT TIME ZONE 'Europe/Istanbul') >= 6) >= 3 THEN
            INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'hafta_sonu') ON CONFLICT DO NOTHING;
        END IF;
    ELSE
        INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'ilk_yorum') ON CONFLICT DO NOTHING;
    END IF;

    SELECT coalesce(sum(xp), 0) INTO v_toplam FROM xp_hareket WHERE kullanici_id = v_k;
    IF v_toplam >= 400 THEN
        INSERT INTO kullanici_rozet (kullanici_id, rozet_kodu) VALUES (v_k, 'deneyimli') ON CONFLICT DO NOTHING;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_degerlendirme_dogrula ON yolculuk_degerlendirme;
CREATE TRIGGER trg_degerlendirme_dogrula BEFORE INSERT ON yolculuk_degerlendirme
    FOR EACH ROW EXECUTE FUNCTION fn_degerlendirme_dogrula();
DROP TRIGGER IF EXISTS trg_degerlendirme_odul ON yolculuk_degerlendirme;
CREATE TRIGGER trg_degerlendirme_odul AFTER INSERT ON yolculuk_degerlendirme
    FOR EACH ROW EXECUTE FUNCTION fn_topluluk_odul();

DROP TRIGGER IF EXISTS trg_hat_yorum_hazirla ON hat_yorum;
CREATE TRIGGER trg_hat_yorum_hazirla BEFORE INSERT OR UPDATE ON hat_yorum
    FOR EACH ROW EXECUTE FUNCTION fn_hat_yorum_hazirla();
DROP TRIGGER IF EXISTS trg_hat_yorum_odul ON hat_yorum;
CREATE TRIGGER trg_hat_yorum_odul AFTER INSERT ON hat_yorum      -- güncelleme XP vermez
    FOR EACH ROW EXECUTE FUNCTION fn_topluluk_odul();

-- ---------------------------------------------------------------------
-- 5) Durakta son N dakikanın yolcu bildirimleri (yalnızca toplu sayılar)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_durak_yolcu_bildirimi(p_durak_id integer, p_dakika integer DEFAULT 30)
RETURNS TABLE (
    hat_kodu           varchar,
    bildirim_sayisi    integer,
    ort_doluluk        numeric,
    baskin_doluluk     text,
    baskin_trafik      text,
    son_bildirim       timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
    SELECT h.hat_kodu,
           count(*)::integer,
           round(avg(y.doluluk_seviyesi), 2),
           fn_bildirim_seviye_adi(mode() WITHIN GROUP (ORDER BY y.doluluk_seviyesi)),
           fn_trafik_adi(mode() WITHIN GROUP (ORDER BY y.trafik_seviyesi)),
           max(y.olusturma)
    FROM yolculuk_degerlendirme y
    JOIN sefer s ON s.sefer_id = y.sefer_id
    JOIN hat h   ON h.hat_id = s.hat_id
    WHERE y.durak_id = p_durak_id
      AND y.olusturma > now() - make_interval(mins => least(greatest(coalesce(p_dakika, 30), 5), 240))
    GROUP BY h.hat_kodu
    ORDER BY h.hat_kodu;
$$;

-- ---------------------------------------------------------------------
-- 6) View'lar
-- ---------------------------------------------------------------------
-- Herkese açık hat yorumları: yazar adı maskeli, kullanici_id yok
CREATE OR REPLACE VIEW v_hat_yorumlari AS
SELECT y.yorum_id, h.hat_id, h.hat_kodu, y.puan, y.metin,
       fn_maske_ad(k.ad_soyad)                                                         AS yazar,
       y.olusturma, y.guncelleme,
       (y.kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer) AS benim
FROM hat_yorum y
JOIN hat h       ON h.hat_id = y.hat_id
JOIN kullanici k ON k.kullanici_id = y.kullanici_id;

-- Hat bazında puan özeti (yorumlar + yolculuk değerlendirmeleri)
CREATE OR REPLACE VIEW v_hat_puan_ozeti AS
SELECT h.hat_id, h.hat_kodu,
       (SELECT count(*)::integer      FROM hat_yorum y WHERE y.hat_id = h.hat_id)                AS yorum_sayisi,
       (SELECT round(avg(puan), 2)    FROM hat_yorum y WHERE y.hat_id = h.hat_id)                AS ort_yorum_puani,
       (SELECT count(*)::integer      FROM yolculuk_degerlendirme d JOIN sefer s USING (sefer_id)
         WHERE s.hat_id = h.hat_id)                                                              AS yolculuk_sayisi,
       (SELECT round(avg(d.puan), 2)  FROM yolculuk_degerlendirme d JOIN sefer s USING (sefer_id)
         WHERE s.hat_id = h.hat_id)                                                              AS ort_yolculuk_puani
FROM hat h
WHERE h.aktif;

-- Oturumdaki kullanıcının profili (RLS: yalnızca kendi satırları)
CREATE OR REPLACE VIEW v_benim_profilim WITH (security_invoker = true) AS
SELECT k.kullanici_id, k.ad_soyad, k.kayit_tarihi,
       x.toplam_xp,
       x.toplam_xp / 100 + 1                          AS seviye,
       x.toplam_xp % 100                              AS seviye_ici_xp,
       100                                            AS seviye_xp,
       (SELECT count(*)::integer FROM yolculuk_degerlendirme d WHERE d.kullanici_id = k.kullanici_id) AS yolculuk_sayisi,
       (SELECT count(*)::integer FROM hat_yorum y WHERE y.kullanici_id = k.kullanici_id)              AS yorum_sayisi,
       (SELECT count(*)::integer FROM kullanici_rozet r WHERE r.kullanici_id = k.kullanici_id)        AS rozet_sayisi
FROM kullanici k
CROSS JOIN LATERAL (SELECT coalesce(sum(xp), 0)::integer AS toplam_xp
                    FROM xp_hareket h WHERE h.kullanici_id = k.kullanici_id) x
WHERE k.kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer;

-- Tüm rozetler; oturumdaki kullanıcının kazandıkları işaretli
CREATE OR REPLACE VIEW v_benim_rozetlerim WITH (security_invoker = true) AS
SELECT r.rozet_kodu, r.ad, r.aciklama, r.sira,
       kr.kazanma IS NOT NULL AS kazanildi, kr.kazanma
FROM rozet r
LEFT JOIN kullanici_rozet kr
       ON kr.rozet_kodu = r.rozet_kodu
      AND kr.kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer;

-- Oturumdaki kullanıcının katkıları ve kazandığı XP
CREATE OR REPLACE VIEW v_benim_katkilarim WITH (security_invoker = true) AS
SELECT 'yolculuk'::text AS tur, d.degerlendirme_id AS kayit_id, h.hat_kodu, dr.durak_adi,
       d.puan, fn_bildirim_seviye_adi(d.doluluk_seviyesi) AS doluluk, fn_trafik_adi(d.trafik_seviyesi) AS trafik,
       d.yorum AS metin, d.olusturma,
       (SELECT coalesce(sum(xp), 0)::integer FROM xp_hareket x
         WHERE x.kullanici_id = d.kullanici_id AND x.kaynak_id = d.degerlendirme_id
           AND x.kaynak IN ('yolculuk', 'yolculuk_bonus')) AS xp
FROM yolculuk_degerlendirme d
JOIN sefer s  ON s.sefer_id = d.sefer_id
JOIN hat h    ON h.hat_id = s.hat_id
JOIN durak dr ON dr.durak_id = d.durak_id
UNION ALL
SELECT 'hat_yorum', y.yorum_id, h.hat_kodu, NULL, y.puan, NULL, NULL, y.metin, y.olusturma,
       (SELECT coalesce(sum(xp), 0)::integer FROM xp_hareket x
         WHERE x.kullanici_id = y.kullanici_id AND x.kaynak_id = y.yorum_id
           AND x.kaynak IN ('hat_yorum', 'hat_yorum_bonus'))
FROM hat_yorum y
JOIN hat h ON h.hat_id = y.hat_id;

-- Analiz: yolcu bildirimi ile modelin/veritabanının tahmini ne kadar uyuşuyor?
CREATE OR REPLACE VIEW v_bildirim_tahmin_karsilastirma AS
SELECT d.degerlendirme_id, h.hat_kodu, d.durak_id, d.sefer_id, d.olusturma,
       fn_bildirim_seviye_adi(d.doluluk_seviyesi)              AS bildirilen_seviye,
       t.oran                                                  AS tahmini_oran,
       fn_doluluk_seviyesi(t.oran)                             AS tahmin_seviyesi,
       fn_bildirim_seviye_adi(d.doluluk_seviyesi) = fn_doluluk_seviyesi(t.oran) AS uyumlu
FROM yolculuk_degerlendirme d
JOIN sefer s ON s.sefer_id = d.sefer_id
JOIN hat h   ON h.hat_id = s.hat_id
CROSS JOIN LATERAL (SELECT fn_tahmini_doluluk(d.sefer_id, d.durak_id) AS oran) t;

-- ---------------------------------------------------------------------
-- 7) Yetkiler ve satır güvenliği
-- ---------------------------------------------------------------------
REVOKE ALL ON yolculuk_degerlendirme, hat_yorum, rozet, kullanici_rozet, xp_hareket FROM PUBLIC;
REVOKE ALL ON v_hat_yorumlari, v_hat_puan_ozeti, v_benim_profilim, v_benim_rozetlerim,
              v_benim_katkilarim, v_bildirim_tahmin_karsilastirma FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_bildirim_seviye_adi(smallint), fn_trafik_adi(smallint),
                       fn_degerlendirme_dogrula(), fn_hat_yorum_hazirla(), fn_topluluk_odul(),
                       fn_durak_yolcu_bildirimi(integer, integer) FROM PUBLIC;

-- Uygulama (gateway): kendi kayıtlarını ekler/okur; XP ve rozet tablolarını yalnızca okur
GRANT SELECT, INSERT          ON yolculuk_degerlendirme TO rol_uygulama;
GRANT SELECT, INSERT, UPDATE  ON hat_yorum              TO rol_uygulama;
GRANT SELECT                  ON rozet, kullanici_rozet, xp_hareket TO rol_uygulama;
GRANT SELECT ON v_hat_yorumlari, v_hat_puan_ozeti, v_benim_profilim, v_benim_rozetlerim, v_benim_katkilarim
    TO rol_uygulama;
GRANT EXECUTE ON FUNCTION fn_durak_yolcu_bildirimi(integer, integer),
                          fn_bildirim_seviye_adi(smallint), fn_trafik_adi(smallint),
                          fn_maske_ad(text)
    TO rol_uygulama;

-- Operatör: yorumları okur ve uygunsuz olanı siler (moderasyon)
GRANT SELECT, DELETE ON hat_yorum TO rol_operator;
GRANT SELECT ON v_hat_yorumlari, v_hat_puan_ozeti TO rol_operator;
GRANT EXECUTE ON FUNCTION fn_maske_ad(text) TO rol_operator;

-- Analist ve ML servisi: bildirim ile tahmini karşılaştırır (kişi bilgisi yok)
GRANT SELECT ON v_hat_puan_ozeti, v_bildirim_tahmin_karsilastirma TO rol_analist, rol_ml_servis;
GRANT EXECUTE ON FUNCTION fn_bildirim_seviye_adi(smallint), fn_doluluk_seviyesi(numeric),
                          fn_tahmini_doluluk(bigint, integer)
    TO rol_analist, rol_ml_servis;

-- Yönetici: hepsi
GRANT ALL ON yolculuk_degerlendirme, hat_yorum, rozet, kullanici_rozet, xp_hareket TO rol_admin;
GRANT SELECT ON v_hat_yorumlari, v_hat_puan_ozeti, v_benim_profilim, v_benim_rozetlerim,
                v_benim_katkilarim, v_bildirim_tahmin_karsilastirma TO rol_admin;

ALTER TABLE yolculuk_degerlendirme ENABLE ROW LEVEL SECURITY;
ALTER TABLE hat_yorum              ENABLE ROW LEVEL SECURITY;
ALTER TABLE kullanici_rozet        ENABLE ROW LEVEL SECURITY;
ALTER TABLE xp_hareket             ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_degerlendirme_sahip ON yolculuk_degerlendirme;
CREATE POLICY p_degerlendirme_sahip ON yolculuk_degerlendirme
    FOR ALL TO rol_uygulama
    USING      (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer)
    WITH CHECK (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);
DROP POLICY IF EXISTS p_degerlendirme_admin ON yolculuk_degerlendirme;
CREATE POLICY p_degerlendirme_admin ON yolculuk_degerlendirme
    FOR ALL TO rol_admin USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS p_hat_yorum_sahip ON hat_yorum;
CREATE POLICY p_hat_yorum_sahip ON hat_yorum
    FOR ALL TO rol_uygulama
    USING      (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer)
    WITH CHECK (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);
DROP POLICY IF EXISTS p_hat_yorum_moderasyon ON hat_yorum;
CREATE POLICY p_hat_yorum_moderasyon ON hat_yorum
    FOR ALL TO rol_operator, rol_admin USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS p_kullanici_rozet_sahip ON kullanici_rozet;
CREATE POLICY p_kullanici_rozet_sahip ON kullanici_rozet
    FOR SELECT TO rol_uygulama
    USING (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);
DROP POLICY IF EXISTS p_kullanici_rozet_admin ON kullanici_rozet;
CREATE POLICY p_kullanici_rozet_admin ON kullanici_rozet
    FOR ALL TO rol_admin USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS p_xp_sahip ON xp_hareket;
CREATE POLICY p_xp_sahip ON xp_hareket
    FOR SELECT TO rol_uygulama
    USING (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);
DROP POLICY IF EXISTS p_xp_admin ON xp_hareket;
CREATE POLICY p_xp_admin ON xp_hareket
    FOR ALL TO rol_admin USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------
-- 8) Demo katkıları: yalnızca demo hesapları varsa (08_ornek_veri.sql) ve
--    henüz hiç katkı yoksa. Gerçek veri modunda hesaplar bu betikten sonra
--    açıldığı için atlanır.
-- ---------------------------------------------------------------------
DO $$
DECLARE
    v_ayse integer; v_can integer; v_elif integer;
BEGIN
    SELECT kullanici_id INTO v_ayse FROM kullanici WHERE eposta = 'ayse.demir@example.com';
    SELECT kullanici_id INTO v_can  FROM kullanici WHERE eposta = 'can.yildiz@example.com';
    SELECT kullanici_id INTO v_elif FROM kullanici WHERE eposta = 'elif.kaya@example.com';
    IF v_ayse IS NULL OR EXISTS (SELECT 1 FROM hat_yorum) OR EXISTS (SELECT 1 FROM yolculuk_degerlendirme) THEN
        RETURN;
    END IF;

    INSERT INTO hat_yorum (kullanici_id, hat_id, puan, metin)
    SELECT v.k, h.hat_id, v.puan, v.metin
    FROM (VALUES
        (v_ayse, '34',  3, 'Sabah 8 civarı Söğütlüçeşme''den binmek çok zor, 10 dakika sonrası belirgin şekilde rahat.'),
        (v_can,  '14M', 4, 'Genelde zamanında geliyor, akşam saatlerinde kalabalık.'),
        (v_elif, 'T4',  5, 'Temiz ve sık sefer var, öğle saatlerinde oturacak yer buluyorum.'),
        (v_can,  '34',  2, 'Yağmurlu günlerde duraklar çok kalabalık oluyor.')
    ) AS v(k, hat, puan, metin)
    JOIN hat h ON h.hat_kodu = v.hat
    WHERE v.k IS NOT NULL;

    -- Son iki saatte durağa gelmiş seferler için birkaç yolcu bildirimi
    INSERT INTO yolculuk_degerlendirme (kullanici_id, sefer_id, durak_id, doluluk_seviyesi, trafik_seviyesi, puan, yorum)
    SELECT DISTINCT ON (x.k) x.k, x.sefer_id, x.durak_id, x.dol, x.tra, x.puan, x.yorum
    FROM (
        SELECT v.k, s.sefer_id, hd.durak_id, v.dol, v.tra, v.puan, v.yorum,
               s.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS varis
        FROM (VALUES (v_ayse, '34', 'KDK02', 3::smallint, 2::smallint, 3::smallint, 'Ayakta yolculuk ettim ama ilerledi.'),
                     (v_can,  '12', 'KDK01', 2::smallint, 1::smallint, 4::smallint, NULL),
                     (v_elif, 'T4', 'BSK02', 1::smallint, 1::smallint, 5::smallint, 'Oturacak çok yer vardı.')) AS v(k, hat, durak, dol, tra, puan, yorum)
        JOIN hat h       ON h.hat_kodu = v.hat
        JOIN durak d     ON d.durak_kodu = v.durak
        JOIN hat_durak hd ON hd.hat_id = h.hat_id AND hd.durak_id = d.durak_id
        JOIN sefer s     ON s.hat_id = h.hat_id AND s.yon = hd.yon AND s.durum <> 'iptal'
        WHERE v.k IS NOT NULL
    ) x
    WHERE x.varis BETWEEN now() - interval '2 hours' AND now()
    ORDER BY x.k, x.varis DESC;
END $$;
