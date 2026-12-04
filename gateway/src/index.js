// API Gateway — SOA mimarisinin 5. katmanı.
const express = require("express");
const { sorgu, havuz } = require("./db");

const app = express();
app.use(express.json());

// Her isteğe izlenebilir bir kimlik ver; demoda logu göstermek işe yarar.
app.use((istek, _yanit, sonraki) => {
  istek.id = Math.random().toString(36).slice(2, 8);
  console.log(`[${istek.id}] ${istek.method} ${istek.originalUrl}`);
  sonraki();
});

const API = "/api/v1";

// --- Sağlık ---------------------------------------------------------
app.get(`${API}/health`, async (_istek, yanit, sonraki) => {
  try {
    await sorgu("SELECT 1");
    yanit.json({ durum: "ayakta", veritabani: true, grpc: false });
  } catch (e) {
    sonraki(e);
  }
});

// --- Yakın duraklar -------------------------------------------------
app.get(`${API}/stops`, async (istek, yanit, sonraki) => {
  try {
    const { lat, lng, r } = istek.query;
    if (!lat || !lng) {
      const e = new Error("lat ve lng zorunlu");
      e.dogrulama = true;
      throw e;
    }
    const satirlar = await sorgu(
      "SELECT * FROM durak.fn_yakin_duraklar($1, $2, $3)",
      [Number(lat), Number(lng), Number(r ?? 1.0)]
    );
    yanit.json(satirlar);
  } catch (e) {
    sonraki(e);
  }
});

// --- Canlı araç konumları (İETT'den toplanan) -----------------------
app.get(`${API}/live/vehicles`, async (istek, yanit, sonraki) => {
  try {
    const hat = istek.query.hat_kodu ?? null;
    const satirlar = await sorgu(
      `SELECT DISTINCT ON (kapino)
              kapino, hat_kodu, hat_adi, yon,
              enlem, boylam, yakin_durak_kodu, olcum_zamani
         FROM durak.arac_konum
        WHERE ($1::text IS NULL OR hat_kodu = $1)
          AND olcum_zamani > now() - interval '30 minutes'
        ORDER BY kapino, olcum_zamani DESC`,
      [hat]
    );
    yanit.json(satirlar);
  } catch (e) {
    sonraki(e);
  }
});

// --- Hata -> HTTP eşlemesi ------------------------------------------
app.use((hata, istek, yanit, _sonraki) => {
  const kod = hata.dogrulama ? 400 : 500;
  console.error(`[${istek.id}] ${hata.message}`);
  yanit.status(kod).json({ hata: hata.message });
});

const PORT = 8080;
app.listen(PORT, () => console.log(`Gateway ayakta: http://localhost:${PORT}${API}`));

process.on("SIGINT", async () => {
  await havuz.end();
  process.exit(0);
});