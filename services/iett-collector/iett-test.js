// İETT canlı araç konumu — ilk temas
const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";

function zarfHazirla(hatKodu) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetHatOtoKonum_json xmlns="http://tempuri.org/">
      <HatKodu>${hatKodu}</HatKodu>
    </GetHatOtoKonum_json>
  </soap:Body>
</soap:Envelope>`;
}

async function hattinAraclari(hatKodu) {
  const yanit = await fetch(UC_NOKTA, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "SOAPAction": "http://tempuri.org/GetHatOtoKonum_json",
    },
    body: zarfHazirla(hatKodu),
  });

  if (!yanit.ok) throw new Error(`HTTP ${yanit.status}`);
  const xml = await yanit.text();

  // DİKKAT: *_json metotları JSON'u XML'in İÇİNDE string olarak döner.
  // Yani iki kez ayrıştırmak gerekiyor: önce XML, sonra JSON.
  const esles = xml.match(
    /<GetHatOtoKonum_jsonResult>([\s\S]*?)<\/GetHatOtoKonum_jsonResult>/
  );
  if (!esles) throw new Error("Yanıtta sonuç alanı yok:\n" + xml.slice(0, 400));

  const icerik = esles[1]
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

  return JSON.parse(icerik);
}

const hat = process.argv[2] ?? "34";

hattinAraclari(hat)
  .then((araclar) => {
    console.log(`\n${hat} hattinda ${araclar.length} arac bulundu\n`);
    for (const a of araclar.slice(0, 5)) {
      console.log(
        `${a.kapino}  ${a.enlem}, ${a.boylam}  yon: ${a.yon}  saat: ${a.son_konum_zamani}`
      );
    }
  })
  .catch((e) => console.error("Hata:", e.message));