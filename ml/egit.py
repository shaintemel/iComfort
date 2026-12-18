"""iComfort doluluk modeli: eğitim, değerlendirme ve gRPC sunucusu için dışa aktarma.

Kullanım (önce veri/scripts/db_kur.py ile 'icomfort' şeması yüklenmiş olmalı):
    pip install -r requirements.txt
    python egit.py --sifre POSTGRES_SIFREN
        [--host localhost] [--port 5432] [--kullanici postgres] [--db icomfort]
        [--test-baslangic 2024-06-01]

Ne yapar
  1. icomfort.v_egitim görünümünü okur: grup (METROBUS, 500T, 14M, 15F) x tarih x saat için
     gerçek İstanbulkart binişi + Open-Meteo saatlik hava (2023-01 .. 2024-10).
  2. Veriyi ZAMANA göre böler: --test-baslangic öncesi eğitim, sonrası test (geleceği görmeden).
  3. Temel yöntem (geçmiş ortalama): eğitim dönemindeki grup x gün tipi x saat ortalaması.
     Uygulamadaki fn_tahmini_doluluk / mv_durak_saatlik_doluluk ile aynı fikirdir.
  4. Model: gradyan artırma (sklearn GradientBoostingRegressor). Hedef, binişin geçmiş ortalamaya
     ORANIDIR (ör. 1,08 = ortalamadan %8 fazla). Böylece model ortalamanın üzerine saat, gün,
     ay, tatil ve hava düzeltmesini öğrenir; sunucu da aynı formülle çalışır:
         tahmin = geçmiş ortalama x model_orani(özellikler)
  5. Test döneminde MAE ve RMSE'yi hem biniş (yolcu/saat) hem doluluk (yüzde puanı) cinsinden
     hesaplar; genel, tatil hariç, yağışlı saatler, kuru saatler ve grup kırılımlarıyla.
  6. Modeli sabit bir JSON'a yazar (ağaçlar düğüm dizileri olarak). gRPC sunucusu bu dosyayı
     okur ve Python'a ihtiyaç duymadan aynı tahmini üretir (services/grpc-server/model.js).
  7. Sonuç tablosunu docs/model-degerlendirme.md ve ml/sonuclar/metrikler.csv dosyalarına yazar.

Doluluk yüzdesi = biniş / (planlı sefer x kapasite x devir katsayısı) x 100
(varsayımlar veri/README.md'de; metrikler bu dönüşümle yüzde puanına çevrilir).
"""
import argparse
import csv
import json
import os
from datetime import date, datetime

import numpy as np

KOK = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
MODEL_YOLU = os.path.join(KOK, "services", "grpc-server", "model", "doluluk_gbr_v1.json")
RAPOR_YOLU = os.path.join(KOK, "docs", "model-degerlendirme.md")
CSV_YOLU = os.path.join(KOK, "ml", "sonuclar", "metrikler.csv")
SURUM = "gbr-v1"

GRUPLAR = ["METROBUS", "500T", "14M", "15F"]
# Hava kategorisi: uygulamadaki hava_kategori ENUM'u ile aynı sıra
KATEGORILER = ["acik", "bulutlu", "sisli", "yagmurlu", "karli", "firtina"]
OZELLIKLER = (["saat", "haftanin_gunu", "ay", "tatil", "sicaklik_c", "yagis_mm", "ruzgar_kmh"]
              + [f"grup_{g}" for g in GRUPLAR] + [f"hava_{k}" for k in KATEGORILER])

# Resmî tatiller (tam gün). Dini bayramlar Diyanet takvimine göredir; arife yarım günleri dahil değil.
# Sunucu aynı listeyi model dosyasından okur, 2027 sonuna kadar tanımlıdır.
SABIT_TATIL = ["01-01", "04-23", "05-01", "05-19", "07-15", "08-30", "10-29"]
DINI_TATIL = [
    "2023-04-21", "2023-04-22", "2023-04-23", "2023-06-28", "2023-06-29", "2023-06-30", "2023-07-01",
    "2024-04-10", "2024-04-11", "2024-04-12", "2024-06-16", "2024-06-17", "2024-06-18", "2024-06-19",
    "2025-03-30", "2025-03-31", "2025-04-01", "2025-06-06", "2025-06-07", "2025-06-08", "2025-06-09",
    "2026-03-20", "2026-03-21", "2026-03-22", "2026-05-27", "2026-05-28", "2026-05-29", "2026-05-30",
    "2027-03-09", "2027-03-10", "2027-03-11", "2027-05-16", "2027-05-17", "2027-05-18", "2027-05-19",
]
TATILLER = sorted({f"{y}-{md}" for y in range(2023, 2028) for md in SABIT_TATIL} | set(DINI_TATIL))

