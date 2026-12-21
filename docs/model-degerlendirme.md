# Doluluk modeli: değerlendirme

> Bu dosya `ml/egit.py` tarafından üretilir (2026-12-18T15:22:50). Elle düzenlemeyin; betiği yeniden çalıştırın.

## Kurulum

- **Veri:** İBB saatlik toplu ulaşım veri seti (gerçek İstanbulkart binişleri) ve Open-Meteo saatlik hava. Grup x tarih x saat düzeyinde, gruplar: METROBUS, 500T, 14M, 15F.
- **Bölme (zamana göre):** eğitim 2023-01-01 – 2024-05-06 (16166 satır), test 2024-06-01 – 2024-10-18 (2721 satır). Model test dönemini eğitimde hiç görmez.
- **Geçmiş ortalama (temel yöntem):** eğitim dönemindeki grup x gün tipi (iş günü / Cumartesi / Pazar) x saat ortalaması. Uygulamanın `mv_durak_saatlik_doluluk` ile yaptığı tahminin aynısıdır.
- **Model:** gradyan artırma (`sklearn.ensemble.GradientBoostingRegressor`, n_estimators=300, max_depth=3, learning_rate=0.05, subsample=0.8, loss=huber, random_state=42). Hedef binişin geçmiş ortalamaya oranıdır; tahmin = geçmiş ortalama x model oranı.
- **Özellikler:** saat, haftanin_gunu, ay, tatil, sicaklik_c, yagis_mm, ruzgar_kmh, grup_METROBUS, grup_500T, grup_14M, grup_15F, hava_acik, hava_bulutlu, hava_sisli, hava_yagmurlu, hava_karli, hava_firtina.
- **Doluluk yüzdesi:** biniş / (planlı sefer x kapasite x devir katsayısı) x 100. Test dönemindeki ortalama doluluk %33,3.

## Sonuç: MAE ve RMSE (test dönemi)

Biniş = o saatte o gruba yapılan İstanbulkart binişi (yolcu/saat). Doluluk = yüzde puanı. Düşük değer daha iyidir.

| Kırılım | Satır | Yöntem | MAE (biniş) | RMSE (biniş) | MAE (doluluk, puan) | RMSE (doluluk, puan) |
|---|---:|---|---:|---:|---:|---:|
| Tümü | 2.721 | Geçmiş ortalama | 1.407 | 3.637 | 8,52 | 11,26 |
| | | **gbr-v1** | **1.084** (−%23,0) | **2.719** (−%25,2) | **7,48** (−%12,2) | **10,34** (−%8,1) |
| Tatil günleri hariç | 2.632 | Geçmiş ortalama | 1.335 | 3.247 | 8,38 | 11,07 |
| | | **gbr-v1** | **1.076** (−%19,4) | **2.664** (−%18,0) | **7,56** (−%9,8) | **10,45** (−%5,7) |
| Yağışlı saatler (> 0,2 mm) | 98 | Geçmiş ortalama | 1.078 | 3.073 | 9,89 | 12,32 |
| | | **gbr-v1** | **385** (−%64,3) | **904** (−%70,6) | **6,69** (−%32,3) | **9,12** (−%26,0) |
| Kuru saatler | 2.623 | Geçmiş ortalama | 1.419 | 3.656 | 8,47 | 11,21 |
| | | **gbr-v1** | **1.110** (−%21,8) | **2.764** (−%24,4) | **7,51** (−%11,3) | **10,39** (−%7,3) |
| Grup: METROBUS | 739 | Geçmiş ortalama | 4.774 | 6.967 | 5,77 | 7,75 |
| | | **gbr-v1** | **3.654** (−%23,5) | **5.208** (−%25,3) | **4,96** (−%14,1) | **7,20** (−%7,1) |
| Grup: 500T | 676 | Geçmiş ortalama | 268 | 366 | 10,86 | 13,50 |
| | | **gbr-v1** | **218** (−%18,8) | **294** (−%19,6) | **9,38** (−%13,7) | **12,06** (−%10,6) |
| Grup: 14M | 591 | Geçmiş ortalama | 76 | 106 | 7,39 | 9,60 |
| | | **gbr-v1** | **67** (−%12,5) | **95** (−%10,7) | **6,51** (−%12,0) | **8,63** (−%10,1) |
| Grup: 15F | 715 | Geçmiş ortalama | 104 | 170 | 10,25 | 13,27 |
| | | **gbr-v1** | **88** (−%15,4) | **146** (−%14,6) | **9,26** (−%9,7) | **12,59** (−%5,1) |

gRPC yanıtındaki güven skoru (`confidence`) = 1 − (model doluluk MAE / ortalama doluluk) = **0,78**.

## Öğrenilen hava etkisi

Aynı saat, gün, ay ve grup için modelin tahmini; gerçek hava ile "açık, yağışsız, ayın ortalama sıcaklığı ve rüzgârı" senaryosu karşılaştırılır. Tüm veri üzerinde ortalama:

| Hava kategorisi | Saat sayısı | Ortalama etki | Medyan etki |
|---|---:|---:|---:|
| acik | 8.034 | −%0,8 | −%0,2 |
| bulutlu | 7.745 | −%1,5 | −%0,8 |
| yagmurlu | 2.910 | −%4,9 | −%3,5 |
| karli | 198 | −%26,8 | −%26,9 |

| Yağış miktarı | Saat sayısı | Ortalama etki |
|---|---:|---:|
| 0,2–1 mm | 1.121 | −%6,4 |
| 1–3 mm | 317 | −%8,3 |
| 3 mm üzeri | 77 | −%4,2 |

**Yorum:** Gerçek veride yağış ve kar İstanbulkart binişini *azaltıyor* (bazı yolculuklar erteleniyor ya da başka araçla yapılıyor). Uygulamanın eski hava katsayıları (`fn_tahmini_doluluk`: yağmur ×1,18, kar ×1,25) sentetik demo verisine göre elle seçilmişti; model ise etkiyi gerçek veriden ölçer. Biniş sayısı araç içi yükü doğrudan ölçmez: trafik yavaşladığında sefer başına yük artabilir, bu etki modelde yoktur (açık veride sefer başı yük bulunmuyor).

## Özellik önemleri

| Özellik | Önem |
|---|---:|
| sicaklik_c | 0,361 |
| ay | 0,290 |
| saat | 0,152 |
| ruzgar_kmh | 0,093 |
| tatil | 0,036 |
| haftanin_gunu | 0,036 |
| yagis_mm | 0,015 |
| hava_acik | 0,007 |

## Sınırlar

- Eğitim verisi 2023-01 – 2024-10 arasıdır; bazı aylarda yalnızca 5–10 gün bulunur (veri/README.md).
- Kapasite (metrobüs 150, otobüs 100) ve devir katsayısı (2,5) varsayımdır; doluluk metrikleri bu varsayımlara bağlıdır, biniş metrikleri değildir.
- Yağışlı saat kırılımı test döneminde (yaz–sonbahar) az satır içerir; oradaki büyük iyileşme küçük örneğe dayanır, genel satırla birlikte okunmalıdır.
- Sıcaklık ve ay en önemli özelliklerdir; ikisi mevsimle birlikte değiştiği için etkileri tam ayrıştırılamaz. Hava etkisi bu yüzden ayın ortalama sıcaklığına göre hesaplanır.
- Model grup düzeyindedir (METROBUS, 500T, 14M, 15F). Sunucu diğer hatlar için dört grubun ortalama oranını kullanır.
