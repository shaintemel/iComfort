// SOAP servisi — SOA mimarisinin dışarıya açılan ikinci protokolü.
// İş mantığı burada DEĞİL: Gateway ile aynı veritabanı fonksiyonlarını
// çağırır. Tek kaynak veritabanı; iki protokol onu iki sözleşmeyle sunar.
const soap = require("soap");
const http = require("http");
const fs   = require("fs");
const path = require("path");
const { Pool } = require("pg");

const havuz = new Pool();
const PORT  = 8081;
const YOL   = "/soap/durak";

async function sorgu(metin, parametreler = []) {
  const istemci = await havuz.connect();
  try {
    await istemci.query("SET TIME ZONE 'Europe/Istanbul'");
    return (await istemci.query(metin, parametreler)).rows;
  } finally {
    istemci.release();
  }
}

// Promise döndüren işlevi node-soap'ın beklediği geri çağırma biçimine sarar.
function uc(islev) {
  return function (args, callback) {
    Promise.resolve(islev(args))
      .then(callback)
      .catch((hata) =>
        callback({
          Fault: {
            Code:   { Value: "soap:Server" },
            Reason: { Text: hata.message },
          },
        })
      );
  };
}

const servis = {
  DurakAsistaniService: {
    DurakPort: {

      GetYakinDuraklar: uc(async (a) => {
        const satirlar = await sorgu(
          "SELECT * FROM durak.fn_yakin_duraklar($1, $2, $3)",
          [Number(a.Enlem), Number(a.Boylam), Number(a.YaricapKm ?? 1.0)]
        );
        return {
          Durak: satirlar.map((d) => ({
            DurakId:   d.durak_id,
            DurakKodu: d.durak_kodu,
            DurakAdi:  d.durak_adi,
            Enlem:     d.enlem,
            Boylam:    d.boylam,
            MesafeKm:  d.mesafe_km,
            Hatlar:    d.hatlar ?? "",
          })),
        };
      }),

      GetSeferDurum: uc(async (a) => {
        const hat = await sorgu(
          "SELECT hat_id FROM durak.hat WHERE hat_kodu = $1 AND aktif",
          [a.HatKodu]
        );
        if (hat.length === 0) throw new Error(`Hat bulunamadı: ${a.HatKodu}`);

        const satirlar = await sorgu(
          "SELECT * FROM durak.fn_alternatif_seferler($1, $2, now(), $3)",
          [Number(a.DurakId), hat[0].hat_id, Number(a.PencereDk ?? 45)]
        );
        return {
          Sefer: satirlar.map((s) => ({
            SeferId:      s.sefer_id,
            HatKodu:      s.hat_kodu,
            HatAdi:       s.hat_adi,
            Yon:          s.yon,
            VarisZamani:  s.varis_zamani,
            BeklemeDk:    s.bekleme_dk,
            DolulukOrani: s.tahmini_oran,
            Seviye:       s.seviye,
            Onerilen:     s.onerilen,
          })),
        };
      }),

    },
  },
};

const wsdl = fs.readFileSync(path.join(__dirname, "..", "durak.wsdl"), "utf8");

const sunucu = http.createServer((_istek, yanit) => {
  yanit.statusCode = 404;
  yanit.end("SOAP ucu: " + YOL);
});

sunucu.listen(PORT, () => {
  soap.listen(sunucu, YOL, servis, wsdl);
  console.log(`SOAP servisi ayakta: http://localhost:${PORT}${YOL}?wsdl`);
});