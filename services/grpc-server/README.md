# iComfort gRPC sunucusu

Doluluk tahmini (`PredictOccupancy`) ve sefer onerisi (`RecommendTrip`) servisi.
Sozlesme: `proto/icomfort.proto` (paket `icomfort.v1`).

## Calistirma
1. Yalnizca sifirdan/yeni veritabaninda kurulum icin PowerShell'de `$env:ICOMFORT_PAROLA_ML="..."` ayarlayin; sonra `Push-Location db; psql -d icomfort -f kurulum.sql; Pop-Location` calistirin. Kurulum mevcut `durak` semasini siler. Eski veritabaninda eski rol parolalari calismaya devam eder.
2. Bu klasorde `copy .env.example .env` calistirin ve `.env` icindeki `PGPASSWORD` degerini `ml_servis` rolunun kurulumda verdiginiz parolasiyla doldurun. Ornek dosyada parola bos birakilmistir; sunucu parola tanimli degilse baslamaz.
3. `npm install`
4. Bu klasorden `npm start` ile sunucuyu baslatin (varsayilan port 50051).
5. Baska bir terminalde `npm run test-client` calistirin.

Ornek verinin tarihleri kurulum gunune gore uretildigi icin "su an" icin sefer
bulunmayabilir. Gecmis bir ani simule etmek icin:
`$env:AT_TIME="2026-12-07T16:20:00+03:00"; npm run test-client`

## Benchmark
Sunucu calisirken `npm run bench` ile soguk `PredictOccupancy`, cache-hit
`PredictOccupancy` ve `RecommendTrip` gecikmelerini olcun. Her olcum icin
ortalama, p50, p95 ve maksimum sure ms olarak yazdirilir. `N` varsayilani 50;
`TRIP_ID` soguk sefer kimlik araliginin baslangici (varsayilan 1), `STOP_ID`
varsayilani 4, `LINE_ID` varsayilani 1'dir. `AT_TIME` istege baglidir.
Ornek:
`$env:N="50"; $env:TRIP_ID="1"; $env:STOP_ID="4"; $env:LINE_ID="1"; $env:AT_TIME="2026-12-07T16:20:00+03:00"; npm run bench`

Soguk olcumde yalnizca `from_cache=false` yanitlari istatistiklere girer;
`NOT_FOUND` ve onceki cache isabetleri ayri sayilir. Cache olcumu, soguk
olcumdeki ilk basarili seferle yapilir ve olcum disi bir on cagriyla cache isitilir.

## Tasarim notlari
- Veritabanina yalnizca `ml_servis` rolu ile baglanir (en az yetki).
- `fn_sonraki_bos_sefer` cagiran rolun yetkileriyle calisir; ML rolune yalnizca gerekli `hat` okuma yetkisi verilir.
- `PredictOccupancy` sirasi:
  1. **Doluluk modeli (gbr-v1)**: `model/doluluk_gbr_v1.json` varsa `model.js` ile hesaplanir.
     Tahmin = gecmis ortalama (`mv_durak_saatlik_doluluk`) x modelin ogrendigi saat/gun/ay/tatil/hava orani.
     Hava girdisi seferin varis saatindeki ilce satiridir (`hava_durumu`, `services/hava-collector` doldurur).
     Yanitta `percent_without_weather`, `weather_effect_percent`, `weather_condition`, `has_weather` alanlari dolar.
  2. Model yoksa ya da gecmis ortalama bulunamazsa en yeni kayitli tahmin (`doluluk_tahmini`).
  3. O da yoksa `fn_tahmini_doluluk`; o da yoksa NOT_FOUND.
- Model `ml/egit.py` ile gercek Istanbulkart + Open-Meteo verisinden egitilir; dogrulugu (MAE/RMSE)
  `docs/model-degerlendirme.md`'dedir. `MODEL_KULLAN=0` modeli kapatir.
- `RecommendTrip` degismedi: `fn_sonraki_bos_sefer` (veritabani) ile calisir.
- `SIMULATED_NOW` (.env): demo icin "su an" yerine sabit zaman; istekteki `at_time` bunu ezer.
- 60 saniyelik bellek ici cache (`CACHE_TTL_SN`), her cagrinin gecikmesi loga yazilir.
- `RecommendTrip`: doluluk esigini uygular, sonra bekleme ve doluluk skoruyla en uygun seferi secer.
- Rota kurallari `db/functions.sql` icindeki `fn_rota_dogrudan` ve `fn_rota_aktarmali` fonksiyonlarindadir; gateway imzayi degistirmeden cagirir.
