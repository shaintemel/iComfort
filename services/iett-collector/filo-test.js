// Tüm filo tek çağrıda — hacim ve süre ölçümü
const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";

const zarf = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetFiloAracKonum_json xmlns="http://tempuri.org/" />
  </soap:Body>
</soap:Envelope>`;

(async () => {
  const t0 = Date.now();
  const yanit = await fetch(UC_NOKTA, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "SOAPAction": "http://tempuri.org/GetFiloAracKonum_json",
    },
    body: zarf,
  });
  const xml = await yanit.text();
  const sure = Date.now() - t0;
  const boyutKB = (Buffer.byteLength(xml, "utf8") / 1024).toFixed(1);

  const esles = xml.match(
    /<GetFiloAracKonum_jsonResult>([\s\S]*?)<\/GetFiloAracKonum_jsonResult>/
  );
  if (!esles) {
    console.error("Sonuc alani yok:\n" + xml.slice(0, 500));
    return;
  }

  const araclar = JSON.parse(esles[1].replaceAll("&amp;", "&"));
  const hatlar = new Set(araclar.map((a) => a.hatkodu));

  console.log(`\nHTTP ${yanit.status} | ${sure} ms | ${boyutKB} KB`);
  console.log(`Arac sayisi  : ${araclar.length}`);
  console.log(`Farkli hat   : ${hatlar.size}`);
  console.log(`\nOrnek kayit  :`);
  console.log(araclar[0]);
})();