\# İETT Web Servisleri — WSDL Analizi ve API Seçim Gerekçesi



Ölçüm tarihi: 3 Aralık 2026

Kaynak: İBB Açık Veri Portalı, İETT web servisleri (SOAP/XML, API anahtarı gerektirmez)



\## 1. İncelenen servisler



| Servis | Adres | İçerik |

|---|---|---|

| Sefer Gerçekleşme | `api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx?wsdl` | Canlı araç konumu |

| Hat-Durak-Güzergâh | `api.ibb.gov.tr/iett/UlasimAnaVeri/HatDurakGuzergah.asmx?wsdl` | Hat, durak, güzergâh |

| Planlanan Sefer Saati | `api.ibb.gov.tr/iett/UlasimAnaVeri/PlanlananSeferSaati.asmx?wsdl` | Ana durak kalkış saatleri |

| Duyurular | `api.ibb.gov.tr/iett/UlasimDinamikVeri/Duyurular.asmx?wsdl` | Sefer duyuruları |



Protokol SOAP 1.1/1.2, ad alanı `http://tempuri.org/`, istek başlığı

`Content-Type: text/xml; charset=utf-8` ve `SOAPAction`.



\### Sefer Gerçekleşme servisinin operasyonları



WSDL'den çıkarılan altı operasyon:



```

GetBozukSatih\_XML     GetBozukSatih\_json

GetFiloAracKonum\_json GetHatOtoKonum\_json

GetKazaLokasyon\_XML   GetKazaLokasyon\_json

```



Projeyi ilgilendiren ikisi `GetFiloAracKonum\_json` ve `GetHatOtoKonum\_json`.



\## 2. Önemli teknik bulgu: çifte ayrıştırma



`\*\_json` ile biten operasyonlar JSON'u \*\*SOAP zarfının içinde metin olarak\*\*

döndürür. İstemci önce XML'i ayrıştırıp `...Result` elemanının metnini almak,

sonra o metni ikinci kez JSON olarak ayrıştırmak zorundadır. Tek adımda

çözülebilen bir yanıt değildir.



\## 3. İki operasyonun karşılaştırması (ölçülmüş)



| | `GetHatOtoKonum\_json` | `GetFiloAracKonum\_json` |

|---|---|---|

| Kapsam | Tek hat | Tüm filo |

| Araç sayısı | 1 – 197 | \*\*6.953\*\* |

| Yanıt boyutu | 0,4 – 47,6 KB | \*\*1.095,7 KB\*\* |

| Yanıt süresi | < 2 sn | \*\*8,7 sn\*\* |

| Hat kodu | var | \*\*yok\*\* |

| Güzergâh kodu | var | \*\*yok\*\* |

| Yön | var | \*\*yok\*\* |

| Yakın durak kodu | var | \*\*yok\*\* |

| Zaman damgası | tam tarih+saat | \*\*yalnızca saat\*\* |

| Plaka | yok | \*\*var\*\* |

| Hız | yok | var |



İki operasyon aynı veriyi farklı ayrıntıda değil, \*\*farklı alan kümeleriyle\*\*

döndürür. Alan adları da farklıdır (`kapino` / `KapiNo`, `son\_konum\_zamani` / `Saat`).



\### Hat tarama ölçümü



| Hat | Araç | Boyut |

|---|---|---|

| 34G | 197 | 47,6 KB |

| 34BZ | 73 | 17,7 KB |

| 34AS | 40 | 10,1 KB |

| 500T | 32 | 8,1 KB |

| 34Z | 23 | 6,0 KB |

| 500L | 15 | 3,9 KB |

| 15F | 12 | 3,1 KB |

| 14M | 11 | 2,9 KB |

| 12 | 4 | 1,3 KB |

| 34, 34A, E-5 | 0–1 | — |



\## 4. Kota kısıtı



Konum servisi \*\*saatte 100 istekle\*\* sınırlıdır ve sınır saat başında sıfırlanır.

İBB geçidi arka arkaya gelen hızlı isteklerde tüm servisler için 503 dönmeye

başlar. Bu nedenle istemci, çağrılar arasına bekleme koyar.



\## 5. Mimariye uygun API seçimi — karar ve gerekçe



Projenin cevapladığı soru "şu durakta, şu hat ne kadar dolu gelecek?" olduğu

için \*\*hat, yön ve durak bilgisi olmayan veri kullanılamaz\*\*. Bu yüzden:



\- \*\*Asıl toplama kaynağı `GetHatOtoKonum\_json`.\*\* Hat, güzergâh, yön, yakın

&#x20; durak ve tam zaman damgası yalnızca bu operasyonda vardır.

\- \*\*`GetFiloAracKonum\_json` günde bir kez\*\*, yalnızca kapı numarası ↔ plaka

&#x20; eşlemesi için kullanılır. Döndürdüğü plaka biçimi (`34 HO 1000`) şemadaki

&#x20; `ck\_arac\_plaka` kısıtıyla uyumludur; canlı araçları `arac` tablosuna

&#x20; bağlamanın tek yolu budur.



\### Toplama ritmi



```

Takip edilen hatlar : 34G, 34BZ, 34AS, 34Z, 500T, 12, 14M   (\~380 araç)

Tur sıklığı         : 5 dakika

İstek               : 7 × 12 = 84 istek/saat   (kota 100)

Veri                : \~96 KB/tur ≈ 1,15 MB/saat

Üretilen satır      : \~4.560 satır/saat

```



Filo operasyonu dakikada bir çağrılsaydı günde 700 MB'ı aşan trafik ve

8,7 saniyelik gecikme oluşacak, buna karşılık hat bilgisi yine elde

edilemeyecekti. Seçim ölçüme dayanmaktadır.



\## 6. Riskler



| Risk | Belirti | Önlem |

|---|---|---|

| Servis erişilemez | `Policy Falsified`, 503, zaman aşımı | Kayıtlı XML örnekleriyle sahte servis |

| Kota aşımı | Tüm servisler 503 | Tek toplayıcı süreç, turlar arası bekleme |

| Alan adı değişimi | Ayrıştırma `undefined` döndürür | Eksik alanda satırı atlayıp loglama |



JSON alan adları resmî bir sözleşmeyle belgelenmemiştir; değişebilir.



\## 7. Kaynaklar



\- İBB Açık Veri Portalı: `data.ibb.gov.tr`

\- İETT Web Servis Kullanım Dokümanı V1.5

\- Ölçüm betikleri: `services/iett-collector/hat-tara.js`, `filo-test.js`

