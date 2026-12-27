# iComfort: Kalabalık Tahminli Akıllı Durak Asistanı

> Salt süre değil, **maksimum konfor**.

İETT'nin Mobiett uygulaması tahmini varış süresini ve araç konumunu gösterir, doluluk göstermez. Google Haritalar ve Moovit bazı şehirlerde doluluk gösterir; ancak bu bilgi kullanıcı bildirimlerine ya da ajansın araçlardaki yolcu sayaçlarına dayanır ve İETT'nin açık verisinde araç içi sayım yoktur. iComfort ise herkese açık gerçek İstanbulkart binişlerini hava durumuyla birleştirir, yaklaşan seferlerin **doluluk oranını tahmin eder**, kullanıcıya **daha boş bir alternatif sefer önerir** ve tahminin doğruluğunu ölçerek yayımlar ([docs/model-degerlendirme.md](docs/model-degerlendirme.md)).

Bu proje YZM 3219 dönem projesi ve Veritabanı dersi için geliştirilmiştir.

**Canlı demo:** https://icomfort.onrender.com

> Render ücretsiz katmanında çalışır. Veritabanı 20 Aralık 2026'da kuruldu ve 30 gün sonra (19 Ocak 2027) kapanır; adres açılmıyorsa aşağıdaki [yerel kurulumu](#kurulum) kullanın. Servis 15 dakika istek almazsa uyur, ilk açılış yaklaşık bir dakika sürebilir. Haritadaki canlı otobüsler yalnızca İETT toplayıcısı çalışırken görünür.

---

