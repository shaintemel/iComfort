// Veritabanı erişimi. Bağlantı bilgileri PG* ortam değişkenlerinden okunur.
const { Pool } = require("pg");

const havuz = new Pool();

// Sıradan okuma: bağlantı al, saat dilimini ayarla, sorguyu çalıştır.
async function sorgu(metin, parametreler = []) {
  const istemci = await havuz.connect();
  try {
    await istemci.query("SET TIME ZONE 'Europe/Istanbul'");
    const sonuc = await istemci.query(metin, parametreler);
    return sonuc.rows;
  } finally {
    istemci.release();
  }
}

// RLS gerektiren uçlar için: her istek kendi işleminde çalışır ve
// oturumdaki kullanıcıyı veritabanına bildirir (07_guvenlik.sql bunu bekliyor).
// SET LOCAL parametre almadığı için set_config(..., true) kullanılır.
async function islem(kullaniciId, isGovdesi) {
  const istemci = await havuz.connect();
  try {
    await istemci.query("BEGIN");
    await istemci.query("SET TIME ZONE 'Europe/Istanbul'");
    if (kullaniciId) {
      await istemci.query("SELECT set_config('app.kullanici_id', $1, true)", [
        String(kullaniciId),
      ]);
    }
    const sonuc = await isGovdesi(istemci);
    await istemci.query("COMMIT");
    return sonuc;
  } catch (hata) {
    await istemci.query("ROLLBACK");
    throw hata;
  } finally {
    istemci.release();
  }
}

module.exports = { havuz, sorgu, islem };