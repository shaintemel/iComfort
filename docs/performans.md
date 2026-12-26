# Sorgu Performansı — Ölçüm ve Stratejiler

`arac_konum` tablosu üzerinde uygulanan bölümleme ve indeksleme
stratejilerinin önce/sonra ölçümü.

Ölçüm tarihi: 17 Aralık 2026 · PostgreSQL 17.12 · Windows 11

---

## 1. Özet

Bölümlenmiş `arac_konum` tablosunda 1.029.296 satır üzerinde:

| # | Sorgu | Önce | Sonra | Kazanç | Plan değişimi |
|---|---|---|---|---|---|
| Q1 | Bir hattın son 10 dakikadaki araçları | 115,8 ms | **1,3 ms** | **90×** | PK taraması + filtre → bileşik indeks (Bitmap Index Scan) |
| Q2 | Bir durağın yakınındaki ölçümler | 430,0 ms | **1,4 ms** | **300×** | Parallel Seq Scan → kısmi indeks |
| Q3 | Günlük sayım | 94,3 ms | **4,6 ms** | **20×** | Bölüm budama + BRIN |
| Q4 | Hat bazlı günlük özet | 200,1 ms | **8,4 ms** | **24×** | Parallel Seq Scan → BRIN + Bitmap Heap Scan |

**1 milyon satırda indeksli Q1 (1,3 ms), 29 bin satırda indekssiz
Q1'den (4,3 ms) daha hızlıdır.** İndeksleme, veri hacmi 35 kat artmasına
rağmen sorgu süresini düşürmüştür.

---

## 2. Yöntem

Ölçüm `db/13_konum_performans_olcum.sql` betiğiyle, her sorgu için
`EXPLAIN (ANALYZE, BUFFERS)` kullanılarak alınmıştır. Sıra:

```
13  → "önce" ölçümü (indeksler yokken)
14  → indeksler oluşturulur
13  → "sonra" ölçümü
```

Ham çıktılar `docs/` altındadır:

| Dosya | İçerik |
|---|---|
| `perf-01-once-gercek.txt` | 29.296 satır gerçek İETT verisi, indekssiz |
| `perf-02-once-buyuk.txt` | 1.029.296 satır, indekssiz |
| `perf-03-sonra-buyuk.txt` | 1.029.296 satır, indeksli |

### Veri seti

| Kaynak | Satır | Açıklama |
|---|---|---|
| İETT SOAP servisi | 29.296 | 3–17 Aralık arası toplanan **gerçek** araç konumu |
| Sentetik dolgu | 1.000.000 | `18_konum_sentetik_dolgu.sql`, kapı numarası `ZZ` ile başlar |

Gerçek veri servis entegrasyonunun çalıştığını gösterir; sentetik dolgu
indeks ve bölümleme etkisinin ölçülebileceği hacmi sağlar. İki küme
`kapino` ön ekiyle her zaman ayrılabilir.

---

## 3. Uygulanan stratejiler

### 3.1 Aylık RANGE bölümleme

`arac_konum` tablosu `olcum_zamani` üzerinden aylık bölümlenmiştir
(`10_canli_konum.sql`). Bölüm anahtarı birincil anahtara dahildir —
PostgreSQL bunu zorunlu kılar:

```sql
CONSTRAINT pk_arac_konum PRIMARY KEY (konum_id, olcum_zamani)
```

Etkisi Q3'te doğrudan görülür: plan `Subplans Removed: 3` satırını basar,
yani dört bölümden üçü sorgu çalışmadan plandan atılır.

Bölümleme ayrıca arşivlemeyi ucuzlatır: `sp_konum_arsivle` eski ayları
satır satır silmek yerine `DETACH PARTITION` ile ayırır. Böylece satır başına
silme ve WAL kaydı maliyeti oluşmaz. Ayırma işlemi tabloyu kısa süre kilitler;
prosedür taşınan satır sayısını loglamak için bölümü bir kez de sayar.

