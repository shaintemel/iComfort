# Rapor bölümü: Servis entegrasyonu, API Gateway ve sorgu performansı

> Rapora doğrudan aktarılabilecek metindir. Ayrıntılı ölçümler ve ham çıktılar:
> [`wsdl-analizi.md`](wsdl-analizi.md) (İETT servisleri), [`performans.md`](performans.md)
> (sorgu performansı), [`api-secim-gerekcesi.md`](api-secim-gerekcesi.md) (API seçimi).
> Katman adları [`6-katman-mimari.md`](6-katman-mimari.md) ile aynıdır.

## X.1 Kapsam ve katmanlardaki yeri

Bu bölüm, sistemin dış dünyayla konuştuğu üç bileşeni ve veritabanında bunları destekleyen
yapıları anlatır:

| Bileşen | Katman | Görevi |
|---|---|---|
| İETT canlı konum toplayıcısı (`services/iett-collector`) | 2 (bileşen gerçekleme); kaynağı katman 1'deki İETT web servisleri | İETT'nin SOAP servisinden araç konumlarını toplar, veritabanına yazar |
| SOAP durak servisi (`services/soap-api`) | 4 (iş hizmetleri), gerçeklemesi katman 2 | Durak, sefer ve rota bilgisini WSDL sözleşmesiyle dışarı açar |
| API Gateway (`gateway`) | 2 (bileşen gerçekleme); JWT kimlik doğrulaması katman 4 | Arayüzün tek giriş noktası: REST/JSON, kimlik doğrulama, girdi doğrulama, gRPC istemcisi |
| `arac_konum` tablosu, konum prosedürleri ve indeksleri (`db/10`–`14`) | 2 (prosedür ve indeksler); verinin tutulduğu PostgreSQL katman 1 | Konum verisinin saklanması, toplu yazımı, arşivlenmesi, hızlı sorgulanması |

**Ders isterleriyle ilişkisi:**

| İster | Bu bölümdeki karşılığı |
|---|---|
| SOA: 6 katmanlı mimari | Bileşenlerin katmanlardaki yeri (yukarıdaki tablo) |
| SOA: SOAP | İki yönlü: İETT servisi tüketilir (X.2), kendi WSDL servisimiz sunulur (X.3) |
| SOA: gRPC | Gateway'deki gRPC istemcisi, zaman aşımı ve veritabanı yedeği (X.4) |
| SOA: Node.js/Vue.js API | API Gateway ve SOAP servisi Node.js ile (X.3, X.4) |
| SOA: Hazır API kullanımı | İETT konum servisi, ölçüme dayalı seçim (X.2) |
| Veritabanı: stored procedure (en az 2) | Üç konum prosedürü (X.5) |
| Veritabanı: sorgu performansı | Bölümleme ve indeksleme, önce/sonra ölçümü (X.6) |

İş kuralları (doluluk tahmini, rota ve sefer seçimi) bu bileşenlerde değil, veritabanındaki
fonksiyonlardadır. Gateway ve SOAP servisi aynı fonksiyonları çağırır; böylece REST ve SOAP
üzerinden sorulan aynı soru aynı cevabı alır.

## X.2 Hazır servis kullanımı: İETT konum servisi

**Servis seçimi ölçüme dayanır.** İETT'nin Sefer Gerçekleşme servisinde (SOAP, API anahtarı
gerektirmez) araç konumu veren iki işlem vardır. İkisi de 3 Aralık 2026'da ölçülmüştür:

| | `GetHatOtoKonum_json` | `GetFiloAracKonum_json` |
|---|---|---|
| Kapsam | Tek hat | Tüm filo (6.953 araç) |
| Yanıt | 0,4–47,6 KB, 2 sn altı | 1.095,7 KB, 8,7 sn |
| Hat kodu, güzergâh, yön, yakın durak | var | yok |
| Zaman damgası | tarih + saat | yalnızca saat |
| Plaka | yok | var |

