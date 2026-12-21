# Gerçek veri katmanının uygulama şemasına aktarımı

`veri-katmani` dalındaki veri katmanı (İETT, İBB Açık Veri, Open-Meteo) bu dalda ana koda
eklendi. Aktarımı `veri/scripts/uygulamaya_aktar.py` yapar. Bu belge neyin nereden geldiğini,
neyin gerçek, neyin türetilmiş olduğunu ve ölçülen satır sayılarını anlatır.

Ölçüm: 18 Aralık 2026, PostgreSQL 16, ham veri `iComfort_veri` klasöründen (30 Kasım 2026 indirmesi).

## 1. Akış

```
iComfort_veri/ham, canli  ──db_kur.py──►  icomfort şeması (ham + model view'ları)
                                               │
                         uygulamaya_aktar.py ──┘──►  durak şeması (uygulama)
                                                        ▲
             services/hava-collector (Open-Meteo) ──────┘  hava_durumu, saatlik
```

1. `python db_kur.py --sifre ...` ham CSV/JSON dosyalarını `icomfort` şemasına yükler.
2. `python uygulamaya_aktar.py --sifre ...` uygulamanın `durak` şemasını **db/kurulum.sql ile aynı
   sırayla** kurar (01–07, functions, views, 15, 10–12, 17) ve 08 demo verisi yerine gerçek veriyi yazar.
   Rol parolalarını `db/19_rol_parolalari.sql` ile aynı `ICOMFORT_PAROLA_*` ortam değişkenlerinden atar.
3. `services/hava-collector` ileri saatlerin havasını Open-Meteo'dan yazar (aktarım sırasında
   Open-Meteo'ya ulaşılamazsa betik uyarır).
4. Demo öncesi `db/20_veri_tazele.sql` ileri tarihli seferleri tazeler.

> **Bu dalda düzeltilen hata:** `uygulamaya_aktar.py` eskiden yalnızca `db/01-07` dosyalarını
> kuruyordu. Sonradan eklenen `functions.sql`, `views.sql`, `15_roles.sql`, `10–12` ve `17`
> kurulmadığı için gerçek veri modunda gRPC (`fn_sonraki_bos_sefer`), canlı konum (`arac_konum`)
> ve gateway analiz uçları çalışmıyordu. Artık kurulum sırası `kurulum.sql` ile aynıdır.

## 2. Ham katman (`icomfort` şeması, `db_kur.py`)

| Tablo | Satır | Kaynak |
|---|---:|---|
| `hat` | 13 | İETT referans (DurakDetay, GetHat) |
| `durak` | 15.390 | GTFS stops (koordinatlar düzeltilmiş) |
| `hat_durak` | 798 | İETT DurakDetay_GYY (sıralı) |
| `guzergah` | 170 | GTFS routes |
| `gtfs_sefer` | 16.256 | GTFS trips (seçili hatlar) |
| `gtfs_durak_saati` | 585.095 | GTFS stop_times (seçili hatlar) |
| `planli_sefer` | 15.981 | İETT planlanan sefer saatleri |
| `saatlik_yolcu` | 215.897 | İBB saatlik İstanbulkart binişi, 2023-01 – 2024-10 |
| `gunluk_yolculuk` | 52.187 | İBB günlük yolculuk (ilk 50 hat), 2024–2026 |
| `sefer_arsiv` | 535.645 | İETT sefer arşivi, 2026-09-01 – 2026-11-29 |
| `hava_saatlik` | 137.252 | Open-Meteo arşiv, 4 nokta, 2023-01 – 2026-11 |
| `canli_arac_konum` / `canli_hava` / `duyuru` | 2.959 / 20 / 25 | Canlı toplayıcı (2 Aralık) |

`v_egitim` görünümü (grup × tarih × saat; biniş + hava + planlı sefer) **18.887 satır** üretir;
doluluk modeli (`ml/egit.py`) bunu kullanır.

## 3. Uygulama şemasına aktarım (`durak` şeması)

Pencere: son 7 gün + 2 gün ileri (`--gecmis-gun`, `--ileri-gun`).