HIPER = dict(n_estimators=300, max_depth=3, learning_rate=0.05, subsample=0.8,
             loss="huber", random_state=42)


def wmo_kategori(kod):
    """WMO hava kodu -> uygulamanın hava_kategori değeri (veri/scripts/uygulamaya_aktar.py ile aynı)."""
    if kod is None:
        return "acik"
    k = int(kod)
    if k <= 1:
        return "acik"
    if k <= 3:
        return "bulutlu"
    if k in (45, 48):
        return "sisli"
    if 71 <= k <= 77 or k in (85, 86):
        return "karli"
    if k >= 95:
        return "firtina"
    return "yagmurlu"


def satir_ozellik(saat, hg, ay, tatil, sic, yag, ruz, grup, kategori):
    x = [saat, hg, ay, tatil, sic, yag, ruz]
    x += [1.0 if grup == g else 0.0 for g in GRUPLAR]
    x += [1.0 if kategori == k else 0.0 for k in KATEGORILER]
    return x


def metrik(y, p, kap):
    y, p, kap = np.asarray(y, float), np.asarray(p, float), np.asarray(kap, float)
    m = np.isfinite(kap) & (kap > 0)
    oy, op = 100 * y[m] / kap[m], 100 * p[m] / kap[m]
    return {
        "n": int(len(y)),
        "mae_binis": float(np.mean(np.abs(y - p))),
        "rmse_binis": float(np.sqrt(np.mean((y - p) ** 2))),
        "mae_doluluk": float(np.mean(np.abs(oy - op))) if m.any() else None,
        "rmse_doluluk": float(np.sqrt(np.mean((oy - op) ** 2))) if m.any() else None,
    }


def agac_json(tree):
    t = tree.tree_
    return {
        "f": [int(v) for v in t.feature],                 # -2 = yaprak
        "t": [round(float(v), 6) for v in t.threshold],   # x[f] <= t ise sol
        "l": [int(v) for v in t.children_left],
        "r": [int(v) for v in t.children_right],
        "v": [float(v) for v in t.value[:, 0, 0]],
    }


