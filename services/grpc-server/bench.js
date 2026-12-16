// Sunucu calisirken gecikme olcumlerini almak icin: npm run bench
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

function pozitifTamsayi(ad, varsayilan, ustSinir) {
  const deger = process.env[ad] || String(varsayilan);
  if (!/^[0-9]+$/.test(deger)) {
    throw new Error(`${ad} pozitif bir tamsayi olmali`);
  }
  const sayi = Number(deger);
  if (!Number.isSafeInteger(sayi) || sayi <= 0 || sayi > ustSinir) {
    throw new Error(`${ad} 1 ile ${ustSinir} arasinda olmali`);
  }
  return sayi;
}

function tripIdBaslangici() {
  const deger = process.env.TRIP_ID || '1';
  if (!/^[0-9]+$/.test(deger)) {
    throw new Error('TRIP_ID pozitif bir tamsayi olmali');
  }
  const tripId = BigInt(deger);
  if (tripId <= 0n || tripId > 9223372036854775807n) {
    throw new Error('TRIP_ID int64 araliginda pozitif bir tamsayi olmali');
  }
  return tripId;
}

function rpcCagir(istemci, ad, istek) {
  return new Promise((coz) => {
    const baslangic = process.hrtime.bigint();
    istemci[ad](istek, (hata, cevap) => {
      const ms = Number(process.hrtime.bigint() - baslangic) / 1e6;
      coz({ hata, cevap, ms });
    });
  });
}

function istatistikler(ornekler) {
  if (!ornekler.length) {
    return { Ortalama: '-', P50: '-', P95: '-', Maksimum: '-' };
  }
  const sirali = [...ornekler].sort((a, b) => a - b);
  const yuzdelik = (oran) => sirali[Math.ceil(oran * sirali.length) - 1];
  const bicimle = (ms) => `${ms.toFixed(2)} ms`;
  const toplam = ornekler.reduce((onceki, simdiki) => onceki + simdiki, 0);
  return {
    Ortalama: bicimle(toplam / ornekler.length),
    P50: bicimle(yuzdelik(0.5)),
    P95: bicimle(yuzdelik(0.95)),
    Maksimum: bicimle(sirali[sirali.length - 1]),
  };
}

function hataFirlat(ad, hata) {
  throw new Error(`${ad} basarisiz (gRPC ${hata.code}): ${hata.message}`);
}

async function main() {
  const n = pozitifTamsayi('N', 50, Number.MAX_SAFE_INTEGER);
  const tripId = tripIdBaslangici();
  const stopId = pozitifTamsayi('STOP_ID', 4, 2147483647);
  const lineId = pozitifTamsayi('LINE_ID', 1, 2147483647);
  if (tripId + BigInt(n) - 1n > 9223372036854775807n) {
    throw new Error('TRIP_ID ile N araligi int64 sinirini asiyor');
  }

  const proto = protoLoader.loadSync(
    path.join(__dirname, '..', '..', 'proto', 'icomfort.proto'),
    { keepCase: true, longs: String, defaults: true }
  );
  const icomfort = grpc.loadPackageDefinition(proto).icomfort.v1;
  const istemci = new icomfort.OccupancyService(
    `localhost:${process.env.GRPC_PORT || '50051'}`,
    grpc.credentials.createInsecure()
  );

  try {
    const sogukOrnekler = [];
    let notFound = 0;
    let oncekiCacheIsabeti = 0;
    let ilkBasariliTripId = null;

    for (let i = 0; i < n; i += 1) {
      const currentTripId = (tripId + BigInt(i)).toString();
      const sonuc = await rpcCagir(istemci, 'PredictOccupancy', {
        trip_id: currentTripId,
        stop_id: stopId,
      });

      if (sonuc.hata) {
        if (sonuc.hata.code === grpc.status.NOT_FOUND) {
          notFound += 1;
          continue;
        }
        hataFirlat('PredictOccupancy', sonuc.hata);
      }

      if (ilkBasariliTripId === null) ilkBasariliTripId = currentTripId;
      if (sonuc.cevap.from_cache === false) {
        sogukOrnekler.push(sonuc.ms);
      } else {
        oncekiCacheIsabeti += 1;
      }
    }

    const cacheOrnekler = [];
    let cacheMiss = 0;
    if (ilkBasariliTripId !== null) {
      const cacheIstegi = { trip_id: ilkBasariliTripId, stop_id: stopId };
      const isitma = await rpcCagir(istemci, 'PredictOccupancy', cacheIstegi);
      if (isitma.hata) hataFirlat('PredictOccupancy cache isitma', isitma.hata);

      for (let i = 0; i < n; i += 1) {
        const sonuc = await rpcCagir(istemci, 'PredictOccupancy', cacheIstegi);
        if (sonuc.hata) hataFirlat('PredictOccupancy cache-hit', sonuc.hata);
        if (sonuc.cevap.from_cache === true) {
          cacheOrnekler.push(sonuc.ms);
        } else {
          cacheMiss += 1;
        }
      }
    }

    const oneriOrnekler = [];
    for (let i = 0; i < n; i += 1) {
      const sonuc = await rpcCagir(istemci, 'RecommendTrip', {
        stop_id: stopId,
        line_id: lineId,
        threshold_percent: 100,
        at_time: process.env.AT_TIME || '',
      });
      if (sonuc.hata) hataFirlat('RecommendTrip', sonuc.hata);
      oneriOrnekler.push(sonuc.ms);
    }

    console.log(`Soguk PredictOccupancy: deneme=${n}, ornek=${sogukOrnekler.length}, NOT_FOUND=${notFound}, onceki cache isabeti=${oncekiCacheIsabeti}`);
    if (ilkBasariliTripId === null) {
      console.log('Cache-hit PredictOccupancy: basarili soguk sefer bulunamadigi icin olculemedi.');
    } else {
      console.log(`Cache-hit PredictOccupancy: trip_id=${ilkBasariliTripId}, deneme=${n}, cache disi=${cacheMiss}`);
    }

    const tablo = [
      { Olcum: 'Soguk PredictOccupancy', N: sogukOrnekler.length, ...istatistikler(sogukOrnekler) },
      { Olcum: 'Cache-hit PredictOccupancy', N: cacheOrnekler.length, ...istatistikler(cacheOrnekler) },
      { Olcum: 'RecommendTrip', N: oneriOrnekler.length, ...istatistikler(oneriOrnekler) },
    ];
    console.table(tablo);
  } finally {
    istemci.close();
  }
}

main().catch((hata) => {
  console.error('Benchmark hatasi:', hata.message);
  process.exitCode = 1;
});