## İçindekiler
- [Uygulama akışı](#uygulama-akışı)
- [Mimari](#mimari)
- [Klasör yapısı](#klasör-yapısı)
- [Kurulum](#kurulum)
- [Render'a yayın](#rendera-yayın)
- [Veritabanı tasarımı](#veritabanı-tasarımı)
- [Ders isterleri ve karşılıkları](#ders-isterleri-ve-karşılıkları)
- [Yetkilendirme ve maskeleme](#yetkilendirme-ve-maskeleme)
- [API uç noktaları](#api-uç-noktaları)
- [Örnek hesaplar](#örnek-hesaplar)

---

## Uygulama akışı

| Adım | Ne olur? | Veritabanındaki karşılığı |
|---|---|---|
| 1. Hat ve durak seçimi | Kullanıcı beklediği durağı ve bineceği hattı seçer. | `durak`, `hat`, `v_hat_guzergah`, `fn_yakin_duraklar` |
| 2. Kalabalık analizi | Yaklaşan seferler, modele dayalı doluluk oranlarıyla listelenir. | `v_yaklasan_seferler`, `fn_tahmini_doluluk` |
| 3. Alternatif öneri | Daha rahat yolculuk için bir sonraki boş sefer önerilir. | `fn_alternatif_seferler` |
| 4. Rota planlama | Başlangıç (konum, harita, durak) ve varış (durak, yer adı, haritadan nokta) seçilir, **Rota bul** ile arama yapılır. Doğrudan ve tek aktarmalı rotalar süre, bekleme ve durak durak doluluk ile listelenir; hız/denge/rahat tercihi ve kalkış saati seçilebilir. Hat dışı varışta en uygun duraktan inilip yürünür; toplu taşıma ağı dışında yalnızca yürüyüş rotası verilir. Seçilen rota adım adım takip edilir (konuma göre otomatik ilerleme, sesli tarif ve komut, kalabalık/iniş/sapma uyarıları). | `hat_durak`, `fn_yakin_duraklar`, `fn_tahmini_doluluk` |

Arayüzde sesli okuma, mikrofonla varış söyleme, klavyeyle kullanım ve yazı büyütme de vardır. Rota için arayüz önce `GET /api/v1/routes?from=&to=` ucunu çağırır; uç gateway'de yoksa sonucu hat güzergâhlarından kendisi hesaplar. Tarayıcı konumu yalnızca `localhost` ya da HTTPS üzerinde çalışır.

## Mimari

| Katman | Ad | iComfort'taki karşılığı | Klasör |
|---|---|---|---|
| 6 | İşletme alanı | Toplu taşıma: yolculuk önerisi ve veri toplama | |
| 5 | İş prosesleri | Doluluk tahmini, doğrudan ve aktarmalı rota seçimi, sefer önerisi, canlı konum toplama | |
| 4 | İş hizmetleri | gRPC `PredictOccupancy` ve `RecommendTrip`, SOAP durak servisi, rota fonksiyonları, JWT ile giriş, favoriler | `proto/`, `services/soap-api/`, `services/grpc-server/`, `db/` |
| 3 | Altyapı hizmetleri | PostgreSQL, Node.js/Express, gRPC/protobuf, SOAP/WSDL, JWT, Vue 3, Leaflet | |
| 2 | Bileşen gerçekleme | View, fonksiyon ve prosedürler; API Gateway; gRPC ve SOAP sunucuları; tahmin modeli; arayüz; toplayıcılar | `db/`, `gateway/`, `services/`, `ml/`, `frontend/` |
| 1 | Operasyonel sistemler | PostgreSQL, İETT web servisleri, Open-Meteo, İBB açık veri (GTFS ve yolcu verisi) | |

Ayrıntı: [`docs/6-katman-mimari.md`](docs/6-katman-mimari.md).

İş kuralları veritabanında (view, fonksiyon, prosedür) tutulur. API yalnızca kimlik doğrular, parametreleri kontrol eder ve isteği veritabanına iletir.

## Klasör yapısı

```
db/
  kurulum.sql            Tüm betikleri sırayla çalıştırır
  01_sema.sql            Eklentiler, şema, ENUM/DOMAIN tipleri, 14 tablo ve kısıtlar
  02_performans.sql      Partition, indeksler
  03_fonksiyonlar.sql    Kullanıcı tanımlı fonksiyonlar
  04_viewler.sql         View ve materialized view
  05_prosedurler.sql     Stored procedure'ler
  06_tetikleyiciler.sql  Denetim (audit) tetikleyicileri
  07_guvenlik.sql        Roller, yetkiler, RLS, maskeleme
  08_ornek_veri.sql      Demo verisi
  09_testler.sql         Her isteri gösteren test betiği
  09_test_ciktisi.txt    Test betiğinin örnek çıktısı
  functions.sql          Üye 3 fonksiyonları (fn_doluluk_orani, fn_sonraki_bos_sefer)
  views.sql              Üye 3 view'ları
  15_roles.sql           Yetkilendirme tamamlama: varsayılan yetkiler, Üye 3 nesnelerinin yetkileri, v_yetki_matrisi
  16_roles_test.sql      15_roles.sql'in test betiği (her satır [OK] yazmalı)
  20_veri_tazele.sql     Demo öncesi ileri tarihli sefer üretir (kurulum gününden bağımsız; kuruluma dahil değil)
  21_topluluk.sql        Yolcu katkıları: yolculuk değerlendirmesi, hat yorumu, XP ve rozetler
  21_topluluk_test.sql   21_topluluk.sql'in test betiği (her satır [OK] yazmalı; değişiklikleri geri alır)
  23_durak_yorum.sql     Durak yorumları (puan ve metin; kullanıcı başına durakta bir yorum)
backend/
  src/server.js          REST uç noktaları
  src/db.js              Bağlantı havuzları, RLS için kullanıcı bağlamı
  src/auth.js            JWT ara katmanları
  .env.example           Ortam değişkenleri şablonu
frontend/
  index.html             Arayüz ve stiller
  app.js                 Vue uygulaması (derleme adımı gerektirmez)
  demo-veri.js           API yokken kullanılan veri anlık görüntüsü
veri/                    Gerçek veri katmanı: İETT + İBB Açık Veri + Open-Meteo (ayrıntı: veri/README.md)
  db/                    'icomfort' şeması ve model/servis için view'lar
  scripts/               Veri indirme, veritabanına yükleme ve canlı veri toplayıcı
ml/
  egit.py                Doluluk modeli (gradyan artırma): eğitim, MAE/RMSE karşılaştırması, JSON dışa aktarım
services/
  grpc-server/           gRPC tahmin servisi; model.js + model/doluluk_gbr_v1.json
  hava-collector/        Open-Meteo saatlik hava -> hava_durumu (modelin hava girdisi)
docs/
  model-degerlendirme.md Model ve geçmiş ortalama: MAE/RMSE tablosu, öğrenilen hava etkisi
  veri-aktarimi.md       Gerçek veri katmanının uygulama şemasına aktarımı
  api-secim-gerekcesi.md API seçim gerekçesi slaytı
  rapor-model-bolumu.md  Raporun model bölümü
```

## Kurulum

Gereksinimler: **PostgreSQL 15+** (16 ile test edildi) ve **Node.js 18+**.

Veritabanı rollerinin parolaları depoda tutulmaz; kurulum sırasında ortam değişkenlerinden okunur (`db/19_rol_parolalari.sql`). Verilmeyen rol parolasız kalır ve giriş yapamaz.

**Windows (PowerShell):**

```powershell
# 1) Veritabanı. Parolaları kendiniz belirleyin; aynılarını aşağıdaki .env dosyalarına yazacaksınız.
$env:ICOMFORT_PAROLA_GATEWAY = "kendi-parolaniz"   # gateway_app (gateway)
$env:ICOMFORT_PAROLA_ML      = "baska-bir-parola"  # ml_servis (gRPC sunucusu)
$env:ICOMFORT_PAROLA_ADMIN   = "ucuncu-bir-parola" # db_admin (İETT toplayıcısı)
createdb -U postgres icomfort
cd db
psql -U postgres -d icomfort -f kurulum.sql

# 2) Testler (isteğe bağlı)
psql -U postgres -d icomfort -f 09_testler.sql
psql -U postgres -d icomfort -f 16_roles_test.sql

# 3) API Gateway (arayüzü de sunar)
cd ..\gateway
copy .env.example .env    # PGPASSWORD = ICOMFORT_PAROLA_GATEWAY, JWT_SECRET = aşağıdaki komutun çıktısı
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
npm install
node src\index.js        # http://localhost:8080
```

Linux/macOS'ta `$env:AD = "..."` yerine `export AD=...`, `copy` yerine `cp` kullanılır.

Var olan bir veritabanında parola değiştirmek için ortam değişkenini verip yalnızca `psql -U postgres -d icomfort -f 19_rol_parolalari.sql` çalıştırmak yeterlidir.

Arayüz `http://localhost:8080`, API sözleşmesi `http://localhost:8080/docs` adresindedir. `JWT_SECRET` tanımlı değilse ya da 32 karakterden kısaysa gateway başlamaz (kodda yedek anahtar yoktur). Gateway'e ulaşılamazsa arayüz otomatik olarak **demo moduna** geçer ve örnek veriyle çalışır.

Gateway çalışırken tüm uçları ve hata durumlarını tek komutla denemek için: `node test/uclar.js` (gateway klasöründe).

Diğer servisler ayrı pencerelerde, her biri kendi `.env` dosyasıyla başlatılır (ayrıntı klasörlerdeki README'lerde):

| Servis | Klasör | Başlatma | `.env` içindeki rol ve parola |
|---|---|---|---|
| SOAP durak servisi | `services/soap-api` | `npm start` (port 8081) | `gateway_app`, `ICOMFORT_PAROLA_GATEWAY` |
| gRPC tahmin servisi | `services/grpc-server` | `npm start` (port 50051) | `ml_servis`, `ICOMFORT_PAROLA_ML` |
| İETT toplayıcısı | `services/iett-collector` | `baslat.bat` | `db_admin`, `ICOMFORT_PAROLA_ADMIN` |

### Yolcu katkıları: değerlendirme, hat yorumu, XP ve rozetler

Giriş yapan yolcu, durağa 10 dakika içinde gelecek bir seferde **Bindim** der (sefer listesinde ya da rota planlayıcının "bin" adımında). İndikten sonra yolculuğu değerlendirir: araç doluluğu (Boş–Çok kalabalık), yol/trafik durumu, 1–5 puan ve isteğe bağlı kısa yorum. Hat seçildiğinde durak panelinde o hattın yorumları ve puanı görünür; yolcu hatta bir yorum yazar ya da yorumunu günceller.

- **Durak ekranı:** son 30 dakikanın yolcu bildirimleri tahminin yanında gösterilir ("34: 3 kişi, çoğunluk kalabalık"). Yalnızca toplu sayı döner, kişi bilgisi içermez.
- **XP:** yolculuk değerlendirmesi +10, hatta ilk yorum +5, günün ilk katkısı +5. Seviye = XP / 100 + 1. Altı rozet (İlk yolculuk, İlk söz, Kâşif, Hafta sonu gezgini, Düzenli yolcu, Deneyimli). **Profil** sekmesi XP, seviye, rozetler ve son katkıları gösterir.
- **Güvenlik:** XP ve rozetleri veritabanı tetikleyicileri verir; uygulama rolü bu tablolara yazamaz. Bir sefer bir kez, son 24 saatte en fazla 20 yolculuk değerlendirilebilir; sefer henüz gelmediyse ya da durak güzergâhta değilse kayıt reddedilir. Değerlendirmeler RLS ile yalnızca sahibine görünür, hat yorumlarında yazar adı maskelidir (`A*** D****`). Operatör uygunsuz yorumu silebilir.
- **Analiz:** `v_bildirim_tahmin_karsilastirma` yolcu bildirimini tahminle karşılaştırır (analist ve ML servisi okur, kişi bilgisi yok).
- **Uçlar:** `POST /trips/{sefer_id}/review`, `GET` ve `PUT /lines/{hat_kodu}/reviews`, `GET /stops/{durak_id}/reports`, `GET /me/profile` (ayrıntı: `gateway/openapi.yaml`, `/docs`). Test: `node gateway/test/topluluk.js` (gateway çalışırken).

Var olan bir veritabanına eklemek için: `psql -U postgres -d icomfort -f db/21_topluluk.sql` (yeni kurulumda `kurulum.sql` çalıştırır; tekrar çalıştırmak güvenlidir). Demo hesapları varsa birkaç örnek yorum ve bildirim de eklenir.

### Demo öncesi (her sunumdan önce)

Örnek veri seferleri kurulum gününe göre üretir; birkaç gün sonra "sefer yok" görünür. Kurulumu
yenilemeden ileri tarihli seferleri ve havayı tazelemek için:

```bash
psql -d icomfort -f db/20_veri_tazele.sql          # varsayılan 2 gün ileri; -v ileri_gun=5 ile değişir
cd services/hava-collector && npm install && npm start   # Open-Meteo: önümüzdeki 3 günün saatlik havası
```

Betik yalnızca şu andan sonraki seferleri ekler, mevcut satırlara dokunmaz ve tekrar çalıştırmak güvenlidir.

### Doluluk modeli (gbr-v1)

gRPC tahmin servisi `services/grpc-server/model/doluluk_gbr_v1.json` dosyasındaki modeli kullanır:
tahmin = geçmiş ortalama × modelin gerçek İstanbulkart ve Open-Meteo verisinden öğrendiği saat, gün,
ay, tatil ve hava düzeltmesi. Test döneminde geçmiş ortalamaya göre biniş MAE'si %23, RMSE'si %25
düşüktür; ayrıntı ve hava etkisi tablosu [`docs/model-degerlendirme.md`](docs/model-degerlendirme.md).
Modeli yeniden eğitmek için (gerçek veri katmanı yüklü olmalı):

```bash
cd ml
pip install -r requirements.txt
python egit.py --sifre "..."     # modeli, docs/model-degerlendirme.md ve ml/sonuclar/metrikler.csv'yi yeniden yazar
```

> **Not:** Yukarıdaki kurulum **demo modudur**: duraklar gerçek İstanbul konumlarına yakındır; hatlar, araçlar, yolcu sayımları ve hava durumu **sentetiktir** ve kurulum anına göre son 28 gün için üretilir. `09_testler.sql` bu demo veriyle çalışır.

### Gerçek veri modu (İETT + İBB Açık Veri + Open-Meteo)

Demo verisi yerine gerçek durak, hat, araç, sefer ve hava verisiyle kurar. Gereksinim: Python 3 ve `pip install psycopg2-binary`. Ham veri (`ham/`, `canli/`, ~98 MB) git'te tutulmaz; ekipteki `iComfort_veri` klasöründen `veri/` altına kopyalanır ya da `veri/README.md`'deki betiklerle yeniden indirilir. Aktarımın ayrıntısı ve ölçülen satır sayıları: [`docs/veri-aktarimi.md`](docs/veri-aktarimi.md).

```bash
cd veri/scripts
python db_kur.py --sifre "..."            # 1) gerçek veriyi 'icomfort' şemasına yükler (ayrıntı: veri/README.md)
python uygulamaya_aktar.py --sifre "..."  # 2) uygulamanın 'durak' şemasını db/kurulum.sql sırasıyla (08 hariç) kurar, gerçek veriyle doldurur
python canli_veri_toplayici.py --db --sifre "..."   # (isteğe bağlı) canlı araç konumu ve hava
```

`uygulamaya_aktar.py` duraklarını, hatlarını, güzergâhlarını, araçlarını (İETT kapı no), geçmiş seferlerini (İETT sefer arşivi), gelecek seferlerini (İETT planlı tarife) ve saatlik havasını (Open-Meteo) **gerçek** kaynaktan alır. Açık veride sefer × durak yolcu sayımı olmadığından `yolcu_sayim` son 7 günün tamamlanan seferleri için 2023–2024 gerçek saatlik İstanbulkart binişlerinden **tahmini** üretilir; `fn_tahmini_doluluk` bunun üzerinden çalışır, ML servisi `doluluk_tahmini` tablosuna yazdığında onun tahmini önceliklidir. Veriyi güncellemek için script tekrar çalıştırılır (her seferinde `durak` şemasını baştan kurar).

---

## Render'a yayın

Canlı demo bu adımlarla kuruldu. Veritabanının süresi dolunca ya da yeniden kurmak gerektiğinde aynı adımlar izlenir.

**1. Veritabanı.** Render'da **New → Postgres**: Free, Frankfurt, PostgreSQL 16, Database `icomfort`.

**2. Kurulum** kendi bilgisayarınızdan, veritabanı sayfasındaki **External Database URL** ile yapılır (adres parola içerir, paylaşmayın):

```powershell
chcp 65001; $env:PGCLIENTENCODING = "UTF8"
cd db
$env:ICOMFORT_PAROLA_GATEWAY = node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
$env:ICOMFORT_PAROLA_ADMIN   = node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
$url = Read-Host "External Database URL"
psql $url -v ON_ERROR_STOP=1 -q -f kurulum.sql
```

> **`09_testler.sql` ve `16_roles_test.sql` Render'da çalıştırılmamalı.** Render süper kullanıcı vermediği için testlerdeki `SET ROLE` reddedilir; "analist yazamaz" testi bu yüzden veritabanı sahibi olarak çalışıp bütün hatları pasif bırakır. Testler yerel kurulumda çalıştırılır.

**3. Gateway.** **New → Web Service → Public Git Repository** (`https://github.com/shaintemel/iComfort`): Free, Frankfurt, Branch `main`, Root Directory `gateway`, Build `npm ci`, Start `node src/index.js`. Ortam değişkenleri:

| Değişken | Değer |
|---|---|
| `PGHOST` | Veritabanının iç adresi (`dpg-...-a`, External adresin ilk parçası) |
| `PGPORT` | `5432` |
| `PGDATABASE` | `icomfort` |
| `PGUSER` | `gateway_app` |
| `PGPASSWORD` | 2. adımdaki `ICOMFORT_PAROLA_GATEWAY` |
| `JWT_SECRET` | En az 32 karakter: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` |

`PORT` verilmez; Render kendisi atar. Ana dal güncellenince **Manual Deploy → Deploy latest commit** gerekir (depo bağlanmadan eklendiği için otomatik dağıtım yoktur).

**4. Canlı araçlar.** İETT toplayıcısı kendi bilgisayarınızda çalışır ve Render veritabanına yazar. `services/iett-collector/.env` içinde `PGHOST` External adresin sunucu kısmı (`dpg-...-a.frankfurt-postgres.render.com`), `PGUSER=db_admin`, `PGPASSWORD` 2. adımdaki `ICOMFORT_PAROLA_ADMIN` ve `PGSSLMODE=require` olur. Ücretsiz veritabanı 1 GB olduğundan toplayıcı yalnızca gösterim sırasında açık tutulur.

---

## Veritabanı tasarımı

### Varlık ilişki diyagramı

```mermaid
erDiagram
    ILCE ||--o{ DURAK : "bulunur"
    ILCE ||--o{ HAVA_DURUMU : "ölçülür"
    HAVA_KOSULU ||--o{ HAVA_DURUMU : "tanımlar"
    HAT ||--o{ HAT_DURAK : "güzergâh"
    DURAK ||--o{ HAT_DURAK : "yer alır"
    HAT ||--o{ SEFER : "işletir"
    ARAC ||--o{ SEFER : "atanır"
    SEFER ||--o{ YOLCU_SAYIM : "sayılır"
    DURAK ||--o{ YOLCU_SAYIM : "sayılır"
    SEFER ||--o{ DOLULUK_TAHMINI : "tahmin edilir"
    DURAK ||--o{ DOLULUK_TAHMINI : "tahmin edilir"
    KULLANICI ||--o{ FAVORI : "ekler"
    DURAK ||--o{ FAVORI : ""
    HAT |o--o{ FAVORI : ""
    KULLANICI |o--o{ SORGU_GECMISI : "sorgular"
    DURAK ||--o{ SORGU_GECMISI : ""
    HAT |o--o{ SORGU_GECMISI : ""
    SEFER |o--o{ SORGU_GECMISI : "önerilir"
    ARAC |o--o{ ARAC_DIS_ESLESME : "eşlenir"
    ARAC |o--o{ ARAC_KONUM : "konum bildirir"
    KULLANICI ||--o{ YOLCULUK_DEGERLENDIRME : "değerlendirir"
    SEFER ||--o{ YOLCULUK_DEGERLENDIRME : "değerlendirilir"
    DURAK ||--o{ YOLCULUK_DEGERLENDIRME : "binilen durak"
    KULLANICI ||--o{ HAT_YORUM : "yorumlar"
    HAT ||--o{ HAT_YORUM : "yorumlanır"
    KULLANICI ||--o{ DURAK_YORUM : "yorumlar"
    DURAK ||--o{ DURAK_YORUM : "yorumlanır"
    KULLANICI ||--o{ KULLANICI_ROZET : "kazanır"
    ROZET ||--o{ KULLANICI_ROZET : "verilir"
    KULLANICI ||--o{ XP_HAREKET : "XP kazanır"

    ILCE { smallint ilce_id PK
           varchar ilce_adi UK }
    DURAK { int durak_id PK
            varchar durak_kodu UK
            varchar durak_adi
            smallint ilce_id FK
            numeric enlem
            numeric boylam }
    HAT { int hat_id PK
          varchar hat_kodu UK
          varchar hat_adi }
    HAT_DURAK { int hat_id PK
                char yon PK
                smallint sira_no PK
                int durak_id FK
                smallint ort_varis_dk }
    ARAC { int arac_id PK
           varchar plaka UK
           arac_tipi arac_tipi
           smallint oturma_kapasitesi
           smallint toplam_kapasite }
    SEFER { bigint sefer_id PK
            int hat_id FK
            char yon
            int arac_id FK
            timestamptz planlanan_kalkis
            timestamptz tahmini_bitis
            sefer_durumu durum }
    HAVA_KOSULU { smallint wmo_kodu PK
                  varchar aciklama
                  hava_kategori kategori }
    HAVA_DURUMU { bigint olcum_id PK
                  smallint ilce_id FK
                  timestamptz olcum_zamani
                  numeric sicaklik_c
                  numeric yagis_mm
                  smallint wmo_kodu FK }
    YOLCU_SAYIM { bigint sayim_id PK
                  timestamptz olcum_zamani PK
                  bigint sefer_id FK
                  int durak_id FK
                  smallint binen
                  smallint inen
                  smallint aractaki_yolcu }
    DOLULUK_TAHMINI { bigint tahmin_id PK
                      bigint sefer_id FK
                      int durak_id FK
                      d_oran tahmini_oran
                      numeric guven_skoru
                      varchar model_surumu }
    KULLANICI { int kullanici_id PK
                d_eposta eposta UK
                d_telefon telefon
                text sifre_hash
                kullanici_rolu rol }
    FAVORI { int favori_id PK
             int kullanici_id FK
             int durak_id FK
             int hat_id FK }
    SORGU_GECMISI { bigint sorgu_id PK
                    int kullanici_id FK
                    int durak_id FK
                    int hat_id FK
                    bigint onerilen_sefer_id FK }
    DENETIM_LOG { bigint log_id PK
                  text tablo_adi
                  varchar islem
                  text kayit_id
                  jsonb eski_deger
                  jsonb yeni_deger
                  text db_kullanici
                  int uyg_kullanici
                  timestamptz zaman }
    ARAC_DIS_ESLESME { varchar kapino PK
                       varchar plaka
                       int arac_id FK
                       timestamptz guncelleme }
    ARAC_KONUM { bigint konum_id PK
                 timestamptz olcum_zamani PK
                 varchar kapino UK
                 int arac_id FK
                 numeric enlem
                 numeric boylam
                 varchar hat_kodu
                 varchar yakin_durak_kodu }
    TOPLAMA_LOG { bigint log_id PK
                  varchar kaynak
                  varchar hat_kodu
                  int gelen
                  int eklenen
                  int gecersiz
                  int sure_ms
                  text hata
                  timestamptz calisma_zamani }
    YOLCULUK_DEGERLENDIRME { bigint degerlendirme_id PK
                             int kullanici_id FK
                             bigint sefer_id FK
                             int durak_id FK
                             smallint doluluk_seviyesi
                             smallint trafik_seviyesi
                             smallint puan
                             varchar yorum
                             timestamptz olusturma }
    HAT_YORUM { bigint yorum_id PK
                int kullanici_id FK
                int hat_id FK
                smallint puan
                varchar metin
                timestamptz olusturma
                timestamptz guncelleme }
    DURAK_YORUM { bigint yorum_id PK
                int kullanici_id FK
                int durak_id FK
                smallint puan
                varchar metin
                timestamptz olusturma
                timestamptz guncelleme }
    ROZET { varchar rozet_kodu PK
            varchar ad
            varchar aciklama
            smallint sira }
    KULLANICI_ROZET { int kullanici_id PK
                      varchar rozet_kodu PK
                      timestamptz kazanma }
    XP_HAREKET { bigint hareket_id PK
                 int kullanici_id FK
                 varchar kaynak
                 bigint kaynak_id
                 smallint xp
                 timestamptz olusturma }
```

Diyagram şemadaki 23 tablonun hepsini gösterir: çekirdek şema (`01_sema.sql`, 14 tablo), canlı konum katmanı (`10_canli_konum.sql`: `arac_dis_eslesme`, `arac_konum`, `toplama_log`) ve yolcu katkıları (`21_topluluk.sql`: `yolculuk_degerlendirme`, `hat_yorum`, `rozet`, `kullanici_rozet`, `xp_hareket`; `23_durak_yorum.sql`: `durak_yorum`). Varsayılan bölüm tabloları `yolcu_sayim_varsayilan` ve `arac_konum_varsayilan` ayrı varlık sayılmaz; üst tablolarının parçasıdır.

Okları olmayan bağlar bilinçli olarak yabancı anahtar değildir:
- `denetim_log` ve `toplama_log` bağımsız denetim kayıtlarıdır. `denetim_log` tetikleyicilerle her tablodan beslenir, hangi kayda ait olduğu `tablo_adi` + `kayit_id` ile tutulur.
- `arac_konum.hat_kodu`, `arac_konum.yakin_durak_kodu` ve `toplama_log.hat_kodu` İETT'den geldiği gibi metin olarak saklanır. Filoda henüz olmayan bir hat ya da durak geldiğinde toplayıcının durmaması için yabancı anahtar konmamıştır.
- `xp_hareket.kaynak_id`, `kaynak` sütununa göre `yolculuk_degerlendirme` ya da `hat_yorum` kaydını gösterir. Tek sütun iki tabloyu gösterdiği için yabancı anahtar yerine tetikleyici (`fn_topluluk_odul`) tutarlılığı sağlar.

### Normalizasyon (3NF)
- **Türetilmiş veri saklanmaz.** Doluluk oranı `yolcu_sayim` tablosunda tutulmaz; `aractaki_yolcu / arac.toplam_kapasite` formülüyle hesaplanır. Kapasite değişirse tüm geçmiş oranlar tutarlı kalır.
- **Tekrar eden açıklamalar ayrılır.** Hava durumu açıklamaları (`Hafif yağmur` vb.) her ölçümde tekrarlanmaz; `hava_kosulu` sözlük tablosuna WMO koduyla bağlanır.
- **Çoktan çoğa ilişki ara tabloyla çözülür.** Bir hat birçok duraktan, bir durak birçok hattan geçer. Bu ilişki sıra numarası ve varış süresiyle birlikte `hat_durak` tablosunda tutulur.
- **Konum bilgisi tek yerde tutulur.** İlçe adı durakta metin olarak tekrarlanmaz; `ilce` tablosuna yabancı anahtarla bağlanır.

---

## Ders isterleri ve karşılıkları

### Veritabanı tasarımı

| İster | Karşılık | Dosya |
|---|---|---|
| En az 6 varlık | 23 tablo (14'ü çekirdek şemada) | `01_sema.sql`, `10_canli_konum.sql`, `21_topluluk.sql`, `23_durak_yorum.sql` |
| Normalizasyon içeren ER modeli | 3NF, yukarıdaki diyagram | `01_sema.sql` |
| Anahtar ve veri bütünlüğü stratejisi | Her tabloda `GENERATED ALWAYS AS IDENTITY` birincil anahtar; doğal anahtarlarda (`durak_kodu`, `plaka`, `hat_kodu`) UNIQUE; ilişkilerde bilinçli seçilmiş `CASCADE` / `RESTRICT` / `SET NULL` kuralları; denetim tetikleyicileri | `01_sema.sql`, `06_tetikleyiciler.sql` |
| En az 3 türde 5+ kısıt | **7 tür:** PRIMARY KEY, FOREIGN KEY, UNIQUE (ayrıca `NULLS NOT DISTINCT`), CHECK (sütun ve tablo seviyesi), NOT NULL, DOMAIN (`d_eposta`, `d_telefon`, `d_oran`), EXCLUDE (aynı araç çakışan iki seferde olamaz) | `01_sema.sql` |
| Sorgu performansı stratejileri | Aşağıdaki tabloya bakın | `02_performans.sql`, `04_viewler.sql` |

**Performans stratejileri**

| Strateji | Nerede | Neden |
|---|---|---|
| Aylık RANGE partition | `yolcu_sayim`, `arac_konum` | Zaman serisi büyüdükçe sorgu yalnızca ilgili ayı tarar (partition pruning). |
| BRIN indeks | `yolcu_sayim.olcum_zamani` | Sıralı eklenen zaman verisi için çok küçük ve hızlı indeks. |
| Bileşik + kısmi + kapsayan indeks | `sefer (hat_id, yon, planlanan_kalkis) INCLUDE (...) WHERE durum <> 'iptal'` | Yaklaşan sefer sorgusu tabloya hiç gitmeden, index-only scan ile çalışır. |
| Bileşik indeks | `arac_konum (hat_kodu, olcum_zamani DESC)` | "Bu hattın son 10 dakikası" sorgusu: 115,8 ms'den 1,3 ms'ye. |
| Kısmi indeks | `arac_konum (yakin_durak_kodu, olcum_zamani DESC) WHERE yakin_durak_kodu IS NOT NULL` | Durak yakını sorgusu: 430,0 ms'den 1,4 ms'ye. |
| BRIN indeks | `arac_konum (olcum_zamani)` | Günlük sayım ve hat özeti: 94,3 ms'den 4,6 ms'ye ve 200,1 ms'den 8,4 ms'ye. |
| GIN trigram indeks | `durak.durak_adi` | `ILIKE '%köy%'` gibi "içerir" aramaları indeks kullanır. |
| GiST indeks | EXCLUDE kısıtı | Araç-zaman çakışma kontrolü. |
| Materialized view | `mv_durak_saatlik_doluluk` | Ağır toplama sorgusu bir kez hesaplanır. Testte 0,4 ms'ye karşı 29 ms ölçüldü. |
| Sınırlayıcı kutu ön filtresi | `fn_yakin_duraklar` | Haversine hesabı yalnızca yakın adaylar için yapılır. |

Planların kanıtı (`EXPLAIN`) `09_test_ciktisi.txt` dosyasının F bölümündedir.

`arac_konum` süreleri 1.029.296 satırla (29.296 gerçek İETT kaydı, 1.000.000 sentetik) `EXPLAIN (ANALYZE, BUFFERS)` ile ölçüldü: [`docs/performans.md`](docs/performans.md). Bu üç indeks, "önce" ölçümü alınabilsin diye kuruluma dahil değildir; `db/14_konum_indeksler.sql` ile eklenir.

### View, stored procedure ve fonksiyonlar

| İster | Karşılık |
|---|---|
| **En az 2 stored procedure** (8 adet) | `sp_sefer_planla`: belirli aralıkla toplu sefer üretir, araç çakışmasını yakalar. <br> `sp_yolcu_sayim_kaydet`: sayımı doğrular, araç yükünü hesaplar, sefer durumunu ilerletir (satır kilidiyle). <br> `sp_tahminleri_kaydet`: ML servisinden gelen JSON tahminleri toplu olarak upsert eder. <br> `sp_istatistik_yenile`: materialized view'ı eşzamanlı yeniler, eski tahminleri temizler. <br> `sp_partition_olustur`: aylık bölüm oluşturur. <br> `sp_konum_toplu_yaz`: İETT'den gelen bir hattın araç konumlarını tek çağrıda doğrular, tekrarları atlar, yazar ve loglar. <br> `sp_konum_arsivle`: eski ayların konum bölümlerini `DETACH PARTITION` ile arşiv şemasına taşır, her bölümü ayrı `COMMIT` eder. <br> `sp_konum_partition_olustur`: `arac_konum` için aylık bölüm açar. |
| **En az 5 view** (9 adet) | `v_hat_guzergah`, `v_yaklasan_seferler`, `v_durak_yogunluk_ozeti`, `v_hava_doluluk_etkisi`, `v_arac_kullanim_ozeti`, `v_hat_gunluk_performans`, `v_kullanici_maskeli`, `v_benim_favorilerim`, `mv_durak_saatlik_doluluk` (materialized) |
| **En az 2 kullanıcı tanımlı fonksiyon** (9 adet) | `fn_alternatif_seferler` (tablo döndürür, önerinin kalbi), `fn_tahmini_doluluk` (model tahmini yoksa geçmiş ortalama × hava katsayısı), `fn_yakin_duraklar`, `fn_mesafe_km`, `fn_doluluk_seviyesi`, `fn_maske_eposta`, `fn_maske_telefon`, `fn_maske_ad`, `fn_kullanici_kaydet` / `fn_kullanici_dogrula` |

### Yetkilendirme ve maskeleme
Ayrıntılar [aşağıdaki bölümdedir](#yetkilendirme-ve-maskeleme).

### Ön yüz tasarımı
Vue 3 ve Leaflet ile üç ekran. Arayüz API Gateway sözleşmesine (`gateway/openapi.yaml`, `/api/v1`) göre yazılmıştır.
- **Yolculuk:** Durak arama, hat seçimi, sarı öneri kartı (`/lines/{kod}/alternatives`), doluluk çubuklu sefer panosu (hat seçilmemişse `/stops/{id}/arrivals`), gün içi doluluk grafiği, favoriler, hat renkleriyle çizilmiş harita ve haritada canlı otobüsler (`/live/vehicles`, 20 saniyede bir yenilenir). Doluluk yüzde olarak gösterilir; %100'ü aşan değerler "kapasite aşımı" olarak işaretlenir.
- **Analiz:** Hava durumunun dolulukla ilişkisi, hat bazında son 14 günün performansı.
- **Yönetim:** Yalnızca operatör ve yönetici rolüne açıktır. Maskeli kullanıcı listesini ve rol matrisini gösterir.

- **Giriş / kayıt:** `/auth/login` ve `/auth/register`. Şifre veritabanında pgcrypto ile özetlenir.

Arayüz mobil uyumludur ve açık/koyu temayı destekler.

**Uygulama olarak kurulum (PWA).** Arayüz yüklenebilir bir web uygulamasıdır (`manifest.webmanifest`, `sw.js`, `pwa.js`). Chrome veya Edge adres çubuğundaki "Yükle" simgesiyle, telefonda "Ana ekrana ekle" ile adres çubuğu olmadan kendi penceresinde açılır. Kendini günceller: internet varken dosyalar her zaman ağdan alınır; açıkken yeni sürüm yayınlanırsa uygulama arka plana geçince ya da 30 sn kullanılmayınca yenilenir. API istekleri ve harita karoları önbelleğe alınmaz. Servis çalışanı yalnızca `localhost` veya https üzerinde çalışır.

**Demo ve canlı mod.** Arayüz açılışta `/api/v1/health` adresini dener. Gateway yanıt verirse canlı veriyle, vermezse aynı sözleşmenin yanıt şekillerini üreten demo verisiyle çalışır; böylece gateway beklenmeden geliştirilebilir. Gateway adresi:

| Durum | Kullanılan adres |
|---|---|
| `?api=http://host:port/api/v1` ile açıldıysa | O adres (tarayıcıda saklanır) |
| `?demo` ile açıldıysa | Demo modu zorlanır |
| Sayfa 8080 portundan sunuluyorsa | `/api/v1` (aynı köken) |
| Diğer durumlar | `http://localhost:8080/api/v1` (gateway'de CORS açık olmalı) |

Sözleşmede henüz bulunmayan uçlar (`/stops?q=`, `/stops/{id}/profile`, `/stops/{id}/weather`, `/analytics/weather`, `/analytics/line-performance`, `/admin/users`) demo modunda çalışır. Canlı modda 404 dönerse arayüz çökmez, "Bu uç gateway'de henüz yok" yazar.

---

## Yetkilendirme ve maskeleme

**En az yetki ilkesi:** `PUBLIC` rolünün tablo ve fonksiyon üzerindeki tüm varsayılan yetkileri kaldırılmıştır. Her rol yalnızca işi için gereken nesnelere erişebilir.

| Grup rolü | Giriş rolü | Yapabilir | Erişemez |
|---|---|---|---|
| `rol_uygulama` | `gateway_app` | Durak, hat ve sefer okuma; kendi favorileri; giriş fonksiyonları | E-posta, telefon, şifre hash'i (kolon seviyesinde engelli) |
| `rol_operator` | `operator_kullanici` | Hat, durak, araç ve sefer yönetimi; sayım ve sefer planlama prosedürleri | Ham kullanıcı tablosu |
| `rol_ml_servis` | `ml_servis` | Eğitim verisini okuma; tahmin ve hava verisi yazma | Tüm kullanıcı verisi |
| `rol_analist` | `analist_kullanici` | Rapor view'ları, maskeli kullanıcı listesi (salt okunur oturum) | Her türlü yazma, ham tablolar |
| `rol_admin` | `db_admin` | Tüm nesneler, maskesiz görünüm | |

**Kullanılan teknikler**
- **Kolon seviyesinde yetki:** Uygulama rolü `kullanici` tablosunda yalnızca `kullanici_id`, `ad_soyad`, `rol`, `kayit_tarihi` kolonlarını okuyabilir.
- **Satır seviyesinde güvenlik (RLS):** `favori`, `sorgu_gecmisi` ve `kullanici` tablolarında her kullanıcı yalnızca kendi satırlarını görür. API her istekte JWT'deki kullanıcıyı `SET LOCAL app.kullanici_id` ile veritabanına bildirir. `v_benim_favorilerim` view'ı, RLS'in view üzerinden de uygulanması için `security_invoker` ile tanımlanmıştır.
- **Dinamik veri maskeleme:** `v_kullanici_maskeli` view'ında yönetici açık veriyi, diğer roller `ay********@example.com`, `0532*****67`, `A*** D****` biçiminde maskeli veriyi görür.
- **SECURITY DEFINER fonksiyonlar:** Şifre doğrulama veritabanında bcrypt (pgcrypto) ile yapılır. Uygulama şifre hash'ini hiçbir zaman okumaz.
- **Denetim kaydı:** Kullanıcı, araç ve sefer değişiklikleri `denetim_log` tablosuna kaydedilir. Şifre hash'i bu kayda yazılmaz.
- **Oturum sınırları:** Rol bazında `statement_timeout`, bağlantı limiti ve analist için salt okunur işlem modu tanımlıdır.
- **Varsayılan yetkiler (`15_roles.sql`):** Yeni yazılan fonksiyonlar PUBLIC'e kapalı doğar; yönetici gelecekte eklenen her nesneye otomatik yetkilidir. (`ALTER DEFAULT PRIVILEGES IN SCHEMA ... REVOKE` şema düzeyinde etkisiz olduğu için genel varsayılan kullanılır.)
- **Yetki matrisi:** `v_yetki_matrisi` view'ı hangi rolün hangi tablo, kolon, view, fonksiyon ve prosedürde hangi yetkiye sahip olduğunu sistem kataloğundan okur.

Görevlendirme belgesindeki rol adlarının karşılıkları: `uygulama_rolu` → `rol_uygulama`, `analist_rolu` → `rol_analist`, `yonetici` → `rol_admin`. Canlı konum tablolarının yetkileri `12_konum_yetki.sql` dosyasındadır.

Yetkilendirmenin testi: `psql -d icomfort -f 16_roles_test.sql`

> **Not:** Veritabanı rollerinin parolaları depoda yoktur; kurulumda ortam değişkenlerinden atanır (`19_rol_parolalari.sql`).

---

## API uç noktaları

| Yöntem | Yol | Kimlik | Açıklama |
|---|---|---|---|
| GET | `/api/v1/health` |  | Servis ve bağımlılık durumu |
| POST | `/api/v1/auth/register` |  | Yeni kullanıcı kaydı |
| POST | `/api/v1/auth/login` |  | Oturum aç, JWT al |
| GET | `/api/v1/stops` |  | Konuma yakın duraklar ya da tüm duraklar |
| GET | `/api/v1/stops/{durak_id}/arrivals` |  | Durağa yaklaşan seferler ve tahmini doluluk |
| GET | `/api/v1/stops/{durak_id}/profile` |  | Durağın saatlik ortalama doluluk profili |
| GET | `/api/v1/stops/{durak_id}/weather` |  | Durağın ilçesindeki güncel hava |
| GET | `/api/v1/lines` |  | Hat listesi |
| GET | `/api/v1/lines/{hat_kodu}/route` |  | Hattın sıralı durak listesi (harita çizimi) |
| GET | `/api/v1/lines/{hat_kodu}/alternatives` |  | Alternatif sefer önerisi — projenin ana özelliği |
| GET | `/api/v1/live/vehicles` |  | İETT'den toplanan son araç konumları |
| GET | `/api/v1/favorites` | JWT | Oturumdaki kullanıcının favorileri |
| POST | `/api/v1/favorites` | JWT | Favori ekle |
| DELETE | `/api/v1/favorites/{favori_id}` | JWT | Favori sil |
| GET | `/api/v1/stops/{durak_id}/reports` |  | Durakta son N dakikanın yolcu bildirimleri (yalnızca toplu sayılar) |
| POST | `/api/v1/trips/{sefer_id}/review` | JWT | Bindiği seferi değerlendir (doluluk, trafik, puan, yorum); XP ve rozet kazandırır |
| GET | `/api/v1/lines/{hat_kodu}/reviews` |  | Hat yorumları (yazar maskeli) ve puan özeti |
| PUT | `/api/v1/lines/{hat_kodu}/reviews` | JWT | Kendi hat yorumunu yaz ya da güncelle (hatta bir yorum; XP yalnızca ilk yazışta, +5) |
| GET | `/api/v1/stops/{durak_id}/reviews` |  | Durak yorumları (yazar maskeli) ve puan özeti |
| PUT | `/api/v1/stops/{durak_id}/reviews` | JWT | Kendi durak yorumunu yaz ya da güncelle (durakta bir yorum; XP vermez) |
| GET | `/api/v1/me/profile` | JWT | Oturumdaki kullanıcının XP'si, seviyesi, rozetleri ve son 20 katkısı |
| GET | `/api/v1/leaderboard` |  | Son 7 günün XP sıralaması (ilk 10; adlar maskeli, kimlik dönmez) |
| GET | `/api/v1/analytics/report-vs-forecast` |  | Yolcu bildirimi ile tahmin uyumu (hat bazında toplu sayılar) |
| GET | `/api/v1/analytics/weather` |  | Hava kategorisine göre ortalama doluluk etkisi |
| GET | `/api/v1/analytics/line-performance` |  | Hat bazında günlük performans |
| GET | `/api/v1/admin/users` | Operatör / yönetici | Kullanıcı listesi (e-posta, telefon, ad MASKELİ) |
| POST | `/api/v1/predict` |  | gRPC doluluk tahmin servisine vekil |
| GET | `/api/v1/recommend` |  | Doluluk eşiğinin altındaki ilk seferi öner (gRPC, yoksa veritabanı) |
| GET | `/api/v1/routes` |  | İki durak arası rota (önce doğrudan, yoksa tek aktarmalı) |

Ayrıntılı sözleşme ve deneme ekranı: `gateway/openapi.yaml`, çalışan gateway'de `/docs`.

## Örnek hesaplar

| Rol | E-posta | Şifre |
|---|---|---|
| Yolcu | `ayse.demir@example.com` | `Yolcu1234!` |
| Operatör | `mehmet.op@icomfort.app` | `Operator123!` |
| Yönetici | `admin@icomfort.app` | `Admin1234!` |


## Arayüz testleri

Rota hesabının saf mantığı (`frontend/rota-mantik.js`: aktarma bulma, rotadan sapma, saat çözümleme, sefer uyarısı, ek sefer önerisi) Node ile test edilir:

```
node --test frontend/test/rota-mantik.test.js
```

Yürüyüş yolları ve yer araması OpenStreetMap hizmetlerinden (yaya yönlendirme, Nominatim) gelir; Türkiye genelinde çalışır, internet gerektirir.
