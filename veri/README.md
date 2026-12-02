# iComfort – Veri Kaynakları ve Toplama

Hatlar: **34 metrobüs ailesi (34, 34A, 34AS, 34B, 34BZ, 34C, 34G, 34Z)**, **500T**, **14M**, **15F**
Hazırlanma: 30 Kasım 2026

## 1. Canlı (anlık) veri – nereden çekiyoruz?

Hepsi **anahtarsız** çalışıyor (30.11.2026'da test edildi). İETT servisleri SOAP (`.asmx`) ve JSON metin döndürüyor. Çağrı yardımcısı: `scripts/iett_api.py`.

| Ne | Servis / metot | Parametre | Güncellik |
|---|---|---|---|
| Hattaki araçların anlık konumu | `https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx` → `GetHatOtoKonum_json` | `HatKodu` | ~30–60 sn (kapı no, enlem/boylam, güzergâh, yön, en yakın durak) |
| Tüm filonun konumu | aynı servis → `GetFiloAracKonum_json` | – | ~30–60 sn |
| Sefer iptal/aksama duyuruları | `.../UlasimDinamikVeri/Duyurular.asmx` → `GetDuyurular_json` | – | dakikalar |
| Anlık hava | `https://api.open-meteo.com/v1/forecast?...&current=...` | lat/lon | 15 dk |

**Toplayıcı:** `python scripts/canli_veri_toplayici.py --aralik 30`
→ `canli/arac_konum_YYYY-MM-DD.csv`, `canli/hava_...csv`, `canli/duyuru_...csv`

> Not: Hiçbir açık serviste **araç içi doluluk / anlık yolcu sayısı** yok. Doluluk, saatlik İstanbulkart verisinden (geçmiş) + sefer sıklığından (canlı konumdan türetilen headway) modellenmeli.

## 2. Geçmiş veri

| Dosya | Kaynak | Kapsam | Nasıl alındı |
|---|---|---|---|
| `ham/saatlik_yolcu/hourly_iett_secili_hatlar_YYYYMM.csv` | İBB *Saatlik Toplu Ulaşım Veri Seti* (BELBİM) | 2023-01 → 2024-10 (2024-08/09/10 kısmi ay; 2024-11 sonrası portalda boş) | tarih, saat, hat, aktarma tipi, kart tipine göre toplanmış biniş (`number_of_passage`) ve yolcu |
| `ham/iett_gunluk_yolculuk_top50.csv` | `ibb360.asmx` → `GetIettYolculukHat_json` | 2024-01 → dün, **günlük**; sadece günün en yoğun 50 hattı (34, 34A, 500T var; 14M/15F yok) | 2024 sonrası boşluğu kapatmak / kalibrasyon için |
| `ham/sefer_arsiv/sefer_YYYYMMDD.csv` | `ibb360.asmx` → `GetIettArsivGorev_json` (Tarih=`YYYYMMDD`) | günlük, tüm seferler; planlanan / düzenlenen / gerçek başlangıç-bitiş, durum (T,I,YK,B) | gecikme ve sefer aralığı özellikleri |
| `ham/hava_saatlik_istanbul_2023-01-01_2026-11-30.csv` | Open-Meteo archive + forecast | 4 nokta, saatlik | sıcaklık, hissedilen, yağış, rüzgâr, bulut, hava kodu |
| `ham/gtfs/gtfs_*.csv` | İBB *IETT GTFS Data* | routes/trips/stop_times seçili hatlara süzülmüş; stops/calendar/agency tam | `stop_times.csv` portalda 1.048.576 satırda **kesik**; tam hâli `stop_times.zip`'ten alındı |
| `ham/iett_referans_hatlar_2026-11-30.json` | `DurakDetay_GYY`, `GetPlanlananSeferSaati_json`, `GetHat_json`, `GetHatOtoKonum_json` | 13 hat | sıralı durak listesi + koordinat, planlı kalkış saatleri, o anki araç konumu örneği |

Yeniden üretmek / güncellemek için:
```
python scripts/saatlik_yolcu_suz.py                         # saatlik yolcu (ayda ~1,5 GB akış, ~5–10 dk/ay)
python scripts/arsiv_indir.py yolculuk --bas 2024-01-01 --bit 2026-11-29
python scripts/arsiv_indir.py sefer    --bas 2026-09-01 --bit 2026-11-29
python scripts/gtfs_karakter_duzelt.py ham/gtfs/*.csv       # bozuk Türkçe karakter düzeltme
```

## 3. Veritabanı (PostgreSQL, şema: `icomfort`)

Kurulum (PostgreSQL kurulduktan sonra, `scripts` klasöründe):
```
pip install psycopg2-binary
python db_kur.py --sifre POSTGRES_SIFREN
```
Script `icomfort` veritabanını yoksa oluşturur, `db/01_schema.sql` + tüm `ham/` verisini yükler, `canli/` CSV'lerini ekler ve `db/02_views.sql` görünümlerini kurar. Yeni veri geldikçe (ör. yeni saatlik yolcu ayları) tekrar çalıştırmak güvenli: geçmiş tablolar baştan yüklenir, canlı tablolardaki kayıtlar korunur.
psycopg2 kurulamazsa: `python db_kur.py --psql-paketi ../db/paket` → `psql -U postgres -d icomfort -f ../db/paket/yukle.sql`

Canlı veriyi doğrudan veritabanına yazmak: `python canli_veri_toplayici.py --db --sifre POSTGRES_SIFREN`

| Tablo | İçerik |
|---|---|
| `hat` | 13 hat; `grup` (METROBUS / 500T / 14M / 15F), `kapasite`, `devir_katsayisi`, `hava_noktasi` |
| `durak`, `hat_durak`, `guzergah` | duraklar (GTFS, düzeltilmiş koordinat), hattın sıralı durakları, güzergâh varyantları |
| `gtfs_takvim`, `gtfs_sefer`, `gtfs_durak_saati` | GTFS tarifesi (585 bin durak-saat) |
| `planli_sefer` | İETT planlı kalkış saatleri (I/C/P gün tipi) |
| `saatlik_yolcu` | İstanbulkart saatlik biniş (hedef değişken) |
| `hava_saatlik` | saatlik hava, 4 nokta |
| `gunluk_yolculuk`, `sefer_arsiv` | günlük yolculuk (top 50), sefer plan/gerçekleşme |
| `canli_arac_konum`, `canli_hava`, `duyuru` | canlı toplayıcının yazdığı tablolar (tekrar eden kayıt atlanır) |

**Diğer katmanların kullanacağı görünümler**

| View | Kim kullanır |
|---|---|
| `v_egitim` | ML: grup × tarih × saat; hedef `binis`, özellikler hava + gün tipi + planlı sefer; `doluluk_tahmini` |
| `v_saat_profil` | ML/servis: grup × gün tipi × saat ortalama biniş ve doluluk (model hazır olana kadar yedek tahmin) |
| `v_hat_saat_binis` | analiz: hat kodu düzeyinde ham biniş |
| `v_planli_sefer_saatlik` | grup × gün tipi × saat sefer sayısı |
| `v_canli_son_konum`, `v_canli_hat_ozet` | SOAP sefer servisi / arayüz: araçların son konumu, hat başına aktif araç |
| `v_sefer_gecikme` | gecikme ve sefer süresi (sefer arşivi yüklendiyse) |

**Varsayımlar** (`scripts/db_kur.py` başında, veya doğrudan `hat` tablosunda değiştirilebilir)
- Kapasite: metrobüs 150, otobüs 100 kişi/araç.
- Devir katsayısı 2,5: bir sefer boyunca bir koltuk ortalama 2,5 kez el değiştirir. `doluluk_tahmini = (saatlik biniş / planlı sefer) / (kapasite × devir)`. Biniş verisi araç içi anlık yükü değil girişleri ölçtüğü için bu bir yaklaşımdır.
- Metrobüs binişleri turnikede okunur ve çoğu `34`'e yazılır; araçlar 34AS/34BZ/34G… olarak çalışır. Bu yüzden tüm 34* hatları **METROBUS** grubunda birleştirilir.
- Planlı sefer sayısı güncel tarifeden alınır (2024 geçmişi için yaklaşık). Resmî tatiller şimdilik gün tipine yansıtılmadı.
- Gün tipi: I = iş günü, C = Cumartesi, P = Pazar.

## 4. Bilinen sorunlar
- `hourly_transportation_202410.csv` kısmi: 18 günden sadece 5'i (2, 4, 16, 17, 18 Ekim) 24 saat dolu. Eğitim için `saatlik_yolcu_suz.py` ile 2024-01…07 ayları mutlaka çekilmeli.
- GTFS `stops.csv` koordinatları kaynakta Excel tarafından bozulmuş (`410.191.700.005.564`). `ham/gtfs/gtfs_stops.csv` içinde düzeltildi (ilk 2 rakamdan sonra ondalık; İETT DurakDetay koordinatlarıyla 796 durakta medyan fark ~0,1 m). Ham değerler `stop_*_ham` sütunlarında. 3 durak düzeltilemedi (boş).
- `ham/hat_durak_sirasi.csv` (DurakDetay_GYY) koordinatları temiz; durak sırası için bunu tercih et.
- GTFS route adları çift kodlanmış (`KADIKÃ–Y`) → `ham/gtfs/gtfs_routes_secili.csv` düzeltildi; yeni indirmeler için `gtfs_karakter_duzelt.py`.
- GTFS `calendar` 2026-03-16 → 2026-12-31 geçerli (0=hafta içi, 6=Cmt, 7=Paz).
- Saatlik yolcu sunucusu Range desteklemiyor; kopan indirme baştan başlar (script 3 kez dener).
- `hourly_transportation_202411/202412.csv` sadece başlık satırı içeriyor.
- Diğer kullanışlı setler (henüz çekilmedi): *Hourly Traffic Density Data Set* (trafik yoğunluğu), *Trafik İndeks Web Servisi*, *İETT Hat Güzergahları* GeoJSON (257 MB).
