# Rota fonksiyonlari

Is kurallari veritabaninda tutulur; gateway yalnizca parametreleri dogrular,
fonksiyonu cagirir ve istemcinin bekledigi JSON bicimine donusturur.

## Dogrudan rota

`fn_rota_dogrudan(p_baslangic_durak, p_varis_durak, p_zaman, p_limit)`
ayni hat ve yon uzerinde baslangic sira numarasi varis sira numarasindan kucuk
olan rotalari dondurur. Seferin baslangic duragina varis saati `kalkis`,
seferin bu duraga varmasina kalan sure `bekleme_dk` alanidir. `sure_dk`,
iki durak arasindaki tarife suresidir. Doluluk profili baslangic ve varis
duraklarini da kapsar.

```sql
SELECT *
FROM durak.fn_rota_dogrudan(12, 31, now(), 5);
```

Fonksiyon sonucu; hat, yon, binis/inis durak kimlikleri, aradaki durak sayisi,
seyahat suresi, sefer ve varis zamani, bekleme, en yuksek doluluk, seviye ve
durak sirasina gore `doluluk_profili` JSON dizisini icerir.

## Tek aktarma

`fn_rota_aktarmali(p_baslangic_durak, p_varis_durak, p_zaman, p_limit)`
iki farkli hat kullanan en fazla bir aktarma onerir. Aktarma beklemesi en fazla
30 dakikadir. `toplam_sure_dk`, ilk bekleme, iki yolculuk suresi ve aktarma
beklemesini kapsar. `ayrintilar`, her iki bacagin sefer ve doluluk profillerini
JSON dizisi olarak tasir.

```sql
SELECT *
FROM durak.fn_rota_aktarmali(12, 31, now(), 3);
```

Gateway once dogrudan rota fonksiyonunu cagirir; sonuc yoksa aktarmali rota
fonksiyonunu cagirir. Dondurulen SQL imzalari gateway ve SOAP tarafinda
degistirilmemelidir.

Ornek veriyle 20 Aralik 2026 tarihinde `KDK04` (ID 1) -> `KDK02` (ID 4)
dogrudan rotasi 14M D yonunde 21 dakika surmustur; sefer 7529 icin bekleme
10 dakika, en yuksek doluluk yuzde 15.21'dir. `KDK04` -> `BKR01` icin 14M/34
aktarmasi Sogutlucesme'de 2 dakika bekleme ve 75 dakika toplam sure vermistir.
Bu sayilar yalnizca o tarihli ornek veri calistirmasina aittir.

`db/09_testler.sql` icindeki `EXPLAIN (ANALYZE, BUFFERS)` ornek calistirmasinda
dogrudan rota yaklasik 6 ms, `fn_yakin_duraklar` yaklasik 1.3 ms surmustur.
18 durakli kucuk ornek veri nedeniyle konum sorgusunun dis planinda fonksiyon
cagrisi gorunur; `ix_durak_konum` sinirlayici koordinat filtresi icin zaten
kurulumda olusturulur. Bu olcumler performans garantisi degildir.

Ornek hatlarin G ve D yonleri birbirinin ters guzergahini kapsar. Bu nedenle
bir durak ciftinin ters sirasi, baska bir yon icin gecerli dogrudan rota
olabilir; ters sirayi her durumda “sonuc yok” saymak bu veri modelinde dogru
degildir. Fonksiyon her yon icin `hat_durak.sira_no` sirasini uygular.

## Guvenlik ve test

Gecici tabloyla golgeleme riskine karsi tahmin, alternatif sefer, onerilen
sefer ve rota fonksiyonlari `search_path` degerinde `pg_temp`'i en sona koyar.
`db/16_roles_test.sql`, `ml_servis` rolunun `sefer` adinda gecici tablo
olusturmasina ragmen onerinin ve tahminin degismedigini kontrol eder.

Kurulum ve test:

```powershell
Push-Location db
psql -U postgres -d icomfort -v ON_ERROR_STOP=1 -f kurulum.sql
psql -U postgres -d icomfort -v ON_ERROR_STOP=1 -f 09_testler.sql
psql -U postgres -d icomfort -v ON_ERROR_STOP=1 -f 16_roles_test.sql
Pop-Location
```
