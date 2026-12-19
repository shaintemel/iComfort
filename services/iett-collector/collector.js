// İETT canlı araç konumlarını toplar, veritabanına yazar.
// Bağlantı bilgileri (PGHOST, PGUSER, PGPASSWORD...) bu klasördeki .env dosyasından.
require("dotenv").config({ path: __dirname + "/.env", quiet: true });
const { Pool } = require("pg");

const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";
const HATLAR   = ["34G", "34BZ", "34AS", "34Z", "500T", "12", "14M"];
const TUR_ARALIGI_MS   = 5 * 60 * 1000;   // normal ritim
const GERI_CEKILME_MS  = 30 * 60 * 1000;  // servis reddediyorsa seyrek dene
const HATLAR_ARASI_MS  = 1500;

// Bağlantı 5 sn'de kurulamazsa tur o hat için hata alır, asılı kalmaz.
const havuz = new Pool({ connectionTimeoutMillis: 5000 });

// Havuzda boşta bekleyen bağlantı koparsa (veritabanı yeniden başladı) pg bir
// "error" olayı yayar; dinleyen olmazsa Node süreci kapanır. Kopan bağlantı
// havuzdan zaten atılır, sonraki tur yenisini açar.
havuz.on("error", (hata) => {
  console.log(`[havuz] bosta bekleyen baglanti koptu: ${hata.code ?? "-"} ${hata.message}`);
});
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
let ardArdaHataliTur = 0;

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

  const xml = await yanit.text();

  // SOAP Fault HTTP 500 ile döner; gerçek sebep gövdededir, onu kaybetmeyelim.
  const fault = xml.match(/<faultstring>([^<]*)<\/faultstring>/);
  if (fault) throw new Error(`SOAP Fault: ${fault[1]}`);
  if (!yanit.ok) throw new Error(`HTTP ${yanit.status}`);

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

// Servis erişilemediğinde de iz kalsın.
async function hatayiLogla(hat, mesaj) {
  try {
    await havuz.query(
      `INSERT INTO durak.toplama_log (kaynak, hat_kodu, hata)
       VALUES ('GetHatOtoKonum_json', $1, $2)`,
      [hat, mesaj.slice(0, 200)]
    );
  } catch { /* veritabanı da yoksa sessiz geç */ }
}

async function tur() {
  const damga = new Date().toLocaleTimeString("tr-TR");
  let toplam = 0;
  let basarili = 0;

  for (const hat of HATLAR) {
    try {
      const s = await hattiYaz(hat);
      toplam += s.eklenen;
      basarili++;
      console.log(
        `  ${hat.padEnd(6)} ${String(s.gelen).padStart(3)} geldi  ` +
        `${String(s.eklenen).padStart(3)} yazildi`
      );
    } catch (e) {
      console.log(`  ${hat.padEnd(6)} HATA: ${e.message}`);
      await hatayiLogla(hat, e.message);
    }
    await bekle(HATLAR_ARASI_MS);
  }

  if (basarili === 0) {
    ardArdaHataliTur++;
    // Bekleme süresi aşağıdaki setTimeout ile aynı kuraldan hesaplanır.
    const sonrakiDk = (ardArdaHataliTur >= 2 ? GERI_CEKILME_MS : TUR_ARALIGI_MS) / 60000;
    console.log(
      `[${damga}] tur basarisiz (${ardArdaHataliTur}. kez), ${sonrakiDk} dk sonra tekrar denenecek.` +
      (ardArdaHataliTur >= 2 ? " Servis ust uste reddediyor, seyrek deneniyor." : "") + "\n"
    );
  } else {
    if (ardArdaHataliTur > 0) console.log(`[${damga}] servis geri geldi.`);
    ardArdaHataliTur = 0;
    console.log(`[${damga}] tur bitti, ${toplam} yeni satir\n`);
  }

  // Reddediliyorsak seyrek dene: ne servisi zorlar ne de boşuna log üretiriz.
  setTimeout(tur, ardArdaHataliTur >= 2 ? GERI_CEKILME_MS : TUR_ARALIGI_MS);
}

console.log(`Collector basladi: ${HATLAR.length} hat, ${TUR_ARALIGI_MS / 60000} dk'da bir.`);
console.log("Durdurmak icin Ctrl+C\n");
tur();