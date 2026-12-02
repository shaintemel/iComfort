"""Geçmiş İETT servis verilerini indirir (bilgisayarında çalıştır, tarayıcıya gerek yok).

  python arsiv_indir.py sefer   --bas 2026-09-01 --bit 2026-11-29
      -> ../ham/sefer_arsiv/sefer_<YYYYMMDD>.csv  (seçili hatların tüm seferleri: planlanan/düzenlenen/gerçek başlangıç, bitiş, durum)
  python arsiv_indir.py yolculuk --bas 2024-01-01 --bit 2026-11-29
      -> ../ham/iett_gunluk_yolculuk_top50.csv  (en yoğun 50 hattın günlük yolculuk sayısı)

Sefer arşivi günde ~14 MB (tüm İETT); script sadece 34*/500T/14M/15F satırlarını saklar.
Var olan gün dosyaları atlanır, yani yarıda kesilirse tekrar çalıştırman yeter.
"""
import argparse
import csv
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

from iett_api import HAT_RE, net_tarih, soap

KOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ham")
TR = timezone(timedelta(hours=3))


def gunler(bas, bit):
    d = date.fromisoformat(bas)
    while d <= date.fromisoformat(bit):
        yield d
        d += timedelta(days=1)


def ts(s):
    e = net_tarih(s)
    return datetime.fromtimestamp(e, TR).strftime("%Y-%m-%d %H:%M:%S") if e else ""


def sefer_gun(d):
    klasor = os.path.join(KOK, "sefer_arsiv")
    os.makedirs(klasor, exist_ok=True)
    yol = os.path.join(klasor, f"sefer_{d:%Y%m%d}.csv")
    if os.path.exists(yol):
        return d, "var"
    veri = soap("GetIettArsivGorev_json", timeout=180, Tarih=f"{d:%Y%m%d}") or []
    sec = [x for x in veri if HAT_RE.match(x.get("SHATKODU") or "")]
    alan = ["NKAYITGUNU", "SHATKODU", "SGUZERGAHKODU", "SKAPINUMARA", "SGOREVDURUM", "NGOREVID",
            "planlanan_baslangic", "duzenlenen_baslangic", "baslama", "bitis"]
    with open(yol + ".tmp", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=alan, extrasaction="ignore")
        w.writeheader()
        for x in sec:
            x["planlanan_baslangic"] = ts(x.get("DTPLANLANANBASLANGICZAMANI"))
            x["duzenlenen_baslangic"] = ts(x.get("DTDUZENLENENBASLANGICZAMANI"))
            x["baslama"] = ts(x.get("DTBASLAMAZAMANI"))
            x["bitis"] = ts(x.get("DTBITISZAMANI"))
            w.writerow(x)
    os.replace(yol + ".tmp", yol)
    return d, len(sec)


def yolculuk_gun(d):
    veri = soap("GetIettYolculukHat_json", Tarih=d.isoformat()) or []
    return [(d.isoformat(), i + 1, x.get("Hat") or "", x.get("Yolculuk")) for i, x in enumerate(veri)]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("tur", choices=["sefer", "yolculuk"])
    p.add_argument("--bas", required=True)
    p.add_argument("--bit", required=True)
    p.add_argument("--paralel", type=int, default=4)
    a = p.parse_args()
    gl = list(gunler(a.bas, a.bit))
    with ThreadPoolExecutor(a.paralel) as ex:
        if a.tur == "sefer":
            for d, n in ex.map(sefer_gun, gl):
                print(d, n)
        else:
            os.makedirs(KOK, exist_ok=True)
            rows = [r for gun in ex.map(yolculuk_gun, gl) for r in gun]
            with open(os.path.join(KOK, "iett_gunluk_yolculuk_top50.csv"), "w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(["tarih", "sira", "hat", "yolculuk"])
                w.writerows(rows)
            print(len(rows), "satır yazıldı")


if __name__ == "__main__":
    main()
