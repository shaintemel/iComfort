// Veritabanı bağlantı havuzları
// - uygulamaHavuzu : gateway_app rolü (yolcu işlemleri, RLS'e tabi)
// - analistHavuzu  : analist_kullanici rolü (salt okunur, maskeli raporlar)
const { Pool } = require('pg');

const ortak = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  max: 10,
  idleTimeoutMillis: 30000,
};

const uygulamaHavuzu = new Pool({
  ...ortak,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
});

const analistHavuzu = new Pool({
  ...ortak,
  user: process.env.ANALIST_PGUSER,
  password: process.env.ANALIST_PGPASSWORD,
  max: 3,
});

/**
 * Sorguyu, JWT'den gelen kullanıcı kimliğiyle tek bir işlem (transaction)
 * içinde çalıştırır. SET LOCAL sayesinde app.kullanici_id yalnızca bu işlem
 * boyunca geçerlidir; havuzdaki bağlantı başka isteğe geçtiğinde sızmaz.
 * Veritabanındaki RLS politikaları bu değeri okur.
 */
async function kullaniciIle(kullaniciId, is) {
  const client = await uygulamaHavuzu.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.kullanici_id', $1, true)", [
      kullaniciId ? String(kullaniciId) : '',
    ]);
    const sonuc = await is(client);
    await client.query('COMMIT');
    return sonuc;
  } catch (hata) {
    await client.query('ROLLBACK').catch(() => {});
    throw hata;
  } finally {
    client.release();
  }
}

module.exports = { uygulamaHavuzu, analistHavuzu, kullaniciIle };
