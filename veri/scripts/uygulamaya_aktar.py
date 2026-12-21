"""Gerçek veriyi (icomfort şeması) uygulamanın veritabanına (durak şeması) aktarır.

Uygulamanın demo verisi (db/08_ornek_veri.sql) yerine çalışır; db/kurulum.sql'deki diğer
betikler (01-07, functions, views, 15, 10-12, 17) aynen kullanılır.

  py uygulamaya_aktar.py --sifre "..."                     # varsayılan: son 7 gün + 2 gün ileri
  py uygulamaya_aktar.py --sifre "..." --gecmis-gun 14 --ileri-gun 3
  py uygulamaya_aktar.py --sifre "..." --uygulama-db C:\\yol\\iComfort\\db

Önce: db_kur.py ile icomfort şeması yüklenmiş olmalı (aynı veritabanında).

Ne GERÇEK, ne TAHMİNİ:
  gerçek  : ilçe, durak (İETT kodu, ad, koordinat), hat, güzergâh sırası, araç (İETT kapı no),
            geçmiş seferler (İETT sefer arşivi: planlanan kalkış, süre, iptal), gelecek seferler
            (İETT planlı tarife), saatlik hava (Open-Meteo)
  tahmini : yolcu_sayim. Açık veride sefer x durak sayımı yok; son N günün tamamlanan seferleri için
            2023-24 gerçek saatlik İstanbulkart binişlerinden (v_saat_profil) türetilir:
            sefer başı biniş = saatlik biniş / planlı sefer, araç yükü = sefer başı biniş / devir katsayısı,
            güzergâh boyunca ortası dolu bir eğriyle dağıtılır. Uygulamanın doluluk tahmini
            (mv_durak_saatlik_doluluk -> fn_tahmini_doluluk) bunun üzerinden çalışır; ML modeli
            doluluk_tahmini tablosuna yazınca onun tahmini öncelik alır.
"""
import argparse
import csv
import heapq
import io
import json
import math
import os
import ssl
import sys
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta

KOK = os.path.dirname(os.path.abspath(__file__))
# repo düzeni: <repo>/veri/scripts -> <repo>/db ; repo dışı kopya: <klasör>/scripts -> <klasör>/uygulama_db
VARSAYILAN_UYG_DB = next((d for d in (os.path.abspath(os.path.join(KOK, "..", "..", "db")),
                                      os.path.abspath(os.path.join(KOK, "..", "uygulama_db")))
                          if os.path.exists(os.path.join(d, "01_sema.sql"))),
                         os.path.abspath(os.path.join(KOK, "..", "..", "db")))
# db/kurulum.sql ile aynı sıra; yalnızca 08_ornek_veri.sql (demo verisi) yerine bu betiğin
# gerçek verisi yüklenir. Bu dosyalar veri içermez, yalnızca nesne ve yetki tanımlar.
UYG_DOSYALAR = ["01_sema.sql", "02_performans.sql", "03_fonksiyonlar.sql", "04_viewler.sql",
                "05_prosedurler.sql", "06_tetikleyiciler.sql", "07_guvenlik.sql"]
UYG_DOSYALAR_SONRA = ["functions.sql", "views.sql", "15_roles.sql", "10_canli_konum.sql",
                      "11_konum_prosedurler.sql", "12_konum_yetki.sql", "17_gateway_okuma.sql",
                      "21_topluluk.sql"]
# db/19_rol_parolalari.sql psql'e özgü (\getenv) olduğu için burada çalıştırılamaz; aynı işi
# rol_parolalari() aynı ortam değişkenleriyle yapar.
ROL_PAROLA_ORTAM = [("db_admin", "ICOMFORT_PAROLA_ADMIN"), ("operator_kullanici", "ICOMFORT_PAROLA_OPERATOR"),
                    ("gateway_app", "ICOMFORT_PAROLA_GATEWAY"), ("ml_servis", "ICOMFORT_PAROLA_ML"),
                    ("analist_kullanici", "ICOMFORT_PAROLA_ANALIST")]

