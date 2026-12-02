"""iComfort veritabanını kurar ve ham/ + canli/ klasörlerindeki tüm veriyi PostgreSQL'e yükler.

Kullanım (Windows, PROJE\\iComfort_veri\\scripts içinde):
    pip install psycopg2-binary
    python db_kur.py --sifre POSTGRES_SIFREN
        [--host localhost] [--port 5432] [--kullanici postgres] [--db icomfort]

Ne yapar:
  1. 'icomfort' veritabanı yoksa oluşturur
  2. db/01_schema.sql  -> tablolar (icomfort şeması)
  3. Referans + geçmiş tabloları boşaltıp ham/ klasöründen yeniden yükler (tekrar çalıştırmak güvenli)
  4. canli/ klasöründeki CSV'leri canlı tablolara ekler (tekrar eden kayıtları atlar)
  5. db/02_views.sql   -> model / servis katmanı için görünümler

psycopg2 yoksa:
    python db_kur.py --psql-paketi ../db/paket
    psql -U postgres -d icomfort -f ../db/paket/yukle.sql
"""
import argparse
import csv
import glob
import io
import json
import os
import re
import sys

KOK = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
HAM = os.path.join(KOK, "ham")
CANLI = os.path.join(KOK, "canli")
DB = os.path.join(KOK, "db")

# --- VARSAYIMLAR (README'de belgeli; gerçek değer bulununca buradan değiştir)
KAPASITE = {"metrobus": 150, "otobus": 100}
DEVIR = {"metrobus": 2.5, "otobus": 2.5}
HAVA_NOKTASI = {"500T": "kartal_tuzla_500T", "14M": "kadikoy_14M_15F", "15F": "beykoz_kavacik_15F"}
VARSAYILAN_NOKTA = "avcilar_zincirlikuyu_34"   # 34 ailesi
GTFS_GUN = {"0": "I", "6": "C", "7": "P"}

csv.field_size_limit(10**8)


def oku(yol, sep=","):
    with open(yol, encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f, delimiter=sep)


def bos(x):
    return None if x is None or str(x).strip() in ("", "nan", "None") else str(x).strip()


def zaman(x):
    """İETT arşivinde bilinmeyen zamanlar '2001-01-01 00:00:00' gibi yer tutucu tarihle gelir -> NULL."""
    x = bos(x)
    return x if x and x[:4] >= "2015" else None


def tarih8(s):
    s = str(s)
    return f"{s[:4]}-{s[4:6]}-{s[6:8]}"


# ------------------------------------------------------------------ tablo hazırlayıcılar
# Her biri (kolonlar, satır üreteci) döndürür. Sıra = yükleme sırası (FK bağımlılığı).

def t_hat():
    ref = json.load(open(os.path.join(HAM, "iett_referans_hatlar_2026-11-30.json"), encoding="utf-8"))
    kol = ["hat_kodu", "hat_adi", "tarife", "hat_uzunlugu_km", "sefer_suresi_dk", "grup", "arac_tipi", "kapasite",
           "devir_katsayisi", "hava_noktasi"]

    def gen():
        for kod, lst in ref["hat"].items():
            h = lst[0] if isinstance(lst, list) and lst else {}
            tip = "metrobus" if kod.startswith("34") else "otobus"
            yield [kod, h.get("SHATADI"), h.get("TARIFE"), h.get("HAT_UZUNLUGU"), h.get("SEFER_SURESI"),
                   "METROBUS" if tip == "metrobus" else kod, tip, KAPASITE[tip], DEVIR[tip],
                   HAVA_NOKTASI.get(kod, VARSAYILAN_NOKTA)]
    return kol, gen()


def t_durak():
    kol = ["gtfs_stop_id", "durak_kodu", "durak_adi", "yon_aciklama", "lat", "lon"]
    return kol, ([r["stop_id"], bos(r["stop_code"]), r["stop_name"], bos(r["stop_desc"]), bos(r["stop_lat"]), bos(r["stop_lon"])]
                 for r in oku(os.path.join(HAM, "gtfs", "gtfs_stops.csv")))


def t_hat_durak():
    kol = ["hat_kodu", "yon", "sira", "durak_kodu", "durak_adi", "lat", "lon", "durak_tipi", "ilce"]
    return kol, ([r["HATKODU"], r["YON"], r["SIRANO"], r["DURAKKODU"], r["DURAKADI"], bos(r["lat"]), bos(r["lon"]),
                  bos(r["DURAKTIPI"]), bos(r["ILCEADI"])] for r in oku(os.path.join(HAM, "hat_durak_sirasi.csv")))


