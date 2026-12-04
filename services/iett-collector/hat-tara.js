// Aday hatları tara: hangisi kaç araç döndürüyor, kaç KB?
const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";

const ADAYLAR = ["34", "34A", "34AS", "34BZ", "34G", "34Z",
                 "12", "14M", "15F", "500T", "500L", "E-5"];

function zarf(hat) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetHatOtoKonum_json xmlns="http://tempuri.org/">
      <HatKodu>${hat}</HatKodu>
    </GetHatOtoKonum_json>
  </soap:Body>
</soap:Envelope>`;
}

async function sor(hat) {
  const y = await fetch(UC_NOKTA, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "SOAPAction": "http://tempuri.org/GetHatOtoKonum_json",
    },
    body: zarf(hat),
  });
  const xml = await y.text();
  const kb = Buffer.byteLength(xml, "utf8") / 1024;
  const m = xml.match(/<GetHatOtoKonum_jsonResult>([\s\S]*?)<\/GetHatOtoKonum_jsonResult>/);
  if (!m) return { hat, durum: `HTTP ${y.status} / sonuc yok`, adet: 0, kb };
  const liste = JSON.parse(m[1].replaceAll("&amp;", "&"));
  return { hat, durum: "ok", adet: liste.length, kb,
           ornekDurak: liste[0]?.yakinDurakKodu ?? "-" };
}

(async () => {
  let toplamKB = 0;
  for (const hat of ADAYLAR) {
    try {
      const s = await sor(hat);
      toplamKB += s.kb;
      console.log(
        `${hat.padEnd(6)} ${String(s.adet).padStart(3)} arac  ` +
        `${s.kb.toFixed(1).padStart(6)} KB  durak:${s.ornekDurak}  ${s.durum}`
      );
    } catch (e) {
      console.log(`${hat.padEnd(6)} HATA: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 1500)); // kotayı zorlama
  }
  console.log(`\nToplam ${ADAYLAR.length} istek, ${toplamKB.toFixed(1)} KB`);
})();