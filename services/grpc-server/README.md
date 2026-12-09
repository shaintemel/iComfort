# iComfort gRPC sunucusu

Doluluk tahmini (`PredictOccupancy`) ve sefer onerisi (`RecommendTrip`) servisi.
Sozlesme: `proto/icomfort.proto` (paket `icomfort.v1`).

## Calistirma
1. Veritabani kurulu ve `db/functions.sql` yuklenmis olmali (ml_servis yetkileri orada).
2. `copy .env.example .env`
3. `npm install`
4. `npm start`  (port 50051)
5. Baska bir terminalde: `npm run test-client`

Ornek verinin tarihleri kurulum gunune gore uretildigi icin "su an" icin sefer
bulunmayabilir. Gecmis bir ani simule etmek icin:
`$env:AT_TIME="2026-12-07T16:20:00+03:00"; npm run test-client`

## Tasarim notlari
- Veritabanina yalnizca `ml_servis` rolu ile baglanir (en az yetki).
- `PredictOccupancy`: en yeni kayitli tahmini okur; yoksa `fn_tahmini_doluluk`'a duser; o da yoksa NOT_FOUND.
- `SIMULATED_NOW` (.env): demo icin "su an" yerine sabit zaman; istekteki `at_time` bunu ezer.
- 60 saniyelik bellek ici cache (`CACHE_TTL_SN`), her cagrinin gecikmesi loga yazilir.
- `RecommendTrip`: `fn_sonraki_bos_sefer` (SECURITY DEFINER) fonksiyonunu cagirir.
