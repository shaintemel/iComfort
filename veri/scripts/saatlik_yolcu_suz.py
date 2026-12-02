"""İBB 'Saatlik Toplu Ulaşım Veri Seti'ni (ayda ~1,6 GB) diske kaydetmeden akış hâlinde okur,
sadece 34*/500T/14M/15F hatlarını tarih-saat-hat-aktarma-kart tipi bazında toplar.

  py saatlik_yolcu_suz.py                 # 2023-01 .. 2024-10 arası tüm ayları dener (önerilen)
  py saatlik_yolcu_suz.py 202405 202406   # sadece bu aylar

Çıktı: ../ham/saatlik_yolcu/hourly_iett_secili_hatlar_<YYYYMM>.csv

Önemli: İBB sunucusu bağlantıyı ~100 sn sonra sessizce kesiyor ve Range (kaldığı yerden devam)
desteklemiyor. Bu yüzden:
  * veri gzip sıkıştırmalı istenir (5-8 kat daha az veri -> süre sınırına takılmaz),
  * inen bayt sayısı sunucunun bildirdiği gerçek boyutla karşılaştırılır; eksikse ay baştan denenir,
  * bağlantı yine koparsa o ana kadar TAMAMLANAN günler saklanır (yarım kalan son gün atılır);
    her ay için en çok günü içeren deneme dosyaya yazılır. Hızlı bağlantıda ay tam iner,
    yavaşta her aydan ilk ~6-7 gün gelir (22 ay x ~6 gün = ~130+ gün saatlik veri).
"""
import csv
import http.client
import json
import os
import ssl
import sys
import time
import urllib.request
import zlib
from collections import defaultdict

from iett_api import HAT_RE

KOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ham", "saatlik_yolcu")
CTX = ssl.create_default_context()
API = "https://data.ibb.gov.tr/api/3/action/package_show?id=hourly-public-transport-data-set"
DENEME = 2


class EksikIndirme(Exception):
    pass


def kaynaklar():
    with urllib.request.urlopen(API, context=CTX, timeout=60) as r:
        res = json.loads(r.read())["result"]["resources"]
    out = {}
    for x in res:
        u = x["url"]
        if u.endswith(".csv") and (x.get("size") or 0) > 1000:
            out[u[-10:-4]] = (u, x.get("size"))
    return out


def satirlar(url, beklenen):
    """URL'yi gzip ile akış hâlinde okur, satır satır döndürür; eksik inerse EksikIndirme fırlatır."""
    req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip", "User-Agent": "iComfort/1.0"})
    with urllib.request.urlopen(req, context=CTX, timeout=120) as r:
        gz = (r.headers.get("Content-Encoding") or "").lower() == "gzip"
        boyut = r.headers.get("ntcoent-length") or r.headers.get("x-original-content-length")
        beklenen = int(boyut) if boyut and boyut.isdigit() else beklenen
        d = zlib.decompressobj(16 + zlib.MAX_WBITS) if gz else None
        acik, ham_bayt, kalan = 0, 0, b""
        koptu = None
        while koptu is None:
            try:
                parca = r.read(1 << 20)
            except http.client.IncompleteRead as e:     # bağlantı koptu: gelen kısmı yine de işle
                parca, koptu = e.partial or b"", e
            except Exception as e:
                parca, koptu = b"", e
            if not parca and koptu is None:
                break
            ham_bayt += len(parca)
            veri = d.decompress(parca) if d else parca
            acik += len(veri)
            kalan += veri
            *tam, kalan = kalan.split(b"\n")
            for s in tam:
                yield s.decode("utf-8", "replace").rstrip("\r")
            print(f"\r  {acik/1e6:7.0f} / {beklenen/1e6 if beklenen else 0:.0f} MB  (indirilen {ham_bayt/1e6:.0f} MB)",
                  end="", flush=True)
        if koptu is not None:
            raise EksikIndirme(f"bağlantı koptu ({acik/1e6:.0f} MB)")
        if d is not None:
            kalan += d.flush()
            if not d.eof:
                raise EksikIndirme(f"gzip akışı yarım kaldı ({acik/1e6:.0f} MB)")
        if beklenen and acik < beklenen * 0.999:
            raise EksikIndirme(f"{acik/1e6:.0f}/{beklenen/1e6:.0f} MB indi")
        if kalan.strip():
            yield kalan.decode("utf-8", "replace").rstrip("\r")


def gun_sayisi(yol):
    if not os.path.exists(yol):
        return 0
    with open(yol, encoding="utf-8") as f:
        next(f, None)
        return len({s.split(",", 1)[0] for s in f if s.strip()})


def isle(ay, url, boyut):
    """Döndürür: (satır, gün, tam_mi). Kopmada tamamlanan günleri yazar."""
    agg = defaultdict(lambda: [0, 0])
    tam = True
    hata = None
    try:
        rd = csv.reader(satirlar(url, boyut))
        next(rd)
        for f in rd:
            if len(f) < 13 or not HAT_RE.match(f[11]):
                continue
            v = agg[(f[0], f[1], f[11], f[5], f[8])]
            v[0] += int(f[6] or 0)
            v[1] += int(f[7] or 0)
    except EksikIndirme as e:
        tam, hata = False, e
    print()
    gunler = sorted({k[0] for k in agg})
    if not tam and gunler:                      # yarım kalan son günü at
        son = gunler.pop()
        agg = {k: v for k, v in agg.items() if k[0] != son}
    os.makedirs(KOK, exist_ok=True)
    yol = os.path.join(KOK, f"hourly_iett_secili_hatlar_{ay}.csv")
    if gunler and len(gunler) > gun_sayisi(yol):
        with open(yol + ".tmp", "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["transition_date", "transition_hour", "line_name", "transfer_type", "product_kind",
                        "number_of_passage", "number_of_passenger"])
            for k, v in sorted(agg.items()):
                w.writerow([*k, *v])
        os.replace(yol + ".tmp", yol)
    if hata:
        raise EksikIndirme(f"{hata}; {len(gunler)} tam gün kaydedildi")
    return len(agg), len(gunler), tam


def tamam_mi(ay):
    """Dosya var ve ayın son gününe kadar veri içeriyorsa True."""
    yol = os.path.join(KOK, f"hourly_iett_secili_hatlar_{ay}.csv")
    if not os.path.exists(yol):
        return False
    return gun_sayisi(yol) >= 28


def main():
    src = kaynaklar()
    aylar = sys.argv[1:] or sorted((a for a in src if "202301" <= a <= "202410"), reverse=True)
    for ay in aylar:
        if ay not in src:
            print(ay, "portalda yok")
            continue
        if tamam_mi(ay):
            print(ay, "zaten tam, atlanıyor")
            continue
        url, boyut = src[ay]
        for d in range(1, DENEME + 1):
            try:
                t = time.time()
                print(f"{ay} deneme {d}")
                n, g, _ = isle(ay, url, boyut)
                print(f"{ay} TAMAM: {n} satır, {g} gün, {time.time()-t:.0f} sn")
                break
            except EksikIndirme as e:
                print(f"\n{ay} eksik indi ({e}), tekrar deneniyor...")
                time.sleep(5)
            except Exception as e:
                print(f"\n{ay} hata: {e}, tekrar deneniyor...")
                time.sleep(10)
        else:
            yol = os.path.join(KOK, f"hourly_iett_secili_hatlar_{ay}.csv")
            print(f"{ay} tam inmedi; dosyada {gun_sayisi(yol)} tam gün var (sonra tekrar çalıştırılabilir).")


if __name__ == "__main__":
    main()
