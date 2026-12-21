// gRPC istemcisi — Doluluk tahmin servisine bağlanır.
// Sözleşme: proto/icomfort.proto (icomfort.v1.OccupancyService)
const path = require("path");
const grpc = require("@grpc/grpc-js");
const protoLoader = require("@grpc/proto-loader");

// Sözleşme tek kaynakta: repo kökündeki proto/ klasörü. Gateway ve gRPC
// sunucusu aynı dosyayı okur, kopya tutulmaz.
const PROTO_YOLU     = path.join(__dirname, "..", "..", "proto", "icomfort.proto");
const ADRES          = process.env.GRPC_ADRES ?? "localhost:50051";
const ZAMAN_ASIMI_MS = 800;   // arayüz donmasın; süre dolarsa veritabanına düşeriz

const tanim = protoLoader.loadSync(PROTO_YOLU, {
  keepCase: true, longs: String, enums: String, defaults: true, oneofs: true,
});
const paket = grpc.loadPackageDefinition(tanim).icomfort.v1;

const istemci = new paket.OccupancyService(ADRES, grpc.credentials.createInsecure());

function cagir(metot, istek) {
  return new Promise((coz, red) => {
    istemci[metot](istek, { deadline: Date.now() + ZAMAN_ASIMI_MS }, (hata, yanit) =>
      hata ? red(hata) : coz(yanit)
    );
  });
}

const tahminEt  = (istek) => cagir("PredictOccupancy", istek);
const seferOner = (istek) => cagir("RecommendTrip", istek);

function ayaktaMi() {
  return new Promise((coz) =>
    istemci.waitForReady(Date.now() + 500, (hata) => coz(!hata))
  );
}

// Gateway'in ayırt ettiği gRPC durum kodları (NOT_FOUND -> 404, INVALID_ARGUMENT -> 400;
// diğerleri "servis yok" sayılır ve veritabanına düşülür).
const DURUM = grpc.status;

module.exports = { tahminEt, seferOner, ayaktaMi, ADRES, DURUM };