| Uygulama tablosu | Satır | Kaynak | Gerçek mi? |
|---|---:|---|---|
| `ilce` | 22 | İETT durak ilçeleri (Türkçe karakterler düzeltildi) | Gerçek |
| `durak` | 367 | İETT DurakDetay (İETT durak kodu, ad, koordinat) | Gerçek |
| `hat` | 11 | Planlı seferi olan hatlar | Gerçek |
| `hat_durak` | 754 (22 güzergâh) | Sıra: DurakDetay. Varış dakikası: sefer süresi × duraklar arası mesafe payı | Sıra gerçek, dakika türetilmiş |
| `arac` | 1.073 | İETT kapı no (plaka biçimine çevrilir; gerçek plaka değildir) | Gerçek kimlik, varsayılan kapasite |
| `sefer` | 57.230 | Arşiv varsa İETT sefer arşivi, sonrası İETT planlı tarife | Gerçek tarife |
| `hava_durumu` | pencereye göre | Open-Meteo (aktarımda ya da hava toplayıcıyla) | Gerçek |
| `yolcu_sayim` | 1.575.883 | Son 7 günün tamamlanan seferleri; 2023–24 saatlik binişlerden **türetilir** | Türetilmiş |
| `mv_durak_saatlik_doluluk` | 26.947 | `yolcu_sayim`'dan | Türetilmiş |

### Sefer süresi kaynakları
Durak varış dakikaları için önce hat × yön tipik sefer süresi bulunur:

1. **İETT sefer arşivi** (gerçekleşen sürelerin medyanı, ana güzergâh `_D0`). 22 güzergâhın 22'si buradan.
2. **GTFS planlı tarife** (bu dalda eklendi): arşivde süre yoksa GTFS'teki planlı sefer süresinin medyanı.
3. Varsayılan hız (20 km/sa).

GTFS'in durak bazında saat vermediği ölçüldü: `gtfs_durak_saati`'nde ana güzergâh seferlerinin
her birinde yalnızca **2 zaman noktası** (ilk ve son durak) dolu, ara durakların saati boş. Bu
yüzden GTFS durak varış dakikası için kullanılamaz, yalnızca toplam süre için yedek kaynaktır.
GTFS planlı süreleri gerçekleşenden belirgin biçimde farklıdır, arşivin önce gelmesinin nedeni budur:

| Hat | Yön | Arşiv (gerçekleşen, dk) | GTFS (planlı, dk) |
|---|---|---:|---:|
| 34G | G / D | 79 / 79 | 122 / 122 |
| 34BZ | G / D | 61 / 61 | 94 / 95 |
| 500T | G / D | 113 / 108 | 138 / 136 |
| 14M | G / D | 71 / 76 | 49 / 56 |
| 15F | G / D | 84 / 86 | 66 / 70 |

### Yolcu sayımı neden türetilmiş?
Açık veride sefer × durak düzeyinde yolcu sayımı yoktur. `yolcu_sayim`, gerçek saatlik İstanbulkart
binişinden şöyle türetilir: sefer başı biniş = saatlik biniş ÷ o saatteki planlı sefer; araç yükü =
sefer başı biniş ÷ devir katsayısı (2,5); güzergâh ortası ~%22 daha dolu bir eğri ve ±%10 dağılım.
Kapasite (metrobüs 150, otobüs 100) ve devir katsayısı varsayımdır (`veri/README.md`).

## 4. Sınırlar ve dikkat edilecekler
- Ham veri ~98 MB'tır ve git'te tutulmaz (`veri/.gitignore`). Ekipte `iComfort_veri` klasöründen
  `veri/ham` ve `veri/canli` altına kopyalanır ya da `veri/README.md`'deki betiklerle indirilir.
- Sefer arşivi 29 Kasım 2026'da biter. Pencere bundan sonraysa seferlerin tamamı planlı tarifeden gelir
  (18 Aralık ölçümünde 57.230 seferin tamamı tarifeden).
- `db/09_testler.sql` demo verisinin durak/hat kodlarına bağlıdır, gerçek veri modunda çalıştırılmaz.
  `db/16_roles_test.sql` her iki modda da geçer (8/8 `[OK]`).
- Betik her çalıştığında `durak` şemasını baştan kurar.
