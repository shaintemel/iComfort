-- =====================================================================
--  20_veri_tazele.sql : Demo öncesi ileri tarihli sefer üretimi
--
--  Neden: 08_ornek_veri.sql (ve veri/scripts/uygulamaya_aktar.py) seferleri
--  KURULUM GÜNÜNE göre üretir (bugün + 1-2 gün). Kurulumdan birkaç gün sonra
--  "önümüzdeki 60 dakikada sefer yok" görünür ve öneri ekranı boş kalır.
--
--  Ne yapar: Her aktif hat için bugünden itibaren --ileri_gun gün boyunca,
--  sefer bulunmayan her güne aynı gün tipindeki (hafta içi / Cumartesi / Pazar)
--  EN SON tarifeyi kopyalar. Kurulum gününden bağımsızdır, kaç gün geçmiş
--  olursa olsun çalışır.
--
--  Neye dokunmaz:
--    * Yalnızca şu andan SONRA kalkacak seferleri ekler ('planlandi').
--    * Mevcut hiçbir satırı güncellemez ya da silmez; geçmiş seferler,
--      yolcu sayımları, tahminler ve istatistikler olduğu gibi kalır.
--    * Bir hattın o gün için ileri tarihli seferi zaten varsa o gün atlanır.
--      Tekrar çalıştırmak güvenlidir.
--    * Aynı aracın iki seferi çakışacaksa (EXCLUDE kısıtı) o sefer eklenmez.
--
--  Kullanım (demo öncesi, yönetici ya da postgres rolüyle):
--     psql -d icomfort -f 20_veri_tazele.sql                    -- varsayılan 2 gün ileri
--     psql -d icomfort -v ileri_gun=5 -f 20_veri_tazele.sql
--
--  Demo ve gerçek veri modunda (uygulamaya_aktar.py) aynı şekilde çalışır.
--  Hava: ileri saatlerin hava satırlarını services/hava-collector (Open-Meteo) yazar;
--  betik sonunda eksik varsa uyarı verir.
-- =====================================================================
\set ON_ERROR_STOP on
\if :{?ileri_gun}
\else
    \set ileri_gun 2
\endif
SET search_path = durak, public;
SET TIME ZONE 'Europe/Istanbul';
SELECT set_config('tazele.ileri_gun', :'ileri_gun', false) AS ileri_gun \gset

DO $$
DECLARE
    v_ileri   integer := current_setting('tazele.ileri_gun')::integer;
    v_hat     record;
    v_gun     date;
    v_kaynak  date;
    v_eklenen integer;
    v_aday    integer;
    v_toplam  integer := 0;