Projenin sorusu "bu durakta bu hat ne kadar dolu gelecek?" olduğundan hat, yön ve durak bilgisi
olmayan veri kullanılamaz. Bu nedenle asıl kaynak `GetHatOtoKonum_json`'dır. Filo işlemi yalnızca
kapı numarası ile plaka eşlemesi için (`arac_dis_eslesme` tablosu) günde bir kez çağrılır.

**Kota ve ritim.** Konum servisi saatte 100 istekle sınırlıdır. Toplayıcı 7 hattı
(34G, 34BZ, 34AS, 34Z, 500T, 12, 14M) 5 dakikada bir sorar: 7 × 12 = saatte 84 istek. Hatlar
arasında 1,5 saniye beklenir, çünkü İBB geçidi art arda gelen isteklerde bütün servisler için
hata döndürmeye başlar.

**Teknik bulgu: çifte ayrıştırma.** `_json` ile biten işlemler JSON'u SOAP zarfının içinde metin
olarak döndürür. İstemci önce XML'i ayrıştırıp sonuç elemanının metnini alır, sonra o metni JSON
olarak ikinci kez ayrıştırır.

**Hata yönetimi.** Servis 6–8 Aralık arasında bütün işlemlerde `SOAP Fault: Policy Falsified`
(HTTP 500) döndürdü; WSDL'in kendisi erişilebilir kaldığı için sorunun istemcide değil, İBB
geçidinde olduğu doğrulandı. Bu deneyimden sonra toplayıcı:
- hata mesajını SOAP zarfının içinden (`faultstring`) okuyup `toplama_log` tablosuna yazar,
- art arda iki başarısız turda 30 dakikalık geri çekilmeye geçer (kotayı boşa harcamamak için),
- servis düzelince kendiliğinden normal ritme döner. Servis 8 Aralık 23:04'te düzeldi.

**Süreklilik.** `baslat.ps1` toplayıcı çökerse 30 saniye sonra yeniden başlatır ve tüm çıktıyı
günlük log dosyasına yazar. Bağlantı bilgileri `.env` dosyasından gelir, depoya girmez.
Veritabanı yeniden başladığında süreci çökerten bir hata (havuzdaki boşta bekleyen bağlantının
kopması) bulunup giderilmiştir.

**Sonuç: 12 saatlik kesintisiz çalışma (17–18 Aralık).**

| Ölçüt | Değer |
|---|---|
| Süre | 11 saat 17 dakika, 130 tur |
| Yazılan satır | 29.820 |
| Elenen (mükerrer ya da geçersiz) | 172 (%0,57; prosedürdeki doğrulama ve `ON CONFLICT DO NOTHING`) |
| Hata | 910 istekte 1 (geçici ağ hatası, sonraki turda düzeldi) |
| İstek hızı | saatte yaklaşık 81 (kota 100) |

![İETT toplayıcısı: 34G, 34BZ ve 500T hatlarında aynı anda bulunan araç sayısı, 17–18 Aralık 2026](toplayici-arac-sayisi.png)

*Şekil X.1: 12 saatlik kayıtta üç hattaki araç sayısı. 34G'deki iki boşluk servisin tek turluk
boş yanıtı (18:27) ve geçici ağ hatasıdır (20:44); komşu turlarda 75 ile 190 arası araç vardır,
yani bunlar gerçek sıfır değildir.*

Kayıt, toplu taşımadaki gün içi yoğunluğu da gösterir. 34G hattında aynı anda yoldaki araç sayısı
14:46'da 106, akşam zirvesinde (19:03) 203, gece 02:03'te 22'dir; 34AS gece yarısından sonra
neredeyse sıfıra iner. Toplanan veri araç konumudur, araç içi doluluk değildir: İETT'nin açık
servislerinde yolcu sayısı yoktur. Doluluk modeli bu yüzden İstanbulkart binişlerinden çalışır
(bkz. model bölümü).

## X.3 Dışa açılan SOAP servisi

Sistemin dışa açtığı SOAP servisi sözleşme önce (contract-first) tasarlanmıştır: önce WSDL elle
yazılmış (`services/soap-api/durak.wsdl`, document/literal), sonra işleyiciler buna göre
gerçeklenmiştir. Üç işlem sunar:

