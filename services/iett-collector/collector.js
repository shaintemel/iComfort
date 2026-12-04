// İETT canlı araç konumlarını toplar, veritabanına yazar.
const { Pool } = require("pg");

const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";
const HATLAR   = ["34G", "34BZ", "34AS", "34Z", "500T", "12", "14M"];
const TUR_ARALIGI_MS  = 5 * 60 * 1000;  // 5 dakikada bir tam tur
const HATLAR_ARASI_MS = 1500;           // İBB geçidini zorlamamak için

const havuz = new Pool();   // PGUSER / PGPASSWORD / PGDATABASE ortamdan okunur
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function hattiCek(hat) {
  const yanit = await fetch(UC_NOKTA, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "SOAPAction": "http://tempuri.org/GetHatOtoKonum_json",
    },
    body: zarf(hat),
    signal: AbortSignal.timeout(20000),
  });
  if (!yanit.ok) throw new Error(`HTTP ${yanit.status}`);

  const xml = await yanit.text();
  const m = xml.match(
    /<GetHatOtoKonum_jsonResult>([\s\S]*?)<\/GetHatOtoKonum_jsonResult>/
  );
  if (!m) throw new Error("yanitta sonuc alani yok");

  return JSON.parse(
    m[1].replaceAll("&lt;", "<").replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"').replaceAll("&amp;", "&")
  );
}

async function hattiYaz(hat) {
  const t0 = Date.now();
  const kayitlar = await hattiCek(hat);
  const sure = Date.now() - t0;

  if (kayitlar.length === 0) return { gelen: 0, eklenen: 0 };

  const istemci = await havuz.connect();
  try {
    await istemci.query("SET TIME ZONE 'Europe/Istanbul'");
    const sonuc = await istemci.query(
      "CALL durak.sp_konum_toplu_yaz($1, $2::jsonb, $3, 0)",
      [hat, JSON.stringify(kayitlar), sure]
    );
    return { gelen: kayitlar.length, eklenen: sonuc.rows[0]?.p_eklenen ?? 0 };
  } finally {
    istemci.release();
  }
}

async function tur() {
  const damga = new Date().toLocaleTimeString("tr-TR");
  let toplam = 0;

  for (const hat of HATLAR) {
    try {
      const s = await hattiYaz(hat);
      toplam += s.eklenen;
      console.log(
        `  ${hat.padEnd(6)} ${String(s.gelen).padStart(3)} geldi  ` +
        `${String(s.eklenen).padStart(3)} yazildi`
      );
    } catch (e) {
      console.log(`  ${hat.padEnd(6)} HATA: ${e.message}`);
    }
    await bekle(HATLAR_ARASI_MS);
  }

  console.log(`[${damga}] tur bitti, ${toplam} yeni satir\n`);
}

console.log(`Collector basladi: ${HATLAR.length} hat, ${TUR_ARALIGI_MS / 60000} dk'da bir.`);
console.log("Durdurmak icin Ctrl+C\n");

tur();
setInterval(tur, TUR_ARALIGI_MS);