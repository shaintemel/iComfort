// Veritabanı erişimi. Bağlantı bilgileri PG* ortam değişkenlerinden okunur.
const { Pool } = require("pg");

// Bağlantı 5 saniyede kurulamazsa istek beklemeden hata alır (503 olarak
// döner); sonsuza dek asılı kalmaz.
const havuz = new Pool({ connectionTimeoutMillis: 5000 });

// Havuzda boşta bekleyen bir bağlantı koparsa (veritabanı yeniden başladı,
// ağ kesildi) pg bir "error" olayı yayar. Dinleyen olmazsa Node tüm süreci
// kapatır ve gateway veritabanı geri gelse bile ölü kalır. Kopan bağlantı
// havuzdan zaten atılır; burada yalnızca kaydedilir, sonraki istek yenisini açar.
havuz.on("error", (hata) => {
  console.error(`[havuz] bosta bekleyen baglanti koptu: ${hata.code ?? "-"} ${hata.message}`);
});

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