| İşlem | Ne döndürür | Veritabanı fonksiyonu |
|---|---|---|
| `GetYakinDuraklar` | Bir konuma yakın duraklar, mesafe ve geçen hatlar | `fn_yakin_duraklar` |
| `GetSeferDurum` | Bir duraktan geçecek seferler, varış saati, tahmini doluluk | `fn_alternatif_seferler` |
| `GetRota` | İki durak arası doğrudan rotalar: hat, biniş/iniş durağı, süre, en yüksek doluluk | `fn_rota_dogrudan` |

Hatalar SOAP Fault olarak döner ve iki sınıfa ayrılır: istemcinin düzeltebileceği hatalar
(geçersiz kimlik, aynı başlangıç ve varış, olmayan durak) `soap:Client`, sunucu tarafı hatalar
`soap:Server` kodu taşır. `test-client.js`, WSDL'i soap kütüphanesiyle açıp istemciyi WSDL'den
üretir ve üç işlemi çağırır; WSDL'in geçerliliği de böylece sınanır.

Böylece SOAP her iki yönde kullanılmıştır: İETT servisi tüketilir, kendi durak servisimiz
sunulur.

## X.4 API Gateway

Gateway arayüzün tek giriş noktasıdır (Node.js, Express 5). Sözleşmesi OpenAPI 3.0 ile
belgelenmiştir (`gateway/openapi.yaml`, `/docs` adresinde Swagger arayüzü) ve 20 uç sunar:
duraklar, hatlar, canlı araçlar, rota, tahmin, öneri, favoriler, analiz, yönetim ve kimlik.

**Sorumlulukları:**
- **Kimlik doğrulama ve yetki:** JWT (2 saat geçerli). Anahtar yalnızca ortam değişkeninden
  gelir; tanımlı değilse ya da 32 karakterden kısaysa gateway başlamaz, kodda yedek anahtar yoktur.
  Rol gerektiren uçlar (`/admin/users`) rol iddiasını denetler.