def t_guzergah():
    kol = ["route_id", "hat_kodu", "guzergah_kodu", "guzergah_adi", "aciklama"]
    return kol, ([r["route_id"], r["route_short_name"], r["route_code"], bos(r["route_long_name"]), bos(r["route_desc"])]
                 for r in oku(os.path.join(HAM, "gtfs", "gtfs_routes_secili.csv"), sep=";"))


def t_gtfs_takvim():
    kol = ["service_id", "ad", "gun_tipi", "baslangic", "bitis"]
    return kol, ([r["service_id"], r["service_name"], GTFS_GUN.get(r["service_id"]), tarih8(r["start_date"]), tarih8(r["end_date"])]
                 for r in oku(os.path.join(HAM, "gtfs", "gtfs_calendar.csv"), sep=";") if r.get("service_id"))


def t_gtfs_sefer():
    kol = ["trip_id", "route_id", "service_id", "hedef", "yon"]
    return kol, ([r["trip_id"], r["route_id"], r["service_id"], bos(r["trip_headsign"]), bos(r["direction_id"])]
                 for r in oku(os.path.join(HAM, "gtfs", "gtfs_trips_secili.csv"), sep=";"))


def t_gtfs_durak_saati():
    kol = ["trip_id", "sira", "gtfs_stop_id", "varis", "kalkis", "zaman_noktasi"]
    yol = os.path.join(HAM, "gtfs", "gtfs_stop_times_secili.csv")
    if not os.path.exists(yol):
        return kol, iter(())
    return kol, ([r["trip_id"], r["stop_sequence"], r["stop_id"], bos(r["arrival_time"]), bos(r["departure_time"]),
                  "t" if r.get("timepoint") == "1" else "f"] for r in oku(yol))


def t_planli_sefer():
    kol = ["hat_kodu", "guzergah_kodu", "yon", "gun_tipi", "servis_tipi", "kalkis"]
    return kol, ([r["SHATKODU"], bos(r["SGUZERAH"]), bos(r["SYON"]), r["SGUNTIPI"], bos(r["SSERVISTIPI"]), r["DT"]]
                 for r in oku(os.path.join(HAM, "planlanan_sefer_saatleri.csv")) if r.get("DT"))


def t_saatlik_yolcu():
    kol = ["tarih", "saat", "hat_kodu", "aktarma_tipi", "kart_tipi", "binis", "yolcu"]

    def gen():
        for yol in sorted(glob.glob(os.path.join(HAM, "saatlik_yolcu", "hourly_iett_secili_hatlar_*.csv"))):
            for r in oku(yol):
                yield [r["transition_date"], int(r["transition_hour"]), r["line_name"], r["transfer_type"],
                       bos(r["product_kind"]) or "BILINMIYOR", r["number_of_passage"], r["number_of_passenger"]]
    return kol, gen()


def t_gunluk_yolculuk():
    kol = ["tarih", "hat_kodu", "sira", "yolculuk"]

    def gen():
        gorulen = {}
        for yol in sorted(glob.glob(os.path.join(HAM, "iett_gunluk_yolculuk_top50*.csv"))):
            for r in oku(yol):
                if bos(r.get("hat")):
                    gorulen[(r["tarih"], r["hat"])] = [r["tarih"], r["hat"], r["sira"], r["yolculuk"]]
        yield from gorulen.values()
    return kol, gen()


def t_sefer_arsiv():
    kol = ["gorev_id", "tarih", "hat_kodu", "guzergah_kodu", "kapi_no", "durum",
           "planlanan_baslangic", "duzenlenen_baslangic", "baslama", "bitis"]

    def gen():
        gorulen = {}
        yollar = glob.glob(os.path.join(HAM, "sefer_arsiv", "sefer_*.csv")) + \
            glob.glob(os.path.join(HAM, "sefer_arsiv_secili_hatlar_*.csv"))
        for yol in sorted(yollar):
            for r in oku(yol):
                if not bos(r.get("NGOREVID")):
                    continue
                gorulen[r["NGOREVID"]] = [r["NGOREVID"], tarih8(r["NKAYITGUNU"]), r["SHATKODU"], bos(r["SGUZERGAHKODU"]),
                                          bos(r["SKAPINUMARA"]), bos(r["SGOREVDURUM"]),
                                          zaman(r["planlanan_baslangic"]), zaman(r["duzenlenen_baslangic"]),
                                          zaman(r["baslama"]), zaman(r["bitis"])]
        yield from gorulen.values()
    return kol, gen()


