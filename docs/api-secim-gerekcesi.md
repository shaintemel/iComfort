# API seçim gerekçesi (sunum slaydı ve konuşma notu)

Slayda doğrudan aktarılacak metin ilk bölümdedir; altındaki notlar sorulara hazırlık içindir.
İETT servislerinin ayrıntılı ölçümü: [`wsdl-analizi.md`](wsdl-analizi.md).

---

## Slayt: "Hangi veriyi neden bu API'den alıyoruz?"

| İhtiyaç | Seçilen kaynak | Neden bu? | Neden diğeri değil? |
|---|---|---|---|
| Canlı araç konumu | İETT `GetHatOtoKonum_json` (SOAP) | Hat, yön, yakın durak ve tam zaman damgası yalnızca burada | `GetFiloAracKonum_json`: 1,1 MB, 8,7 sn, hat/yön yok → günde 1 kez, yalnızca plaka eşlemesi |
| Geçmiş yolcu (modelin hedefi) | İBB Açık Veri, saatlik toplu ulaşım (İstanbulkart) | Hat × saat düzeyinde gerçek biniş; 2023-01 – 2024-10, 211 tam gün (kısmi günlerle 251) | Günlük yolculuk servisi yalnızca ilk 50 hat ve günlük; saat etkisi görülemez |
| Hava (geçmiş + tahmin) | Open-Meteo | Anahtarsız; aynı API'den hem arşiv hem 3 günlük saatlik tahmin; çoklu konum tek istekte | Anahtarlı servisler kurulum adımı ekler; geçmiş veri çoğunda ücretli |
| Hat, durak, tarife | İETT DurakDetay + planlı sefer saatleri, GTFS | Durak sırası ve koordinat temiz (DurakDetay) | GTFS'te ara durak saatleri boş, koordinatlar kaynakta bozuk |

**İç servisler:** Arayüz ↔ gateway **REST/JSON** (tarayıcı ve OpenAPI); gateway ↔ tahmin servisi
**gRPC** (tek sözleşme `proto/icomfort.proto`, ikili ve hızlı, 800 ms zaman aşımı, erişilemezse
veritabanına düşer).

**Seçim ölçüme dayanır:** konum kotası saatte 100 istek → 7 hat × 12 tur = 84 istek/saat.
Hava: 22 ilçe tek istekte, saatte 1 istek (günde 24) → Open-Meteo'nun ücretsiz sınırının çok altında.

---

## Konuşma notları ve olası sorular

**"Hava için neden Open-Meteo?"**
- Kayıt ve API anahtarı istemez, ticari olmayan kullanım için ücretsizdir; günlük ücretsiz sınır
  10.000 çağrıdır, saatlik ve dakikalık sınırlar da vardır (5.000 / 600). Veri CC BY 4.0 lisanslıdır,
  kaynak gösterilmelidir. Kaynak: open-meteo.com/en/terms.
- Modeli eğittiğimiz geçmiş hava (2023–2026, `hava_saatlik`) ile canlıda kullandığımız tahmin aynı
  sağlayıcıdan ve aynı değişkenlerle (sıcaklık, yağış, rüzgâr, WMO hava kodu) gelir. Eğitim ve
  kullanım arasında birim ya da tanım farkı oluşmaz.
- Toplayıcı (`services/hava-collector`) tüm ilçeleri tek istekte sorar; saatlik çalışmada günde
  24 istek yapar.

**"İETT'de doluluk verisi yok mu?"**
Hayır. Açık servislerin hiçbirinde araç içi yolcu sayısı yok. Bu yüzden doluluk, saatlik İstanbulkart
binişinden ve planlı sefer sayısından modellenir (`docs/model-degerlendirme.md`).

**"Neden SOAP?"**
İETT konum servisleri yalnızca SOAP olarak sunuluyor; `_json` operasyonları JSON'u SOAP zarfının
içinde metin olarak döndürür (çifte ayrıştırma). Kendi dışa açtığımız durak servisi de SOAP'tır
(`services/soap-api`); iç servisler REST ve gRPC'dir.

**"Servis kapanırsa ne olur?"**
- Konum: arayüz son 30 dakikanın konumlarını gösterir, yeni veri gelmezse araçlar kaybolur ama arayüz çökmez; geliştirmede kayıtlı XML örnekleri kullanılır (`wsdl-analizi.md`, Riskler).
- Hava: model hava verisi bulamazsa hava etkisini 0 alır ve yanıtta `has_weather=false` döner.
- gRPC: gateway 800 ms içinde yanıt alamazsa `fn_tahmini_doluluk` ile veritabanından tahmin verir.