- **Satır düzeyi güvenlik ile uyum:** Gateway veritabanına süper kullanıcıyla değil, kısıtlı
  `gateway_app` rolüyle bağlanır (süper kullanıcı RLS'yi atlar). Kullanıcıya özel işlemler bir
  veritabanı işlemi (transaction) içinde `set_config('app.kullanici_id', ..., true)` ile
  yapılır; böylece RLS politikaları her kullanıcıya yalnızca kendi kayıtlarını gösterir.
- **Girdi doğrulama ve hata eşleme:** Geçersiz girdi 400, oturum yok 401, yetki yok 403, olmayan
  kayıt 404, çakışma 409, veritabanına ulaşılamıyor 503, sorgu zaman aşımı 504. Sayı olmayan
  kimlikler artık 500 değil 400, olmayan sefer artık 503 değil 404 döner.
- **gRPC istemcisi ve yedekleme:** Tahmin ve öneri için gRPC servisi 800 ms zaman aşımıyla
  çağrılır. Servis yoksa gateway aynı veritabanı fonksiyonuna düşer ve yanıtta `kaynak`
  alanıyla hangisinin kullanıldığını bildirir; iki yolun aynı seferi önerdiği denenmiştir.
  gRPC "bulunamadı" ya da "geçersiz" derse veritabanına düşülmez, doğrudan 404 / 400 döner.
- **Hız sınırı:** istemci başına dakikada 120 istek. Bu sınır hem veritabanını hem İETT kotasını
  korur.

**Rota ucu.** `GET /routes?from=&to=&at=` önce doğrudan rotaları (`fn_rota_dogrudan`), yoksa tek
aktarmalı rotaları (`fn_rota_aktarmali`) arar. Gateway iş kuralını yeniden hesaplamaz; yalnızca
girdiyi doğrular ve sonucu arayüzün beklediği biçime çevirir.

**Test.** `gateway/test/uclar.js` bütün uçları ve hata durumlarını beklenen durum koduyla
karşılaştırır: temiz kurulumda 47 isteğin 47'si beklendiği gibi. Ayrıca gRPC kapalıyken,
gRPC açıkken ve veritabanı kapalıyken ayrı ayrı denenmiştir. Veritabanı kapandığında gateway'in
çöktüğü ve geri gelmediği bir hata bu sırada bulunup giderilmiştir: artık 503 döner ve veritabanı
geri gelince kendiliğinden toparlanır.

## X.5 Stored procedure'ler

Canlı konum verisi için üç prosedür yazılmıştır (`db/10_canli_konum.sql`, `db/11_konum_prosedurler.sql`):

**`sp_konum_toplu_yaz(hat_kodu, payload jsonb, sure_ms, INOUT eklenen)`.** Bir hattın SOAP
yanıtının tamamını tek çağrıda yazar. JSON `jsonb_to_recordset` ile tabloya açılır, geçersiz
koordinatlar ve eksik alanlar elenir, aynı araç için aynı zaman damgası ikinci kez gelirse
`ON CONFLICT (kapino, olcum_zamani) DO NOTHING` ile yok sayılır ve çağrının sonucu
`toplama_log` tablosuna yazılır. Doğrulama, tekrar denetimi ve loglama tek yerde toplanmış olur;
toplayıcı satır satır INSERT göndermez.

**`sp_konum_arsivle(ay_saklama)`.** Belirtilen aydan eski bölümleri `DETACH PARTITION` ile
ayırıp `arsiv` şemasına taşır. Böylece satır satır silmenin getirdiği
maliyet ve satır başına WAL kaydı oluşmaz; ayırma sırasında tablo yalnızca kısa süre kilitlenir.
Taşınan satır sayısını loglamak için bölüm bir kez sayılır. Her bölüm kendi işleminde taşınır (`COMMIT`);
bu yüzden FUNCTION değil PROCEDURE'dür. Uygulamada öğrenilen bir kısıt: `SET search_path` yan
tümcesi taşıyan bir prosedür atomik bağlamda çalışır ve `COMMIT` yapamaz (`invalid transaction
termination`). Prosedür bu yüzden bilinçli olarak SET yan tümcesi olmadan, tam nitelikli nesne
adlarıyla yazılmıştır.

**`sp_konum_partition_olustur(ay)`.** Verilen ay için `arac_konum` bölümünü oluşturur; kurulumda
önümüzdeki aylar için çağrılır.

## X.6 Sorgu performansı

`arac_konum` tablosu toplayıcı çalıştıkça sürekli büyür (12 saatlik kayıtta saatte ortalama 2.643 satır, gündüz daha fazla). Bu tabloda üç
strateji uygulanmış ve etkisi `EXPLAIN (ANALYZE, BUFFERS)` ile ölçülmüştür:

1. **Aylık RANGE bölümleme** (`olcum_zamani` üzerinden). Bölüm anahtarı birincil anahtarın
   parçasıdır (PostgreSQL bunu zorunlu kılar). Zaman aralığı veren sorgularda ilgisiz aylar
   plandan atılır (`Subplans Removed`).
2. **Bileşik ve kısmi B-tree indeksler:** `(hat_kodu, olcum_zamani DESC)` "şu hattın son N
   dakikası" sorusu için; `(yakin_durak_kodu, olcum_zamani DESC) WHERE yakin_durak_kodu IS NOT NULL`
   durak sorguları için (boş satırlar indekse girmez, indeks küçülür).
3. **BRIN indeksi** `(olcum_zamani)` üzerinde: veri zaman sırasıyla geldiği için blok aralıklarının
   en küçük ve en büyük değerini tutmak yeterlidir; B-tree'ye göre çok az yer kaplar.

Ölçüm 17 Aralık 2026'da, PostgreSQL 17.12 (Windows 11) üzerinde, 1.029.296 satırla yapılmıştır: 29.296 satır gerçek İETT verisi ve hacim için 1.000.000 satır
sentetik dolgu (kapı numarası `ZZ` ile başlar, gerçek veriden her zaman ayrılabilir).

| Sorgu | İndekssiz | İndeksli | Kazanç |
|---|---|---|---|
| Q1: bir hattın son 10 dakikası | 115,8 ms | 1,3 ms | 90× |
| Q2: bir durağın yakınındaki ölçümler | 430,0 ms | 1,4 ms | 300× |
| Q3: günlük sayım | 94,3 ms | 4,6 ms | 20× |
| Q4: hat bazlı günlük özet | 200,1 ms | 8,4 ms | 24× |

**1 milyon satırda indeksli Q1 (1,3 ms), 29 bin satırda indekssiz Q1'den (4,3 ms) daha
hızlıdır.** Veri 35 kat büyüdüğünde indekssiz sürelerin 27–113 kat arttığı, indeksli sürelerin ise
1,3–8,4 ms bandında kaldığı görülmüştür.

Ölçümün tekrarlanabilmesi için indeks betiği (`14_konum_indeksler.sql`) bilinçli olarak kuruluma
dahil edilmemiştir; dahil olsaydı "önce" ölçümü hiç alınamazdı.

## X.7 Yayın ve gizli bilgi yönetimi

Uygulama, telefonda konum izni ve "ana ekrana ekle" (PWA) özelliklerinin çalışması için HTTPS ile
yayınlanmıştır: **https://icomfort.onrender.com** (Render ücretsiz katmanı, Frankfurt,
PostgreSQL 16). Gateway arayüzü de sunduğu için tek bir web servisi yeterlidir; port Render'ın
verdiği `PORT` ortam değişkeninden okunur.

