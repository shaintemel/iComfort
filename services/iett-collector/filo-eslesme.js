// Kapı numarası <-> plaka eşlemesini günceller.
// GetFiloAracKonum_json tüm filoyu döndürür (~7000 araç, ~1 MB, ~9 sn).
// Hat bilgisi içermediği için toplama kaynağı DEĞİL; yalnızca kimlik eşlemesi
// için günde bir kez çağrılır.
// Bağlantı bilgileri (PGHOST, PGUSER, PGPASSWORD...) bu klasördeki .env dosyasından.
require("dotenv").config({ path: __dirname + "/.env", quiet: true });
const { Pool } = require("pg");

const UC_NOKTA = "https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx";
const havuz = new Pool();

const zarf = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <GetFiloAracKonum_json xmlns="http://tempuri.org/" />
  </soap:Body>
</soap:Envelope>`;

async function filoyuCek() {
  const yanit = await fetch(UC_NOKTA, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "SOAPAction": "http://tempuri.org/GetFiloAracKonum_json",
    },
    body: zarf,
    signal: AbortSignal.timeout(60000),   // bu çağrı yavaş
  });
  if (!yanit.ok) throw new Error(`HTTP ${yanit.status}`);

  const xml = await yanit.text();
  const m = xml.match(
    /<GetFiloAracKonum_jsonResult>([\s\S]*?)<\/GetFiloAracKonum_jsonResult>/
  );
  if (!m) throw new Error("yanitta sonuc alani yok");

  return JSON.parse(m[1].replaceAll("&amp;", "&"));
}

(async () => {
  const t0 = Date.now();
  let istemci;
  try {
    const filo = await filoyuCek();
    const sure = Date.now() - t0;
    console.log(`${filo.length} arac geldi (${sure} ms)`);

    // Yalnızca kimlik alanlarını taşıyoruz; konum ve hız kullanılmıyor.
    const eslesmeler = filo.map((a) => ({ KapiNo: a.KapiNo, Plaka: a.Plaka }));

    istemci = await havuz.connect();
    await istemci.query("SET TIME ZONE 'Europe/Istanbul'");

    const sonuc = await istemci.query(
      `INSERT INTO durak.arac_dis_eslesme (kapino, plaka, arac_id, guncelleme)
       SELECT DISTINCT ON (k.kapino) k.kapino, k.plaka, a.arac_id, now()
         FROM (
           SELECT left(nullif(trim(x."KapiNo"), ''), 10) AS kapino,
                  left(nullif(trim(x."Plaka"),  ''), 12) AS plaka
             FROM jsonb_to_recordset($1::jsonb) AS x("KapiNo" text, "Plaka" text)
         ) k
         LEFT JOIN durak.arac a ON a.plaka = k.plaka
        WHERE k.kapino IS NOT NULL AND k.plaka IS NOT NULL
        ORDER BY k.kapino
       ON CONFLICT (kapino) DO UPDATE
          SET plaka      = EXCLUDED.plaka,
              arac_id    = COALESCE(EXCLUDED.arac_id, arac_dis_eslesme.arac_id),
              guncelleme = now()`,
      [JSON.stringify(eslesmeler)]
    );

    await istemci.query(
      `INSERT INTO durak.toplama_log (kaynak, gelen, eklenen, sure_ms, not_metni)
       VALUES ('GetFiloAracKonum_json', $1, $2, $3, 'kapi no - plaka eslemesi')`,
      [filo.length, sonuc.rowCount, sure]
    );

    console.log(`${sonuc.rowCount} eslesme yazildi/guncellendi`);
  } catch (hata) {
    console.error("Hata:", hata.message);
  } finally {
    istemci?.release();
    await havuz.end();
  }
})();