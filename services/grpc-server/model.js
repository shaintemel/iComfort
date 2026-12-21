// Doluluk modeli (gbr-v1): ml/egit.py'nin dışa aktardığı gradyan artırma ağaçlarını okur ve
// Python'a gerek kalmadan aynı tahmini üretir.
//
//   tahmin          = geçmiş ortalama (mv_durak_saatlik_doluluk) x model oranı(özellikler)
//   hava etkisi (%) = model oranı(gerçek hava) / model oranı(açık, kuru, ayın ortalama sıcaklığı) - 1
//
// Model dosyası yoksa ya da MODEL_KULLAN=0 ise sunucu eski davranışına (kayıtlı tahmin ->
// fn_tahmini_doluluk) döner.
const fs = require('fs');
const path = require('path');

const VARSAYILAN_YOL = path.join(__dirname, 'model', 'doluluk_gbr_v1.json');

function yukle(yol = process.env.MODEL_YOLU || VARSAYILAN_YOL) {
  if (process.env.MODEL_KULLAN === '0') return null;
  if (!fs.existsSync(yol)) return null;
  const m = JSON.parse(fs.readFileSync(yol, 'utf8'));
  m.tatilSet = new Set(m.tatiller);
  return m;
}

// Tek ağaç: x[f] <= t ise sol, değilse sağ; yaprakta (l = -1) değeri döndür
function agac(a, x) {
  let i = 0;
  while (a.l[i] !== -1) i = x[a.f[i]] <= a.t[i] ? a.l[i] : a.r[i];
  return a.v[i];
}

function oran(m, x) {
  let toplam = m.baslangic;
  for (const a of m.agaclar) toplam += m.ogrenme_orani * agac(a, x);
  return toplam;
}

// Hat kodu -> modelin grubu. 34 ile başlayan tüm metrobüs hatları tek grupta eğitildi.
function grupBul(m, hatKodu) {
  if (!hatKodu) return null;
  if (hatKodu.startsWith('34')) return 'METROBUS';
  return m.gruplar.includes(hatKodu) ? hatKodu : null;
}

function vektor(m, o, grup) {
  const x = [o.saat, o.hg, o.ay, o.tatil, o.sicaklik, o.yagis, o.ruzgar];
  for (const g of m.gruplar) x.push(g === grup ? 1 : 0);
  for (const k of m.kategoriler) x.push(k === o.kategori ? 1 : 0);
  return x;
}

// Grubu bilinmeyen hatlarda (demo hatları 12, T4 gibi) dört grubun ortalama oranı
function grupOrani(m, o, grup) {
  if (grup) return oran(m, vektor(m, o, grup));
  let t = 0;
  for (const g of m.gruplar) t += oran(m, vektor(m, o, g));
  return t / m.gruplar.length;
}

// girdi: { hatKodu, yerelTarih 'YYYY-MM-DD', saat, hg (1-7), ay, taban (geçmiş ort. %),
//          hava: null | { sicaklik, yagis, ruzgar, kategori } }
function tahmin(m, g) {
  const ayKey = String(g.ay);
  const ortSic = m.ay_ort_sicaklik[ayKey] ?? 15;
  const ortRuz = m.ay_ort_ruzgar[ayKey] ?? 15;
  const temel = { saat: g.saat, hg: g.hg, ay: g.ay, tatil: m.tatilSet.has(g.yerelTarih) ? 1 : 0 };
  const referans = { ...temel, sicaklik: ortSic, yagis: 0, ruzgar: ortRuz, kategori: 'acik' };
  const gercek = g.hava
    ? { ...temel, sicaklik: g.hava.sicaklik, yagis: g.hava.yagis, ruzgar: g.hava.ruzgar,
        kategori: m.kategoriler.includes(g.hava.kategori) ? g.hava.kategori : 'acik' }
    : referans;

  const grup = grupBul(m, g.hatKodu);
  const oGercek = grupOrani(m, gercek, grup);
  const oRef = grupOrani(m, referans, grup);
  const sinirla = (v) => Math.round(Math.min(Math.max(v, 0), 150) * 100) / 100;

  return {
    oran: sinirla(g.taban * oGercek),
    havasiz: sinirla(g.taban * oRef),
    havaEtkisi: g.hava ? Math.round((oGercek / oRef - 1) * 1000) / 10 : 0,
    grup: grup || 'ortalama',
  };
}

module.exports = { yukle, tahmin, oran, grupBul };