### 3.2 Bileşik indeks — `ix_konum_hat_zaman (hat_kodu, olcum_zamani DESC)`

Q1 "şu hattın son N dakikadaki araçları" sorusunu sorar: bir eşitlik
(`hat_kodu`), bir aralık (`olcum_zamani`) ve bir sıralama. Eşitlik kolonu
önce, aralık/sıralama kolonu sonra gelir; `DESC` yönü `ORDER BY` ile
aynıdır, böylece ayrı bir sıralama adımı gerekmez.

Önce: birincil anahtar indeksi zaman aralığını daraltıyor ama hattı
filtreyle ayıklıyordu — `Rows Removed by Filter: 324`. Sonra bu filtre
tamamen ortadan kalkar.

### 3.3 Kısmi indeks — `ix_konum_durak_zaman ... WHERE yakin_durak_kodu IS NOT NULL`

En büyük kazanç burada: **430 ms → 1,4 ms**.

Önceki plan `Parallel Seq Scan`'di ve iki bölümde toplam **399.224 satırı
filtreyle eledi**. Kayıtların bir kısmında `yakin_durak_kodu` boş olduğu
için indeks kısmi tanımlanmıştır: boş satırlar indekse hiç girmez, indeks
küçülür ve önbellekte daha iyi durur.

### 3.4 BRIN indeks — `ix_konum_zaman_brin USING brin (olcum_zamani)`

`arac_konum` sıralı zaman verisiyle beslenir: her toplama turu bir
öncekinden daha yeni kayıtlar ekler. BRIN bu düzeni kullanıp blok
aralıklarının min/max değerlerini tutar; B-tree'ye göre çok küçük yer
kaplar ve geniş zaman aralıklarında blokları eler.

Q4'ün planında `Bitmap Index Scan on arac_konum_202612_olcum_zamani_idx`
satırı bunu gösterir: 200,1 ms → 8,4 ms.

### 3.5 Bölümlenmiş tabloda indeks mirası

İndeksler üst tabloda tanımlanır, PostgreSQL her bölüm için karşılığını
otomatik oluşturur. Plan çıktısında görünen isimler bu yüzden bölüm
düzeyindedir (`arac_konum_202612_hat_kodu_olcum_zamani_idx`). Yeni bir ay
bölümü eklendiğinde indeksleri de kendiliğinden gelir.

---

## 4. Ölçeğin etkisi

Aynı sorgular iki farklı hacimde, indekssiz:

| Sorgu | 29.296 satır | 1.029.296 satır | Yavaşlama |
|---|---|---|---|
| Q1 | 4,3 ms | 115,8 ms | 27× |
| Q2 | 10,6 ms | 430,0 ms | 41× |
| Q3 | 0,8 ms | 94,3 ms | 113× |
| Q4 | 4,8 ms | 200,1 ms | 42× |

Veri 35 kat büyüdüğünde indekssiz sorgu süreleri yaklaşık aynı oranda
artmıştır — tam tarama maliyeti satır sayısıyla doğrusaldır. İndeksli
sorgular ise 1,3–8,4 ms bandında kalır.

Bu, stratejinin neden hacim büyüdükçe daha değerli hale geldiğini
gösterir: küçük veride indeks neredeyse fark etmez, büyük veride tek
belirleyici odur.

---

## 5. Tekrarlanabilirlik

```bash
psql -d icomfort -f 13_konum_performans_olcum.sql > perf-once.txt
psql -d icomfort -f 14_konum_indeksler.sql
psql -d icomfort -f 13_konum_performans_olcum.sql > perf-sonra.txt
```

`14_konum_indeksler.sql` bilinçli olarak `kurulum.sql` içinde değildir:
kurulumla birlikte çalışsaydı "önce" ölçümü hiç alınamazdı.

Sentetik dolguyu geri almak için:

```sql
DELETE FROM durak.arac_konum WHERE kapino LIKE 'ZZ%';
```