def t_hava_saatlik():
    kol = ["nokta", "zaman", "sicaklik", "hissedilen", "nem", "yagis_mm", "yagmur_mm", "kar_cm", "ruzgar_kmh", "hava_kodu", "bulut"]

    def gen():
        for yol in sorted(glob.glob(os.path.join(HAM, "hava_saatlik_*.csv"))):
            for r in oku(yol):
                yield [r["nokta"], r["time"].replace("T", " "), bos(r["temperature_2m"]), bos(r["apparent_temperature"]),
                       bos(r["relative_humidity_2m"]), bos(r["precipitation"]), bos(r["rain"]), bos(r["snowfall"]),
                       bos(r["wind_speed_10m"]), bos(r["weather_code"]), bos(r["cloud_cover"])]
    return kol, gen()


# canlı tablolar: (tablo, kolonlar, üreteç) – ON CONFLICT DO NOTHING ile eklenir
def t_canli_arac_konum():
    kol = ["sorgu_zamani", "hat_kodu", "kapi_no", "lat", "lon", "guzergah_kodu", "yon", "son_konum_zamani", "yakin_durak_kodu"]
    return kol, ([r["sorgu_zamani"], r["hatkodu"], r["kapino"], bos(r["enlem"]), bos(r["boylam"]), bos(r["guzergahkodu"]),
                  bos(r["yon"]), bos(r["son_konum_zamani"]), bos(r["yakinDurakKodu"])]
                 for y in sorted(glob.glob(os.path.join(CANLI, "arac_konum_*.csv"))) for r in oku(y))


def t_canli_hava():
    kol = ["sorgu_zamani", "nokta", "olcum_zamani", "sicaklik", "hissedilen", "nem", "yagis_mm", "yagmur_mm", "ruzgar_kmh", "hava_kodu", "bulut"]
    return kol, ([r["sorgu_zamani"], r["nokta"], bos((r.get("time") or "").replace("T", " ")), bos(r["temperature_2m"]),
                  bos(r["apparent_temperature"]), bos(r["relative_humidity_2m"]), bos(r["precipitation"]), bos(r["rain"]),
                  bos(r["wind_speed_10m"]), bos(r["weather_code"]), bos(r["cloud_cover"])]
                 for y in sorted(glob.glob(os.path.join(CANLI, "hava_*.csv"))) for r in oku(y))


def t_duyuru():
    kol = ["ilk_gorulme", "hat_kodu", "tip", "guncelleme", "mesaj"]
    return kol, ([r["sorgu_zamani"], bos(r["HATKODU"]), bos(r["TIP"]), r.get("GUNCELLEME_SAATI") or "", r["MESAJ"]]
                 for y in sorted(glob.glob(os.path.join(CANLI, "duyuru_*.csv"))) for r in oku(y))


STATIK = [("hat", t_hat), ("durak", t_durak), ("hat_durak", t_hat_durak), ("guzergah", t_guzergah),
          ("gtfs_takvim", t_gtfs_takvim), ("gtfs_sefer", t_gtfs_sefer), ("gtfs_durak_saati", t_gtfs_durak_saati),
          ("planli_sefer", t_planli_sefer), ("saatlik_yolcu", t_saatlik_yolcu), ("gunluk_yolculuk", t_gunluk_yolculuk),
          ("sefer_arsiv", t_sefer_arsiv), ("hava_saatlik", t_hava_saatlik)]
CANLI_T = [("canli_arac_konum", t_canli_arac_konum), ("canli_hava", t_canli_hava), ("duyuru", t_duyuru)]


def csv_metin(satirlar):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    n = 0
    for s in satirlar:
        w.writerow(["" if v is None else v for v in s])
        n += 1
    return buf.getvalue(), n


COPY_OPT = "(FORMAT csv, NULL '')"


def ekle_sql(tablo, kol, gecici):
    k = ", ".join(kol)
    return f"INSERT INTO icomfort.{tablo} ({k}) SELECT {k} FROM {gecici} ON CONFLICT DO NOTHING"


