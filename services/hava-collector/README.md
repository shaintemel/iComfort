# iComfort hava toplayıcı (Open-Meteo)

Open-Meteo'dan ilçe bazında saatlik hava verisini (son 1 gün + 3 gün tahmin) alır ve
`durak.hava_durumu` tablosuna yazar. Doluluk modeli (gRPC, `gbr-v1`) seferin varış saatindeki
bu satırı okuyarak hava etkisini hesaplar. Anahtar gerektirmez.

## Çalıştırma
1. `copy .env.example .env` ve `PGPASSWORD` değerine `ml_servis` rolünün parolasını yazın (kurulumda `ICOMFORT_PAROLA_ML` ile verilen değer, bkz. `db/19_rol_parolalari.sql`; gRPC sunucusuyla aynı).
   Bu rolün `hava_durumu` üzerindeki yazma yetkisi `db/07_guvenlik.sql`'de zaten vardır.
2. `npm install`
3. `npm start` tek sefer çalışır; `npm run surekli` her saat yeniler (`HAVA_ARALIK_DK`).

Demo öncesi bir kez `npm start` çalıştırmak yeterlidir: önümüzdeki 3 günün saatlik tahmini yazılır.

## Nasıl çalışır
- İlçe konumu, o ilçedeki aktif durakların ortalama koordinatıdır (demo ve gerçek veri modunda aynı).
- Tüm ilçeler tek istekte sorulur (Open-Meteo çoklu konum).
- Aynı ilçe + saat zaten varsa güncellenir (`uq_hava_ilce_saat` üzerinden upsert); tekrar çalıştırmak güvenlidir.
- `hava_kosulu` sözlüğünde olmayan bir WMO kodu gelirse aynı kategorideki en yakın kod kullanılır
  (`ml_servis` sözlüğe yazamaz, yabancı anahtar ihlali olmaz).
- Ağ olmadan test: `node hava.js --dosya kayitli_yanit.json`.