def json_tahmin(model, x):
    """Dışa aktarılan JSON ile tahmin (sunucudaki model.js'in Python eşi; doğrulama için)."""
    toplam = model["baslangic"]
    for a in model["agaclar"]:
        i = 0
        while a["l"][i] != -1:
            i = a["l"][i] if x[a["f"][i]] <= a["t"][i] else a["r"][i]
        toplam += model["ogrenme_orani"] * a["v"][i]
    return toplam


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    p.add_argument("--port", default=os.environ.get("PGPORT", "5432"))
    p.add_argument("--kullanici", default=os.environ.get("PGUSER", "postgres"))
    p.add_argument("--sifre", default=os.environ.get("PGPASSWORD"))
    p.add_argument("--db", default=os.environ.get("PGDATABASE", "icomfort"))
    p.add_argument("--test-baslangic", default="2024-06-01")
    a = p.parse_args()

    import psycopg2
    from sklearn.ensemble import GradientBoostingRegressor

    c = psycopg2.connect(host=a.host, port=a.port, user=a.kullanici, password=a.sifre, dbname=a.db)
    cur = c.cursor()
    cur.execute("SELECT to_regclass('icomfort.v_egitim') IS NOT NULL")
    if not cur.fetchone()[0]:
        raise SystemExit("icomfort.v_egitim yok: önce veri/scripts/db_kur.py çalıştırın.")
    cur.execute("""SELECT tarih, saat, grup, gun_tipi, haftanin_gunu, ay, binis,
                          sicaklik, yagis_mm, ruzgar_kmh, hava_kodu,
                          planli_sefer_sayisi * kapasite * devir_katsayisi AS kapasite_saat
                   FROM icomfort.v_egitim
                   WHERE grup = ANY(%s) AND sicaklik IS NOT NULL
                   ORDER BY tarih, saat, grup""", (GRUPLAR,))
    satirlar = cur.fetchall()
    c.close()

    tatil = set(TATILLER)
    test_bas = date.fromisoformat(a.test_baslangic)
    veri = []
    for t, saat, grup, gt, hg, ay, binis, sic, yag, ruz, wmo, kap in satirlar:
        veri.append(dict(tarih=t, saat=int(saat), grup=grup, gt=gt, hg=int(hg), ay=int(ay), binis=float(binis),
                         sic=float(sic), yag=float(yag or 0), ruz=float(ruz or 0), kat=wmo_kategori(wmo),
                         tatil=1 if t.isoformat() in tatil else 0,
                         kap=float(kap) if kap is not None else np.nan))
    egitim = [v for v in veri if v["tarih"] < test_bas]
    test = [v for v in veri if v["tarih"] >= test_bas]

    # Geçmiş ortalama: yalnızca eğitim dönemi, grup x gün tipi x saat (icomfort.v_saat_profil ile aynı tanım)
    toplam, sayi = {}, {}
    for v in egitim:
        k = (v["grup"], v["gt"], v["saat"])
        toplam[k] = toplam.get(k, 0) + v["binis"]
        sayi[k] = sayi.get(k, 0) + 1
    profil = {k: toplam[k] / sayi[k] for k in toplam}
    for v in veri:
        v["profil"] = profil.get((v["grup"], v["gt"], v["saat"]))
    egitim = [v for v in egitim if v["profil"]]
    test = [v for v in test if v["profil"] is not None]

    def X(lst):
        return np.array([satir_ozellik(v["saat"], v["hg"], v["ay"], v["tatil"], v["sic"], v["yag"], v["ruz"],
                                       v["grup"], v["kat"]) for v in lst], float)

    xe, xt = X(egitim), X(test)
    ye = np.array([v["binis"] / v["profil"] for v in egitim])
    we = np.array([v["profil"] for v in egitim])   # kalabalık saatler hatada daha çok ağırlık taşısın
    model = GradientBoostingRegressor(**HIPER)
    model.fit(xe, ye, sample_weight=we)

    pt = np.array([v["profil"] for v in test])
    tahmin_model = model.predict(xt) * pt
    gercek = np.array([v["binis"] for v in test])
    kap = np.array([v["kap"] for v in test])

    kirilimlar = [("Tümü", lambda v: True),
                  ("Tatil günleri hariç", lambda v: v["tatil"] == 0),
                  ("Yağışlı saatler (> 0,2 mm)", lambda v: v["yag"] > 0.2),
                  ("Kuru saatler", lambda v: v["yag"] <= 0.2)] + \
                 [(f"Grup: {g}", (lambda g: lambda v: v["grup"] == g)(g)) for g in GRUPLAR]
    sonuc = []
    for ad, kosul in kirilimlar:
        m = np.array([kosul(v) for v in test])
        if not m.any():
            continue
        b = metrik(gercek[m], pt[m], kap[m])
        md = metrik(gercek[m], tahmin_model[m], kap[m])
        sonuc.append((ad, b, md))

    # Öğrenilen hava etkisi: aynı saat/gün/ay için gerçek hava ile "açık, kuru, ayın ortalama sıcaklığı" karşılaştırması
    ay_sic, ay_ruz = {}, {}
    for v in egitim:
        ay_sic.setdefault(v["ay"], []).append(v["sic"])
        ay_ruz.setdefault(v["ay"], []).append(v["ruz"])
    ay_sic = {k: round(float(np.mean(l)), 2) for k, l in ay_sic.items()}
    ay_ruz = {k: round(float(np.mean(l)), 2) for k, l in ay_ruz.items()}
    xref = np.array([satir_ozellik(v["saat"], v["hg"], v["ay"], v["tatil"], ay_sic[v["ay"]], 0.0, ay_ruz[v["ay"]],
                                   v["grup"], "acik") for v in veri], float)
    xgercek = X(veri)
    etki = model.predict(xgercek) / model.predict(xref) - 1
    hava_tablo = []
    for k in KATEGORILER:
        e = [etki[i] for i, v in enumerate(veri) if v["kat"] == k]
        if e:
            hava_tablo.append((k, len(e), 100 * float(np.mean(e)), 100 * float(np.median(e))))
    yagis_tablo = []
    for alt, ust, ad in [(0.2, 1, "0,2–1 mm"), (1, 3, "1–3 mm"), (3, 1e9, "3 mm üzeri")]:
        e = [etki[i] for i, v in enumerate(veri) if alt < v["yag"] <= ust]
        if e:
            yagis_tablo.append((ad, len(e), 100 * float(np.mean(e))))

    # ---- dışa aktar
    cikti = {
        "surum": SURUM,
        "olusturma": datetime.now().isoformat(timespec="seconds"),
        "aciklama": "Hedef: biniş / geçmiş ortalama oranı. Tahmin = geçmiş ortalama x model oranı.",
        "ozellikler": OZELLIKLER,
        "gruplar": GRUPLAR,
        "kategoriler": KATEGORILER,
        "tatiller": TATILLER,
        "ay_ort_sicaklik": {str(k): v for k, v in sorted(ay_sic.items())},
        "ay_ort_ruzgar": {str(k): v for k, v in sorted(ay_ruz.items())},
        "hiperparametreler": {k: v for k, v in HIPER.items()},
        "egitim": {"baslangic": str(min(v["tarih"] for v in egitim)), "bitis": str(max(v["tarih"] for v in egitim)),
                   "satir": len(egitim)},
        "test": {"baslangic": str(min(v["tarih"] for v in test)), "bitis": str(max(v["tarih"] for v in test)),
                 "satir": len(test)},
        "metrikler": {ad: {"gecmis_ortalama": b, "model": md} for ad, b, md in sonuc},
        # gRPC yanıtındaki 'confidence': test döneminde doluluk hatasının 1 - MAE/ortalama doluluk biçimi
        "guven": None,
        "baslangic": float(model.init_.constant_[0][0]),
        "ogrenme_orani": float(model.learning_rate),
        "agaclar": [agac_json(e[0]) for e in model.estimators_],
    }
    mm = np.isfinite(kap) & (kap > 0)
    ort_dol = float(np.mean(100 * gercek[mm] / kap[mm]))
    cikti["guven"] = round(max(0.0, 1 - sonuc[0][2]["mae_doluluk"] / ort_dol), 2)

    # JSON ile sklearn aynı sonucu veriyor mu?
    ornek = xt[:: max(1, len(xt) // 500)]
    fark = max(abs(json_tahmin(cikti, list(x)) - s) for x, s in zip(ornek, model.predict(ornek)))
    assert fark < 1e-6, f"JSON dışa aktarımı sklearn ile uyuşmuyor (fark {fark})"

    os.makedirs(os.path.dirname(MODEL_YOLU), exist_ok=True)
    with open(MODEL_YOLU, "w", encoding="utf-8") as f:
        json.dump(cikti, f, ensure_ascii=False, separators=(",", ":"))

    os.makedirs(os.path.dirname(CSV_YOLU), exist_ok=True)
    with open(CSV_YOLU, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["kirilim", "yontem", "n", "mae_binis", "rmse_binis", "mae_doluluk_puan", "rmse_doluluk_puan"])
        for ad, b, md in sonuc:
            for yontem, r in (("gecmis_ortalama", b), (SURUM, md)):
                w.writerow([ad, yontem, r["n"], round(r["mae_binis"], 1), round(r["rmse_binis"], 1),
                            round(r["mae_doluluk"], 2), round(r["rmse_doluluk"], 2)])

    rapor_yaz(cikti, sonuc, hava_tablo, yagis_tablo, ort_dol, model)
    g = sonuc[0]
    print(f"Eğitim {len(egitim)} satır, test {len(test)} satır ({cikti['test']['baslangic']} .. {cikti['test']['bitis']})")
    print(f"Geçmiş ortalama : MAE {g[1]['mae_binis']:.0f} biniş, RMSE {g[1]['rmse_binis']:.0f} | "
          f"doluluk MAE {g[1]['mae_doluluk']:.2f}, RMSE {g[1]['rmse_doluluk']:.2f} puan")
    print(f"{SURUM:16s}: MAE {g[2]['mae_binis']:.0f} biniş, RMSE {g[2]['rmse_binis']:.0f} | "
          f"doluluk MAE {g[2]['mae_doluluk']:.2f}, RMSE {g[2]['rmse_doluluk']:.2f} puan")
    print(f"Model: {MODEL_YOLU} ({os.path.getsize(MODEL_YOLU) // 1024} KB, JSON-sklearn farkı {fark:.1e})")
    print(f"Rapor: {RAPOR_YOLU}")


def tr(x, ondalik=0):
    """Türkçe sayı biçimi: binlik nokta, ondalık virgül (1.234,56)."""
    return f"{x:,.{ondalik}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def yuzde(a, b):
    return ("+" if b >= a else "−") + "%" + tr(abs(100 * (b - a) / a), 1)


def etki(x):
    return ("+" if x >= 0 else "−") + "%" + tr(abs(x), 1)


def rapor_yaz(m, sonuc, hava_tablo, yagis_tablo, ort_dol, model):
    s = []
    s.append("# Doluluk modeli: değerlendirme\n")
    s.append(f"> Bu dosya `ml/egit.py` tarafından üretilir ({m['olusturma']}). Elle düzenlemeyin; "
             "betiği yeniden çalıştırın.\n")
    s.append("## Kurulum\n")
    s.append(f"- **Veri:** İBB saatlik toplu ulaşım veri seti (gerçek İstanbulkart binişleri) ve Open-Meteo "
             f"saatlik hava. Grup x tarih x saat düzeyinde, gruplar: {', '.join(m['gruplar'])}.")
    s.append(f"- **Bölme (zamana göre):** eğitim {m['egitim']['baslangic']} – {m['egitim']['bitis']} "
             f"({m['egitim']['satir']} satır), test {m['test']['baslangic']} – {m['test']['bitis']} "
             f"({m['test']['satir']} satır). Model test dönemini eğitimde hiç görmez.")
    s.append("- **Geçmiş ortalama (temel yöntem):** eğitim dönemindeki grup x gün tipi (iş günü / Cumartesi / Pazar) "
             "x saat ortalaması. Uygulamanın `mv_durak_saatlik_doluluk` ile yaptığı tahminin aynısıdır.")
    s.append("- **Model:** gradyan artırma (`sklearn.ensemble.GradientBoostingRegressor`, "
             + ", ".join(f"{k}={v}" for k, v in m["hiperparametreler"].items()) + "). "
             "Hedef binişin geçmiş ortalamaya oranıdır; tahmin = geçmiş ortalama x model oranı.")
    s.append(f"- **Özellikler:** {', '.join(m['ozellikler'])}.")
    s.append("- **Doluluk yüzdesi:** biniş / (planlı sefer x kapasite x devir katsayısı) x 100. "
             f"Test dönemindeki ortalama doluluk %{tr(ort_dol, 1)}.\n")

    s.append("## Sonuç: MAE ve RMSE (test dönemi)\n")
    s.append("Biniş = o saatte o gruba yapılan İstanbulkart binişi (yolcu/saat). "
             "Doluluk = yüzde puanı. Düşük değer daha iyidir.\n")
    s.append("| Kırılım | Satır | Yöntem | MAE (biniş) | RMSE (biniş) | MAE (doluluk, puan) | RMSE (doluluk, puan) |")
    s.append("|---|---:|---|---:|---:|---:|---:|")
    for ad, b, md in sonuc:
        s.append(f"| {ad} | {tr(b['n'])} | Geçmiş ortalama | {tr(b['mae_binis'])} | {tr(b['rmse_binis'])} | "
                 f"{tr(b['mae_doluluk'], 2)} | {tr(b['rmse_doluluk'], 2)} |")
        s.append(f"| | | **{m['surum']}** | **{tr(md['mae_binis'])}** ({yuzde(b['mae_binis'], md['mae_binis'])}) | "
                 f"**{tr(md['rmse_binis'])}** ({yuzde(b['rmse_binis'], md['rmse_binis'])}) | "
                 f"**{tr(md['mae_doluluk'], 2)}** ({yuzde(b['mae_doluluk'], md['mae_doluluk'])}) | "
                 f"**{tr(md['rmse_doluluk'], 2)}** ({yuzde(b['rmse_doluluk'], md['rmse_doluluk'])}) |")
    s.append("")
    s.append(f"gRPC yanıtındaki güven skoru (`confidence`) = 1 − (model doluluk MAE / ortalama doluluk) = "
             f"**{tr(m['guven'], 2)}**.\n")

    s.append("## Öğrenilen hava etkisi\n")
    s.append("Aynı saat, gün, ay ve grup için modelin tahmini; gerçek hava ile \"açık, yağışsız, ayın ortalama "
             "sıcaklığı ve rüzgârı\" senaryosu karşılaştırılır. Tüm veri üzerinde ortalama:\n")
    s.append("| Hava kategorisi | Saat sayısı | Ortalama etki | Medyan etki |")
    s.append("|---|---:|---:|---:|")
    for k, n, ort, med in hava_tablo:
        s.append(f"| {k} | {tr(n)} | {etki(ort)} | {etki(med)} |")
    s.append("")
    s.append("| Yağış miktarı | Saat sayısı | Ortalama etki |")
    s.append("|---|---:|---:|")
    for ad, n, ort in yagis_tablo:
        s.append(f"| {ad} | {tr(n)} | {etki(ort)} |")
    s.append("")
    s.append("**Yorum:** Gerçek veride yağış ve kar İstanbulkart binişini *azaltıyor* (bazı yolculuklar "
             "erteleniyor ya da başka araçla yapılıyor). Uygulamanın eski hava katsayıları (`fn_tahmini_doluluk`: "
             "yağmur ×1,18, kar ×1,25) sentetik demo verisine göre elle seçilmişti; model ise etkiyi gerçek veriden "
             "ölçer. Biniş sayısı araç içi yükü doğrudan ölçmez: trafik yavaşladığında sefer başına yük artabilir, "
             "bu etki modelde yoktur (açık veride sefer başı yük bulunmuyor).\n")

    s.append("## Özellik önemleri\n")
    s.append("| Özellik | Önem |")
    s.append("|---|---:|")
    for ad, v in sorted(zip(m["ozellikler"], model.feature_importances_), key=lambda t: -t[1]):
        if v >= 0.005:
            s.append(f"| {ad} | {tr(v, 3)} |")
    s.append("")
    s.append("## Sınırlar\n")
    s.append("- Eğitim verisi 2023-01 – 2024-10 arasıdır; bazı aylarda yalnızca 5–10 gün bulunur (veri/README.md).")
    s.append("- Kapasite (metrobüs 150, otobüs 100) ve devir katsayısı (2,5) varsayımdır; doluluk metrikleri bu "
             "varsayımlara bağlıdır, biniş metrikleri değildir.")
    s.append("- Yağışlı saat kırılımı test döneminde (yaz–sonbahar) az satır içerir; oradaki büyük iyileşme "
             "küçük örneğe dayanır, genel satırla birlikte okunmalıdır.")
    s.append("- Sıcaklık ve ay en önemli özelliklerdir; ikisi mevsimle birlikte değiştiği için etkileri tam "
             "ayrıştırılamaz. Hava etkisi bu yüzden ayın ortalama sıcaklığına göre hesaplanır.")
    s.append("- Model grup düzeyindedir (METROBUS, 500T, 14M, 15F). Sunucu diğer hatlar için dört grubun "
             "ortalama oranını kullanır.")
    with open(RAPOR_YOLU, "w", encoding="utf-8") as f:
        f.write("\n".join(s) + "\n")


if __name__ == "__main__":
    main()