ILCE_DUZELT = {
    "Atasehir": "Ataşehir", "Bakirköy": "Bakırköy", "Besiktas": "Beşiktaş", "Beyoglu": "Beyoğlu",
    "Kadiköy": "Kadıköy", "Kagithane": "Kağıthane", "Sisli": "Şişli", "Çayirova": "Çayırova",
}
HAVA_NOKTA = {   # db_kur ile aynı 4 nokta
    "avcilar_zincirlikuyu_34": (41.02, 28.85),
    "kadikoy_14M_15F": (40.99, 29.03),
    "kartal_tuzla_500T": (40.88, 29.25),
    "beykoz_kavacik_15F": (41.10, 29.09),
}
WMO = [  # (kod, açıklama, kategori)
    (0, "Açık", "acik"), (1, "Çoğunlukla açık", "acik"), (2, "Parçalı bulutlu", "bulutlu"),
    (3, "Kapalı", "bulutlu"), (45, "Sis", "sisli"), (48, "Kırağılı sis", "sisli"),
    (51, "Hafif çisenti", "yagmurlu"), (53, "Çisenti", "yagmurlu"), (55, "Yoğun çisenti", "yagmurlu"),
    (56, "Donan çisenti", "yagmurlu"), (57, "Yoğun donan çisenti", "yagmurlu"),
    (61, "Hafif yağmur", "yagmurlu"), (63, "Orta yağmur", "yagmurlu"), (65, "Şiddetli yağmur", "yagmurlu"),
    (66, "Donan yağmur", "yagmurlu"), (67, "Şiddetli donan yağmur", "yagmurlu"),
    (71, "Hafif kar", "karli"), (73, "Orta kar", "karli"), (75, "Yoğun kar", "karli"),
    (77, "Kar taneleri", "karli"), (80, "Hafif sağanak", "yagmurlu"), (81, "Sağanak", "yagmurlu"),
    (82, "Şiddetli sağanak", "yagmurlu"), (85, "Kar sağanağı", "karli"), (86, "Yoğun kar sağanağı", "karli"),
    (95, "Gök gürültülü fırtına", "firtina"), (96, "Dolu ile fırtına", "firtina"),
    (99, "Şiddetli dolu ile fırtına", "firtina"),
]
DEMO_KULLANICI = [  # db/08_ornek_veri.sql ile aynı demo hesaplar
    ("Sistem Yöneticisi", "admin@icomfort.app", "Admin1234!", "05001112233", "admin"),
    ("Mehmet Operatör", "mehmet.op@icomfort.app", "Operator123!", "05334445566", "operator"),
    ("Ayşe Demir", "ayse.demir@example.com", "Yolcu1234!", "05321234567", "yolcu"),
    ("Can Yıldız", "can.yildiz@example.com", "Yolcu1234!", "05447654321", "yolcu"),
    ("Elif Kaya", "elif.kaya@example.com", "Yolcu1234!", None, "yolcu"),
]
MOLA_DK = 5            # araç iki sefer arasında en az bu kadar bekler
VARSAYILAN_HIZ = 20.0  # km/sa, arşivde süre yoksa


