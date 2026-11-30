-- =====================================================================
--  06_tetikleyiciler.sql : Denetim (audit) tetikleyicileri
--  Kim, neyi, ne zaman değiştirdi? Şifre hash'i log'a asla yazılmaz.
-- =====================================================================
SET search_path = durak, public;

CREATE OR REPLACE FUNCTION fn_denetim_tetik()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = durak, public, pg_temp
AS $$
DECLARE
    v_eski jsonb;
    v_yeni jsonb;
    v_pk   text := TG_ARGV[0];
BEGIN
    IF TG_OP IN ('UPDATE','DELETE') THEN v_eski := to_jsonb(OLD) - 'sifre_hash'; END IF;
    IF TG_OP IN ('INSERT','UPDATE') THEN v_yeni := to_jsonb(NEW) - 'sifre_hash'; END IF;

    -- Sadece son_giris değiştiyse loglama (gürültü)
    IF TG_OP = 'UPDATE' AND (v_eski - 'son_giris') = (v_yeni - 'son_giris') THEN
        RETURN NEW;
    END IF;

    INSERT INTO denetim_log (tablo_adi, islem, kayit_id, eski_deger, yeni_deger, uyg_kullanici)
    VALUES (TG_TABLE_NAME, TG_OP,
            coalesce(v_yeni, v_eski) ->> v_pk,
            v_eski, v_yeni,
            nullif(current_setting('app.kullanici_id', true), '')::integer);

    RETURN coalesce(NEW, OLD);
END;
$$;

CREATE TRIGGER tg_kullanici_denetim
AFTER INSERT OR UPDATE OR DELETE ON kullanici
FOR EACH ROW EXECUTE FUNCTION fn_denetim_tetik('kullanici_id');

CREATE TRIGGER tg_arac_denetim
AFTER INSERT OR UPDATE OR DELETE ON arac
FOR EACH ROW EXECUTE FUNCTION fn_denetim_tetik('arac_id');

-- Seferlerde sadece araç/saat değişikliği, iptal ve silme izlenir
-- (toplu planlama ve her duraktaki durum ilerlemesi log'u şişirmesin)
CREATE TRIGGER tg_sefer_denetim_guncelle
AFTER UPDATE ON sefer
FOR EACH ROW
WHEN (OLD.arac_id IS DISTINCT FROM NEW.arac_id
      OR OLD.planlanan_kalkis IS DISTINCT FROM NEW.planlanan_kalkis
      OR (NEW.durum = 'iptal' AND OLD.durum <> 'iptal'))
EXECUTE FUNCTION fn_denetim_tetik('sefer_id');

CREATE TRIGGER tg_sefer_denetim_sil
AFTER DELETE ON sefer
FOR EACH ROW EXECUTE FUNCTION fn_denetim_tetik('sefer_id');
