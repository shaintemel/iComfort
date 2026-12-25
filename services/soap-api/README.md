# SOAP durak servisi

Durak, sefer ve rota bilgisini WSDL sözleşmesiyle sunar. İş kuralı burada değildir; gateway ile aynı veritabanı fonksiyonlarını çağırır.

| İşlem | Girdi | Veritabanı fonksiyonu |
|---|---|---|
| `GetYakinDuraklar` | `Enlem`, `Boylam`, `YaricapKm` | `fn_yakin_duraklar` |
| `GetSeferDurum` | `HatKodu`, `DurakId`, `PencereDk` | `fn_alternatif_seferler` |
| `GetRota` | `BaslangicDurakId`, `VarisDurakId`, isteğe bağlı `Zaman` | `fn_rota_dogrudan` |

Sözleşme: [`durak.wsdl`](durak.wsdl) (document/literal). Hatalar SOAP Fault olarak döner: düzeltilebilir girdi hataları `soap:Client`, diğerleri `soap:Server`.

## Kurulum (bir kez)

```powershell
cd services\soap-api
npm install
copy .env.example .env      # PGPASSWORD = gateway_app parolası (ICOMFORT_PAROLA_GATEWAY)
```

## Çalıştırma

```powershell
npm start
```

WSDL: `http://localhost:8081/soap/durak?wsdl`

## Deneme

Servis çalışırken ikinci bir pencerede, aynı klasörde:

```powershell
npm test                                                  # üç işlem ve hata durumları
node test-client.js 1 4 2026-12-28T10:00:00+03:00         # belirli duraklar ve zaman
```

`GetSeferDurum` ve zaman verilmeyen `GetRota` şu andan sonraki seferlere bakar. 0 kayıt dönerse sefer verisini `db/20_veri_tazele.sql` ile yenileyin.
