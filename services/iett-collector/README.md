# İETT canlı konum toplayıcısı

İETT'nin `SeferGerceklesme.asmx` SOAP servisindeki `GetHatOtoKonum_json` işlemini 7 hat için 5 dakikada bir çağırır ve araç konumlarını `durak.arac_konum` tablosuna yazar (`sp_konum_toplu_yaz`). Servis üst üste iki tur reddederse 30 dakikaya geri çekilir. Her çağrının sonucu `durak.toplama_log` tablosuna kaydedilir. API seçiminin gerekçesi ve ölçümler: [`docs/wsdl-analizi.md`](../../docs/wsdl-analizi.md).

İETT kotası saatte 100 istektir; 7 hat × 12 tur = saatte 84 istek.

## Kurulum (bir kez)

```powershell
cd services\iett-collector
npm install
copy .env.example .env      # PGPASSWORD = db_admin parolası (ICOMFORT_PAROLA_ADMIN)
```

## Çalıştırma

```powershell
powershell -ExecutionPolicy Bypass -File baslat.ps1
```

ya da `baslat.bat` dosyasına çift tıklayın. Betik:

- toplayıcı çökerse 30 saniye bekleyip yeniden başlatır,
- tüm çıktıyı ekrana ve `logs\collector-YYYY-MM-DD.log` dosyasına yazar,
- `.env` ya da paketler eksikse başlamadan ne yapılacağını söyler.

Durdurmak için pencerede **Ctrl+C**. Tek seferlik deneme için betik olmadan `node collector.js` de çalışır.

## Doğrulama

```sql
SELECT count(*) FROM durak.arac_konum WHERE kapino NOT LIKE 'ZZ%';   -- gerçek İETT satırları
SELECT * FROM durak.toplama_log ORDER BY 1 DESC LIMIT 10;            -- son çağrılar ve hatalar
```

Arayüz canlı araçları `GET /api/v1/live/vehicles` ile son 30 dakikadan alır; toplayıcı çalışmıyorsa harita boş görünür.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `collector.js` | Toplayıcı |
| `baslat.ps1`, `baslat.bat` | Sürekli çalıştırma, yeniden başlatma, log |
| `filo-eslesme.js` | Kapı no ↔ plaka eşlemesi (`arac_dis_eslesme`), günde bir kez elle |
| `hat-tara.js`, `iett-test.js`, `filo-test.js` | Servis ve hat keşfi için deneme betikleri |
