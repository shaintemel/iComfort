-- =====================================================================
-- 23_durak_yorum.sql — Durak yorumları
-- Yolcu, hat seçmeden doğrudan durağa puan ve yorum bırakır.
--   durak_yorum          Kullanıcı başına durakta bir yorum (güncellenebilir)
--   v_durak_yorumlari    Herkese açık liste; yazar adı maskeli
--   v_durak_puan_ozeti   Durak bazında yorum sayısı ve ortalama puan
-- Durak yorumu XP vermez; XP kuralları 21_topluluk.sql'dedir.
-- Önkoşul: 21_topluluk.sql. Tekrar çalıştırmak güvenlidir.
-- =====================================================================
SET client_encoding = 'UTF8';
SET search_path = durak, public;

BEGIN;

CREATE TABLE IF NOT EXISTS durak_yorum (
    yorum_id      bigint GENERATED ALWAYS AS IDENTITY,
    kullanici_id  integer      NOT NULL,
    durak_id      integer      NOT NULL,
    puan          smallint     NOT NULL,
    metin         varchar(500),
    olusturma     timestamptz  NOT NULL DEFAULT now(),
    guncelleme    timestamptz  NOT NULL DEFAULT now(),
    CONSTRAINT pk_durak_yorum           PRIMARY KEY (yorum_id),
    CONSTRAINT uq_durak_yorum_kullanici UNIQUE (kullanici_id, durak_id),
    CONSTRAINT fk_durak_yorum_kullanici FOREIGN KEY (kullanici_id) REFERENCES kullanici(kullanici_id) ON DELETE CASCADE,
    CONSTRAINT fk_durak_yorum_durak     FOREIGN KEY (durak_id) REFERENCES durak(durak_id) ON DELETE CASCADE,
    CONSTRAINT ck_durak_yorum_puan      CHECK (puan BETWEEN 1 AND 5)
);
CREATE INDEX IF NOT EXISTS ix_durak_yorum_durak ON durak_yorum (durak_id, guncelleme DESC);
COMMENT ON TABLE durak_yorum IS 'Durak hakkında yorum; kullanıcı başına durakta bir kayıt, güncellenebilir.';

CREATE OR REPLACE FUNCTION fn_durak_yorum_hazirla()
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
        NEW.durak_id := OLD.durak_id;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_durak_yorum_hazirla ON durak_yorum;
CREATE TRIGGER trg_durak_yorum_hazirla BEFORE INSERT OR UPDATE ON durak_yorum
    FOR EACH ROW EXECUTE FUNCTION fn_durak_yorum_hazirla();

CREATE OR REPLACE VIEW v_durak_yorumlari AS
SELECT y.yorum_id, y.durak_id, y.puan, y.metin,
       fn_maske_ad(k.ad_soyad)                                                           AS yazar,
       y.olusturma, y.guncelleme,
       (y.kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer) AS benim
FROM durak_yorum y
JOIN kullanici k ON k.kullanici_id = y.kullanici_id;

CREATE OR REPLACE VIEW v_durak_puan_ozeti AS
SELECT d.durak_id, d.durak_adi,
       count(y.yorum_id)::integer AS yorum_sayisi,
       round(avg(y.puan), 2)      AS ort_yorum_puani
FROM durak d
LEFT JOIN durak_yorum y ON y.durak_id = d.durak_id
GROUP BY d.durak_id, d.durak_adi;

-- Yetkiler ve satır güvenliği: 21_topluluk.sql'deki hat_yorum ile aynı kurallar
REVOKE ALL ON durak_yorum, v_durak_yorumlari, v_durak_puan_ozeti FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_durak_yorum_hazirla() FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON durak_yorum TO rol_uygulama;
GRANT SELECT, DELETE         ON durak_yorum TO rol_operator;
GRANT ALL                    ON durak_yorum TO rol_admin;
GRANT SELECT ON v_durak_yorumlari, v_durak_puan_ozeti TO rol_uygulama, rol_operator, rol_admin;
GRANT SELECT ON v_durak_puan_ozeti TO rol_analist, rol_ml_servis;

ALTER TABLE durak_yorum ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_durak_yorum_sahip ON durak_yorum;
CREATE POLICY p_durak_yorum_sahip ON durak_yorum
    FOR ALL TO rol_uygulama
    USING      (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer)
    WITH CHECK (kullanici_id = nullif(current_setting('app.kullanici_id', true), '')::integer);
DROP POLICY IF EXISTS p_durak_yorum_moderasyon ON durak_yorum;
CREATE POLICY p_durak_yorum_moderasyon ON durak_yorum
    FOR ALL TO rol_operator, rol_admin USING (true) WITH CHECK (true);

COMMIT;
