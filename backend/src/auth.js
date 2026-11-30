// JWT kimlik doğrulama ara katmanları
const jwt = require('jsonwebtoken');

const GIZLI = process.env.JWT_SECRET;
if (!GIZLI || GIZLI.length < 16) {
  console.warn('UYARI: JWT_SECRET tanımlı değil veya çok kısa (.env dosyasını kontrol edin)');
}

function tokenUret(kullanici) {
  return jwt.sign(
    { sub: kullanici.kullanici_id, ad: kullanici.ad_soyad, rol: kullanici.rol },
    GIZLI,
    { expiresIn: process.env.JWT_SURE || '8h' }
  );
}

function tokenCoz(req) {
  const baslik = req.headers.authorization || '';
  if (!baslik.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(baslik.slice(7), GIZLI);
  } catch {
    return null;
  }
}

// Token varsa req.kullanici doldurulur; yoksa anonim devam edilir
function istegeBagli(req, _res, next) {
  req.kullanici = tokenCoz(req);
  next();
}

// Token zorunlu
function zorunlu(req, res, next) {
  req.kullanici = tokenCoz(req);
  if (!req.kullanici) return res.status(401).json({ hata: 'Giriş yapmanız gerekiyor' });
  next();
}

// Belirli roller
function rol(...izinli) {
  return (req, res, next) => {
    zorunlu(req, res, () => {
      if (!izinli.includes(req.kullanici.rol)) {
        return res.status(403).json({ hata: 'Bu işlem için yetkiniz yok' });
      }
      next();
    });
  };
}

module.exports = { tokenUret, istegeBagli, zorunlu, rol };
