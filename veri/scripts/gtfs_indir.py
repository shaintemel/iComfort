"""İETT GTFS'ini indirir ve seçili hatlara süzer (bilgisayarında çalıştır).

  python gtfs_indir.py   -> ../ham/gtfs/gtfs_stop_times_secili.csv (+ trips/routes yoksa onlar da)

Not: Portaldaki stop_times.csv Excel sınırında (1.048.576 satır) kesik, o yüzden stop_times.zip kullanılır.
"""
import csv
import io
import os
import ssl
import urllib.request
import zipfile

from iett_api import HAT_RE

B = "https://data.ibb.gov.tr/dataset/8540e256-6df5-4719-85bc-e64e91508ede/resource/"
URL = {
    "routes": B + "46dbe388-c8c2-45c4-ac72-c06953de56a2/download/routes.csv",
    "trips": B + "7ff49bdd-b0d2-4a6e-9392-b598f77f5070/download/trips.csv",
    "stop_times_zip": B + "80401c1c-c240-4a32-8f40-ef697100a681/download/stop_times.zip",
}
KOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ham", "gtfs")
CTX = ssl.create_default_context()


def al(u):
    for a in range(3):
        try:
            with urllib.request.urlopen(u, context=CTX, timeout=300) as r:
                return r.read()
        except Exception as e:
            print("tekrar", u[-30:], e)
    raise SystemExit("indirilemedi: " + u)


def main():
    os.makedirs(KOK, exist_ok=True)
    routes = list(csv.reader(io.StringIO(al(URL["routes"]).decode("utf-8-sig")), delimiter=";"))
    rids = {r[0] for r in routes[1:] if len(r) > 2 and HAT_RE.match(r[2])}
    trips = list(csv.reader(io.StringIO(al(URL["trips"]).decode("utf-8-sig")), delimiter=";"))
    tids = {r[0] for r in trips[1:] if len(r) > 1 and r[1] in rids}
    print(len(rids), "route,", len(tids), "trip")
    z = zipfile.ZipFile(io.BytesIO(al(URL["stop_times_zip"])))
    ad = z.namelist()[0]
    n = k = 0
    with z.open(ad) as f, open(os.path.join(KOK, "gtfs_stop_times_secili.csv"), "w", encoding="utf-8", newline="") as o:
        txt = io.TextIOWrapper(f, encoding="utf-8-sig")
        bas = txt.readline()
        o.write(bas)
        for satir in txt:
            n += 1
            tid = satir.split(";", 1)[0].split(",", 1)[0].strip('"')
            if tid in tids:
                o.write(satir)
                k += 1
    print(f"stop_times: {n} satırdan {k} tanesi yazıldı")


if __name__ == "__main__":
    main()
