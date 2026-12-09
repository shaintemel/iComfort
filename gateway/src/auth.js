// JWT üretimi ve doğrulaması.
// Şifre DOĞRULAMASI burada yapılmaz: veritabanındaki fn_kullanici_dogrula
// pgcrypto/bcrypt ile yapar. Gateway sifre_hash kolonunu okuyamaz bile.
const jwt = require("jsonwebtoken");

const GIZLI = process.env.JWT_SECRET ?? "gelistirme-icin-gecici-anahtar";
const SURE  = "2h";

function jetonUret(kullanici) {
  return jwt.sign(
    { sub: kullanici.kullanici_id, ad: kullanici.ad_soyad, rol: kullanici.rol },
    GIZLI,
    { expiresIn: SURE }
  );
}

// Jeton varsa çözer ve istek.kullanici'ya koyar; yoksa anonim devam eder.
function jetonOku(istek, _yanit, sonraki) {
  const baslik = istek.headers.authorization;
  if (baslik && baslik.startsWith("Bearer ")) {
    try {
      istek.kullanici = jwt.verify(baslik.slice(7), GIZLI);
    } catch {
      // geçersiz veya süresi dolmuş jeton: anonim sayılır
    }
  }
  sonraki();
}

// Jetonu zorunlu kılar; roller verilirse rol kontrolü de yapar.
function jetonGerekli(roller = []) {
  return (istek, yanit, sonraki) => {
    if (!istek.kullanici) {
      return yanit.status(401).json({ hata: "Bu işlem için oturum gerekli" });
    }
    if (roller.length > 0 && !roller.includes(istek.kullanici.rol)) {
      return yanit.status(403).json({ hata: "Bu işlem için yetkiniz yok" });
    }
    sonraki();
  };
}

module.exports = { jetonUret, jetonOku, jetonGerekli };