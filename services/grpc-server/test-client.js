// Sunucuyu elle denemek icin: npm run test-client
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const def = protoLoader.loadSync(path.join(__dirname, '..', '..', 'proto', 'icomfort.proto'),
  { keepCase: true, longs: String, defaults: true });
const icomfort = grpc.loadPackageDefinition(def).icomfort.v1;
const istemci = new icomfort.OccupancyService(
  `localhost:${process.env.GRPC_PORT || 50051}`, grpc.credentials.createInsecure());

function cagir(ad, istek) {
  return new Promise((coz) => {
    const t0 = process.hrtime.bigint();
    istemci[ad](istek, (err, cevap) => {
      const ms = (Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2);
      console.log(`${ad} (${ms} ms):`, err ? `HATA ${err.code} ${err.message}` : JSON.stringify(cevap));
      coz();
    });
  });
}

(async () => {
  console.log('--- Tahmin (ayni istegi iki kez: ikincisi cache olmali)');
  await cagir('PredictOccupancy', { trip_id: Number(process.env.TRIP_ID) || 1, stop_id: Number(process.env.STOP_ID) || 4 });
  await cagir('PredictOccupancy', { trip_id: Number(process.env.TRIP_ID) || 1, stop_id: Number(process.env.STOP_ID) || 4 });
  console.log('--- Hatali istek');
  await cagir('PredictOccupancy', { trip_id: 0, stop_id: 0 });
  console.log('--- Oneri');
  await cagir('RecommendTrip', { stop_id: 4, line_id: 1, threshold_percent: 100,
                                 at_time: process.env.AT_TIME || '' });
  process.exit(0);
})();
