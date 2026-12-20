// SOAP servisinin üç işlemini soap kütüphanesinin istemcisiyle çağırır.
// WSDL'i sunucudan indirip ondan istemci üretir; yani WSDL'in geçerli
// olduğunu da sınar.
//
// Kullanım (servis çalışırken, bu klasörde):
//   node test-client.js                         -> http://localhost:8081
//   node test-client.js 1 4                     -> GetRota için başlangıç ve varış
//   node test-client.js 1 4 2026-12-08T08:00:00+03:00   -> belirli bir zamanda
const soap = require("soap");

const ADRES = process.env.SOAP_ADRES ?? "http://localhost:8081/soap/durak";
const [bas = 1, varis = 4, zaman] = process.argv.slice(2);

async function dene(istemci, islem, girdi) {
  console.log(`\n=== ${islem} ${JSON.stringify(girdi)}`);
  try {
    const [sonuc] = await istemci[`${islem}Async`](girdi);
    const liste = sonuc && Object.values(sonuc)[0];
    const satirlar = Array.isArray(liste) ? liste : liste ? [liste] : [];
    console.log(`${satirlar.length} kayıt`);
    for (const s of satirlar.slice(0, 3)) console.log("  ", JSON.stringify(s));
  } catch (e) {
    const f = e.root?.Envelope?.Body?.Fault;
    const kod = f?.Code?.Value ?? f?.faultcode ?? "-";
    const metin = f?.Reason?.Text ?? f?.faultstring ?? e.message;
    console.log(`SOAP Fault  kod=${kod}  ${metin}`);
  }
}

(async () => {
  const istemci = await soap.createClientAsync(ADRES + "?wsdl");
  const islemler = Object.keys(istemci.describe().DurakAsistaniService.DurakPort);
  console.log(`WSDL açıldı: ${ADRES}?wsdl`);
  console.log(`İşlemler: ${islemler.join(", ")}`);

  // Mevcut iki işlem bozulmadı mı
  await dene(istemci, "GetYakinDuraklar", { Enlem: 40.99, Boylam: 29.03, YaricapKm: 2 });
  await dene(istemci, "GetSeferDurum", { HatKodu: "14M", DurakId: Number(bas), PencereDk: 90 });

  // GetRota: geçerli çift ve hata durumları
  await dene(istemci, "GetRota", { BaslangicDurakId: Number(bas), VarisDurakId: Number(varis), ...(zaman ? { Zaman: zaman } : {}) });
  await dene(istemci, "GetRota", { BaslangicDurakId: Number(bas), VarisDurakId: Number(bas) });
  await dene(istemci, "GetRota", { BaslangicDurakId: Number(bas), VarisDurakId: 99999 });
  await dene(istemci, "GetRota", { BaslangicDurakId: "abc", VarisDurakId: Number(varis) });
})().catch((e) => {
  console.error("Servise bağlanılamadı:", e.code ?? e.message);
  process.exitCode = 1;
});
