"""iComfort canlı veri toplayıcı.

Her N saniyede bir:
  * seçili hatlardaki tüm araçların anlık konumu  (GetHatOtoKonum_json)
  * hat noktalarında anlık hava durumu            (Open-Meteo, 10 dk'da bir)
  * İETT sefer iptal/aksama duyuruları            (GetDuyurular_json, 10 dk'da bir)
toplanır ve günlük CSV dosyalarına eklenir:  ../canli/<tur>_<YYYY-MM-DD>.csv

Çalıştırma (Windows):
    cd PROJE\\iComfort_veri\\scripts
    python canli_veri_toplayici.py            # varsayılan 30 sn
    python canli_veri_toplayici.py --aralik 60 --sure 3600
    python canli_veri_toplayici.py --db --sifre POSTGRES_SIFREN   # CSV'ye ek olarak PostgreSQL'e de yazar
                                                                  # (pip install psycopg2-binary gerekir)

Not: İETT konum verisi araç başına ~30-60 sn'de bir güncelleniyor; 30 sn'den sık sorgulamak anlamsız.
"""
import argparse
import csv
import os
import time
from datetime import datetime

from iett_api import HATLAR, soap, open_meteo_simdi

KOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "canli")
NOKTALAR = {
    "avcilar_zincirlikuyu_34": (41.02, 28.85),
    "kadikoy_14M_15F": (40.99, 29.03),
    "kartal_tuzla_500T": (40.88, 29.25),
    "beykoz_kavacik_15F": (41.10, 29.09),
}
KONUM_ALAN = ["sorgu_zamani", "hatkodu", "kapino", "enlem", "boylam", "guzergahkodu", "yon",
              "son_konum_zamani", "yakinDurakKodu", "hatad"]


DB = None   # psycopg2 bağlantısı (--db verilirse)

DB_SQL = {
    "arac_konum": ("INSERT INTO icomfort.canli_arac_konum (sorgu_zamani, hat_kodu, kapi_no, lat, lon, guzergah_kodu, yon, "
                   "son_konum_zamani, yakin_durak_kodu) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                   lambda r: (r["sorgu_zamani"], r.get("hatkodu"), r.get("kapino"), _f(r.get("enlem")), _f(r.get("boylam")),
                              r.get("guzergahkodu"), r.get("yon"), r.get("son_konum_zamani") or None, r.get("yakinDurakKodu"))),
    "hava": ("INSERT INTO icomfort.canli_hava (sorgu_zamani, nokta, olcum_zamani, sicaklik, hissedilen, nem, yagis_mm, yagmur_mm, "
             "ruzgar_kmh, hava_kodu, bulut) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING",
             lambda r: (r["sorgu_zamani"], r["nokta"], (r.get("time") or "").replace("T", " ") or None, r.get("temperature_2m"),
                        r.get("apparent_temperature"), r.get("relative_humidity_2m"), r.get("precipitation"), r.get("rain"),
                        r.get("wind_speed_10m"), r.get("weather_code"), r.get("cloud_cover"))),
    "duyuru": ("INSERT INTO icomfort.duyuru (ilk_gorulme, hat_kodu, tip, guncelleme, mesaj) VALUES (%s,%s,%s,%s,%s) "
               "ON CONFLICT DO NOTHING",
               lambda r: (r["sorgu_zamani"], r.get("HATKODU"), r.get("TIP"), r.get("GUNCELLEME_SAATI") or "", r.get("MESAJ"))),
}


def _f(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def db_yaz(tur, satirlar):
    global DB
    if DB is None or not satirlar:
        return
    sql, donustur = DB_SQL[tur]
    try:
        with DB.cursor() as cur:
            cur.executemany(sql, [donustur(r) for r in satirlar])
        DB.commit()
    except Exception as e:
        print("  db hata", tur, e)
        DB.rollback()


def yaz(tur, satirlar, alanlar):
    if not satirlar:
        return
    db_yaz(tur, satirlar)
    os.makedirs(KOK, exist_ok=True)
    yol = os.path.join(KOK, f"{tur}_{datetime.now():%Y-%m-%d}.csv")
    yeni = not os.path.exists(yol)
    with open(yol, "a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=alanlar, extrasaction="ignore")
        if yeni:
            w.writeheader()
        w.writerows(satirlar)


def konum_turu(simdi):
    satirlar = []
    for h in HATLAR:
        try:
            for a in soap("GetHatOtoKonum_json", HatKodu=h) or []:
                a["sorgu_zamani"] = simdi
                satirlar.append(a)
        except Exception as e:
            print("  konum hata", h, e)
    yaz("arac_konum", satirlar, KONUM_ALAN)
    return len(satirlar)


def hava_turu(simdi):
    satirlar = []
    for ad, (la, lo) in NOKTALAR.items():
        try:
            c = open_meteo_simdi(la, lo)
            c.update(nokta=ad, sorgu_zamani=simdi)
            satirlar.append(c)
        except Exception as e:
            print("  hava hata", ad, e)
    yaz("hava", satirlar, ["sorgu_zamani", "nokta", "time", "temperature_2m", "apparent_temperature",
                           "relative_humidity_2m", "precipitation", "rain", "wind_speed_10m",
                           "weather_code", "cloud_cover"])


def duyuru_turu(simdi):
    try:
        d = soap("GetDuyurular_json") or []
    except Exception as e:
        print("  duyuru hata", e)
        return
    sec = [dict(x, sorgu_zamani=simdi) for x in d if x.get("HATKODU") in HATLAR]
    yaz("duyuru", sec, ["sorgu_zamani", "HATKODU", "HAT", "TIP", "GUNCELLEME_SAATI", "MESAJ"])


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--aralik", type=int, default=30, help="konum sorgu aralığı (sn)")
    p.add_argument("--sure", type=int, default=0, help="toplam süre (sn), 0 = durdurulana kadar")
    p.add_argument("--db", action="store_true", help="PostgreSQL'e de yaz")
    p.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    p.add_argument("--port", default=os.environ.get("PGPORT", "5432"))
    p.add_argument("--kullanici", default=os.environ.get("PGUSER", "postgres"))
    p.add_argument("--sifre", default=os.environ.get("PGPASSWORD"))
    p.add_argument("--veritabani", default=os.environ.get("PGDATABASE", "icomfort"))
    a = p.parse_args()
    if a.db:
        global DB
        import psycopg2
        DB = psycopg2.connect(host=a.host, port=a.port, user=a.kullanici, password=a.sifre, dbname=a.veritabani)
        print("PostgreSQL bağlantısı tamam:", a.veritabani)
    bas = time.time()
    son_yavas = 0
    while True:
        t0 = time.time()
        simdi = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        n = konum_turu(simdi)
        if t0 - son_yavas >= 600:
            hava_turu(simdi)
            duyuru_turu(simdi)
            son_yavas = t0
        print(f"{simdi}  {n} araç kaydedildi")
        if a.sure and time.time() - bas >= a.sure:
            break
        time.sleep(max(1, a.aralik - (time.time() - t0)))


if __name__ == "__main__":
    main()
