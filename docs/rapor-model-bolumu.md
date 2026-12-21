# Rapor bölümü: Doluluk tahmin modeli

> Rapora doğrudan aktarılabilecek metindir. Sayıların kaynağı `docs/model-degerlendirme.md`'dir
> (`ml/egit.py` her çalıştığında yeniden üretir). Model yeniden eğitilirse buradaki sayıları
> o dosyadan güncelleyin.

## X.1 Problem tanımı

iComfort'un temel sorusu "bu durağa gelecek sefer ne kadar dolu olacak?" sorusudur. İstanbul'un açık
veri servislerinde araç içi yolcu sayısı bulunmadığı için doluluk doğrudan ölçülemez. Bu nedenle
tahmin iki adımda yapılır: (1) bir hat grubuna o saatte yapılacak İstanbulkart binişi tahmin edilir,
(2) biniş, o saatteki planlı sefer sayısı, araç kapasitesi ve devir katsayısıyla doluluk yüzdesine
çevrilir:

  doluluk (%) = biniş ÷ (planlı sefer × kapasite × devir katsayısı) × 100

Kapasite (metrobüs 150, otobüs 100 yolcu) ve devir katsayısı (2,5; bir koltuğun sefer boyunca
ortalama kaç kez el değiştirdiği) varsayımdır.

## X.2 Veri

- **Hedef:** İBB Açık Veri Portalı'nın saatlik toplu ulaşım veri setindeki gerçek İstanbulkart
  binişleri. Seçili hatlar dört grupta toplanmıştır: METROBUS (tüm 34 hatları), 500T, 14M, 15F.
  Kapsam 2023-01 – 2024-10, grup × tarih × saat düzeyinde 18.887 satır.
- **Hava:** Open-Meteo saatlik arşivi (sıcaklık, yağış, rüzgâr hızı, WMO hava kodu); hattın hava
  noktasıyla aynı saate eşlenir.
- **Takvim:** saat, haftanın günü, ay ve resmî tatil bayrağı (sabit tatiller ve dini bayramlar,
  2023–2027).

## X.3 Yöntem

**Temel yöntem (geçmiş ortalama).** Her grup, gün tipi (iş günü / Cumartesi / Pazar) ve saat için
eğitim dönemindeki ortalama biniş. Uygulamanın veritabanı tarafındaki tahmini
(`mv_durak_saatlik_doluluk` → `fn_tahmini_doluluk`) bu fikre dayanır; karşılaştırmanın ölçütüdür.

**Model (gbr-v1).** Gradyan artırmalı karar ağaçları (scikit-learn `GradientBoostingRegressor`;
300 ağaç, derinlik 3, öğrenme oranı 0,05, alt örnekleme 0,8, Huber kaybı). Model binişi doğrudan
değil, **binişin geçmiş ortalamaya oranını** öğrenir (örneğin 1,08 = ortalamanın %8 üstü). Böylece
tahmin "geçmiş ortalama × düzeltme" biçimini alır; model ortalamanın açıklayamadığı saat, gün, ay,
tatil ve hava etkisini öğrenir. Kalabalık saatlerin hatası daha çok önemli olduğundan örnekler
geçmiş ortalamayla ağırlıklandırılır.

**Değerlendirme.** Veri zamana göre bölünür: 1 Haziran 2024 öncesi eğitim (16.166 satır), sonrası
test (2.721 satır, 2024-06-01 – 2024-10-18). Model test dönemini eğitimde görmez; geçmiş ortalama da
yalnızca eğitim döneminden hesaplanır. Hata ölçütleri ortalama mutlak hata (MAE) ve hata karelerinin
ortalamasının karekökü (RMSE); RMSE büyük hataları daha çok cezalandırır.

## X.4 Sonuçlar

| Yöntem | MAE (biniş/saat) | RMSE (biniş/saat) | MAE (doluluk, puan) | RMSE (doluluk, puan) |
|---|---:|---:|---:|---:|
| Geçmiş ortalama | 1.407 | 3.637 | 8,52 | 11,26 |
| **gbr-v1** | **1.084** | **2.719** | **7,48** | **10,34** |
| İyileşme | −%23,0 | −%25,2 | −%12,2 | −%8,1 |

Model tüm gruplarda geçmiş ortalamadan daha düşük hata verir (METROBUS'ta biniş MAE −%23,5,
14M'de −%12,5). Tatil günleri çıkarıldığında da üstünlük sürer (biniş MAE −%19,4), yani iyileşme
yalnızca tatil bilgisinden gelmez. Test dönemindeki ortalama doluluk dikkate alındığında doluluk
tahminindeki ortalama mutlak hata yaklaşık 7,5 yüzde puanıdır; servis bu oranı güven skoru olarak
(0,78) yanıtına ekler.

## X.5 Hava etkisi

Model, aynı saat, gün ve ay için gerçek hava ile "açık, yağışsız, ayın ortalama sıcaklığı" senaryosu
karşılaştırılarak hava etkisini sayısal olarak verir. Gerçek veride yağmurlu saatlerde biniş
ortalama %4,9 (medyan %3,5) **azalır**; karlı saatlerde düşüş %27 civarındadır. Bu bulgu,
uygulamanın ilk sürümünde sentetik veriye göre elle seçilmiş katsayılarla (yağmur ×1,18, kar ×1,25)
çelişir; model, etkinin yönünü ve büyüklüğünü gerçek veriden ölçer. Biniş sayısı araç içi yükü
doğrudan ölçmediği için, yağışta trafiğin yavaşlamasıyla sefer başına yükün artması bu modelde
görülemez; bu, açık verinin sınırıdır.

## X.6 Sistemdeki yeri

Eğitilen model JSON biçiminde (`services/grpc-server/model/doluluk_gbr_v1.json`) kaydedilir. gRPC
tahmin servisi bu dosyayı açılışta yükler ve Python'a ihtiyaç duymadan aynı ağaçları değerlendirir;
dışa aktarımın scikit-learn ile aynı sonucu verdiği eğitim betiğinde doğrulanır (fark 0). Her
`PredictOccupancy` çağrısında:

1. Seferin durağa varış saati, durağın ilçesi ve geçmiş ortalama doluluk veritabanından okunur.
2. Varış saatinin hava verisi `hava_durumu` tablosundan alınır; bu tabloyu Open-Meteo'dan saatlik
   tahmin çeken hava toplayıcı doldurur.
3. Tahmin = geçmiş ortalama × model oranı; ayrıca hava normal olsaydı tahmin ve hava etkisi (%)
   hesaplanır ve yanıtla birlikte arayüze iletilir.

Model dosyası yoksa ya da geçmiş ortalama bulunamazsa servis eski yoluna (kayıtlı tahmin, ardından
`fn_tahmini_doluluk`) döner; sistem modelsiz de çalışır.

## X.7 Sınırlar

- Eğitim verisi 2023–2024 arasındadır ve bazı aylar yalnızca 5–10 gün içerir.
- Doluluk yüzdesi kapasite ve devir katsayısı varsayımlarına bağlıdır; biniş hataları bu
  varsayımlardan bağımsızdır.
- Model hat grubu düzeyindedir; durak bazındaki farkı geçmiş ortalama taşır.
- Sıcaklık ve ay en önemli iki özelliktir; ikisi mevsimle birlikte değiştiği için etkileri tam
  ayrıştırılamaz.
- Sefer listesindeki sıralama ve öneri (`fn_alternatif_seferler`) şu an veritabanındaki geçmiş
  ortalama tahminini kullanır; model tahmini öneri kartında ayrıca gösterilir.