# ------------------------------------------------------------------ psycopg2 ile yükleme
def psycopg_yukle(a):
    try:
        import psycopg2
    except ImportError:
        sys.exit("psycopg2 yok: 'pip install psycopg2-binary' çalıştır ya da --psql-paketi kullan.")

    baglan = dict(host=a.host, port=a.port, user=a.kullanici, password=a.sifre)
    c = psycopg2.connect(dbname="postgres", **baglan)
    c.autocommit = True
    with c.cursor() as cur:
        cur.execute("SELECT 1 FROM pg_database WHERE datname=%s", (a.db,))
        if not cur.fetchone():
            cur.execute(f'CREATE DATABASE "{a.db}" ENCODING \'UTF8\' TEMPLATE template0')
            print("veritabanı oluşturuldu:", a.db)
    c.close()

    c = psycopg2.connect(dbname=a.db, **baglan)
    cur = c.cursor()
    cur.execute(open(os.path.join(DB, "01_schema.sql"), encoding="utf-8").read())
    c.commit()

    cur.execute("TRUNCATE " + ", ".join("icomfort." + t for t, _ in STATIK) + " RESTART IDENTITY CASCADE")
    for tablo, f in STATIK:
        kol, gen = f()
        metin, n = csv_metin(gen)
        cur.copy_expert(f"COPY icomfort.{tablo} ({', '.join(kol)}) FROM STDIN {COPY_OPT}", io.StringIO(metin))
        print(f"  {tablo:<20} {n:>9} satır")
    c.commit()

    for tablo, f in CANLI_T:
        kol, gen = f()
        metin, n = csv_metin(gen)
        if not n:
            continue
        gecici = f"tmp_{tablo}"
        cur.execute(f"CREATE TEMP TABLE {gecici} (LIKE icomfort.{tablo} INCLUDING DEFAULTS) ON COMMIT DROP")
        cur.copy_expert(f"COPY {gecici} ({', '.join(kol)}) FROM STDIN {COPY_OPT}", io.StringIO(metin))
        cur.execute(ekle_sql(tablo, kol, gecici))
        print(f"  {tablo:<20} {cur.rowcount:>9} yeni satır")
        c.commit()

    cur.execute(open(os.path.join(DB, "02_views.sql"), encoding="utf-8").read())
    c.commit()
    cur.execute("SELECT count(*), min(tarih), max(tarih) FROM icomfort.v_egitim")
    print("v_egitim:", cur.fetchone())
    c.close()
    print("Tamam.")


# ------------------------------------------------------------------ psql paketi (psycopg2'siz)
def psql_paketi(hedef):
    os.makedirs(hedef, exist_ok=True)
    sql = ["\\set ON_ERROR_STOP on", "SET client_encoding TO 'UTF8';",
           f"\\i '{os.path.join(DB, '01_schema.sql').replace(os.sep, '/')}'",
           "TRUNCATE " + ", ".join("icomfort." + t for t, _ in STATIK) + " RESTART IDENTITY CASCADE;"]
    for tablo, f in STATIK:
        kol, gen = f()
        metin, n = csv_metin(gen)
        yol = os.path.join(hedef, tablo + ".csv")
        open(yol, "w", encoding="utf-8", newline="").write(metin)
        sql.append(f"\\copy icomfort.{tablo} ({', '.join(kol)}) FROM '{yol.replace(os.sep, '/')}' {COPY_OPT}")
        print(f"  {tablo:<20} {n:>9} satır")
    for tablo, f in CANLI_T:
        kol, gen = f()
        metin, n = csv_metin(gen)
        if not n:
            continue
        yol = os.path.join(hedef, tablo + ".csv")
        open(yol, "w", encoding="utf-8", newline="").write(metin)
        sql += ["BEGIN;", f"CREATE TEMP TABLE tmp_{tablo} (LIKE icomfort.{tablo} INCLUDING DEFAULTS) ON COMMIT DROP;",
                f"\\copy tmp_{tablo} ({', '.join(kol)}) FROM '{yol.replace(os.sep, '/')}' {COPY_OPT}",
                ekle_sql(tablo, kol, f"tmp_{tablo}") + ";", "COMMIT;"]
        print(f"  {tablo:<20} {n:>9} satır (canlı)")
    sql.append(f"\\i '{os.path.join(DB, '02_views.sql').replace(os.sep, '/')}'")
    open(os.path.join(hedef, "yukle.sql"), "w", encoding="utf-8").write("\n".join(sql) + "\n")
    print("Hazır:", os.path.join(hedef, "yukle.sql"))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    p.add_argument("--port", default=os.environ.get("PGPORT", "5432"))
    p.add_argument("--kullanici", default=os.environ.get("PGUSER", "postgres"))
    p.add_argument("--sifre", default=os.environ.get("PGPASSWORD"))
    p.add_argument("--db", default=os.environ.get("PGDATABASE", "icomfort"))
    p.add_argument("--psql-paketi", metavar="KLASOR", help="psycopg2 olmadan: CSV + yukle.sql üret")
    a = p.parse_args()
    if a.psql_paketi:
        psql_paketi(os.path.abspath(a.psql_paketi))
    else:
        psycopg_yukle(a)
