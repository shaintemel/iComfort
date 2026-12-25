// SOAP servisi — SOA mimarisinin dışarıya açılan ikinci protokolü.
// İş mantığı burada DEĞİL: Gateway ile aynı veritabanı fonksiyonlarını
// çağırır. Tek kaynak veritabanı; iki protokol onu iki sözleşmeyle sunar.
// Bağlantı bilgileri (PGHOST, PGUSER, PGPASSWORD...) bu servisin klasöründeki .env dosyasından.
require("dotenv").config({ path: __dirname + "/../.env", quiet: true });
const soap = require("soap");
const http = require("http");
const fs   = require("fs");
const path = require("path");
const { Pool } = require("pg");

// Bağlantı 5 sn'de kurulamazsa istek Fault ile döner, asılı kalmaz.
const havuz = new Pool({ connectionTimeoutMillis: 5000 });

// Havuzda boşta bekleyen bağlantı koparsa (veritabanı yeniden başladı) pg bir
// "error" olayı yayar; dinleyen olmazsa Node süreci kapanır. Kopan bağlantı
// havuzdan zaten atılır, sonraki istek yenisini açar.
havuz.on("error", (hata) => {
  console.error(`[havuz] bosta bekleyen baglanti koptu: ${hata.code ?? "-"} ${hata.message}`);
});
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

// İstemcinin düzeltebileceği hata (geçersiz girdi, olmayan kayıt):
// Fault kodu soap:Client olur. Diğer hatalar soap:Server.
class IstemciHatasi extends Error {}

// "12" ve 12 kabul, "12abc", "1.5", "-3", "0" reddedilir (null döner).
const pozitifTamsayi = (x) => {
  const m = String(x ?? "").trim();
  if (!/^\d+$/.test(m)) return null;
  const n = Number(m);
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Promise döndüren işlevi node-soap'ın beklediği geri çağırma biçimine sarar.
function uc(islev) {
  return function (args, callback) {
    Promise.resolve(islev(args))
      .then(callback)
      .catch((hata) =>
        callback({
          Fault: {
            Code:   { Value: hata instanceof IstemciHatasi ? "soap:Client" : "soap:Server" },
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
            // node-soap Date nesnesini yazamaz (boş eleman çıkar); ISO metne çevrilir.
            VarisZamani:  s.varis_zamani ? new Date(s.varis_zamani).toISOString() : null,
            BeklemeDk:    s.bekleme_dk,
            DolulukOrani: s.tahmini_oran,
            Seviye:       s.seviye,
            Onerilen:     s.onerilen,
          })),
        };
      }),

      // İki durak arası doğrudan rotalar. Gateway'deki GET /routes ile aynı
      // veritabanı fonksiyonu (fn_rota_dogrudan): iki protokol, tek iş kuralı.
      GetRota: uc(async (a) => {
        const bas   = pozitifTamsayi(a.BaslangicDurakId);
        const varis = pozitifTamsayi(a.VarisDurakId);
        if (!bas || !varis) {
          throw new IstemciHatasi("BaslangicDurakId ve VarisDurakId pozitif tamsayı olmalı");
        }
        if (bas === varis) throw new IstemciHatasi("Başlangıç ve varış aynı durak olamaz");
        let zaman = new Date();
        if (a.Zaman !== undefined && a.Zaman !== null && a.Zaman !== "") {
          zaman = new Date(a.Zaman);
          if (Number.isNaN(zaman.getTime())) throw new IstemciHatasi("Zaman geçerli bir tarih olmalı");
        }

        const duraklar = await sorgu(
          "SELECT durak_id, durak_adi FROM durak.durak WHERE durak_id IN ($1, $2)",
          [bas, varis]
        );
        const ad = Object.fromEntries(duraklar.map((d) => [d.durak_id, d.durak_adi]));
        if (!ad[bas])   throw new IstemciHatasi(`Başlangıç durağı bulunamadı: ${bas}`);
        if (!ad[varis]) throw new IstemciHatasi(`Varış durağı bulunamadı: ${varis}`);

        const satirlar = await sorgu(
          "SELECT * FROM durak.fn_rota_dogrudan($1, $2, $3)",
          [bas, varis, zaman]
        );
        return {
          Rota: satirlar.map((r) => ({
            HatKodu:         r.hat_kodu,
            Yon:             r.yon,
            BinisDurakId:    r.binis_durak_id,
            BinisDurakAdi:   ad[r.binis_durak_id],
            InisDurakId:     r.inis_durak_id,
            InisDurakAdi:    ad[r.inis_durak_id],
            DurakSayisi:     r.durak_sayisi,
            SureDk:          r.sure_dk,
            SeferId:         r.sefer_id,
            BeklemeDk:       r.bekleme_dk,
            EnYuksekDoluluk: r.en_yuksek_doluluk,
            Seviye:          r.seviye,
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