BEGIN
    IF v_ileri NOT BETWEEN 0 AND 30 THEN
        RAISE EXCEPTION 'ileri_gun 0 ile 30 arasında olmalı (verilen: %)', v_ileri;
    END IF;

    FOR v_hat IN SELECT hat_id, hat_kodu FROM hat WHERE aktif ORDER BY hat_kodu LOOP
        FOR v_gun IN SELECT generate_series(current_date, current_date + v_ileri, interval '1 day')::date LOOP

            -- O gün bu hattın ileri tarihli seferi zaten varsa dokunma
            -- (bugün için yalnızca şu andan sonrasına bakılır)
            CONTINUE WHEN EXISTS (
                SELECT 1 FROM sefer s
                 WHERE s.hat_id = v_hat.hat_id
                   AND s.planlanan_kalkis >= greatest(now(), v_gun::timestamp AT TIME ZONE 'Europe/Istanbul')
                   AND s.planlanan_kalkis <  (v_gun + 1)::timestamp AT TIME ZONE 'Europe/Istanbul');

            -- Kaynak gün: aynı gün tipindeki en son seferli gün; yoksa herhangi en son seferli gün
            SELECT k.gun INTO v_kaynak
              FROM (SELECT DISTINCT (s.planlanan_kalkis AT TIME ZONE 'Europe/Istanbul')::date AS gun
                      FROM sefer s
                     WHERE s.hat_id = v_hat.hat_id AND s.durum <> 'iptal'
                       AND s.planlanan_kalkis < v_gun::timestamp AT TIME ZONE 'Europe/Istanbul') k
             ORDER BY (CASE WHEN extract(isodow FROM k.gun) >= 6 THEN extract(isodow FROM k.gun) ELSE 0 END
                     = CASE WHEN extract(isodow FROM v_gun) >= 6 THEN extract(isodow FROM v_gun) ELSE 0 END) DESC,
                      k.gun DESC
             LIMIT 1;

            CONTINUE WHEN v_kaynak IS NULL;

            -- Kaynak günün tarifesini hedef güne kaydır (saat ve süre aynı kalır).
            -- ON CONFLICT DO NOTHING: araç çakışması (EXCLUDE) olan sefer atlanır.
            WITH aday AS (
                SELECT s.hat_id, s.yon, s.arac_id,
                       ((s.planlanan_kalkis AT TIME ZONE 'Europe/Istanbul') + make_interval(days => v_gun - v_kaynak))
                           AT TIME ZONE 'Europe/Istanbul'                           AS kalkis,
                       s.tahmini_bitis - s.planlanan_kalkis                         AS sure
                  FROM sefer s
                 WHERE s.hat_id = v_hat.hat_id AND s.durum <> 'iptal'
                   AND s.planlanan_kalkis >= v_kaynak::timestamp AT TIME ZONE 'Europe/Istanbul'
                   AND s.planlanan_kalkis <  (v_kaynak + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'
            ), gelecek AS (
                SELECT * FROM aday WHERE kalkis > now()           -- yalnızca ileri tarihli
            ), ekle AS (
                INSERT INTO sefer (hat_id, yon, arac_id, planlanan_kalkis, tahmini_bitis, durum)
                SELECT hat_id, yon, arac_id, kalkis, kalkis + sure, 'planlandi'
                  FROM gelecek
                 ORDER BY kalkis
                ON CONFLICT DO NOTHING
                RETURNING 1
            )
            SELECT (SELECT count(*) FROM ekle), (SELECT count(*) FROM gelecek)
              INTO v_eklenen, v_aday;

            IF v_aday > 0 THEN
                RAISE NOTICE '% % : % sefer eklendi (kaynak gün %, % aday%)',
                    rpad(v_hat.hat_kodu, 5), v_gun, v_eklenen, v_kaynak, v_aday,
                    CASE WHEN v_aday > v_eklenen THEN format(', %s araç çakışması atlandı', v_aday - v_eklenen) ELSE '' END;
            END IF;
            v_toplam := v_toplam + v_eklenen;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'Toplam % ileri tarihli sefer eklendi.', v_toplam;
END $$;

ANALYZE sefer;

-- Özet: her hattın bundan sonraki seferleri
\echo ''
\echo '>> Hat bazında ileri tarihli seferler'
SELECT h.hat_kodu,
       count(*)                                                  AS ileri_sefer,
       to_char(min(s.planlanan_kalkis), 'DD.MM HH24:MI')         AS ilk_kalkis,
       to_char(max(s.planlanan_kalkis), 'DD.MM HH24:MI')         AS son_kalkis
  FROM sefer s JOIN hat h ON h.hat_id = s.hat_id
 WHERE s.planlanan_kalkis > now() AND s.durum <> 'iptal'
 GROUP BY h.hat_kodu
 ORDER BY h.hat_kodu;

-- Hava uyarısı: modelin hava etkisini hesaplayabilmesi için ileri saatlerin hava satırı gerekir
SELECT CASE
         WHEN count(*) = 0 THEN 'UYARI: önümüzdeki 24 saat için hava verisi yok. services/hava-collector ile doldurun (npm start).'
         ELSE format('Hava: önümüzdeki 24 saat için %s ilçe-saat satırı var.', count(*))
       END AS hava_durumu
  FROM hava_durumu
 WHERE olcum_zamani BETWEEN date_trunc('hour', now()) AND now() + interval '24 hours';