- **Parolalar depoda değildir.** Veritabanı rollerinin parolaları kurulumda ortam
  değişkenlerinden atanır (`db/19_rol_parolalari.sql`); ortam değişkeni verilmeyen rol parolasız
  kalır ve giriş yapamaz. `.env.example` dosyalarında yalnızca değişken adları bulunur. Depoda eski
  parola ya da anahtar metni aranınca sonuç boştur.
- **Süper kullanıcısız kurulum.** Yönetilen veritabanı süper kullanıcı yetkisi vermez. Kurulum
  önce yerelde aynı koşullar taklit edilerek denenmiştir: `kurulum.sql` 0 hata, gateway testi
  47/47 (21 Aralık, ana dalın son hâliyle). Bu deneme, test betiklerindeki `SET ROLE` adımlarının bu ortamda reddedildiğini ve bir
  testin bu yüzden bütün hatları pasif bıraktığını ortaya çıkarmıştır; testler yalnızca yerel
  kurulumda çalıştırılır.
- **Canlı konum** toplayıcı yerelde çalışıp yayındaki veritabanına şifreli bağlantıyla
  (`PGSSLMODE=require`, sertifika doğrulamalı) yazar.
- Yayında denenenler: `/api/v1/health` (veritabanı bağlı), canlı modda veri, telefonda konum izni,
  ana ekrana ekleme, kayıt ve giriş, öneri ekranı, rota ve haritada canlı İETT araçları.

## X.8 Sınırlar ve gelecek çalışma

- **Konum ≠ doluluk.** İETT'nin açık servisleri araç içi yolcu sayısı vermez; toplanan konum
  verisi doluluğu doğrudan ölçmez, hattaki araç yoğunluğunu gösterir.
- **Kota.** Saatte 100 istek sınırı nedeniyle yalnızca 7 hat izlenebilmektedir. Daha fazla hat
  için ya kota artırımı ya da filo işleminden hat bilgisinin türetilmesi gerekir.
- **Belgelenmemiş alanlar.** İETT'nin JSON alan adları resmî bir sözleşmeyle belgelenmemiştir ve
  değişebilir; toplayıcı eksik alanlı satırı atlayıp loglar.
- **Tek toplayıcı süreç.** Toplayıcı tek bir makinede çalışır; o makine kapalıyken canlı veri
  gelmez. Barındırma ortamında zamanlanmış bir görev olarak çalıştırılması bir sonraki adımdır.
- **Geçici yayın.** Ücretsiz veritabanı 30 gün sonra (19 Ocak 2027) kapanır; uygulama README'deki
  adımlarla yerelde ya da yeni bir veritabanıyla yeniden kurulabilir.
- **SOAP rota işlemi** yalnızca doğrudan rotaları döndürür; aktarmalı rotalar REST ucunda vardır.