def mesafe_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def plaka(kapi, kullanilan):
    """İETT kapı no -> uygulamanın plaka biçimi (^34 [A-Z]{1,3} [0-9]{2,4}$). Gerçek plaka değildir."""
    harf = "".join(c for c in kapi.upper() if "A" <= c <= "Z")[:3] or "X"
    rakam = "".join(c for c in kapi if c.isdigit())[-4:].rjust(2, "0")
    p = f"34 {harf} {rakam}"
    ek = iter("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    while p in kullanilan:
        p = f"34 {(harf + next(ek))[:3]} {rakam}"
    kullanilan.add(p)
    return p


def copy(cur, tablo, kolonlar, satirlar):
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    n = 0
    for s in satirlar:
        w.writerow(["" if v is None else v for v in s])
        n += 1
    buf.seek(0)
    cur.copy_expert(f"COPY {tablo} ({', '.join(kolonlar)}) FROM STDIN (FORMAT csv, NULL '')", buf)
    return n


def sql_dosya_calistir(cur, yol):
    with open(yol, encoding="utf-8") as f:
        cur.execute(f.read())


def rol_parolalari(cur):
    """db/19_rol_parolalari.sql'in eşi: ortam değişkeni verilen rolün parolasını atar,
    verilmeyene dokunmaz (ilk kurulumda parolasız kalır ve giriş yapamaz)."""
    from psycopg2 import sql
    for rol, ortam in ROL_PAROLA_ORTAM:
        parola = os.environ.get(ortam)
        if parola:
            cur.execute(sql.SQL("ALTER ROLE {} PASSWORD %s").format(sql.Identifier(rol)), (parola,))
            print(f"   {rol:18s} parola atandı")
        else:
            print(f"   {rol:18s} {ortam} yok, parola değiştirilmedi")


def open_meteo(gecmis, ileri):
    """4 nokta için saatlik hava: geçmiş N gün + ileri M gün (yerel saat)."""
    ctx = ssl.create_default_context()
    out = {}
    for ad, (la, lo) in HAVA_NOKTA.items():
        url = (f"https://api.open-meteo.com/v1/forecast?latitude={la}&longitude={lo}"
               f"&hourly=temperature_2m,precipitation,wind_speed_10m,weather_code"
               f"&past_days={gecmis + 1}&forecast_days={ileri + 1}&timezone=Europe%2FIstanbul")
        with urllib.request.urlopen(url, timeout=60, context=ctx) as r:
            h = json.loads(r.read())["hourly"]
        out[ad] = [(t.replace("T", " ") + ":00", h["temperature_2m"][i], h["precipitation"][i],
                    h["wind_speed_10m"][i], h["weather_code"][i]) for i, t in enumerate(h["time"])
                   if h["temperature_2m"][i] is not None]
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", default=os.environ.get("PGHOST", "localhost"))
    p.add_argument("--port", default=os.environ.get("PGPORT", "5432"))
    p.add_argument("--kullanici", default=os.environ.get("PGUSER", "postgres"))
    p.add_argument("--sifre", default=os.environ.get("PGPASSWORD"))
    p.add_argument("--db", default=os.environ.get("PGDATABASE", "icomfort"))
    p.add_argument("--uygulama-db", default=VARSAYILAN_UYG_DB, help="uygulamanın db/ klasörü (01_sema.sql ...)")
    p.add_argument("--gecmis-gun", type=int, default=7)
    p.add_argument("--ileri-gun", type=int, default=2)
    p.add_argument("--hava-indirme", action="store_true",
                   help="Open-Meteo'ya bağlanma; sadece icomfort.hava_saatlik + canli_hava kullan")
    a = p.parse_args()

    import psycopg2
    for f in UYG_DOSYALAR + UYG_DOSYALAR_SONRA:
        if not os.path.exists(os.path.join(a.uygulama_db, f)):
            sys.exit(f"Uygulamanın db klasörü bulunamadı: {a.uygulama_db} ({f} yok). --uygulama-db ile ver.")

    c = psycopg2.connect(host=a.host, port=a.port, user=a.kullanici, password=a.sifre, dbname=a.db)
    cur = c.cursor()
    cur.execute("SELECT to_regclass('icomfort.hat_durak') IS NOT NULL")
    if not cur.fetchone()[0]:
        sys.exit("icomfort şeması yok: önce db_kur.py çalıştır.")

    cur.execute("SET TIME ZONE 'Europe/Istanbul'")
    cur.execute("SELECT localtimestamp(0), current_date")
    simdi, bugun = cur.fetchone()
    bas_gun = bugun - timedelta(days=a.gecmis_gun)
    bit_gun = bugun + timedelta(days=a.ileri_gun)
    print(f"Pencere: {bas_gun} .. {bit_gun} (şimdi {simdi})")

    # ------------------------------------------------------------ 1) uygulama şeması
    print("1) Uygulama şeması kuruluyor (db/kurulum.sql sırası, 08 hariç)...")
    for f in UYG_DOSYALAR + UYG_DOSYALAR_SONRA:
        sql_dosya_calistir(cur, os.path.join(a.uygulama_db, f))
    rol_parolalari(cur)
    c.commit()
    cur.execute("SET search_path = durak, public")
    cur.execute("SET TIME ZONE 'Europe/Istanbul'")

    # ------------------------------------------------------------ 2) referans
    cur.execute("""SELECT h.hat_kodu, h.hat_adi, h.grup, h.arac_tipi, h.kapasite
                   FROM icomfort.hat h
                   WHERE EXISTS (SELECT 1 FROM icomfort.planli_sefer p WHERE p.hat_kodu = h.hat_kodu)
                   ORDER BY h.hat_kodu""")
    hatlar = {r[0]: r for r in cur.fetchall()}
    cur.execute("""SELECT hat_kodu, yon, sira, durak_kodu, durak_adi, lat, lon, ilce
                   FROM icomfort.hat_durak WHERE lat IS NOT NULL ORDER BY hat_kodu, yon, sira""")
    hd_ham = [r for r in cur.fetchall() if r[0] in hatlar]

    duraklar = {}
    for _, _, _, kod, ad, lat, lon, ilce in hd_ham:
        duraklar.setdefault(kod, (ad.strip(), float(lat), float(lon), ILCE_DUZELT.get(ilce, ilce or "Bilinmiyor")))

    ilce_konum = defaultdict(list)
    for ad, lat, lon, ilce in duraklar.values():
        ilce_konum[ilce].append((lat, lon))
    ilce_nokta = {}
    for ilce, ks in ilce_konum.items():
        mer = (sum(k[0] for k in ks) / len(ks), sum(k[1] for k in ks) / len(ks))
        ilce_nokta[ilce] = min(HAVA_NOKTA, key=lambda n: mesafe_km(mer, HAVA_NOKTA[n]))

    n = copy(cur, "ilce", ["ilce_adi"], ([i] for i in sorted(ilce_konum)))
    cur.execute("SELECT ilce_adi, ilce_id FROM ilce")
    ilce_id = dict(cur.fetchall())
    copy(cur, "hava_kosulu", ["wmo_kodu", "aciklama", "kategori"], WMO)
    n_d = copy(cur, "durak", ["durak_kodu", "durak_adi", "ilce_id", "enlem", "boylam"],
               ([k, v[0][:100], ilce_id[v[3]], round(v[1], 6), round(v[2], 6)] for k, v in sorted(duraklar.items())))
    cur.execute("SELECT durak_kodu, durak_id FROM durak")
    durak_id = dict(cur.fetchall())
    copy(cur, "hat", ["hat_kodu", "hat_adi"], ([k, v[1][:150]] for k, v in hatlar.items()))
    cur.execute("SELECT hat_kodu, hat_id FROM hat")
    hat_id = dict(cur.fetchall())
    print(f"2) {len(ilce_id)} ilçe, {n_d} durak, {len(hat_id)} hat")

    # ------------------------------------------------------------ 3) güzergâh + varış dakikaları
    # Hat+yön için tipik sefer süresi: arşivdeki tamamlanan ana güzergâh (_D0) seferlerinin medyanı
    cur.execute("""
        SELECT hat_kodu, substring(guzergah_kodu from '_([GD])_') AS yon,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM bitis - baslama) / 60)
        FROM icomfort.sefer_arsiv
        WHERE durum = 'T' AND baslama IS NOT NULL AND bitis > baslama
          AND guzergah_kodu ~ '_D0'
          AND bitis - baslama BETWEEN interval '5 min' AND interval '4 hours'
        GROUP BY 1, 2""")
    sure_dk = {(h, y): float(m) for h, y, m in cur.fetchall() if y}

    # Arşivde süre yoksa ikinci kaynak: GTFS tarifesindeki planlı sefer süresi (ana güzergâh _D0,
    # ilk ve son zaman noktası arası, seferler üzerinden medyan). GTFS stop_times'ta sefer başına
    # yalnızca 2 zaman noktası (başlangıç/bitiş) var; ara durak saatleri boş olduğundan durak bazlı
    # varış dakikası GTFS'ten alınamaz, mesafe payıyla dağıtılır.
    cur.execute("""
        SELECT g.hat_kodu, substring(g.guzergah_kodu from '_([GD])_') AS yon,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t.sure) / 60)
        FROM icomfort.guzergah g
        JOIN icomfort.gtfs_sefer s ON s.route_id = g.route_id
        JOIN (SELECT trip_id, max(varis) - min(varis) AS sure
                FROM icomfort.gtfs_durak_saati WHERE varis IS NOT NULL GROUP BY trip_id) t
          ON t.trip_id = s.trip_id
        WHERE g.guzergah_kodu ~ '_D0$' AND t.sure BETWEEN interval '5 min' AND interval '4 hours'
        GROUP BY 1, 2""")
    gtfs_dk = {(h, y): float(m) for h, y, m in cur.fetchall() if y}
    kaynak_say = {"arsiv": 0, "gtfs": 0, "hiz": 0}

    guzergah = defaultdict(list)          # (hat, yon) -> [(durak_kodu, lat, lon)]
    for h, y, _, kod, _, lat, lon, _ in hd_ham:
        guzergah[(h, y)].append((kod, float(lat), float(lon)))
    hd_satir, hat_sure = [], {}
    for (h, y), lst in guzergah.items():
        kum = [0.0]
        for i in range(1, len(lst)):
            kum.append(kum[-1] + mesafe_km(lst[i - 1][1:], lst[i][1:]))
        toplam = kum[-1] or 1.0
        if sure_dk.get((h, y)):
            sure, kaynak = sure_dk[(h, y)], "arsiv"
        elif gtfs_dk.get((h, y)):
            sure, kaynak = gtfs_dk[(h, y)], "gtfs"
        else:
            sure, kaynak = toplam / VARSAYILAN_HIZ * 60, "hiz"
        kaynak_say[kaynak] += 1
        hat_sure[(h, y)] = int(round(sure)) + MOLA_DK
        for i, (kod, _, _) in enumerate(lst):
            hd_satir.append([hat_id[h], y, i + 1, durak_id[kod], int(round(sure * kum[i] / toplam))])
    copy(cur, "hat_durak", ["hat_id", "yon", "sira_no", "durak_id", "ort_varis_dk"], hd_satir)
    print(f"3) {len(hd_satir)} hat-durak satırı, {len(hat_sure)} güzergâh "
          f"(sefer süresi: {kaynak_say['arsiv']} İETT arşivi, {kaynak_say['gtfs']} GTFS tarifesi, "
          f"{kaynak_say['hiz']} varsayılan hız)")

    # ------------------------------------------------------------ 4) seferler + araçlar
    cur.execute("SELECT max(tarih) FROM icomfort.sefer_arsiv")
    arsiv_son = cur.fetchone()[0] or (bas_gun - timedelta(days=1))
    cur.execute("""
        SELECT hat_kodu, substring(guzergah_kodu from '_([GD])_'), kapi_no, durum,
               coalesce(planlanan_baslangic, duzenlenen_baslangic, baslama), baslama, bitis
        FROM icomfort.sefer_arsiv
        WHERE tarih BETWEEN %s AND %s AND kapi_no IS NOT NULL
          AND coalesce(planlanan_baslangic, duzenlenen_baslangic, baslama) IS NOT NULL""",
                (bas_gun, min(arsiv_son, bit_gun)))
    seferler = []   # [hat, yon, kapi, kalkis, bitis, durum]
    for h, y, kapi, durum, kalkis, bas, bit in cur.fetchall():
        if h not in hat_id or (h, y) not in hat_sure:
            continue
        sure = hat_sure[(h, y)]
        if bas and bit and timedelta(minutes=5) <= bit - bas <= timedelta(hours=4):
            sure = int((bit - bas).total_seconds() // 60) + 1
        bitis = kalkis + timedelta(minutes=sure)
        d = "tamamlandi" if durum == "T" else "iptal"
        if bitis > simdi and d != "iptal":
            d = "yolda" if kalkis <= simdi else "planlandi"
        seferler.append([h, y, kapi, kalkis, bitis, d])
    n_arsiv = len(seferler)

    # Arşivden sonraki günler: İETT planlı tarifesi, araçlar hattın kendi kapı no havuzundan
    cur.execute("SELECT hat_kodu, yon, gun_tipi, kalkis FROM icomfort.planli_sefer WHERE yon IN ('G','D')")
    tarife = defaultdict(list)
    for h, y, g, k in cur.fetchall():
        if h in hat_id and (h, y) in hat_sure:
            tarife[g].append((h, y, k))
    cur.execute("SELECT DISTINCT hat_kodu, kapi_no FROM icomfort.sefer_arsiv WHERE kapi_no IS NOT NULL ORDER BY 1, 2")
    havuz = defaultdict(list)
    for h, k in cur.fetchall():
        havuz[h].append(k)

    gun = max(bas_gun, arsiv_son + timedelta(days=1))
    plan_sefer = defaultdict(list)
    while gun <= bit_gun:
        gt = {6: "C", 7: "P"}.get(gun.isoweekday(), "I")
        for h, y, k in tarife[gt]:
            kalkis = datetime.combine(gun, k)
            plan_sefer[h].append((kalkis, kalkis + timedelta(minutes=hat_sure[(h, y)]), y))
        gun += timedelta(days=1)
    ek_arac = 0
    for h, lst in plan_sefer.items():
        lst.sort()
        bos = [(datetime.min, k) for k in havuz.get(h, [])]
        heapq.heapify(bos)
        for kalkis, bitis, y in lst:
            if bos and bos[0][0] <= kalkis:
                _, kapi = heapq.heappop(bos)
            else:
                ek_arac += 1
                kapi = f"{h}-EK{ek_arac}"
            d = "tamamlandi" if bitis <= simdi else ("yolda" if kalkis <= simdi else "planlandi")
            seferler.append([h, y, kapi, kalkis, bitis, d])
            heapq.heappush(bos, (bitis + timedelta(minutes=MOLA_DK), kapi))

    # Aynı araç iki seferde çakışmasın (EXCLUDE kısıtı): çakışanı kısalt ya da iptal et
    arac_sefer = defaultdict(list)
    for s in seferler:
        arac_sefer[s[2]].append(s)
    for lst in arac_sefer.values():
        lst.sort(key=lambda s: s[3])
        onceki = None
        for s in lst:
            if s[5] == "iptal":
                continue
            if onceki is not None and s[3] < onceki[4]:
                if s[3] > onceki[3]:
                    onceki[4] = s[3]
                else:
                    s[5] = "iptal"
                    continue
            onceki = s

    kullanilan, arac_plaka = set(), {}
    metrobus = {h for h, v in hatlar.items() if v[3] == "metrobus"}
    arac_satir = []
    for kapi in sorted(arac_sefer):
        tip_metro = any(s[0] in metrobus for s in arac_sefer[kapi])
        arac_plaka[kapi] = plaka(kapi, kullanilan)
        arac_satir.append([arac_plaka[kapi], "metrobus" if tip_metro else "solo",
                           52 if tip_metro else 30, 150 if tip_metro else 100])
    copy(cur, "arac", ["plaka", "arac_tipi", "oturma_kapasitesi", "toplam_kapasite"], arac_satir)
    cur.execute("SELECT plaka, arac_id FROM arac")
    arac_id = dict(cur.fetchall())
    n_s = copy(cur, "sefer", ["hat_id", "yon", "arac_id", "planlanan_kalkis", "tahmini_bitis", "durum"],
               ([hat_id[s[0]], s[1], arac_id[arac_plaka[s[2]]], s[3], s[4], s[5]] for s in seferler))
    print(f"4) {len(arac_satir)} araç, {n_s} sefer ({n_arsiv} İETT arşivinden, {n_s - n_arsiv} planlı tarifeden)")
    c.commit()

    # ------------------------------------------------------------ 5) hava
    satirlar = {}
    if not a.hava_indirme:
        try:
            for nokta, lst in open_meteo(a.gecmis_gun, a.ileri_gun).items():
                for z, t, y, r, w in lst:
                    satirlar[(nokta, z)] = (t, y, r, w)
            print("5) Open-Meteo'dan hava indirildi")
        except Exception as e:
            print("5) Open-Meteo'ya ulaşılamadı, veritabanındaki hava kullanılacak:", e)
    if not satirlar:
        cur.execute("""SELECT nokta, to_char(zaman, 'YYYY-MM-DD HH24:MI:SS'), sicaklik, yagis_mm, ruzgar_kmh, hava_kodu
                       FROM icomfort.hava_saatlik WHERE zaman >= %s
                       UNION ALL
                       SELECT DISTINCT ON (nokta, date_trunc('hour', sorgu_zamani))
                              nokta, to_char(date_trunc('hour', sorgu_zamani), 'YYYY-MM-DD HH24:MI:SS'),
                              sicaklik, yagis_mm, ruzgar_kmh, hava_kodu
                       FROM icomfort.canli_hava WHERE sorgu_zamani >= %s
                       ORDER BY 1, 2""", (bas_gun, bas_gun))
        for nokta, z, t, y, r, w in cur.fetchall():
            if t is not None and w is not None:
                satirlar[(nokta, z)] = (t, y or 0, r or 0, w)
    hava = []
    for ilce, nokta in ilce_nokta.items():
        for (nk, z), (t, y, r, w) in satirlar.items():
            if nk == nokta:
                hava.append([ilce_id[ilce], z, round(float(t), 1), round(float(y or 0), 1),
                             round(float(r or 0), 1), int(w)])
    n_h = copy(cur, "hava_durumu", ["ilce_id", "olcum_zamani", "sicaklik_c", "yagis_mm", "ruzgar_kmh", "wmo_kodu"], hava)
    print(f"   {n_h} saatlik hava satırı ({len(ilce_nokta)} ilçe)")
    if n_h == 0:
        print("   UYARI: pencere için hava verisi yok. Doluluk modeli hava etkisini hesaplayamaz; "
              "services/hava-collector ile Open-Meteo'dan doldurun (node hava.js).")

    # ------------------------------------------------------------ 6) tahmini yolcu sayımı
    cur.execute("""
        INSERT INTO yolcu_sayim (sefer_id, durak_id, olcum_zamani, binen, inen, aractaki_yolcu)
        WITH sf AS (
            SELECT s.sefer_id, s.hat_id, s.yon, s.planlanan_kalkis, a.toplam_kapasite AS kap,
                   ih.grup, ih.devir_katsayisi AS devir,
                   icomfort.gun_tipi((s.planlanan_kalkis AT TIME ZONE 'Europe/Istanbul')::date) AS gt,
                   extract(hour FROM s.planlanan_kalkis AT TIME ZONE 'Europe/Istanbul')::smallint AS saat
            FROM sefer s
            JOIN arac a ON a.arac_id = s.arac_id
            JOIN hat h ON h.hat_id = s.hat_id
            JOIN icomfort.hat ih ON ih.hat_kodu = h.hat_kodu
            WHERE s.durum = 'tamamlandi' AND s.planlanan_kalkis >= %s
        ), yuk AS (
            -- gün tipine ait profil yoksa (ör. o gün tipinden hiç veri inmediyse) iş günü profili kullanılır
            SELECT sf.*, coalesce(pr.ort_binis::numeric / ps.sefer_sayisi,
                                  pri.ort_binis::numeric / psi.sefer_sayisi) / sf.devir AS ort_yuk
            FROM sf
            LEFT JOIN icomfort.v_saat_profil pr ON pr.grup = sf.grup AND pr.gun_tipi = sf.gt AND pr.saat = sf.saat
            LEFT JOIN icomfort.v_planli_sefer_saatlik ps ON ps.grup = sf.grup AND ps.gun_tipi = sf.gt AND ps.saat = sf.saat
            LEFT JOIN icomfort.v_saat_profil pri ON pri.grup = sf.grup AND pri.gun_tipi = 'I' AND pri.saat = sf.saat
            LEFT JOIN icomfort.v_planli_sefer_saatlik psi ON psi.grup = sf.grup AND psi.gun_tipi = 'I' AND psi.saat = sf.saat
        ), durakta AS (
            SELECT y.sefer_id, hd.durak_id, hd.sira_no,
                   max(hd.sira_no) OVER (PARTITION BY y.sefer_id) AS son,
                   y.planlanan_kalkis + make_interval(mins => hd.ort_varis_dk) AS zaman,
                   y.ort_yuk, y.kap
            FROM yuk y JOIN hat_durak hd ON hd.hat_id = y.hat_id AND hd.yon = y.yon
            WHERE y.ort_yuk IS NOT NULL
        ), yolcu AS (
            -- güzergâh ortasında daha dolu, uçlarda daha boş: 0,5 + 0,5·sin eğrisi, ortalaması 1'e ölçekli
            -- (tepe ≈ ortalamanın 1,22 katı) + %%±10 dağılım
            SELECT d.*,
                   CASE WHEN d.sira_no = d.son THEN 0
                        ELSE least(d.kap * 1.5, round(d.ort_yuk * (0.5 + 0.5 * sin(pi() * d.sira_no / (d.son + 0.5))) / 0.818
                                   * (0.9 + 0.2 * abs(hashtext(d.sefer_id::text || '-' || d.durak_id)) / 2147483647.0)))
                   END::int AS ytk
            FROM durakta d
        ), fark AS (
            SELECT y.*, y.ytk - coalesce(lag(y.ytk) OVER (PARTITION BY y.sefer_id ORDER BY y.sira_no), 0) AS f
            FROM yolcu y
        )
        SELECT sefer_id, durak_id, zaman, greatest(f, 0), greatest(-f, 0), ytk FROM fark""", (bas_gun,))
    print(f"6) {cur.rowcount} tahmini yolcu sayımı (son {a.gecmis_gun} günün tamamlanan seferleri)")
    c.commit()

    # ------------------------------------------------------------ 7) demo kullanıcılar + istatistik
    for ad, ep, sf, tel, rol in DEMO_KULLANICI:
        cur.execute("SELECT fn_kullanici_kaydet(%s, %s, %s, %s)", (ad, ep, sf, tel))
        cur.execute("UPDATE kullanici SET rol = %s WHERE eposta = %s", (rol, ep))
    cur.execute("""
        INSERT INTO favori (kullanici_id, durak_id, hat_id, etiket)
        SELECT k.kullanici_id, d.durak_id, h.hat_id, v.etiket
        FROM (VALUES ('ayse.demir@example.com', 'SÖĞÜTLÜÇEŞME', '34G', 'İşe gidiş'),
                     ('can.yildiz@example.com', 'KADIKÖY', '14M', 'Okul')) v(eposta, durak, hat, etiket)
        JOIN kullanici k ON k.eposta = v.eposta
        JOIN hat h ON h.hat_kodu = v.hat
        JOIN LATERAL (SELECT hd.durak_id FROM hat_durak hd JOIN durak dd USING (durak_id)
                      WHERE hd.hat_id = h.hat_id AND dd.durak_adi = v.durak LIMIT 1) d ON true
        ON CONFLICT DO NOTHING""")
    cur.execute("CALL sp_istatistik_yenile()")
    c.commit()
    c.autocommit = True
    cur.execute("ANALYZE")
    cur.execute("SELECT count(*) FROM mv_durak_saatlik_doluluk")
    print(f"7) Demo kullanıcılar eklendi, istatistikler yenilendi ({cur.fetchone()[0]} saatlik profil satırı)")
    print("Tamam. Uygulama artık gerçek durak/hat/sefer verisiyle çalışıyor.")


if __name__ == "__main__":
    main()
