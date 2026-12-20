# iComfort: 6 katmanli mimari

| Katman | Ad | iComfort kapsami |
|---|---|---|
| 6 | Isletme alani | Toplu tasima; yolculuk onerisi ve veri toplama alt alanlari |
| 5 | Is prosesleri | Doluluk tahmini, dogrudan/aktarmali rota secimi, sefer onerisi, tahmin hatasi ve canli konum toplama |
| 4 | Is hizmetleri | `PredictOccupancy` ve `RecommendTrip` gRPC; rota fonksiyonlari; SOAP durak servisi; JWT kimlik dogrulama; favoriler |
| 3 | Altyapi hizmetleri | PostgreSQL, Node.js/Express, gRPC/protobuf, SOAP/WSDL, JWT, Vue 3 ve Leaflet |
| 2 | Bilesen gercekleme | Veritabani view/fonksiyon/prosedurleri, API Gateway, gRPC ve SOAP sunuculari, tahmin modeli, arayuz ve IETT toplayicisi |
| 1 | Operasyonel sistemler | PostgreSQL, IETT web servisleri, IBB acik veri (GTFS ve yolcu verisi) |

## Katmanlar arasi sorumluluk

Is kurallari ve veri odakli secimler PostgreSQL'deki view, fonksiyon ve
prosedurlerde tanimlanir. Ornegin `fn_rota_dogrudan`,
`fn_rota_aktarmali` ve `fn_sonraki_bos_sefer` rota ve sefer secimini
gerceklestirir. Gateway kimlik dogrular, girdileri dogrular ve veritabani
veya ilgili hizmete iletir; ayni is kuralini uygulama katmaninda yeniden
hesaplamaz.

gRPC sozlesmesinin tek kaynagi `proto/icomfort.proto` dosyasidir. Gateway ve
gRPC sunucusu ayni sozlesmeyi kullanir; kopya proto dosyasi tutulmaz.

Bu mimari rapor ve semalarda yalnizca dersin alti katmanini kullanir; eski
Sunum/Entegrasyon/Orkestrasyon siniflamasi kullanilmaz.
