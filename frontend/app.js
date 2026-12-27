// =====================================================================
//  iComfort — Sunum katmanı (Vue 3 + Leaflet)
//  Şablonlar render fonksiyonu (h) ile yazıldı: derleme adımı ve
//  eval gerektirmez, sıkı CSP altında da çalışır.
//  API Gateway sözleşmesi: gateway/openapi.yaml (/api/v1).
//  Gateway erişilebilirse CANLI, değilse DEMO modunda çalışır. Demo modu
//  aynı sözleşmenin yanıt şekillerini üretir (veritabanından alınmış anlık
//  görüntü + aynı iş kurallarının JS karşılığı), böylece arayüz gateway'i
//  beklemeden geliştirilebilir.
//
//  Adres seçimi:  ?api=http://host:port/api/v1   → o adres (kalıcı)
//                 ?demo                          → demo modunu zorla
//                 sayfa 8080'den sunuluyorsa      → /api/v1 (aynı köken)
//                 aksi halde                     → http://localhost:8080/api/v1
// =====================================================================
{
const { createApp, reactive, computed, h, onMounted, watch, nextTick, ref } = Vue;

const URL_P = new URLSearchParams(location.search);
if (URL_P.get('api')) try { localStorage.setItem('icomfort_api', URL_P.get('api')); } catch {}
const API_TABAN = (() => {
  let kayitli = null; try { kayitli = localStorage.getItem('icomfort_api'); } catch {}
  if (window.ICOMFORT_API) return window.ICOMFORT_API;
  if (kayitli) return kayitli;
  if (location.port === '8080' || location.protocol === 'https:') return '/api/v1';
  return 'http://localhost:8080/api/v1';
})();
const DEMO_ZORLA = URL_P.has('demo');
const RM = window.RotaMantik;

const HAT_RENK = { '34': '#d62839', '14M': '#1c64c8', '12': '#16955a', 'T4': '#7a3fa5',
  // gerçek veri modu (veri/scripts/uygulamaya_aktar.py): metrobüs varyantları kırmızı tonları
  '34A': '#b71c2c', '34AS': '#e04a3f', '34B': '#9c1b28', '34BZ': '#f06a4f', '34C': '#c2303b',
  '34G': '#e8333f', '34Z': '#a3202f', '500T': '#e07b00', '15F': '#16955a' };
const hatRenk = (k) => HAT_RENK[k] || '#444';
const SEVIYE_RENK = { 'Boş': 'var(--c-bos)', 'Rahat': 'var(--c-rahat)', 'Kalabalık': 'var(--c-kal)', 'Çok Kalabalık': 'var(--c-cok)', 'Bilinmiyor': 'var(--line)' };
const seviye = (o) => o == null ? 'Bilinmiyor' : o < 35 ? 'Boş' : o < 60 ? 'Rahat' : o < 85 ? 'Kalabalık' : 'Çok Kalabalık';
const sayi = (v) => (v == null ? null : Number(v));
const saatYaz = (t) => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
const KATEGORI = { acik: 'Açık', bulutlu: 'Bulutlu', sisli: 'Sisli', yagmurlu: 'Yağmurlu', karli: 'Karlı', firtina: 'Fırtınalı' };
const IST_OFSET = 3 * 3600e3;            // İstanbul UTC+3 (yaz saati uygulaması yok)
const istSaat = (ms) => new Date(ms + IST_OFSET).getUTCHours();
const istGunTipi = (ms) => { const g = new Date(ms + IST_OFSET).getUTCDay(); return g === 0 || g === 6 ? 1 : 0; };

// ---------------------------------------------------------------------
// DEMO API — veritabanı fonksiyonlarının (fn_alternatif_seferler,
// fn_tahmini_doluluk ...) aynı kurallarla tarayıcıdaki karşılığı
// ---------------------------------------------------------------------
const demoApi = (() => {
  const D = window.DEMO_VERI || {};
  const duraklar = D.duraklar || [], hatlar = D.hatlar || [];
  const durak = Object.fromEntries(duraklar.map((d) => [d.durak_id, d]));
  const profil = new Map();
  for (const [hat, yon, dr, gt, saat, ort, p90] of D.profil || []) profil.set(`${hat}|${yon}|${dr}|${gt}|${saat}`, [ort, p90]);
  const hava = new Map();
  for (const [ilce, ep, kat, ack, sic] of D.hava || []) hava.set(`${ilce}|${ep}`, { kategori: kat, aciklama: ack, sicaklik_c: sic });
  const havaBul = (ilce, ms) => hava.get(`${ilce}|${Math.floor(ms / 3600e3) * 3600}`) || null;
  const KATSAYI = { yagmurlu: 1.18, karli: 1.25, firtina: 1.2, sisli: 1.05 };
  const hash = (s) => { let x = 2166136261; for (const c of s) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return (x >>> 0) / 4294967295; };

  const hesaplar = {
    'admin@icomfort.app': { sifre: 'Admin1234!', kullanici_id: 1, ad_soyad: 'Sistem Yöneticisi', rol: 'admin' },
    'mehmet.op@icomfort.app': { sifre: 'Operator123!', kullanici_id: 2, ad_soyad: 'Mehmet Operatör', rol: 'operator' },
    'ayse.demir@example.com': { sifre: 'Yolcu1234!', kullanici_id: 3, ad_soyad: 'Ayşe Demir', rol: 'yolcu' },
    'can.yildiz@example.com': { sifre: 'Yolcu1234!', kullanici_id: 4, ad_soyad: 'Can Yıldız', rol: 'yolcu' },
    'elif.kaya@example.com': { sifre: 'Yolcu1234!', kullanici_id: 5, ad_soyad: 'Elif Kaya', rol: 'yolcu' },
  };
  const hatKod = (kod) => hatlar.find((x) => x.hat_kodu === kod);
  const durakKod = (kod) => duraklar.find((x) => x.durak_kodu === kod);
  let favSayac = 10;
  const fav = (uid, dk, hk, etiket) => ({ favori_id: favSayac++, kullanici_id: uid, etiket, ...pick(durakKod(dk)), hat_id: hk ? hatKod(hk)?.hat_id : null, hat_kodu: hk });
  const pick = (d) => (d ? { durak_id: d.durak_id, durak_adi: d.durak_adi, enlem: d.enlem, boylam: d.boylam } : {});
  const favoriler = [fav(3, 'KDK02', '34', 'İşe gidiş'), fav(3, 'BKR01', null, 'Ev'), fav(4, 'KDK01', '14M', 'Okul'), fav(5, 'BSK02', 'T4', null)];

  function tahmin(hat, yon, dr, varisMs, anahtar) {
    const p = profil.get(`${hat}|${yon}|${dr}|${istGunTipi(varisMs)}|${istSaat(varisMs)}`);
    if (!p) return null;
    const hv = havaBul(durak[dr]?.ilce_id, varisMs);
    const k = KATSAYI[hv?.kategori] || 1;
    return Math.round(Math.min(p[0] * k * (0.88 + hash(anahtar) * 0.24), 150) * 100) / 100;
  }

  function alternatifler(durakId, hatId, pencere) {
    const simdi = Date.now(), sonuc = [];
    for (const ht of hatlar) {
      for (const yon of ['G', 'D']) {
        const g = ht.guzergah[yon]; const i = g.duraklar.indexOf(durakId);
        if (i < 0 || i === g.duraklar.length - 1) continue;          // son durakta binilmez
        const vdk = g.varis_dk[i] * 60e3;
        // 06:00–23:45 arası 15 dakikada bir kalkış (yerel saat)
        const bas = Math.floor((simdi - vdk + IST_OFSET) / 900e3) * 900e3 - IST_OFSET;
        for (let k = bas; k <= simdi + pencere * 60e3; k += 900e3) {
          const yerel = new Date(k + IST_OFSET); const dk = yerel.getUTCHours() * 60 + yerel.getUTCMinutes();
          if (dk < 360) continue;
          const varis = k + vdk; if (varis < simdi || varis > simdi + pencere * 60e3) continue;
          const oran = tahmin(ht.hat_id, yon, durakId, varis, `${ht.hat_id}${yon}${k}`);
          const bekle = Math.max(Math.ceil((varis - simdi) / 60e3), 0);
          const ayni = hatId == null || ht.hat_id === hatId;
          const puan = Math.round((100 - (oran ?? 70) - bekle * 0.8 - (ayni ? 0 : 5)) * 10) / 10;
          sonuc.push({ sefer_id: Math.round(k / 1000) + ht.hat_id * 7 + (yon === 'D' ? 1 : 0), hat_kodu: ht.hat_kodu, hat_adi: ht.hat_adi, yon,
            varis_zamani: new Date(varis).toISOString(), bekleme_dk: bekle, tahmini_oran: oran, seviye: seviye(oran), ayni_hat: ayni, konfor_puani: puan, onerilen: false });
        }
      }
    }
    sonuc.sort((a, b) => a.varis_zamani.localeCompare(b.varis_zamani));
    const en = sonuc.reduce((m, r) => (!m || r.konfor_puani > m.konfor_puani ? r : m), null);
    if (en) en.onerilen = true;
    return sonuc;
  }

  function profilGetir(durakId, hatId, gun) {
    const gt = gun === 'hafta_sonu' ? 1 : 0, saatler = {};
    for (const [hat, , dr, g, saat, ort, p90] of D.profil || []) {
      if (dr !== durakId || g !== gt || (hatId && hat !== hatId) || ort === 0) continue;
      (saatler[saat] ||= { n: 0, t: 0, p: 0 }); saatler[saat].n++; saatler[saat].t += ort; saatler[saat].p = Math.max(saatler[saat].p, p90);
    }
    return Object.entries(saatler).map(([s, v]) => ({ saat: +s, ort_oran: Math.round((v.t / v.n) * 10) / 10, p90_oran: v.p })).sort((a, b) => a.saat - b.saat);
  }

  // Canlı araç konumu (/live/vehicles) karşılığı: her hattın 15 dakikada bir
  // kalkan araçlarını güzergâh üzerinde zamana göre ilerletir.
  function araclar(hatKodu) {
    const simdi = Date.now(), sonuc = [];
    for (const ht of hatlar) {
      if (hatKodu && ht.hat_kodu !== hatKodu) continue;
      for (const yon of ['G', 'D']) {
        const g = ht.guzergah[yon], sure = g.varis_dk.at(-1);
        const son = durak[g.duraklar.at(-1)];
        for (let k = Math.floor(simdi / 900e3) * 900e3; k > simdi - sure * 60e3; k -= 900e3) {
          const yerel = new Date(k + IST_OFSET);
          if (yerel.getUTCHours() < 6) continue;                          // seferler 06:00'da başlar
          const gecen = (simdi - k) / 60e3;
          const i = Math.max(g.varis_dk.findIndex((v) => v > gecen) - 1, 0);
          const a = durak[g.duraklar[i]], b = durak[g.duraklar[i + 1]] || a;
          const t = (gecen - g.varis_dk[i]) / ((g.varis_dk[i + 1] ?? g.varis_dk[i] + 1) - g.varis_dk[i]);
          sonuc.push({
            kapino: `D${ht.hat_id}${yon === 'G' ? 1 : 2}${String((k / 900e3) % 100).padStart(2, '0')}`,
            hat_kodu: ht.hat_kodu, hat_adi: ht.hat_adi, yon: (son?.durak_adi || '').toLocaleUpperCase('tr'),
            enlem: +(a.enlem + (b.enlem - a.enlem) * t).toFixed(6), boylam: +(a.boylam + (b.boylam - a.boylam) * t).toFixed(6),
            yakin_durak_kodu: (t < 0.5 ? a : b).durak_kodu, olcum_zamani: new Date(simdi).toISOString(),
          });
        }
      }
    }
    return sonuc;
  }

  const hata = (mesaj, durum = 400) => Object.assign(new Error(mesaj), { durum });
  const plaka = (id) => `34 HO ${String(1000 + (id % 9000)).padStart(4, '0')}`;
  // openapi: Durak.hatlar virgülle ayrılmış metindir ('12, 14M, 34')
  const durakYaniti = (d) => ({ durak_id: d.durak_id, durak_kodu: d.durak_kodu, durak_adi: d.durak_adi, enlem: d.enlem, boylam: d.boylam,
    ilce_adi: d.ilce_adi, hatlar: (d.hatlar || []).join(', ') });

  // Yollar ve yanıt şekilleri gateway/openapi.yaml ile birebir aynıdır.
  // "ÖNERİLEN" işaretli uçlar sözleşmeye eklenmesi istenen uçlardır.
  async function istek(yontem, yol, govde, kullanici) {
    const [p, qs] = yol.split('?'); const q = new URLSearchParams(qs || ''); let m;
    if (p === '/health') return { durum: 'ayakta', veritabani: true, grpc: false };
    if (p === '/stops') {
      if (q.get('lat') && q.get('lng')) {
        const lat = +q.get('lat'), lng = +q.get('lng'), r = +(q.get('r') || 1);
        const km = (d) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin(((d.enlem - lat) * Math.PI) / 360) ** 2 +
          Math.cos((lat * Math.PI) / 180) * Math.cos((d.enlem * Math.PI) / 180) * Math.sin(((d.boylam - lng) * Math.PI) / 360) ** 2));
        return duraklar.map((d) => ({ ...durakYaniti(d), mesafe_km: Math.round(km(d) * 100) / 100 })).filter((d) => d.mesafe_km <= r).sort((a, b) => a.mesafe_km - b.mesafe_km);
      }
      // ÖNERİLEN: lat/lng olmadan tüm duraklar, q ile isim araması
      const s = (q.get('q') || '').toLocaleLowerCase('tr');
      return duraklar.filter((d) => d.durak_adi.toLocaleLowerCase('tr').includes(s)).map(durakYaniti);
    }
    if ((m = p.match(/^\/stops\/(\d+)\/arrivals$/))) {
      return alternatifler(+m[1], null, 60).slice(0, 20).map((r) => ({ sefer_id: r.sefer_id, hat_kodu: r.hat_kodu, yon: r.yon, plaka: plaka(r.sefer_id),
        varis_zamani: r.varis_zamani, tahmini_oran: r.tahmini_oran, seviye: r.seviye }));
    }
    if ((m = p.match(/^\/stops\/(\d+)\/profile$/))) return profilGetir(+m[1], hatKod(q.get('hat_kodu'))?.hat_id ?? null, q.get('gun'));   // ÖNERİLEN
    if ((m = p.match(/^\/stops\/(\d+)\/weather$/))) return havaBul(durak[+m[1]]?.ilce_id, Date.now());                                // ÖNERİLEN
    if (p === '/lines') return hatlar.map(({ hat_id, hat_kodu, hat_adi }) => ({ hat_id, hat_kodu, hat_adi }));
    if ((m = p.match(/^\/lines\/([^/]+)\/route$/))) {
      const ht = hatKod(decodeURIComponent(m[1])); if (!ht) return [];
      const g = ht.guzergah[q.get('yon') || 'G'];
      return g.duraklar.map((id, i) => ({ sira_no: i + 1, durak_id: id, durak_adi: durak[id].durak_adi, enlem: durak[id].enlem, boylam: durak[id].boylam, ort_varis_dk: g.varis_dk[i] }));
    }
    if ((m = p.match(/^\/lines\/([^/]+)\/alternatives$/))) {
      const ht = hatKod(decodeURIComponent(m[1])); if (!ht) throw hata('Hat bulunamadı', 404);
      if (!q.get('stop_id')) throw hata('stop_id zorunlu');
      return alternatifler(+q.get('stop_id'), ht.hat_id, +(q.get('pencere_dk') || 45));
    }
    if (p === '/live/vehicles') return araclar(q.get('hat_kodu'));
    if (p === '/auth/login') {
      const hs = hesaplar[(govde.eposta || '').toLowerCase()];
      if (!hs || hs.sifre !== govde.sifre) throw hata('E-posta veya şifre hatalı', 401);
      const { sifre, ...k } = hs; return { token: 'demo-' + k.kullanici_id, kullanici: k };
    }
    if (p === '/auth/register') {
      const e = (govde.eposta || '').toLowerCase();
      if (!govde.ad_soyad || !e || !govde.sifre) throw hata('ad_soyad, eposta ve sifre zorunlu');
      if ((govde.sifre || '').length < 8) throw hata('Şifre en az 8 karakter olmalı');
      if (govde.telefon && !/^05[0-9]{9}$/.test(govde.telefon)) throw hata('Telefon 05XXXXXXXXX biçiminde olmalı');
      if (hesaplar[e]) throw hata('Bu e-posta zaten kayıtlı', 409);
      hesaplar[e] = { sifre: govde.sifre, kullanici_id: Object.keys(hesaplar).length + 1, ad_soyad: govde.ad_soyad, rol: 'yolcu' };
      return null;
    }
    if (p === '/favorites') {
      if (!kullanici) throw hata('Jeton gerekli', 401);
      if (yontem === 'GET') return favoriler.filter((f) => f.kullanici_id === kullanici.kullanici_id);   // RLS karşılığı
      if (favoriler.some((f) => f.kullanici_id === kullanici.kullanici_id && f.durak_id === govde.durak_id && (f.hat_id ?? null) === (govde.hat_id ?? null)))
        throw hata('duplicate key value violates unique constraint "uq_favori"', 409);
      const ht = hatlar.find((x) => x.hat_id === govde.hat_id);
      const f = { favori_id: favSayac++, kullanici_id: kullanici.kullanici_id, etiket: govde.etiket || null, ...pick(durak[govde.durak_id]), hat_id: govde.hat_id ?? null, hat_kodu: ht?.hat_kodu ?? null };
      favoriler.push(f); return { favori_id: f.favori_id };
    }
    if ((m = p.match(/^\/favorites\/(\d+)$/))) {
      if (!kullanici) throw hata('Jeton gerekli', 401);
      const i = favoriler.findIndex((f) => f.favori_id === +m[1] && f.kullanici_id === kullanici.kullanici_id);
      if (i >= 0) favoriler.splice(i, 1); return null;
    }
    if (p === '/analytics/weather') return D.havaEtki || [];                    // ÖNERİLEN
    if (p === '/analytics/line-performance') return D.hatPerformans || [];      // ÖNERİLEN
    if (p === '/admin/users') {                                                 // ÖNERİLEN
      if (!kullanici) throw hata('Jeton gerekli', 401);
      if (!['operator', 'admin'].includes(kullanici.rol)) throw hata('Bu işlem için yetkiniz yok', 403);
      return D.kullanicilar || [];
    }
    throw hata('Bulunamadı', 404);
  }
  return { istek, uretim: D.uretim };
})();

// Sözleşmede henüz olmayan uçlar canlı modda 404 dönebilir; arayüz bunları
// "gateway'de henüz yok" diye gösterir, çökmez.
const YOK = 'Bu uç gateway\'de henüz yok (sözleşmeye eklenmesi önerildi).';
const yokMu = (e) => e?.durum === 404;

// Cihazda kayıtlı "Bindim" yolculuğu; 24 saatten eskiyse değerlendirilemez, atılır
function aktifYolculukOku() {
  try {
    const y = JSON.parse(localStorage.getItem('icomfort-yolculuk') || 'null');
    if (y && Date.now() - new Date(y.varis).getTime() < 24 * 3600e3) return y;
    localStorage.removeItem('icomfort-yolculuk');
  } catch {}
  return null;
}

// openapi yanıtlarını arayüzün iç biçimine çevirir
const durakNormal = (d) => ({ ...d, enlem: +d.enlem, boylam: +d.boylam,
  hatlar: Array.isArray(d.hatlar) ? d.hatlar : String(d.hatlar || '').split(',').map((x) => x.trim()).filter(Boolean) });
const guzergahNormal = (rota) => ({ duraklar: rota.map((r) => r.durak_id), varis_dk: rota.map((r) => r.ort_varis_dk ?? 0) });

// ---------------------------------------------------------------------
// Uygulama
// ---------------------------------------------------------------------
const Uygulama = {
  setup() {
    const s = reactive({
      mod: 'bekleniyor', sekme: (location.hash || '').slice(1) || 'yolculuk',
      duraklar: [], hatlar: [], q: '', listeAcik: false,
      durakId: null, durakAcik: false, hatId: null, seferler: [], yukleniyor: false, hata: '',
      profil: [], gun: istGunTipi(Date.now()) ? 'hafta_sonu' : 'hafta_ici', hava: null,
      token: null, kullanici: null, favoriler: [],
      giris: { acik: false, eposta: '', sifre: '', hata: '' },
      analiz: { hava: [], perf: [], uyum: [], hata: '' }, kullanicilar: [], yonetimHata: '',
      profilYok: false, araclar: [], kayit: false, modelTahmin: null,
      // Yolcu katkıları (21_topluluk.sql): aktif yolculuk, değerlendirme formu, bildirimler, hat yorumları, profil
      topluluk: { yolculuk: aktifYolculukOku(), form: null, bildirim: null, yorum: null, yorumTumu: false, yorumAcik: false,
        yorumForm: { puan: 0, metin: '', hata: '', kaydediliyor: false },
        dYorum: null, dYorumTumu: false, dYorumAcik: false, dYorumForm: { puan: 0, metin: '', hata: '', kaydediliyor: false }, profil: null, profilHata: '', toast: null },
      // Rota planlayıcı: başlangıç (konum/harita/durak) -> varış durağı -> doğrudan hatlar
      rota: { bas: null, basDurakId: null, yakin: [], konumHata: '', konumYukleniyor: false, secimModu: null,
        varisId: null, varisQ: '', varisAcik: false, vi: -1, sonuc: [], seciliNo: -1, yukleniyor: false, hata: '',
        dinliyor: false, okuyor: false, sesHata: '', adim: 0, arandi: false, tercih: (localStorage.getItem('icomfort-tercih') || 'dengeli'), kalkisSaat: '', rahatNo: -1, rahatFark: null, uyari: '', son: [], takip: false, takipHata: '', basQ: '', basYerler: [], basAraniyor: false, basHata: '', takipKapali: false, canli: null, elleSon: 0, komut: false, oneriBas: [], oneriVaris: [], varisNot: '', yuruyus: null, yuruSec: 0, varisNokta: null, yuruSon: null, yuruSonSec: 0, yerler: [], yerAraniyor: false, yerHata: '' },
      yaziBoyu: Math.min(Math.max(+(localStorage.getItem('icomfort-yazi') || 0), 0), 3),
    });
    if (!['yolculuk', 'analiz', 'yonetim', 'profil'].includes(s.sekme)) s.sekme = 'yolculuk';

    async function api(yontem, yol, govde) {
      if (s.mod === 'demo') return demoApi.istek(yontem, yol, govde, s.kullanici);
      let r;
      try {
        r = await fetch(API_TABAN + yol, {
          method: yontem,
          headers: { 'Content-Type': 'application/json', ...(s.token ? { Authorization: 'Bearer ' + s.token } : {}) },
          body: govde ? JSON.stringify(govde) : undefined,
        });
      } catch { throw Object.assign(new Error('Gateway\'e ulaşılamadı'), { durum: 0 }); }
      if (r.status === 204 || r.status === 201 && r.headers.get('content-length') === '0') return null;
      const j = await r.json().catch(() => null);
      if (r.status === 429) throw Object.assign(new Error(j?.hata || 'Çok fazla istek, biraz bekleyin'), { durum: 429 });
      if (!r.ok) throw Object.assign(new Error(j?.hata || 'İstek başarısız'), { durum: r.status });
      return j;
    }

    const durak = computed(() => s.duraklar.find((d) => d.durak_id === s.durakId));
    const hatByKod = computed(() => Object.fromEntries(s.hatlar.map((x) => [x.hat_kodu, x])));
    const secHat = computed(() => s.hatlar.find((x) => x.hat_id === s.hatId) || null);
    const durakAd = (id) => s.duraklar.find((d) => d.durak_id === id)?.durak_adi || '';
    const hedef = (kod, yon) => { const g = hatByKod.value[kod]?.guzergah?.[yon]; return g ? durakAd(g.duraklar[g.duraklar.length - 1]) : ''; };
    // Aksansız yazım da bulunur: "kadikoy" -> Kadıköy
    const katla = (t) => String(t || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').trim();
    const eslesen = computed(() => {
      const q = katla(s.q);
      return q ? s.duraklar.filter((d) => katla(d.durak_adi).includes(q)).slice(0, 8) : [];
    });
    const favMi = computed(() => s.favoriler.find((f) => f.durak_id === s.durakId && (f.hat_id ?? null) === (s.hatId ?? null)));

    // Hat seçiliyse /lines/{kod}/alternatives (öneri + konfor puanı),
    // "Tüm hatlar" seçiliyse /stops/{id}/arrivals (yaklaşan seferler) kullanılır.
    async function seferleriGetir() {
      const kod = secHat.value?.hat_kodu;
      if (kod) {
        const r = await api('GET', `/lines/${encodeURIComponent(kod)}/alternatives?stop_id=${s.durakId}&pencere_dk=60`);
        return r.map((x) => ({ ...x, tahmini_oran: sayi(x.tahmini_oran), konfor_puani: sayi(x.konfor_puani) }));
      }
      const r = await api('GET', `/stops/${s.durakId}/arrivals`);
      const simdi = Date.now();
      return r.map((x) => ({ ...x, tahmini_oran: sayi(x.tahmini_oran), ayni_hat: true, onerilen: false, konfor_puani: null,
        bekleme_dk: Math.max(Math.ceil((new Date(x.varis_zamani) - simdi) / 60e3), 0) }));
    }
    const profilYolu = () => `/stops/${s.durakId}/profile?gun=${s.gun}${secHat.value ? '&hat_kodu=' + encodeURIComponent(secHat.value.hat_kodu) : ''}`;
    async function profilYukle() {
      try { s.profil = await api('GET', profilYolu()); s.profilYok = false; }
      catch (e) { s.profil = []; s.profilYok = yokMu(e); }
    }
    async function seferleriYukle() {
      if (!s.durakId) return;
      s.yukleniyor = true; s.hata = '';
      try {
        const [sf, , hv] = await Promise.all([
          seferleriGetir(),
          profilYukle(),
          api('GET', `/stops/${s.durakId}/weather`).catch(() => null),
        ]);
        s.seferler = sf; s.hava = hv;
        modelYukle();
        bildirimYukle();
        if ((s.topluluk.yorum?.kod || null) !== (secHat.value?.hat_kodu || null)) hatYorumYukle();
        if (s.topluluk.dYorum?.id !== s.durakId) { s.topluluk.dYorumAcik = false; s.topluluk.dYorumTumu = false; durakYorumYukle(); }
      } catch (e) { s.seferler = []; s.hata = e.message; } finally { s.yukleniyor = false; }
    }
    // Önerilen sefer için gRPC modelinin (gbr-v1) tahmini ve öğrenilmiş hava etkisi.
    // Gateway /predict yoksa (demo) ya da model hava alanı döndürmezse kart değişmez.
    function modelYukle() {
      s.modelTahmin = null;
      const en = s.seferler.find((x) => x.onerilen);
      if (!en) return;
      const durakId = s.durakId;
      api('POST', '/predict', { sefer_id: en.sefer_id, durak_id: durakId })
        .then((r) => { if (r?.hava && s.durakId === durakId) s.modelTahmin = { ...r, sefer_id: en.sefer_id }; })
        .catch(() => {});
    }
    function durakSec(id, hatId = null) {
      s.durakId = id; s.hatId = hatId; s.q = ''; s.listeAcik = false; s.durakElle = true; s.durakAcik = true;
      if (s.sekme !== 'yolculuk') sekmeSec('yolculuk');
      seferleriYukle();
      nextTick(() => {   // bilgiler görünür olsun: masaüstünde panel başa sarar, telefonda sayfa karta iner
        const p = document.querySelector('.panel'), k = document.getElementById('durak-bilgi'); if (!p || !k) return;
        p.scrollTop = 0; if (matchMedia('(max-width:900px)').matches) k.scrollIntoView({ block: 'start', behavior: azHareket ? 'auto' : 'smooth' });
      });
    }
    function hatSec(id) { s.hatId = s.hatId === id ? null : id; seferleriYukle(); }

    // ==================== Rota planlayıcı ====================
    // Başlangıç: tarayıcı konumu, haritaya dokunma ya da bir durak. Varış: durak.
    // Önce gateway'in GET /routes ucu denenir; yoksa (404) aynı biçimde sonuç, yüklü
    // hat güzergâhlarından ve mevcut uçlardan tarayıcıda hesaplanır.
    const haversine = (a, b, c, d) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin(((c - a) * Math.PI) / 360) ** 2 +
      Math.cos((a * Math.PI) / 180) * Math.cos((c * Math.PI) / 180) * Math.sin(((d - b) * Math.PI) / 360) ** 2));
    const mesafeYaz = (k) => (k < 1 ? `${Math.round(k * 100) * 10} m` : `${k.toFixed(1).replace('.', ',')} km`);
    const mesafeSes = (k) => (k < 1 ? `${Math.max(Math.round(k * 100) * 10, 10)} metre` : `${k.toFixed(1).replace('.', ' virgül ')} kilometre`);
    const rota = s.rota;
    const secili = computed(() => rota.sonuc[rota.seciliNo] || null);
    const basEslesen = computed(() => {
      const q = katla(rota.basQ);
      return q ? s.duraklar.filter((d) => katla(d.durak_adi).includes(q)) : [];
    });
    const varisEslesen = computed(() => {
      const q = katla(rota.varisQ);
      return q ? s.duraklar.filter((d) => katla(d.durak_adi).includes(q)) : [];
    });

    async function yakinBul(lat, lng) {
      let liste = [];
      try { liste = (await api('GET', `/stops?lat=${lat}&lng=${lng}&r=2`)).map(durakNormal); } catch { /* aşağıda yerel hesap */ }
      if (!liste.length) liste = s.duraklar;
      return liste.map((d) => ({ ...d, mesafe_km: d.mesafe_km != null ? +d.mesafe_km : haversine(lat, lng, d.enlem, d.boylam) }))
        .sort((a, b) => a.mesafe_km - b.mesafe_km).slice(0, 5);
    }
    async function baslangicAyarla(enlem, boylam, ad, kaynak, durakId = null) {
      rota.konumHata = ''; rota.sonuc = []; rota.seciliNo = -1; rota.hata = '';
      rota.bas = { enlem, boylam, ad, kaynak }; haritaGit(enlem, boylam);
      rota.yakin = await yakinBul(enlem, boylam);
      rota.basDurakId = durakId ?? rota.yakin[0]?.durak_id ?? null; yuruyusYukle();
      const en = rota.yakin[0];
      if (kaynak === 'konum' && en && en.mesafe_km > 5)
        rota.konumHata = `Konumunuz toplu taşıma ağımızın dışında (en yakın durak ${mesafeYaz(en.mesafe_km)} uzakta). Varışı yazarak ya da haritadan seçerseniz yürüyüş rotası verilir.`;
      rotaSifirla();
    }
    // Konum: en fazla 10 sn içinde gelen en doğru ölçüm kullanılır (≤50 m gelirse hemen). Doğruluk yarıçapı gösterilir.
    let konumIzleme = null;
    function konumumuKullan() {
      rota.konumHata = ''; rota.secimModu = null;
      if (!navigator.geolocation) { rota.konumHata = 'Bu tarayıcı konum almayı desteklemiyor. Başlangıç yeri arayın ya da haritadan seçin.'; rota.secimModu = 'bas'; return; }
      rota.konumYukleniyor = true;
      let en = null, bitti = false, zaman = null;
      const bitir = async () => {
        if (bitti) return; bitti = true; clearTimeout(zaman); if (konumIzleme != null) { navigator.geolocation.clearWatch(konumIzleme); konumIzleme = null; }
        rota.konumYukleniyor = false;
        if (!en) { rota.konumHata = 'Konum alınamadı. Başlangıç yeri arayın ya da haritadan seçin.'; rota.secimModu = 'bas'; return; }
        const { latitude: lat, longitude: lng, accuracy: dg } = en.coords;
        let ad = 'Konumunuz';
        try { // bulunduğunuz yerin adı, doğru yeri aldığımızı görebilmeniz için
          const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=tr&lat=${lat}&lon=${lng}`, { signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined });
          const j = await r.json(); const a = j.address || {};
          const yer = [a.road || a.neighbourhood || a.suburb, a.town || a.city_district || a.city || a.county].filter(Boolean).join(', ');
          if (yer) ad = `Konumunuz · ${yer}`;
        } catch { /* adsız devam */ }
        await baslangicAyarla(lat, lng, ad, 'konum');
        if (rota.bas) rota.bas.dogruluk = dg;
        if (dg > 300) rota.konumHata = `Konum yaklaşık alındı (±${Math.round(dg)} m). Bilgisayarlarda konum Wi-Fi/IP'den tahmin edilir; telefonda GPS ile daha doğrudur. Yanlışsa başlangıç yerini arayın ya da haritadan seçin.`;
        if (harita) harita.setView([lat, lng], dg < 200 ? 16 : 14, { animate: !azHareket });
      };
      konumIzleme = navigator.geolocation.watchPosition((p) => {
        if (!en || p.coords.accuracy < en.coords.accuracy) en = p;
        if (p.coords.accuracy <= 50) bitir();
      }, (e) => {
        if (en) { bitir(); return; }
        bitti = true; clearTimeout(zaman); if (konumIzleme != null) { navigator.geolocation.clearWatch(konumIzleme); konumIzleme = null; }
        rota.konumYukleniyor = false;
        rota.konumHata = e.code === 1 ? 'Konum izni verilmedi. Başlangıç yeri arayın ya da haritadan seçin.' : 'Konum alınamadı. Başlangıç yeri arayın ya da haritadan seçin.';
        rota.secimModu = 'bas';
      }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
      zaman = setTimeout(bitir, 10000);
    }
    function durakBaslangic(id) { const d = s.duraklar.find((x) => x.durak_id === id); if (d) baslangicAyarla(d.enlem, d.boylam, d.durak_adi, 'durak', id); }
    function basDurakSec(id) { rota.basDurakId = id; yuruyusYukle(); rotaSifirla(); }
    function modSec(m) { rota.secimModu = rota.secimModu === m ? null : m; }
    function durakTiklandi(id) {
      if (rota.secimModu === 'varis') return varisSec(id);
      if (rota.secimModu === 'bas') { rota.secimModu = null; return durakBaslangic(id); }
      durakSec(id);
    }
    function varisSec(id) {
      { const vd0 = s.duraklar.find((d) => d.durak_id === id); if (vd0) haritaGit(vd0.enlem, vd0.boylam); }
      rota.varisId = id; rota.varisQ = ''; rota.varisAcik = false; rota.vi = -1; rota.secimModu = null; rota.sesHata = ''; rota.varisNot = ''; rota.varisNokta = null; rota.yerler = []; rota.yerHata = '';
      if (!rota.yuruyus) yuruyusYukle();
      rotaSifirla();
    }
    function varisNoktaSec(enlem, boylam, ad) {
      const en = s.duraklar.map((d) => ({ d, km: haversine(enlem, boylam, d.enlem, d.boylam) })).sort((a, b) => a.km - b.km)[0]; if (!en) return;
      rota.varisNokta = { enlem, boylam, ad: ad || 'Seçilen nokta' }; rota.varisId = en.d.durak_id; haritaGit(enlem, boylam);
      rota.varisQ = ''; rota.varisAcik = false; rota.vi = -1; rota.secimModu = null; rota.sesHata = ''; rota.yerler = []; rota.yerHata = '';
      rota.varisNot = `${rota.varisNokta.ad} hat dışında olabilir: rota, noktaya yakın duraklardan en uygun olanında inmenizi önerir, kalan yolu yürürsünüz.`;
      if (!rota.yuruyus) yuruyusYukle();
      rotaSifirla();
    }
    function rotaTemizle() { Object.assign(rota, { bas: null, basDurakId: null, yakin: [], varisId: null, varisQ: '', sonuc: [], seciliNo: -1, hata: '', konumHata: '', secimModu: null, sesHata: '', oneriBas: [], oneriVaris: [], varisNot: '', yuruyus: null, yuruSec: 0, varisNokta: null, yuruSon: null, yuruSonSec: 0, yerler: [], yerAraniyor: false, yerHata: '', arandi: false }); }
    function yerDegistir() {
      const eski = rota.basDurakId, yeni = rota.varisId; if (!eski || !yeni) return;
      const d = s.duraklar.find((x) => x.durak_id === yeni);
      rota.bas = { enlem: d.enlem, boylam: d.boylam, ad: d.durak_adi, kaynak: 'durak' };
      rota.yakin = [{ ...d, mesafe_km: 0 }]; rota.basDurakId = yeni; rota.varisId = eski;
      rotaSifirla();
    }

    const rotaNormal = (x) => {
      const en = sayi(x.en_yuksek_doluluk);
      return { ...x, tip: x.tip || 'dogrudan', binis_durak_id: x.binis_durak_id ?? x['biniş_durak_id'], durak_sayisi: +x.durak_sayisi, sure_dk: +x.sure_dk,
        en_yuksek_doluluk: en, seviye: SEVIYE_RENK[x.seviye] ? x.seviye : seviye(en),
        doluluk_profili: (x.doluluk_profili || []).map((p) => ({ durak_id: p.durak_id, oran: sayi(p.oran) })),
        sonraki_sefer: x.sonraki_sefer ? { ...x.sonraki_sefer, bekleme_dk: sayi(x.sonraki_sefer.bekleme_dk) } : null };
    };
    const profilOnbellek = new Map();
    function profilOnbellekten(durakId, kod, gun) {
      const k = `${durakId}|${kod}|${gun}`;
      if (!profilOnbellek.has(k)) profilOnbellek.set(k, api('GET', `/stops/${durakId}/profile?gun=${gun}&hat_kodu=${encodeURIComponent(kod)}`)
        .then((rows) => Object.fromEntries(rows.map((p) => [p.saat, sayi(p.ort_oran)]))).catch(() => null));
      return profilOnbellek.get(k);
    }
    const AKTARMA_DK = 5;
    // Rota kartlarındaki "kalkışa kalan süre" saniye saniye geri sayar (yalnızca rota sonucu varken çalışır)
    const saatTik = ref(Date.now());
    setInterval(() => { if (rota.sonuc.length) saatTik.value = Date.now(); }, 1000);
    function kalkisaKalan(sf) {
      const kalan = Math.round((Date.parse(sf.kalkis) - saatTik.value) / 1000);
      if (!(kalan > -3600)) return sf.bekleme_dk === 0 ? 'şimdi kalkıyor' : sf.bekleme_dk + ' dk sonra kalkar';
      if (kalan <= 0) return 'şimdi kalkıyor';
      return kalan < 600 ? `${Math.floor(kalan / 60)} dk ${String(kalan % 60).padStart(2, '0')} sn sonra kalkar` : `${Math.ceil(kalan / 60)} dk sonra kalkar`;
    }
    // Biraz beklemek belirgin biçimde daha rahatsa söyler (seçili rotanın biniş durağı, geçmiş saatlik ortalama)
    async function saatOnerisiYukle(x) {
      rota.saatOneri = '';
      const p = x && x.tip !== 'yuruyus' ? rotaParcalari(x)[0] : null; if (!p) return;
      const kMs = p.sonraki_sefer ? Date.parse(p.sonraki_sefer.kalkis) : (x.tahmini_kalkis || Date.now());
      const prof = await profilOnbellekten(p.binis_durak_id, p.hat_kodu, istGunTipi(kMs) ? 'hafta_sonu' : 'hafta_ici'); if (!prof) return;
      const sa0 = istSaat(kMs), simdi = prof[sa0]; let en = null;
      for (let d = 1; d <= 3; d++) { const o = prof[(sa0 + d) % 24]; if (o != null && (!en || o < en.o)) en = { sa: (sa0 + d) % 24, o }; }
      if (simdi != null && en && simdi >= 50 && simdi - en.o >= 10 && rota.sonuc[0] === x) {
        rota.saatOneri = `Biraz beklersen daha rahat olur: ${p.hat_kodu} hattı ${String(en.sa).padStart(2, '0')}:00 civarında ortalama %${Math.round(en.o)} dolu (şimdi yaklaşık %${Math.round(simdi)}). Kalkış saatini seçerek o saati deneyebilirsin.`;
      }
    }
    // Seçilen kalkış saati (HH:MM) yoksa null = şimdi
    const kalkisHedefMs = () => (rota.kalkisSaat ? RM.sonrakiSaatMs(rota.kalkisSaat) : null);
    // Bir hattın iki durağı arasındaki bölüm; sabit kalkış zamanı verilirse sefer aranmaz, geçmiş saatlik ortalama kullanılır
    async function parcaKur({ ht, yon, g, i, j }, kalkisMs = null) {
      let seferler = [];
      if (!kalkisMs) {
        try {
          const l = await api('GET', `/lines/${encodeURIComponent(ht.hat_kodu)}/alternatives?stop_id=${g.duraklar[i]}&pencere_dk=90`);
          seferler = l.filter((x) => x.hat_kodu === ht.hat_kodu && x.yon === yon).sort((a, b) => new Date(a.varis_zamani) - new Date(b.varis_zamani)).slice(0, 3);
        } catch { /* sefer bulunamadı: kart "yakın sefer yok" gösterir */ }
      }
      const sf = seferler[0] || null;
      const kMs = kalkisMs || (sf ? Date.parse(sf.varis_zamani) : Date.now());
      const gun = istGunTipi(kMs) ? 'hafta_sonu' : 'hafta_ici';
      const idler = g.duraklar.slice(i, j + 1);
      const profiller = await Promise.all(idler.map((id) => profilOnbellekten(id, ht.hat_kodu, gun)));
      // biniş durağı için sefer tahmini, diğer duraklar için geçmiş saatlik ortalama
      const dp = idler.map((id, n) => {
        const ms = kMs + (g.varis_dk[i + n] - g.varis_dk[i]) * 60e3;
        const oran = n === 0 && sf?.tahmini_oran != null ? sayi(sf.tahmini_oran) : (profiller[n]?.[istSaat(ms)] ?? null);
        return { durak_id: id, oran };
      });
      const oranlar = dp.map((p) => p.oran).filter((o) => o != null);
      const en = oranlar.length ? Math.max(...oranlar) : null;
      return { tip: 'dogrudan', hat_kodu: ht.hat_kodu, yon, binis_durak_id: g.duraklar[i], inis_durak_id: g.duraklar[j], durak_sayisi: j - i,
        sure_dk: g.varis_dk[j] - g.varis_dk[i], en_yuksek_doluluk: en, seviye: seviye(en), doluluk_profili: dp,
        sonraki_sefer: sf ? { sefer_id: sf.sefer_id, kalkis: sf.varis_zamani, bekleme_dk: sayi(sf.bekleme_dk) } : null,
        seferler: seferler.map((x) => ({ kalkis: x.varis_zamani, bekleme_dk: sayi(x.bekleme_dk), oran: sayi(x.tahmini_oran) })),
        tahmini_kalkis: kalkisMs || null };
    }
    async function rotaYerel(from, to) {
      const adaylar = [];
      for (const ht of s.hatlar) for (const yon of ['G', 'D']) {
        const g = ht.guzergah?.[yon]; if (!g) continue;
        const i = g.duraklar.indexOf(from), j = g.duraklar.indexOf(to);
        if (i >= 0 && j > i) adaylar.push({ ht, yon, g, i, j });
      }
      const z = kalkisHedefMs();
      return Promise.all(adaylar.map((c) => parcaKur(c, z)));
    }
    // Doğrudan hat yoksa tek aktarmalı rotalar (hat güzergâhlarından, istemci tarafında)
    async function aktarmaliBul(from, to) {
      const z = kalkisHedefMs();
      return Promise.all(RM.aktarmaliAdaylar(s.hatlar, from, to, 2).map(async (a) => {
        const p1 = await parcaKur(a.p1, z);
        const z1 = z || (p1.sonraki_sefer ? Date.parse(p1.sonraki_sefer.kalkis) : Date.now());
        const p2 = await parcaKur(a.p2, z1 + (p1.sure_dk + AKTARMA_DK) * 60e3);
        const en = [p1.en_yuksek_doluluk, p2.en_yuksek_doluluk].filter((o) => o != null), mx = en.length ? Math.max(...en) : null;
        const toplam = p1.sure_dk + p2.sure_dk + AKTARMA_DK;
        return { tip: 'aktarmali', hat_kodu: p1.hat_kodu, hat1_kodu: p1.hat_kodu, hat2_kodu: p2.hat_kodu, aktarma_durak_id: a.x, aktarma_durak_adi: durakAd(a.x),
          aktarma_bekleme_dk: AKTARMA_DK, toplam_sure_dk: toplam, sure_dk: toplam, durak_sayisi: p1.durak_sayisi + p2.durak_sayisi,
          binis_durak_id: from, inis_durak_id: to, en_yuksek_doluluk: mx, seviye: seviye(mx), sonraki_sefer: p1.sonraki_sefer, seferler: p1.seferler,
          tahmini_kalkis: p1.tahmini_kalkis, parcalar: [p1, p2], doluluk_profili: [...p1.doluluk_profili, ...p2.doluluk_profili] };
      }));
    }
    // Doğrudan hat yoksa: yakın başka bir duraktan ya da varışa yakın başka bir durağa doğrudan hat var mı?
    const dogrudanVarMi = (a, b) => s.hatlar.some((ht) => ['G', 'D'].some((y) => {
      const g = ht.guzergah?.[y]; if (!g) return false;
      const i = g.duraklar.indexOf(a), j = g.duraklar.indexOf(b); return i >= 0 && j > i;
    }));
    function alternatifOner() {
      rota.oneriBas = rota.yakin.filter((d) => d.durak_id !== rota.basDurakId && dogrudanVarMi(d.durak_id, rota.varisId))
        .map((d) => ({ durak_id: d.durak_id, durak_adi: d.durak_adi, mesafe_km: d.mesafe_km }));
      const v = s.duraklar.find((d) => d.durak_id === rota.varisId);
      rota.oneriVaris = !v ? [] : s.duraklar.filter((d) => d.durak_id !== v.durak_id && dogrudanVarMi(rota.basDurakId, d.durak_id))
        .map((d) => ({ durak_id: d.durak_id, durak_adi: d.durak_adi, mesafe_km: haversine(v.enlem, v.boylam, d.enlem, d.boylam) }))
        .filter((d) => d.mesafe_km <= 2).sort((a, b) => a.mesafe_km - b.mesafe_km).slice(0, 3);
    }
    // Hat dışı yer arama: OpenStreetMap Nominatim (yalnızca kullanıcı arama düğmesine basınca çağrılır)
    // Durak adlarının yanında, yazmayı bırakınca bir kez de Türkiye genelinde yer/adres araması yapılır
    let yerZamani = null;
    function yerOtomatik() {
      clearTimeout(yerZamani); rota.yerler = []; rota.yerHata = '';
      yerZamani = setTimeout(() => { if (rota.varisQ.trim().length >= 4) yerAra(); }, 900);
    }
    async function yerGetir(q, merkez) {
      // Başlangıç seçiliyse arama onun çevresine öncelik verir; yoksa önceliksiz (Türkiye genelinde en önemli eşleşme)
      const vb = merkez ? `&viewbox=${merkez.boylam - 0.5},${merkez.enlem + 0.4},${merkez.boylam + 0.5},${merkez.enlem - 0.4}` : '';
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&countrycodes=tr&accept-language=tr${vb}&q=${encodeURIComponent(q)}`,
        { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
      const j = await r.json();
      const yerler = j.map((x) => ({ ad: (x.name || x.display_name.split(',')[0]).trim(), ayrinti: x.display_name.split(',').slice(1, 4).join(',').trim(), enlem: +x.lat, boylam: +x.lon, tam: katla(x.display_name) }));
      // Yazılan kelimeler sonuçta geçmeli (servis eski/yabancı adlarla ilgisiz yer döndürebiliyor)
      const kelimeler = katla(q).split(/\s+/);
      return yerler.filter((y) => kelimeler.every((k) => y.tam.includes(k)));
    }
    async function yerAra() {
      const q = rota.varisQ.trim(); if (q.length < 3) return;
      rota.yerAraniyor = true; rota.yerHata = ''; rota.yerler = [];
      try {
        rota.yerler = await yerGetir(q, rota.bas);
        if (!rota.yerler.length) rota.yerHata = `“${q}” için yer bulunamadı. Haritadan nokta seçmeyi deneyin.`;
      } catch { rota.yerHata = 'Yer araması şu an çalışmıyor. Haritadan nokta seçebilirsiniz.'; }
      finally { rota.yerAraniyor = false; rota.varisAcik = true; }
    }
    // Başlangıç için yer/adres araması (Türkiye geneli)
    let basZamani = null;
    function basOtomatik() { clearTimeout(basZamani); rota.basYerler = []; rota.basHata = ''; basZamani = setTimeout(basYerAra, 900); }
    async function basYerAra() {
      const q = rota.basQ.trim(); if (q.length < 3) return;
      rota.basAraniyor = true; rota.basHata = ''; rota.basYerler = [];
      try {
        rota.basYerler = await yerGetir(q, rota.bas);
        if (!rota.basYerler.length) rota.basHata = `“${q}” için yer bulunamadı.`;
      } catch { rota.basHata = 'Yer araması şu an çalışmıyor. Haritadan nokta seçebilirsiniz.'; }
      finally { rota.basAraniyor = false; }
    }
    async function basYerSec(y) { rota.basQ = ''; rota.basYerler = []; rota.basHata = ''; rota.secimModu = null; await baslangicAyarla(y.enlem, y.boylam, y.ad, 'harita'); }
    // -------------------- Kayıtlar: Ev/İş, son rotalar, paylaşım --------------------
    const kayitOku = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) ?? v; } catch { return v; } };
    const kayitYaz = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* kota */ } };
    rota.kayitli = kayitOku('icomfort-yerler', {}); rota.son = kayitOku('icomfort-son', []);
    const basOzet = () => (rota.bas ? { ad: rota.bas.ad, enlem: rota.bas.enlem, boylam: rota.bas.boylam, kaynak: rota.bas.kaynak, durakId: rota.bas.kaynak === 'durak' ? rota.basDurakId : null } : null);
    const varisOzet = () => {
      if (rota.varisNokta) return { ad: rota.varisNokta.ad, enlem: rota.varisNokta.enlem, boylam: rota.varisNokta.boylam, nokta: true };
      const d = s.duraklar.find((x) => x.durak_id === rota.varisId); return d ? { ad: d.durak_adi, enlem: d.enlem, boylam: d.boylam, durakId: d.durak_id } : null;
    };
    function sonKaydet() {
      const b = basOzet(), v = varisOzet(); if (!b || !v || !rota.sonuc.length) return;
      const anahtar = (r) => `${r.bas.ad}>${r.varis.ad}`;
      rota.son = [{ bas: b, varis: v }, ...rota.son.filter((r) => anahtar(r) !== `${b.ad}>${v.ad}`)].slice(0, 5); kayitYaz('icomfort-son', rota.son);
    }
    function yerKaydet(tur) { const v = varisOzet(); if (!v) return; rota.kayitli = { ...rota.kayitli, [tur]: v }; kayitYaz('icomfort-yerler', rota.kayitli); }
    function varisKur(v) { if (v.nokta) varisNoktaSec(v.enlem, v.boylam, v.ad); else varisSec(v.durakId); }
    async function yereGit(tur) {
      const v = rota.kayitli[tur]; if (!v) return; varisKur(v);
      if (rota.basDurakId) rotaBul(); else rota.varisNot = `${v.ad} varış olarak seçildi. Başlangıç seçip Rota bul'a basın.`;
    }
    async function sonaGit(r) {
      if (r.bas.durakId) durakBaslangic(r.bas.durakId); else await baslangicAyarla(r.bas.enlem, r.bas.boylam, r.bas.ad, r.bas.kaynak || 'harita');
      varisKur(r.varis); await nextTick(); rotaBul();
    }
    async function paylas() {
      const b = basOzet(), v = varisOzet(), x = rota.sonuc[Math.max(rota.seciliNo, 0)]; if (!b || !v || !x) return;
      const link = !rota.varisNokta && rota.basDurakId ? `${location.origin}${location.pathname}?r=${rota.basDurakId},${rota.varisId}` : location.origin + location.pathname;
      const hat = x.tip === 'yuruyus' ? 'yürüyerek' : x.tip === 'aktarmali' ? `${x.hat1_kodu} + ${x.hat2_kodu}` : `${x.hat_kodu} hattı`;
      const metin = `iComfort rotası: ${b.ad} → ${v.ad}, ${hat}, yaklaşık ${(x.sonraki_sefer?.bekleme_dk || 0) + (x.sure_dk ?? x.toplam_sure_dk) + (x.inis_yuru_dk || 0)} dk, en yüksek doluluk ${x.en_yuksek_doluluk != null ? '%' + Math.round(x.en_yuksek_doluluk) : 'bilinmiyor'}.`;
      try {
        if (navigator.share) await navigator.share({ title: 'iComfort rotası', text: metin, url: link });
        else { await navigator.clipboard.writeText(`${metin} ${link}`); rota.varisNot = 'Rota metni ve bağlantısı panoya kopyalandı.'; }
      } catch (e) { if (e?.name !== 'AbortError') rota.varisNot = 'Paylaşım açılamadı; rotayı elle kopyalayabilirsiniz.'; }
    }
    let rotaSayac = 0;
    // Seçim değişince eski sonuçlar silinir; arama yalnızca "Rota bul" düğmesiyle yapılır
    function rotaSifirla() { s.durakElle = false; s.durakAcik = false;
      rotaSayac++; takipDurdur(); Object.assign(rota, { sonuc: [], seciliNo: -1, hata: '', saatOneri: '', oneriBas: [], oneriVaris: [], yukleniyor: false, arandi: false });
    }
    async function rotaBul() {
      rota.arandi = true;
      rota.sonuc = []; rota.seciliNo = -1; rota.hata = ''; rota.oneriBas = []; rota.oneriVaris = [];
      if (!rota.basDurakId || !rota.varisId) return;
      if (!rota.varisNokta && rota.basDurakId === rota.varisId) {
        const yakinMi = rota.bas && rota.bas.kaynak !== 'durak';
        rota.hata = `Başlangıç durağınız (${durakAd(rota.varisId)}) varış durağıyla aynı${yakinMi ? ': zaten varış durağına yakınsınız' : ''}. ${rota.yakin.length > 1 ? 'Yakın duraklar listesinden başka bir durak seçin ya da varışı değiştirin.' : 'Varışı değiştirin.'}`;
        return;
      }
      const rotaGetir = async (from, to) => {
        let l;
        // Sunucunun aktarmalı sonucu farklı biçimde (parcalar yok): yalnızca doğrudan olanlar alınır, aktarma aşağıda hesaplanır.
        // Kalkış saati seçiliyse sunucu yerine tarayıcıdaki hesap kullanılır.
        try { l = kalkisHedefMs() ? await rotaYerel(from, to) : (await api('GET', `/routes?from=${from}&to=${to}`)).filter((x) => x.tip !== 'aktarmali').map(rotaNormal); }
        catch (e) { if (![404, 405, 501].includes(e.durum)) throw e; l = await rotaYerel(from, to); }
        return l.length ? l : aktarmaliBul(from, to);
      };
      const noktadan = !!rota.bas && rota.bas.kaynak !== 'durak';   // başlangıç bir konum/nokta: yürüyüş rotası da hesaplanabilir
      // Varış toplu taşıma ağının (İstanbul) dışındaysa da yalnızca yürüyüş hesaplanır
      const varisUzak = !!rota.varisNokta && Math.min(...s.duraklar.map((d) => haversine(rota.varisNokta.enlem, rota.varisNokta.boylam, d.enlem, d.boylam))) > 5;
      const agDisi = (noktadan && (rota.yakin[0]?.mesafe_km ?? 0) > 5) || varisUzak;
      let adaylar = [];
      if (rota.varisNokta && !agDisi) {
        const n = rota.varisNokta;
        adaylar = s.duraklar.map((d) => ({ d, km: haversine(n.enlem, n.boylam, d.enlem, d.boylam) })).sort((a, b) => a.km - b.km)
          .filter((x, i) => i === 0 || x.km <= 1.5).slice(0, 4).filter((x) => x.d.durak_id !== rota.basDurakId);
        if (!adaylar.length && !noktadan) { rota.hata = 'Varış noktası başlangıç durağınıza çok yakın; yürüyerek gidebilirsiniz.'; return; }
      }
      // Konum toplu taşıma ağının dışındaysa (>5 km) yalnızca yürüyüş; ağ içinde de nokta varışta yürüyüş seçeneği eklenir
      if (agDisi && !rota.varisNokta) { rota.hata = 'Konumunuz toplu taşıma ağımızın dışında. Varış olarak bir yer arayın ya da haritadan nokta seçin; yürüyüş rotası verilir.'; return; }
      const kimlik = ++rotaSayac; rota.yukleniyor = true;
      try {
        let liste;
        let yuruyusRotasi = null;
        if (rota.bas && rota.varisNokta && (noktadan || varisUzak)) {
          const y = await yuruGetir(rota.bas.enlem, rota.bas.boylam, rota.varisNokta.enlem, rota.varisNokta.boylam), c = y.secenekler[0];
          yuruyusRotasi = { tip: 'yuruyus', hat_kodu: 'Yürü', yuru: y, sure_dk: c.sure_dk, mesafe_m: c.mesafe_m, durak_sayisi: 0, en_yuksek_doluluk: null, seviye: null, sonraki_sefer: null, binis_durak_id: null, inis_durak_id: null };
        }
        if (agDisi) liste = [yuruyusRotasi];
        else if (rota.varisNokta) {
          const parca = await Promise.all(adaylar.map(async (a) => {
            try { return (await rotaGetir(rota.basDurakId, a.d.durak_id)).map((x) => ({ ...x, inis_yuru_m: Math.round(a.km * 1300), inis_yuru_dk: Math.max(Math.ceil(a.km * 1300 / 80), 1) })); } catch { return []; }
          }));
          liste = parca.flat();
        } else liste = await rotaGetir(rota.basDurakId, rota.varisId);
        if (yuruyusRotasi && !agDisi) liste = [...liste, yuruyusRotasi];
        if (kimlik !== rotaSayac) return;
        // Başlangıç bir noktaysa biniş durağına yürüme süresi de toplama girer
        const basKm = noktadan ? rota.yakin.find((d) => d.durak_id === rota.basDurakId)?.mesafe_km ?? 0 : 0, basYuru = Math.ceil(basKm * 1300 / 80);
        const toplam = (x) => x.tip === 'yuruyus' ? x.sure_dk : basYuru + (x.sonraki_sefer ? x.sonraki_sefer.bekleme_dk : x.tahmini_kalkis ? 0 : 999) + (x.sure_dk ?? x.toplam_sure_dk ?? 0) + (x.inis_yuru_dk || 0);
        // Yürümekten uzun süren hat önerilmez (ör. ters yöndeki durağa yürütüp geri getiren)
        if (yuruyusRotasi) liste = liste.filter((x) => x.tip === 'yuruyus' || toplam(x) < yuruyusRotasi.sure_dk);
        // Tercih: hızlı = yalnızca süre; dengeli/rahat = %50 üstü dolulukta her puan için ek ceza
        const ceza = { hizli: 0, dengeli: 0.3, rahat: 1 }[rota.tercih] ?? 0.3;
        const puan = (x) => toplam(x) + ceza * Math.max((x.en_yuksek_doluluk ?? 50) - 50, 0);
        rota.sonuc = liste.sort((a, b) => puan(a) - puan(b) || toplam(a) - toplam(b)).slice(0, 3);
        const ron = rota.sonuc.map((x) => x.en_yuksek_doluluk ?? 999), rk = ron.indexOf(Math.min(...ron));
        rota.rahatNo = rk > 0 && ron[rk] < ron[0] ? rk : -1;
        rota.rahatFark = rota.rahatNo > 0 ? { dk: toplam(rota.sonuc[rk]) - toplam(rota.sonuc[0]), oran: Math.round(ron[0] - ron[rk]) } : null;
        sonKaydet();
        saatOnerisiYukle(rota.sonuc[0]).catch(() => { rota.saatOneri = ''; });
        if (rota.sonuc.length === 1) rotaSec(0); else if (rota.sonuc.length) rotaSigdir(rota.sonuc[0]);
        if (!rota.sonuc.length) alternatifOner();
      } catch (e) { if (kimlik === rotaSayac) rota.hata = gorunum.cevrimici ? `Rota hesaplanamadı (${e.message}). Biraz sonra “Rotayı yeniden bul”a basın.` : 'İnternet bağlantısı yok. Bağlantı gelince “Rotayı yeniden bul”a basın.'; }
      finally { if (kimlik === rotaSayac) rota.yukleniyor = false; }
    }
    const rotaParcalari = (x) => (!x ? [] : x.tip === 'aktarmali' ? x.parcalar || [] : [x]);
    function parcaDuraklari(x) {
      const g = s.hatlar.find((y) => y.hat_kodu === x.hat_kodu)?.guzergah?.[x.yon]; if (!g) return [];
      const i = g.duraklar.indexOf(x.binis_durak_id), j = g.duraklar.indexOf(x.inis_durak_id);
      return i >= 0 && j > i ? g.duraklar.slice(i, j + 1) : [];
    }
    const rotaDuraklari = (x) => rotaParcalari(x).flatMap(parcaDuraklari).filter((id, k, a) => k === 0 || id !== a[k - 1]);

    // -------------------- Yürüyüş: başlangıç noktasından biniş durağına --------------------
    // OpenStreetMap yaya yönlendirme servisinden (routing.openstreetmap.de) sokak sokak yol alınır.
    // Yalnızca kullanıcı bir başlangıç noktası seçince çağrılır; ulaşılamazsa kuş uçuşundan tahmin edilir.
    const yuruOnbellek = new Map();
    // Yürüyüş çizgisinin vapurla geçilen kısmını düz, turkuaz çizgiyle üstten boyar
    function vapurCiz(y, ip) {
      for (const g of y?.vapur_geo || []) {
        L.polyline(g, { ...ip, color: '#fff', weight: 10, opacity: 1 }).addTo(rotaKatmani);
        L.polyline(g, { ...ip, color: '#0aa3a3', weight: 5 }).addTo(rotaKatmani);
        L.circleMarker(g[Math.floor(g.length / 2)], { ...ip, radius: 4, color: '#0aa3a3', fillOpacity: 1 })
          .bindTooltip('Vapur', { className: 'stoplabel', direction: 'top', permanent: true }).addTo(rotaKatmani);
      }
    }
    const EYLEM = { 'slight left': 'Hafif sola dön', 'slight right': 'Hafif sağa dön', 'sharp left': 'Keskin sola dön', 'sharp right': 'Keskin sağa dön',
      left: 'Sola dön', right: 'Sağa dön', straight: 'Düz devam et', uturn: 'Geri dön' };
    // Yaya servisi vapur seferlerini de yol sayar; onlar yürüme değildir, ayrı gösterilir
    const VAPUR_KMH = 15, VAPUR_BEKLEME_DK = 10;
    const yuruEylem = (st) => st.mode === 'ferry' ? 'Vapura bin' : st.maneuver.type === 'depart' ? 'Yola çık' : st.maneuver.type === 'arrive' ? 'Varış' :
      (EYLEM[st.maneuver.modifier] || 'Devam et');
    const yuruTahmin = (km) => ({ kaynak: 'tahmin', secenekler: [{ mesafe_m: Math.round(km * 1300), sure_dk: Math.max(Math.ceil(km * 1300 / 80), 1), donus: null, adimlar: [], geo: [] }] });
    async function yuruGetir(lat1, lng1, lat2, lng2) {
      const km = haversine(lat1, lng1, lat2, lng2);
      const anahtar = [lat1, lng1, lat2, lng2].map((v) => (+v).toFixed(5)).join(',');
      if (yuruOnbellek.has(anahtar)) return yuruOnbellek.get(anahtar);
      let sonuc;
      try {
        const r = await fetch(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson&steps=true&alternatives=true`,
          { signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
        const j = await r.json();
        if (j.code !== 'Ok' || !j.routes?.length) throw new Error('yol yok');
        const sec = j.routes.slice(0, 3).map((x) => {
          // Adı olmayan 25 m altı kısa parçalar bir sonraki adıma katılır (liste okunaklı kalsın)
          const adimlar = []; let tasan = 0;
          for (const st of (x.legs[0]?.steps || []).filter((y) => y.maneuver.type !== 'arrive' && y.distance >= 1)) {
            if (st.mode !== 'ferry' && !st.name && st.distance < 25) { tasan += st.distance; continue; }
            adimlar.push({ eylem: yuruEylem(st), ad: st.name || '', mesafe_m: Math.round(st.distance + tasan) }); tasan = 0;
          }
          const vapurAdim = (x.legs[0]?.steps || []).filter((y) => y.mode === 'ferry');
          const vapur_m = vapurAdim.reduce((t, y) => t + y.distance, 0), vapurSn = vapurAdim.reduce((t, y) => t + y.duration, 0);
          const vapurDk = vapur_m ? vapur_m / 1000 / VAPUR_KMH * 60 + VAPUR_BEKLEME_DK : 0;
          return { mesafe_m: Math.round(x.distance - vapur_m), vapur_m: Math.round(vapur_m), vapur_ad: [...new Set(vapurAdim.map((y) => y.name).filter(Boolean))].join(', '),
            vapur_geo: vapurAdim.map((y) => y.geometry.coordinates.map(([ln, lt]) => [lt, ln])),
            sure_dk: Math.max(Math.round((x.duration - vapurSn) / 60 + vapurDk), 1), donus: adimlar.filter((a) => a.eylem !== 'Devam et' && a.eylem !== 'Yola çık').length,
            adimlar, geo: x.geometry.coordinates.map(([ln, lt]) => [lt, ln]) };
        }).sort((a, b) => a.sure_dk - b.sure_dk);
        sonuc = { kaynak: 'servis', secenekler: sec };
      } catch { sonuc = yuruTahmin(km); }
      yuruOnbellek.set(anahtar, sonuc);
      return sonuc;
    }
    async function yuruyusYukle() {
      rota.yuruyus = null; rota.yuruSec = 0;
      const bd = s.duraklar.find((d) => d.durak_id === rota.basDurakId);
      if (!rota.bas || rota.bas.kaynak === 'durak' || !bd || !rota.varisId) return;   // varış seçilmeden yol tarifi verilmez
      if ((rota.yakin[0]?.mesafe_km ?? 0) > 5) return;   // en yakın durak çok uzak: oraya yürünmez
      const bas = { ...rota.bas }, id = rota.basDurakId;
      const sonuc = await yuruGetir(bas.enlem, bas.boylam, bd.enlem, bd.boylam);
      if (rota.basDurakId === id && rota.bas && rota.bas.enlem === bas.enlem && rota.bas.boylam === bas.boylam) rota.yuruyus = sonuc;
    }
    // Son yürüyüş: inilen duraktan varış noktasına
    async function yuruSonYukle() {
      rota.yuruSon = null; rota.yuruSonSec = 0;
      const x = secili.value, n = rota.varisNokta; if (!x || !n) return;
      if (x.tip === 'yuruyus') { rota.yuruSon = x.yuru; return; }
      if (x.tip === 'aktarmali') return;
      const d = s.duraklar.find((y) => y.durak_id === x.inis_durak_id); if (!d) return;
      const sonuc = await yuruGetir(d.enlem, d.boylam, n.enlem, n.boylam);
      if (secili.value === x && rota.varisNokta === n) rota.yuruSon = sonuc;
    }
    const yuruSonSecili = () => rota.yuruSon?.secenekler?.[rota.yuruSonSec] || null;
    const yuruSecili = () => rota.yuruyus?.secenekler?.[rota.yuruSec] || null;
    const dkYaz = (d) => (d < 90 ? `${d} dk` : `${Math.floor(d / 60)} sa ${d % 60} dk`);
    const metreYaz = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : m + ' m');
    const yuruOzet = (y) => `yaklaşık ${dkYaz(y.sure_dk)} · ${metreYaz(y.mesafe_m)}${y.vapur_m ? ' yürüme + ' + metreYaz(y.vapur_m) + ' vapur' : ''}`;
    function yuruPaneli(y = rota.yuruyus, secNo = rota.yuruSec, secYaz = (k) => { rota.yuruSec = k; }) { if (!y) return h('p', { class: 'note' }, 'Yürüyüş yolu hesaplanıyor…');
      const sec = y.secenekler;
      const kisa = sec[0], az = sec.reduce((m, x) => (x.donus != null && (m.donus == null || x.donus < m.donus) ? x : m), sec[0]);
      const etiket = (x, k) => `${k === 0 ? 'En kısa' : az === x ? 'Daha az dönüşlü' : 'Alternatif ' + k} · ${yuruOzet(x)}${x.donus != null ? ' · ' + x.donus + ' dönüş' : ''}`;
      const c = y.secenekler[secNo];
      return h('div', { class: 'yuru' }, [
        c?.vapur_m ? h('p', { class: 'note', role: 'status' }, `Bu yolda vapura binmeniz gerekiyor${c.vapur_ad ? ' (' + c.vapur_ad + ')' : ''}; denizden yürünmez. Vapur saatleri verimizde yok, süre tahminidir.`) : null,
        y.kaynak === 'tahmin' ? h('p', { class: 'note' }, `Sokak bilgisi alınamadı. Kuş uçuşu mesafeden tahmin: ${yuruOzet(c)}.`) : null,
        sec.length > 1 ? h('div', { class: 'rota-dugmeler', role: 'radiogroup', 'aria-label': 'Yürüyüş seçenekleri' }, sec.map((x, k) =>
          h('button', { class: 'mini', role: 'radio', 'aria-checked': String(k === secNo), 'aria-pressed': String(k === secNo), onClick: () => secYaz(k) }, etiket(x, k)))) : null,
        c && c.adimlar.length && sesVar ? h('button', { class: 'mini', 'aria-pressed': String(rota.okuyor), onClick: () => oku(yuruMetni(c)) }, rota.okuyor ? 'Durdur' : 'Sesli yürüyüş tarifi') : null,
        h('p', { class: 'note' }, y.kaynak === 'servis' ? 'Dönüş dönüş tarifi sesli olarak okunur. Sokakların kalabalığı ölçülmediği için seçenekler yalnızca mesafe ve dönüş sayısına göre karşılaştırılır.' : 'Gerçek yol yerine tahmin gösteriliyor.'),
      ]);
    }

    // -------------------- Adım adım yol tarifi --------------------
    function adimlariKur(x) {
      if (x?.tip === 'yuruyus') {
        const vn = rota.varisNokta, ys = yuruSonSecili() || x.yuru.secenekler[0];
        return [{ tip: 'yuruSon', durakId: null, baslik: `${vn?.ad || 'Varış noktası'} noktasına yürü`, ayrinti: yuruOzet(ys) + (x.yuru.kaynak === 'tahmin' ? ' (tahmini)' : '') },
          { tip: 'var', durakId: null, baslik: 'Vardın', ayrinti: `${vn?.ad || 'Varış noktası'} noktasındasın` }];
      }
      const parcalar = rotaParcalari(x); if (!parcalar.length) return [];
      const a = [], vn = rota.varisNokta;
      parcalar.forEach((p, pk) => {
        const ids = parcaDuraklari(p); if (ids.length < 2) return;
        const dolu = Object.fromEntries((p.doluluk_profili || []).map((q) => [q.durak_id, q.oran]));
        const dl = (id) => (dolu[id] != null ? `doluluk %${Math.round(dolu[id])} · ${seviye(dolu[id])}` : 'doluluk verisi yok');
        const bin = ids[0], son = ids.at(-1), sf = p.sonraki_sefer, bd = s.duraklar.find((d) => d.durak_id === bin);
        if (pk === 0 && rota.bas && rota.bas.kaynak !== 'durak' && bd)
          a.push({ tip: 'yuru', durakId: bin, baslik: `${durakAd(bin)} durağına yürü`, ayrinti: yuruSecili() ? yuruOzet(yuruSecili()) + (rota.yuruyus.kaynak === 'tahmin' ? ' (tahmini)' : '') : `${mesafeYaz(haversine(rota.bas.enlem, rota.bas.boylam, bd.enlem, bd.boylam))} (kuş uçuşu)` });
        const sonrakiler = (p.seferler || []).slice(1).map((q) => `${saatYaz(q.kalkis)}${q.oran != null ? ' (%' + Math.round(q.oran) + ')' : ''}`);
        const saat = p.tahmini_kalkis ? `Yaklaşık ${saatYaz(p.tahmini_kalkis)}${pk ? ' (aktarma sonrası)' : ''} · geçmiş ortalamaya göre ${dl(bin)}`
          : sf ? `${saatYaz(sf.kalkis)} seferi · ${sf.bekleme_dk === 0 ? 'şimdi' : sf.bekleme_dk + ' dk sonra'} · ${dl(bin)}${sonrakiler.length ? ' · sonrakiler: ' + sonrakiler.join(', ') : ''}` : 'Önümüzdeki 90 dakikada sefer görünmüyor';
        a.push({ tip: 'bekle', durakId: bin, hat: p.hat_kodu, seferler: p.seferler, baslik: `${pk ? 'Aktarma: ' : ''}${durakAd(bin)} durağında ${p.hat_kodu} hattını bekle`, ayrinti: saat });
        a.push({ tip: 'bin', durakId: bin, hat: p.hat_kodu, sefer: sf ? { sefer_id: sf.sefer_id, varis: sf.kalkis } : null, baslik: `${p.hat_kodu} hattına bin, ${p.durak_sayisi} durak git`, ayrinti: `${hedef(p.hat_kodu, p.yon) || 'son durak'} yönü · yaklaşık ${p.sure_dk} dk · en kalabalık yer %${Math.round(p.en_yuksek_doluluk ?? 0)} (${p.seviye})` });
        const sonParca = pk === parcalar.length - 1;
        a.push({ tip: 'in', durakId: son, baslik: `${durakAd(son)} durağında in${sonParca ? '' : ' (aktarma)'}`, ayrinti: dl(son) });
        if (sonParca) {
          const sd = s.duraklar.find((d) => d.durak_id === son);
          if (vn && sd) {
            const ys = yuruSonSecili();
            a.push({ tip: 'yuruSon', durakId: son, baslik: `${vn.ad} noktasına yürü`, ayrinti: ys ? yuruOzet(ys) + (rota.yuruSon.kaynak === 'tahmin' ? ' (tahmini)' : '') : `${mesafeYaz(haversine(sd.enlem, sd.boylam, vn.enlem, vn.boylam))} (kuş uçuşu)` });
            a.push({ tip: 'var', durakId: son, baslik: 'Vardın', ayrinti: `${vn.ad} noktasındasın` });
          } else a.push({ tip: 'var', durakId: son, baslik: 'Vardın', ayrinti: `${durakAd(son)} durağındasın` });
        }
      });
      return a;
    }
    const adimlar = computed(() => adimlariKur(secili.value));
    function adimSec(k, oto = false) {
      const n = adimlar.value.length; if (!n) return;
      if (!oto) rota.elleSon = Date.now();   // elle gezerken otomatik ilerleme 20 sn bekler
      rota.adim = Math.min(Math.max(k, 0), n - 1);
      const a = adimlar.value[rota.adim], d = s.duraklar.find((y) => y.durak_id === a?.durakId);
      if (d && harita) harita.panTo([d.enlem, d.boylam], { animate: !azHareket });
      if (oto && a?.tip === 'in') uyar(`${durakAd(a.durakId)} durağındasınız, şimdi inin.`);
      if (rota.uyari && !rota.uyari.startsWith('Rotadan')) rota.uyari = '';
    }
    const adimGit = (d) => adimSec(rota.adim + d);
    // Uyarı: ekranda gösterir, titreşir ve (ses açıksa) okur
    function uyar(metin) {
      rota.uyari = metin;
      try { navigator.vibrate?.([300, 120, 300]); } catch { /* destek yok */ }
      if (sesVar && !rota.okuyor) oku(metin);
    }
    let takipKimlik = null, uyanik = null, uzakSayac = 0; const uyarilan = new Set();
    async function uyanikTut(ac) {   // takip sırasında ekran kapanmasın (destekleyen tarayıcılarda)
      try { if (ac) uyanik = await navigator.wakeLock?.request('screen'); else { await uyanik?.release(); uyanik = null; } } catch { /* izin yok */ }
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rota.takip) uyanikTut(true); });
    function takipDurdur(elle = false) {
      if (takipKimlik != null) { navigator.geolocation?.clearWatch(takipKimlik); takipKimlik = null; }
      rota.takip = false; rota.canli = null; uzakSayac = 0; uyarilan.clear(); uyanikTut(false); komutKapat();
      if (elle) rota.takipKapali = true;
    }
    // Konum anlık izlenir; yaklaşılan durağa/noktaya göre ileri adıma otomatik geçilir (geriye gitmez)
    function konumGeldi(p) {
      const la = p.coords.latitude, ln = p.coords.longitude; rota.canli = { enlem: la, boylam: ln };
      const ad = adimlar.value, vn = rota.varisNokta; if (!ad.length) return;
      const ids = rotaDuraklari(secili.value), nok = (id) => s.duraklar.find((y) => y.durak_id === id);
      // B3: rotadan sapma (yürüyüş yolları ve duraklar arası hat çizgisi)
      const cizgiler = [yuruSecili()?.geo, ids.map(nok).filter(Boolean).map((d) => [d.enlem, d.boylam]), yuruSonSecili()?.geo].filter((c) => c?.length);
      const sapma = cizgiler.length ? Math.min(...cizgiler.map((c) => RM.sapmaKm(la, ln, c))) : 0;
      if (sapma > 0.5) { if (++uzakSayac >= 3 && !rota.uyari.startsWith('Rotadan')) rota.uyari = `Rotadan yaklaşık ${Math.round(sapma * 1000)} m uzaklaştınız.`; }
      else { uzakSayac = 0; if (rota.uyari.startsWith('Rotadan')) rota.uyari = ''; }
      // B2: araçtayken inilecek duraktan önceki durağa yaklaşınca hazırlık uyarısı
      const mevcut = ad[rota.adim], sonraki = ad[rota.adim + 1];
      if (mevcut?.tip === 'bin' && sonraki?.tip === 'in') {
        const k = ids.lastIndexOf(sonraki.durakId), onceki = nok(ids[k - 1]);
        if (onceki && !uyarilan.has(sonraki.durakId) && haversine(la, ln, onceki.enlem, onceki.boylam) < 0.3) { uyarilan.add(sonraki.durakId); uyar(`Bir sonraki durak sizin durağınız: ${durakAd(sonraki.durakId)}. İnmeye hazırlanın.`); }
      }
      if (Date.now() - rota.elleSon < 20000) return;
      let hedef = -1;
      if (vn && haversine(la, ln, vn.enlem, vn.boylam) < 0.05) hedef = ad.length - 1;
      else {
        let en = null, ek = 0.2;
        for (const st of ids) {
          const d = nok(st); if (!d) continue;
          const km = haversine(la, ln, d.enlem, d.boylam);
          if (km < ek) { ek = km; en = st; }
        }
        if (en != null) hedef = ad.findIndex((a, i) => a.durakId === en && i > rota.adim);
      }
      if (hedef > rota.adim) adimSec(hedef, true);
    }
    function takipBaslat() {
      if (rota.takip) return;
      rota.takipHata = '';
      if (!navigator.geolocation) { rota.takipHata = 'Bu tarayıcı konum almayı desteklemiyor, adımları elle ilerletin.'; return; }
      rota.takip = true; uyanikTut(true);
      takipKimlik = navigator.geolocation.watchPosition(konumGeldi,
        (e) => { rota.takipHata = e.code === 1 ? 'Konum izni verilmedi, adımları elle ilerletin.' : 'Konum alınamadı, adımları elle ilerletin.'; takipDurdur(true); },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    }
    function takipDegistir() { if (rota.takip) takipDurdur(true); else { rota.takipKapali = false; takipBaslat(); } }
    // C1: sesle komut (sonraki, önceki, tekrar, sus)
    let komutTanima = null;
    function komutKapat() { rota.komut = false; try { komutTanima?.abort(); } catch { /* kapalı */ } komutTanima = null; }
    function okuAdim() {
      const ge = adimlar.value[rota.adim]; if (!ge) return;
      const y = ge.tip === 'yuru' ? yuruSecili() : ge.tip === 'yuruSon' ? yuruSonSecili() : null;
      oku(adimMetni(ge, rota.adim, adimlar.value.length) + (y ? ' ' + yuruMetni(y) : ''));
    }
    function komutDegistir() {
      if (!SesTanima) return;
      if (rota.komut) { komutKapat(); return; }
      const t = new SesTanima(); t.lang = 'tr-TR'; t.continuous = true; t.interimResults = false;
      komutTanima = t; rota.komut = true; rota.takipHata = '';
      t.onresult = (e) => {
        const m = katla(e.results[e.results.length - 1][0].transcript);
        if (/sonraki|ileri|devam/.test(m)) adimGit(1);
        else if (/onceki|geri/.test(m)) adimGit(-1);
        else if (/tekrar|oku|soyle/.test(m)) okuAdim();
        else if (/\b(sus|sessiz|durdur)\b/.test(m)) { try { speechSynthesis.cancel(); } catch { /* yok */ } rota.okuyor = false; }
      };
      t.onerror = (e) => { if (['not-allowed', 'service-not-allowed'].includes(e.error)) { rota.takipHata = 'Mikrofon izni verilmedi.'; komutKapat(); } };
      t.onend = () => { if (rota.komut && komutTanima === t) { try { t.start(); } catch { komutKapat(); } } };
      try { t.start(); } catch { komutKapat(); }
    }

    // Yürüyüşün sokak sokak tarifi yalnızca sesli okunur: "120 metre sonra sağa dön"
    const yuruMetni = (c) => {
      const ad = c.adimlar; if (!ad.length) return `Yaklaşık ${c.mesafe_m} metre yürüyün.`;
      return ad.map((a, k) => (a.eylem === 'Vapura bin' ? `Vapura binin${a.ad ? ', ' + a.ad : ''}.` : k === 0 ? `${a.ad ? a.ad + ' üzerinde ' : ''}${a.mesafe_m} metre yürüyün.` : `${a.eylem.toLocaleLowerCase('tr')}${a.ad ? ', ' + a.ad : ''}, ${a.mesafe_m} metre yürüyün.`)).join(' ') + ' Varış noktasına ulaştınız.';
    };
    const adimMetni = (a, i, n) => `${i + 1}. adım, toplam ${n}. ${a.baslik}. ${a.ayrinti}.`;
    function haritaGit(lat, lng, zoom = 15) { if (harita) harita.setView([lat, lng], zoom, { animate: !azHareket }); }
    // Başlangıç, varış ve rotanın tamamı görünecek şekilde haritayı yaklaştırır
    function rotaSigdir(x) {
      if (!harita) return;
      const nk = [];
      if (rota.bas) nk.push([rota.bas.enlem, rota.bas.boylam]);
      if (rota.varisNokta) nk.push([rota.varisNokta.enlem, rota.varisNokta.boylam]);
      else { const v = s.duraklar.find((d) => d.durak_id === rota.varisId); if (v) nk.push([v.enlem, v.boylam]); }
      if (x && x.tip !== 'yuruyus') for (const id of rotaDuraklari(x)) { const d = s.duraklar.find((y) => y.durak_id === id); if (d) nk.push([d.enlem, d.boylam]); }
      if (x?.tip === 'yuruyus') for (const q of (x.yuru.secenekler[0]?.geo || []).filter((_, i) => i % 10 === 0)) nk.push(q);
      if (nk.length > 1) harita.fitBounds(L.latLngBounds(nk).pad(0.2), { animate: !azHareket, maxZoom: 16 });
      else if (nk.length) harita.setView(nk[0], 15, { animate: !azHareket });
    }
    function rotaSec(n) {
      rota.seciliNo = rota.seciliNo === n ? -1 : n; rota.adim = 0; takipDurdur(); rota.uyari = ''; rota.yuruSon = null; if (rota.seciliNo >= 0) { nextTick(yuruSonYukle); if (!rota.takipKapali) takipBaslat(); }
      nextTick(() => { if (secili.value) rotaSigdir(secili.value); });
    }

    // -------------------- Sesli yardım (tarayıcının hazır özellikleri) --------------------
    const sesVar = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
    const SesTanima = window.SpeechRecognition || window.webkitSpeechRecognition;
    const SEVIYE_SES = { 'Boş': 'boş', 'Rahat': 'rahat', 'Kalabalık': 'kalabalık', 'Çok Kalabalık': 'çok kalabalık' };
    function oku(metin) {
      if (!sesVar) return;
      if (rota.okuyor) { speechSynthesis.cancel(); rota.okuyor = false; return; }
      const u = new SpeechSynthesisUtterance(metin); u.lang = 'tr-TR'; u.rate = rota.sesHiz || 1;
      const secilen = rota.sesAd ? speechSynthesis.getVoices().find((x) => x.name === rota.sesAd) : null;
      const v = secilen || speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().startsWith('tr'));
      if (v) { u.voice = v; u.lang = v.lang; }
      u.onend = u.onerror = () => { rota.okuyor = false; };
      rota.okuyor = true; speechSynthesis.speak(u);
    }
    // Ses ayarları (hız ve ses/dil): tarayıcıda saklanır, yürüyüş tarifi ve adım okumada kullanılır
    rota.sesHiz = kayitOku('icomfort-ses-hiz', 1); rota.sesAd = kayitOku('icomfort-ses-ad', ''); rota.sesler = [];
    if (sesVar) {
      const yukle = () => { rota.sesler = speechSynthesis.getVoices().map((v) => ({ ad: v.name, dil: v.lang })); };
      yukle(); try { speechSynthesis.addEventListener('voiceschanged', yukle); } catch { /* eski tarayıcı */ }
    }
    function sesAyariPaneli() {
      if (!sesVar) return null;
      const tr = rota.sesler.filter((v) => v.dil?.toLowerCase().startsWith('tr')), diger = rota.sesler.filter((v) => !v.dil?.toLowerCase().startsWith('tr'));
      const sec = (v) => h('option', { value: v.ad, selected: rota.sesAd === v.ad }, `${v.ad} (${v.dil})`);
      return h('details', { class: 'ses-ayar' }, [h('summary', 'Ses ayarları'),
        h('label', ['Ses ve dil', h('select', { onChange: (e) => { rota.sesAd = e.target.value; kayitYaz('icomfort-ses-ad', rota.sesAd); } }, [
          h('option', { value: '', selected: !rota.sesAd }, 'Otomatik (Türkçe)'), ...tr.map(sec), ...diger.map(sec)])]),
        h('label', [`Konuşma hızı: ${Number(rota.sesHiz).toFixed(1).replace('.', ',')}×`, h('input', { type: 'range', min: '0.6', max: '1.6', step: '0.1', value: rota.sesHiz,
          onInput: (e) => { rota.sesHiz = +e.target.value; kayitYaz('icomfort-ses-hiz', rota.sesHiz); } })]),
        h('button', { class: 'mini', type: 'button', onClick: () => { if (rota.okuyor) speechSynthesis.cancel(); rota.okuyor = false; oku('Bu, ses ayarınızın örneğidir. Yüz metre sonra sağa dönün.'); } }, 'Dene')]);
    }
    function rotaMetni(x) {
      if (x.tip === 'aktarmali') return `${x.hat1_kodu} hattına binin, ${x.aktarma_durak_adi} durağında ${x.hat2_kodu} hattına aktarma yapın. Toplam yaklaşık ${x.toplam_sure_dk} dakika.`;
      const bekle = x.sonraki_sefer ? (x.sonraki_sefer.bekleme_dk === 0 ? 'Sefer şimdi kalkıyor.' : `Sonraki sefer ${x.sonraki_sefer.bekleme_dk} dakika sonra.`) : 'Önümüzdeki 90 dakikada sefer görünmüyor.';
      const yog = x.en_yuksek_doluluk != null ? ` Yolculuk boyunca tahmini en yüksek doluluk ${SEVIYE_SES[x.seviye] || x.seviye}.` : '';
      return `${durakAd(x.binis_durak_id)} durağından ${x.hat_kodu} hattına binin, ${durakAd(x.inis_durak_id)} durağında inin. ${x.durak_sayisi} durak, yaklaşık ${x.sure_dk} dakika. ${bekle}${yog}`;
    }
    const yakinMetni = () => {
      const y = rota.yakin.slice(0, 3);
      return y.length ? 'En yakın duraklar: ' + y.map((d) => `${d.durak_adi}, ${mesafeSes(d.mesafe_km)}`).join('. ') + '.' : 'Yakında durak bulunamadı.';
    };
    let dinleyici = null, dinleZaman = null;
    function dinleBitir() { clearTimeout(dinleZaman); try { dinleyici?.abort(); } catch { /* zaten kapalı */ } dinleyici = null; rota.dinliyor = false; }
    function dinle() {
      if (!SesTanima) return;
      if (rota.dinliyor) { dinleBitir(); return; }   // ikinci basış dinlemeyi kapatır
      rota.sesHata = '';
      const t = new SesTanima(); t.lang = 'tr-TR'; t.interimResults = false; t.maxAlternatives = 1;
      dinleyici = t; rota.dinliyor = true;
      dinleZaman = setTimeout(dinleBitir, 8000);     // konuşma gelmezse 8 sn sonra kendiliğinden kapanır
      t.onresult = (e) => {
        const metin = e.results[0][0].transcript.replace(/[.,!?]/g, '').replace(/\s+(durağı|durağına|durak|iskelesi)$/i, '').trim();
        rota.varisQ = metin; rota.varisAcik = true;
        let es = varisEslesen.value;
        if (!es.length) { const kelime = metin.split(/\s+/).filter((k) => k.length >= 4).sort((a, b) => b.length - a.length)[0]; if (kelime) { rota.varisQ = kelime; es = varisEslesen.value; } }
        if (es.length === 1) varisSec(es[0].durak_id);
        else if (!es.length) rota.sesHata = `"${metin}" ile eşleşen durak bulunamadı.`;
      };
      t.onerror = (e) => { rota.sesHata = ['not-allowed', 'service-not-allowed'].includes(e.error) ? 'Mikrofon izni verilmedi.' : e.error === 'no-speech' ? 'Anlayamadım, tekrar deneyin.' : 'Ses tanıma çalışmadı.'; };
      t.onend = () => { clearTimeout(dinleZaman); if (dinleyici === t) dinleyici = null; rota.dinliyor = false; };
      try { t.start(); } catch { dinleBitir(); }
    }

    // -------------------- Erişilebilirlik: yüksek kontrast, basit mod --------------------
    const gorunum = reactive({ kontrast: localStorage.getItem('icomfort-kontrast') === '1', basit: localStorage.getItem('icomfort-basit') === '1', cevrimici: navigator.onLine });
    function gorunumUygula() {
      document.documentElement.classList.toggle('kontrast', gorunum.kontrast); document.documentElement.classList.toggle('basit', gorunum.basit);
      try { localStorage.setItem('icomfort-kontrast', gorunum.kontrast ? '1' : '0'); localStorage.setItem('icomfort-basit', gorunum.basit ? '1' : '0'); } catch { /* kota */ }
    }
    function gorunumDegistir(k) {
      gorunum[k] = !gorunum[k];
      if (k === 'basit' && gorunum.basit && s.yaziBoyu < 1) { s.yaziBoyu = 1; yaziUygula(); }
      if (k === 'basit' && gorunum.basit && s.sekme !== 'yolculuk') sekmeSec('yolculuk');
      gorunumUygula();
    }
    gorunumUygula();
    addEventListener('online', () => { gorunum.cevrimici = true; }); addEventListener('offline', () => { gorunum.cevrimici = false; });

    // -------------------- Erişilebilirlik: yazı boyutu --------------------
    const YAZI = [1, 1.15, 1.3, 1.5];
    function yaziUygula() { document.documentElement.style.setProperty('--yb', YAZI[s.yaziBoyu]); try { localStorage.setItem('icomfort-yazi', s.yaziBoyu); } catch {} }
    function yaziDegistir(d) { s.yaziBoyu = Math.min(Math.max(s.yaziBoyu + d, 0), 3); yaziUygula(); }
    yaziUygula();

    async function favoriDegistir() {
      if (!s.kullanici) { s.giris.acik = true; return; }
      try {
        if (favMi.value) await api('DELETE', `/favorites/${favMi.value.favori_id}`);
        else await api('POST', '/favorites', { durak_id: s.durakId, hat_id: s.hatId });
        s.favoriler = await api('GET', '/favorites');
      } catch (e) { s.hata = e.message; }
    }
    async function girisYap(ev) {
      ev?.preventDefault(); s.giris.hata = '';
      try {
        if (s.kayit) {
          await api('POST', '/auth/register', { ad_soyad: s.giris.ad_soyad, eposta: s.giris.eposta, sifre: s.giris.sifre, ...(s.giris.telefon ? { telefon: s.giris.telefon } : {}) });
          s.kayit = false;
        }
        const r = await api('POST', '/auth/login', { eposta: s.giris.eposta, sifre: s.giris.sifre });
        s.token = r.token; s.kullanici = r.kullanici; s.giris.acik = false; s.giris.sifre = '';
        s.favoriler = await api('GET', '/favorites').catch(() => []);
        if (s.sekme === 'yonetim') yonetimYukle();
        hatYorumYukle(); durakYorumYukle(); if (s.sekme === 'profil') profilimYukle();
      } catch (e) { s.giris.hata = e.message; }
    }
    function cikis() { s.token = null; s.kullanici = null; s.favoriler = []; s.kullanicilar = [];
      s.topluluk.profil = null; s.topluluk.form = null; s.topluluk.yorumAcik = false; s.topluluk.dYorumAcik = false; hatYorumYukle(); durakYorumYukle(); }

    async function analizYukle() {
      s.analiz.hata = '';
      try {
        const [hv, pf] = await Promise.all([api('GET', '/analytics/weather'), api('GET', '/analytics/line-performance?gun=14')]);
        s.analiz.hava = hv.map((r) => ({ ...r, ort_doluluk: sayi(r.ort_doluluk), genel_ortalamaya_orani: sayi(r.genel_ortalamaya_orani), olcum_sayisi: sayi(r.olcum_sayisi) }));
        s.analiz.perf = pf.map((r) => ({ ...r, ort_doluluk: sayi(r.ort_doluluk) }));
      } catch (e) { s.analiz.hata = yokMu(e) ? YOK : e.message; }
      // Yolcu bildirimi–tahmin uyumu isteğe bağlıdır: uç ya da veri yoksa yalnızca bu kart boş kalır
      try { s.analiz.uyum = (await api('GET', '/analytics/report-vs-forecast')).map((r) => ({ ...r, bildirim_sayisi: sayi(r.bildirim_sayisi), uyum_yuzdesi: sayi(r.uyum_yuzdesi) })); }
      catch { s.analiz.uyum = []; }
    }
    async function yonetimYukle() {
      s.yonetimHata = '';
      try { s.kullanicilar = await api('GET', '/admin/users'); } catch (e) { s.kullanicilar = []; s.yonetimHata = yokMu(e) ? YOK : e.message; }
    }
    function sekmeSec(t) {
      s.sekme = t; try { history.replaceState(null, '', '#' + t); } catch {}
      if (t === 'analiz' && !s.analiz.hava.length) analizYukle();
      if (t === 'yonetim') { yonetimYukle(); if (!s.analiz.perf.length) analizYukle(); }
      if (t === 'analiz') isiYukle();
      if (t === 'yolculuk') nextTick(() => harita?.invalidateSize());
      if (t === 'profil') profilimYukle();
    }

    // -------------------- Harita (Leaflet) --------------------
    const haritaEl = ref(null); let harita = null; const isaretler = {}; const cizgiler = {}; let rotaKatmani = null;
    const azHareket = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function haritaKur() {
      if (!window.L || !haritaEl.value || harita) return;
      const koyu = document.documentElement.dataset.theme === 'dark' ||
        (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      harita = L.map(haritaEl.value, { zoomControl: true, attributionControl: true, zoomAnimation: !azHareket, fadeAnimation: !azHareket, markerZoomAnimation: !azHareket }).setView([41.02, 28.99], 12);
      harita.on('click', (e) => {
        if (e.originalEvent?._durak) return;
        if (rota.secimModu === 'varis') {
          // Boş bir noktaya dokunuldu: hat dışı olabilir; en uygun inilecek durağı rota seçer
          varisNoktaSec(e.latlng.lat, e.latlng.lng, 'Seçilen nokta');
          return;
        }
        if (rota.secimModu !== 'bas') return;
        rota.secimModu = null; baslangicAyarla(e.latlng.lat, e.latlng.lng, 'Seçilen nokta', 'harita');
      });
      // CARTO karoları artık API anahtarı istiyor; OpenStreetMap karoları kullanılıyor,
      // koyu temada CSS filtresiyle karartılıyor (.koyu-karo)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; OpenStreetMap katkıcıları', className: koyu ? 'koyu-karo' : 'acik-karo',
      }).addTo(harita);
      for (const ht of s.hatlar) {
        const yol = ht.yol || [];
        if (yol.length < 2) continue;
        L.polyline(yol, { color: '#fff', weight: 10, opacity: 0.9 }).addTo(harita);
        cizgiler[ht.hat_id] = L.polyline(yol, { color: hatRenk(ht.hat_kodu), weight: 6, opacity: 0.95, lineJoin: 'round' }).addTo(harita);
      }
      for (const d of s.duraklar) {
        const m = L.circleMarker([d.enlem, d.boylam], { radius: 7, color: '#121417', weight: 3, fillColor: '#fff', fillOpacity: 1 })
          .addTo(harita).on('click', (ev) => { if (ev.originalEvent) ev.originalEvent._durak = true; durakTiklandi(d.durak_id); });
        m.bindTooltip(d.durak_adi, { className: 'stoplabel', direction: 'right', offset: [8, 0] });
        isaretler[d.durak_id] = m;
      }
      if (s.duraklar.length) harita.fitBounds(L.latLngBounds(s.duraklar.map((d) => [d.enlem, d.boylam])).pad(0.08));
      rotaKatmani = L.layerGroup().addTo(harita);
      aracKatmani = L.layerGroup().addTo(harita);
      haritaGuncelle(); araclariCiz(); rotaHaritasi();
    }

    // -------------------- Canlı araçlar (/live/vehicles) --------------------
    let aracKatmani = null;
    // İETT hat kodları bizim kodun sonuna harf eklenmiş hali olabilir (34 → 34G)
    const hatinAraci = (aracKodu, kod) => aracKodu === kod || (aracKodu?.startsWith(kod) && /^[A-ZÇĞİÖŞÜ]$/.test(aracKodu.slice(kod.length)));
    async function araclariYukle() {
      try { s.araclar = await api('GET', '/live/vehicles'); } catch { s.araclar = []; }
      araclariCiz();
    }
    function araclariCiz() {
      if (!aracKatmani) return;
      aracKatmani.clearLayers();
      const kod = secHat.value?.hat_kodu;
      for (const a of s.araclar) {
        const bizim = s.hatlar.find((x) => hatinAraci(a.hat_kodu, x.hat_kodu));
        const soluk = kod && !hatinAraci(a.hat_kodu, kod);
        const ikon = L.divIcon({ className: 'bus', iconSize: null,
          html: `<span style="background:${bizim ? hatRenk(bizim.hat_kodu) : '#444'};opacity:${soluk ? 0.3 : 1}">${a.hat_kodu}</span>` });
        L.marker([+a.enlem, +a.boylam], { icon: ikon, keyboard: false, zIndexOffset: soluk ? -100 : 100 })
          .bindTooltip(`${a.hat_kodu} → ${a.yon} · ${a.kapino} · ${saatYaz(a.olcum_zamani)}`, { className: 'stoplabel', direction: 'top', offset: [0, -10] })
          .addTo(aracKatmani);
      }
    }

    function haritaGuncelle() {
      if (!harita) return;
      const secHat = s.hatlar.find((x) => x.hat_id === s.hatId);
      araclariCiz();
      const rotaHat = secili.value ? s.hatlar.find((x) => x.hat_kodu === secili.value.hat_kodu) : null;
      for (const [id, c] of Object.entries(cizgiler)) c.setStyle({ opacity: rotaHat ? (+id === rotaHat.hat_id ? 0.95 : 0.15) : (!secHat || +id === secHat.hat_id ? 0.95 : 0.22) });
      for (const [id, m] of Object.entries(isaretler)) {
        const sec = !!s.durakElle && +id === s.durakId;
        m.setStyle({ radius: sec ? 12 : 7, fillColor: sec ? '#ffd200' : '#fff', weight: sec ? 4 : 3 });
        m.unbindTooltip();
        m.bindTooltip(durakAd(+id), { className: 'stoplabel', direction: 'right', offset: [sec ? 12 : 8, 0], permanent: sec });
        if (sec) { m.bringToFront(); if (!harita.getBounds().pad(-0.1).contains(m.getLatLng())) harita.panTo(m.getLatLng()); }
      }
    }
    watch(() => [s.durakId, s.hatId, s.durakElle], haritaGuncelle);

    // Rota katmanı: başlangıç noktası, biniş ve varış halkaları, seçili rotanın vurgulu parçası
    function rotaHaritasi() {
      if (!harita || !rotaKatmani) return;
      rotaKatmani.clearLayers();
      const d = (id) => s.duraklar.find((x) => x.durak_id === id);
      const ip = { interactive: false };
      const yy = secili.value?.tip === 'yuruyus';
      const basUzak = !!rota.bas && rota.bas.kaynak !== 'durak' && (rota.yakin[0]?.mesafe_km ?? 0) > 5;   // toplu taşıma ağının dışında
      const bd = yy || basUzak || !secili.value ? null : d(rota.basDurakId);   // biniş durağı ve oraya yürüyüş yalnızca rota seçilince çizilir
      const vd = rota.varisNokta ? (secili.value?.inis_durak_id ? d(secili.value.inis_durak_id) : null) : d(rota.varisId);
      if (rota.bas && rota.bas.kaynak !== 'durak') {
        if (rota.bas.dogruluk > 30) L.circle([rota.bas.enlem, rota.bas.boylam], { ...ip, radius: rota.bas.dogruluk, color: '#1c64c8', weight: 1, fillColor: '#1c64c8', fillOpacity: 0.12 }).addTo(rotaKatmani);
        L.circleMarker([rota.bas.enlem, rota.bas.boylam], { ...ip, radius: 9, color: '#fff', weight: 3, fillColor: '#1c64c8', fillOpacity: 1 })
          .bindTooltip(rota.bas.ad, { className: 'stoplabel', direction: 'top', offset: [0, -8] }).addTo(rotaKatmani);
        const yg = bd ? yuruSecili()?.geo : null;
        if (yg?.length > 1) L.polyline(yg, { ...ip, color: '#1c64c8', weight: 5, dashArray: '2 9', lineCap: 'round' }).addTo(rotaKatmani);
        else if (bd && !yy) L.polyline([[rota.bas.enlem, rota.bas.boylam], [bd.enlem, bd.boylam]], { ...ip, color: '#1c64c8', weight: 3, dashArray: '4 7' }).addTo(rotaKatmani);
        if (yg) vapurCiz(yuruSecili(), ip);
      }
      for (const pc of rotaParcalari(secili.value)) {
        const y = parcaDuraklari(pc).map(d).filter(Boolean);
        if (y.length > 1) {
          const pts = y.map((k) => [k.enlem, k.boylam]);
          L.polyline(pts, { ...ip, color: '#fff', weight: 15, opacity: 1 }).addTo(rotaKatmani);
          L.polyline(pts, { ...ip, color: hatRenk(pc.hat_kodu), weight: 9, opacity: 1, lineJoin: 'round' }).addTo(rotaKatmani);
        }
      }
      if (secili.value?.tip === 'aktarmali') { const ad = d(secili.value.aktarma_durak_id); if (ad) L.circleMarker([ad.enlem, ad.boylam], { ...ip, radius: 11, color: '#121417', weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip('Aktarma: ' + ad.durak_adi, { className: 'stoplabel', direction: 'top', offset: [0, -10], permanent: true }).addTo(rotaKatmani); }
      if (rota.canli) L.circleMarker([rota.canli.enlem, rota.canli.boylam], { ...ip, radius: 8, color: '#fff', weight: 3, fillColor: '#1c64c8', fillOpacity: 1 })
        .bindTooltip('Siz', { className: 'stoplabel', direction: 'bottom', offset: [0, 8] }).addTo(rotaKatmani);
      const sa = adimlar.value[rota.adim], sd = sa && d(sa.durakId);
      if (sd && secili.value) L.circleMarker([sd.enlem, sd.boylam], { ...ip, radius: 9, color: '#121417', weight: 3, fillColor: '#ffd200', fillOpacity: 1 })
        .bindTooltip('Şu an: ' + sa.baslik, { className: 'stoplabel', direction: 'top', offset: [0, -10], permanent: true }).addTo(rotaKatmani);
      if (bd) L.circleMarker([bd.enlem, bd.boylam], { ...ip, radius: 15, color: '#1c64c8', weight: 4, fill: false })
        .bindTooltip('Biniş: ' + bd.durak_adi, { className: 'stoplabel', direction: 'left', offset: [-10, 0], permanent: true }).addTo(rotaKatmani);
      const vn = rota.varisNokta;
      if (vn) {
        const g = yuruSonSecili()?.geo;
        if (g?.length > 1) L.polyline(g, { ...ip, color: '#d62839', weight: 5, dashArray: '2 9', lineCap: 'round' }).addTo(rotaKatmani);
        else if (vd && secili.value && !yy) L.polyline([[vd.enlem, vd.boylam], [vn.enlem, vn.boylam]], { ...ip, color: '#d62839', weight: 3, dashArray: '4 7' }).addTo(rotaKatmani);
        if (g) vapurCiz(yuruSonSecili(), ip);
        L.circleMarker([vn.enlem, vn.boylam], { ...ip, radius: 9, color: '#fff', weight: 3, fillColor: '#d62839', fillOpacity: 1 })
          .bindTooltip('Varış: ' + vn.ad, { className: 'stoplabel', direction: 'right', offset: [10, 0], permanent: true }).addTo(rotaKatmani);
      }
      if (vd) L.circleMarker([vd.enlem, vd.boylam], { ...ip, radius: 15, color: '#d62839', weight: 4, fill: false })
        .bindTooltip((vn ? 'İniş: ' : 'Varış: ') + vd.durak_adi, { className: 'stoplabel', direction: 'right', offset: [10, 0], permanent: true }).addTo(rotaKatmani);
      haritaGuncelle();
    }
    watch(() => [rota.bas, rota.basDurakId, rota.varisId, rota.seciliNo, rota.sonuc, rota.adim, rota.yuruyus, rota.yuruSec, rota.varisNokta, rota.yuruSon, rota.yuruSonSec, rota.canli], rotaHaritasi);

    async function duraklariGetir() {
      try { return (await api('GET', '/stops')).map(durakNormal); }
      catch (e) {
        // Sözleşmedeki hâli lat/lng zorunlu tutuyor: İstanbul merkezli geniş yarıçapla iste
        if (e.durum !== 400) throw e;
        return (await api('GET', '/stops?lat=41.02&lng=29.0&r=60')).map(durakNormal);
      }
    }
    async function hatlariGetir() {
      const hatlar = await api('GET', '/lines');
      return Promise.all(hatlar.map(async (ht) => {
        const k = encodeURIComponent(ht.hat_kodu);
        const [g, d] = await Promise.all([api('GET', `/lines/${k}/route?yon=G`), api('GET', `/lines/${k}/route?yon=D`).catch(() => [])]);
        return { ...ht, guzergah: { G: guzergahNormal(g), D: guzergahNormal(d) }, yol: g.map((r) => [+r.enlem, +r.boylam]) };
      }));
    }

    onMounted(async () => {
      if (DEMO_ZORLA) s.mod = 'demo';
      else {
        try {
          const r = await fetch(API_TABAN + '/health', { signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined });
          const j = await r.json(); s.mod = j?.durum === 'ayakta' ? 'canli' : 'demo';
        } catch { s.mod = 'demo'; }
      }
      try { [s.duraklar, s.hatlar] = await Promise.all([duraklariGetir(), hatlariGetir()]); }
      catch (e) { s.hata = 'Duraklar yüklenemedi: ' + e.message; }
      if (s.sekme !== 'yolculuk') sekmeSec(s.sekme);
      await nextTick(); haritaKur(); araclariYukle();
      const paylasilan = (URL_P.get('r') || '').split(',').map(Number);
      if (paylasilan.length === 2 && paylasilan.every((n) => s.duraklar.some((d) => d.durak_id === n))) { durakBaslangic(paylasilan[0]); varisSec(paylasilan[1]); await nextTick(); rotaBul(); }
      setInterval(() => { if (s.sekme === 'yolculuk') seferleriYukle(); }, 60e3);
      setInterval(() => { if (s.sekme === 'yolculuk') araclariYukle(); }, 20e3);
      addEventListener('hashchange', () => { const t = location.hash.slice(1); if (['yolculuk', 'analiz', 'yonetim', 'profil'].includes(t) && t !== s.sekme) sekmeSec(t); });
    });

    // -------------------- Yolcu katkıları (21_topluluk.sql) --------------------
    // Bindiği seferi değerlendirme, hat yorumları, durak bildirimleri, XP ve rozetler.
    // Uçlar yoksa (demo) ya da hata verirse yalnızca bu parçalar gizlenir.
    const T = s.topluluk; T.siralama = [];
    const DOLULUK_SEC = [[1, 'Boş'], [2, 'Rahat'], [3, 'Kalabalık'], [4, 'Çok Kalabalık']];
    const TRAFIK_SEC = [[1, 'Akıcı'], [2, 'Yoğun'], [3, 'Çok yoğun']];
    function yolculukKaydet(y) {
      T.yolculuk = y;
      try { y ? localStorage.setItem('icomfort-yolculuk', JSON.stringify(y)) : localStorage.removeItem('icomfort-yolculuk'); } catch {}
    }
    const degerlendirilebilir = (y) => !!y && new Date(y.varis).getTime() <= Date.now() + 10 * 60e3;
    function bindim(seferId, durakId, hatKodu, varis) {
      if (!s.kullanici) { s.giris.hata = 'Yolculuğunu değerlendirip XP kazanmak için giriş yap.'; s.giris.acik = true; return; }
      yolculukKaydet({ sefer_id: seferId, durak_id: durakId, hat_kodu: hatKodu, varis, durak_adi: durakAd(durakId), zaman: Date.now() });
      try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch { /* izin istenemedi */ }
      toastGoster(`${hatKodu} yolculuğun kaydedildi. İndiğinde değerlendir, XP kazan.`);
    }
    function degerlendirmeAc() { T.form = { doluluk: 0, trafik: 0, puan: 0, yorum: '', hata: '', gonderiliyor: false }; }
    async function degerlendirmeGonder(ev) {
      ev?.preventDefault();
      const f = T.form, y = T.yolculuk; if (!f || !y) return;
      if (!f.doluluk || !f.trafik || !f.puan) { f.hata = 'Doluluk, trafik ve puanı seç.'; return; }
      f.gonderiliyor = true; f.hata = '';
      try {
        const r = await api('POST', `/trips/${y.sefer_id}/review`, { durak_id: y.durak_id, doluluk: f.doluluk, trafik: f.trafik, puan: f.puan,
          ...(f.yorum.trim() ? { yorum: f.yorum.trim() } : {}) });
        T.form = null; yolculukKaydet(null); kazanimGoster(r);
        bildirimYukle(); hatYorumYukle(); if (T.profil) profilimYukle();
      } catch (e) {
        f.hata = yokMu(e) ? YOK : e.durum === 409 ? 'Bu yolculuğu zaten değerlendirmişsin.' : e.message;
        if (e.durum === 409) yolculukKaydet(null);
      } finally { f.gonderiliyor = false; }
    }
    let toastZaman = null;
    function toastGoster(m) { T.toast = m; clearTimeout(toastZaman); toastZaman = setTimeout(() => (T.toast = null), 6000); }
    function kazanimGoster(r) {
      const rz = (r?.yeni_rozetler || []).map((x) => x.ad);
      toastGoster(`Teşekkürler! +${r?.kazanilan_xp ?? 0} XP${r?.profil ? ` · Seviye ${r.profil.seviye}` : ''}${rz.length ? ` · Yeni rozet: ${rz.join(', ')}` : ''}`);
    }
    async function bildirimYukle() {
      const id = s.durakId; if (!id) { T.bildirim = null; return; }
      try { const r = await api('GET', `/stops/${id}/reports?dk=30`); if (s.durakId === id) T.bildirim = r; }
      catch { if (s.durakId === id) T.bildirim = null; }
    }
    async function hatYorumYukle() {
      const kod = secHat.value?.hat_kodu || null;
      if (!kod) { T.yorum = null; return; }
      try {
        const r = await api('GET', `/lines/${encodeURIComponent(kod)}/reviews`);
        if ((secHat.value?.hat_kodu || null) !== kod) return;
        T.yorum = { kod, ...r };
        const b = r.yorumlar.find((x) => x.benim);
        T.yorumForm = { puan: b?.puan || 0, metin: b?.metin || '', hata: '', kaydediliyor: false };
      } catch (e) { T.yorum = { kod, yok: true }; }
    }
    async function hatYorumKaydet(ev) {
      ev?.preventDefault();
      const f = T.yorumForm, kod = T.yorum?.kod; if (!kod) return;
      if (!f.puan) { f.hata = 'Puan seç.'; return; }
      f.kaydediliyor = true; f.hata = '';
      try {
        const r = await api('PUT', `/lines/${encodeURIComponent(kod)}/reviews`, { puan: f.puan, ...(f.metin.trim() ? { metin: f.metin.trim() } : {}) });
        if (r?.yeni) kazanimGoster(r); else toastGoster('Yorumun güncellendi.');
        T.yorumAcik = false; await hatYorumYukle(); if (T.profil) profilimYukle();
      } catch (e) { f.hata = yokMu(e) ? YOK : e.message; } finally { f.kaydediliyor = false; }
    }
    async function durakYorumYukle() {
      const id = s.durakId; if (!id) { T.dYorum = null; return; }
      try {
        const r = await api('GET', `/stops/${id}/reviews`);
        if (s.durakId !== id) return;
        T.dYorum = { id, ...r };
        const b = r.yorumlar.find((x) => x.benim);
        T.dYorumForm = { puan: b?.puan || 0, metin: b?.metin || '', hata: '', kaydediliyor: false };
      } catch { if (s.durakId === id) T.dYorum = { id, yok: true }; }
    }
    async function durakYorumKaydet(ev) {
      ev?.preventDefault();
      const f = T.dYorumForm, id = T.dYorum?.id; if (!id) return;
      if (!f.puan) { f.hata = 'Puan seç.'; return; }
      f.kaydediliyor = true; f.hata = '';
      try {
        const r = await api('PUT', `/stops/${id}/reviews`, { puan: f.puan, ...(f.metin.trim() ? { metin: f.metin.trim() } : {}) });
        toastGoster(r?.yeni ? 'Durak yorumun kaydedildi.' : 'Durak yorumun güncellendi.');
        T.dYorumAcik = false; await durakYorumYukle();
      } catch (e) { f.hata = e.message; } finally { f.kaydediliyor = false; }
    }
    async function profilimYukle() {
      if (!s.kullanici) return;
      T.profilHata = '';
      try { T.profil = await api('GET', '/me/profile'); }
      catch (e) { T.profil = null; T.profilHata = yokMu(e) ? YOK : e.message; }
      try { T.siralama = await api('GET', '/leaderboard'); } catch { T.siralama = []; }
    }
    // Yolculuk bittiğinde (araç durağa varınca) bir kez hatırlat: toast + izin verilmişse tarayıcı bildirimi
    let hatirlatilan = null;
    function degerlendirmeHatirlat() {
      const y = T.yolculuk; if (!y || !s.kullanici || !degerlendirilebilir(y) || hatirlatilan === y.sefer_id) return;
      hatirlatilan = y.sefer_id;
      const m = `${y.hat_kodu} yolculuğun bitti. Araç tahmin ettiğimiz kadar dolu muydu? Değerlendir, +10 XP kazan.`;
      toastGoster(m);
      try { if (window.Notification && Notification.permission === 'granted') new Notification('iComfort', { body: m }); } catch { /* bildirim desteklenmiyor */ }
    }
    setInterval(degerlendirmeHatirlat, 20000);

    // -------------------- Görünüm parçaları --------------------
    const rozet = (kod) => h('span', { class: 'badge', style: { background: hatRenk(kod) } }, kod);
    const adim = (n, metin, ek) => h('div', { class: 'step' }, [h('b', n), metin, ek]);

    // Doluluk yüzdedir ve kapasite aşımında 100'ü geçebilir (d_oran: 0–150)
    const oranYaz = (o) => `%${Math.round(o)}${o > 100 ? ' (kapasite aşımı)' : ''}`;
    // Doluluk yalnızca renkle anlatılmasın: seviye adının önüne dolgu simgesi (○ boş … ● çok kalabalık)
    const SEVIYE_SIMGE = { 'Boş': '○', 'Rahat': '◔', 'Kalabalık': '◑', 'Çok Kalabalık': '●' };
    const sevYaz = (sv) => (SEVIYE_SIMGE[sv] ? `${SEVIYE_SIMGE[sv]} ${sv}` : sv);
    // Seçili saatin geçmiş ortalaması ve modelin güveni: tahminin neye dayandığını gösterir
    function gecmisSatiri() {
      const p = s.profil.find((x) => x.saat === istSaat(Date.now())); if (!p || p.ort_oran == null) return null;
      const m = s.modelTahmin, g = m?.guven != null ? ` · model güveni %${Math.round(m.guven * 100)}` : '';
      return h('span', { class: 'model' }, `Bu durakta bu saatte geçmiş ortalama ${oranYaz(+p.ort_oran)} (${s.gun === 'hafta_sonu' ? 'hafta sonu' : 'hafta içi'})${g}`);
    }

    function oneriKarti() {
      const r = s.seferler; if (!r.length) return null;
      if (!secHat.value) return h('div', { class: 'advice none' }, [h('div', { class: 'big' }, '?'),
        h('strong', 'Öneri için bineceğiniz hattı seçin'),
        h('span', 'Aşağıda duraktan geçen tüm hatların yaklaşan seferleri ve tahmini dolulukları var.')]);
      const en = r.find((x) => x.onerilen);
      const ilk = r.find((x) => x.ayni_hat) || r[0];
      if (!en || en.tahmini_oran == null) return h('div', { class: 'advice none' }, [h('div', { class: 'big' }, '—'), h('strong', 'Tahmin için yeterli veri yok')]);
      const ayni = en === ilk;
      const fark = ilk.tahmini_oran != null ? Math.round(ilk.tahmini_oran - en.tahmini_oran) : null;
      return h('div', { class: 'advice', role: 'status' }, [
        h('div', { class: 'big mono' }, en.bekleme_dk + "'"),
        h('strong', ayni
          ? `İlk gelen ${en.hat_kodu} seferine bin — ${(en.seviye || seviye(en.tahmini_oran)).toLocaleLowerCase('tr')} (${oranYaz(en.tahmini_oran)})`
          : `${en.bekleme_dk} dk bekle, ${saatYaz(en.varis_zamani)}'deki ${en.hat_kodu} seferine bin`),
        h('span', ayni
          ? `Önümüzdeki 60 dakikada bundan daha rahat bir seçenek görünmüyor.`
          : `İlk gelen ${ilk.hat_kodu} (${saatYaz(ilk.varis_zamani)}) ${oranYaz(ilk.tahmini_oran)} dolu; önerilen sefer ${oranYaz(en.tahmini_oran)}${fark > 0 ? ` — ${fark} puan daha rahat` : ''}${en.ayni_hat ? '' : ' (farklı hat, aynı yöne bakın)'}.`),
        modelSatiri(en),
        gecmisSatiri(),
      ]);
    }
    function modelSatiri(en) {
      const m = s.modelTahmin;
      if (!m || m.sefer_id !== en.sefer_id) return null;
      const e = m.hava.etki_yuzde;
      const etki = `${e > 0 ? '+' : e < 0 ? '−' : '±'}%${Math.abs(e).toFixed(1).replace('.', ',')}`;
      if (!m.hava.olcum_var) return h('span', { class: 'model' }, `Model (${m.model_surumu}): ${oranYaz(m.oran)} · Varış saati için hava verisi yok, hava etkisi hesaplanmadı`);
      const mk = Math.max(m.oran, m.hava.havasiz_oran, 1);
      const cubuk = (ad, o, renk) => h('div', { class: 'hbar' }, [h('span', ad), h('i', [h('b', { style: { width: Math.min(o / mk, 1) * 100 + '%', background: renk } })]), h('em', { class: 'mono' }, oranYaz(o))]);
      return h('div', { class: 'model hava-grafik' }, [
        h('span', `Model (${m.model_surumu}): ${oranYaz(m.oran)} · Hava etkisi ${etki} (${m.hava.kosul})`),
        cubuk('Hava normal olsaydı', m.hava.havasiz_oran, 'var(--muted)'),
        cubuk('Bugünkü hava ile', m.oran, e > 0 ? '#d62839' : '#1c64c8')]);
    }

    function pano() {
      if (s.yukleniyor && !s.seferler.length) return h('div', { class: 'empty' }, 'Seferler yükleniyor…');
      if (s.hata) return h('div', { class: 'empty' }, s.hata);
      if (!s.seferler.length) return h('div', { class: 'empty' }, 'Önümüzdeki 60 dakikada bu duraktan sefer yok.');
      return h('ul', { class: 'board' }, s.seferler.slice(0, 8).map((r) => {
        const sv = r.seviye || seviye(r.tahmini_oran);
        return h('li', { class: ['row', r.onerilen && 'best'], key: r.sefer_id + r.yon }, [
          rozet(r.hat_kodu),
          h('div', { class: 'dest' }, [
            '→ ' + hedef(r.hat_kodu, r.yon), r.onerilen ? h('span', { class: 'tag' }, 'ÖNERİ') : null,
            h('small', secHat.value
              ? `${r.ayni_hat ? 'Beklediğiniz hat' : 'Alternatif hat'} · konfor ${r.konfor_puani ?? '–'}`
              : [r.plaka, r.yon === 'G' ? 'gidiş' : 'dönüş'].filter(Boolean).join(' · ')),
            bindimDugmesi(r),
          ]),
          h('div', { class: 'eta mono' }, [saatYaz(r.varis_zamani), h('small', r.bekleme_dk === 0 ? 'şimdi' : `${r.bekleme_dk} dk`)]),
          h('div', { class: ['meter', r.tahmini_oran > 100 && 'over'] }, [
            h('i', [h('b', { style: { width: Math.min(r.tahmini_oran ?? 0, 100) + '%', background: SEVIYE_RENK[sv] } })]),
            h('em', r.tahmini_oran == null ? 'Veri yok' : `${oranYaz(r.tahmini_oran)} · ${sevYaz(sv)}`),
          ]),
        ]);
      }));
    }

    function gunProfili() {
      const saatler = Array.from({ length: 18 }, (_, i) => i + 6);
      const v = Object.fromEntries(s.profil.map((p) => [p.saat, sayi(p.ort_oran)]));
      const simdi = istSaat(Date.now());
      const dolu = s.profil.filter((p) => p.saat >= 6);
      const tepe = dolu.reduce((m, p) => (!m || +p.ort_oran > +m.ort_oran ? p : m), null);
      const dip = dolu.reduce((m, p) => (!m || +p.ort_oran < +m.ort_oran ? p : m), null);
      return h('div', { class: 'prof' }, [
        h('div', { class: 'profbar', role: 'img', 'aria-label': 'Saatlik ortalama doluluk' }, saatler.map((sa) => h('div', {
          class: sa === simdi && ((s.gun === 'hafta_sonu') === !!istGunTipi(Date.now())) ? 'now' : '',
          title: `${String(sa).padStart(2, '0')}:00 — %${v[sa] ?? '–'}`,
          style: { height: Math.min(v[sa] ?? 0, 110) / 1.1 + '%', background: SEVIYE_RENK[seviye(v[sa])] },
        }))),
        h('div', { class: 'proflab mono' }, ['06', '09', '12', '15', '18', '21', '23'].map((t) => h('span', t))),
        tepe ? h('p', { style: { fontSize: '14px', margin: '10px 0 0' } }, [
          'En yoğun ', h('b', `${String(tepe.saat).padStart(2, '0')}:00 (%${Math.round(tepe.ort_oran)})`),
          ', en sakin ', h('b', `${String(dip.saat).padStart(2, '0')}:00 (%${Math.round(dip.ort_oran)})`), '.',
        ]) : h('p', { class: 'empty' }, s.profilYok ? YOK : 'Bu seçim için geçmiş veri yok.'),
        h('div', { class: 'legend' }, ['Boş', 'Rahat', 'Kalabalık', 'Çok Kalabalık'].map((k) => h('span', { style: { '--c': SEVIYE_RENK[k] } }, k))),
      ]);
    }

    function adimPaneli() {
      const ad = adimlar.value, i = rota.adim, ge = ad[i]; if (!ge) return null;
      return h('div', { class: 'adimlar' }, [
        h('div', { class: 'simdi', role: 'status', 'aria-live': 'polite' }, [
          h('small', `Şu anki adım · ${i + 1} / ${ad.length}`), h('strong', ge.baslik), h('span', ge.ayrinti)]),
        (() => { const u = ge.tip === 'bekle' ? RM.seferUyarisi(ge.seferler) : null;
          return u ? h('div', { class: 'uyari', role: 'status' }, `İlk sefer %${Math.round(u.ilk.oran)} dolu görünüyor. ${u.bekle_dk} dk sonraki sefer (${saatYaz(u.alt.kalkis)}) %${Math.round(u.alt.oran)}: onu beklemeyi düşünün.`) : null; })(),
        rota.uyari ? h('div', { class: 'uyari', role: 'alert' }, [rota.uyari, rota.uyari.startsWith('Rotadan') && rota.canli ? h('button', { class: 'mini', onClick: async () => { const c = rota.canli; rota.uyari = ''; await baslangicAyarla(c.enlem, c.boylam, 'Konumunuz', 'konum'); rotaBul(); } }, 'Konumumdan yeniden bul') : null]) : null,
        adimYolculukDugmesi(ge),
        ge.tip === 'yuru' ? yuruPaneli() : null,
        ge.tip === 'yuruSon' ? yuruPaneli(rota.yuruSon, rota.yuruSonSec, (k) => { rota.yuruSonSec = k; }) : null,
        h('div', { class: 'adim-dugme' }, [
          h('button', { class: 'mini', disabled: i === 0, onClick: () => adimGit(-1) }, '‹ Önceki'),
          h('button', { class: 'btn', disabled: i === ad.length - 1, onClick: () => adimGit(1) }, i === ad.length - 2 ? 'Vardım' : 'Sonraki adım ›')]),
        h('div', { class: 'adim-ek' }, [
          SesTanima ? h('button', { class: 'mini', 'aria-pressed': String(rota.komut), onClick: komutDegistir, 'aria-label': 'Sesle komut: sonraki, önceki, tekrar, sus' }, rota.komut ? 'Sesle komut açık (kapat)' : 'Sesle komut') : null,
          h('button', { class: 'mini', 'aria-pressed': String(rota.takip), onClick: takipDegistir }, rota.takip ? 'Otomatik ilerleme açık (kapat)' : 'Konuma göre otomatik ilerle'),
          sesVar ? h('button', { class: 'mini', 'aria-pressed': String(rota.okuyor), onClick: okuAdim }, rota.okuyor ? 'Durdur' : 'Adımı oku') : null,
          sesAyariPaneli()]),
        rota.takipHata ? h('p', { class: 'err', role: 'alert' }, rota.takipHata) : null,
        h('ol', { class: 'adim-liste', 'aria-label': 'Tüm adımlar' }, ad.map((a, k) => h('li', { key: k, class: [k < i && 'bitti', k === i && 'su-an'] }, [
          h('button', { 'aria-current': k === i ? 'step' : undefined, onClick: () => adimSec(k) }, [
            h('span', { class: 'no', 'aria-hidden': 'true' }, k < i ? '✓' : String(k + 1)),
            h('span', { class: 'ad' }, [h('strong', a.baslik), h('small', a.ayrinti)])])]))),
      ]);
    }

    function rotaKarti(x, n) {
      const aktif = rota.seciliNo === n;
      if (x.tip === 'yuruyus') {
        const km = x.mesafe_m >= 1000 ? (x.mesafe_m / 1000).toFixed(1).replace('.', ',') + ' km' : x.mesafe_m + ' m';
        return h('li', { class: ['rkart', aktif && 'sec'], key: n }, [
          h('button', { class: 'rkart-ana', 'aria-expanded': String(aktif), 'aria-label': `${n === 0 ? 'En iyi rota. ' : ''}Yürüyerek, ${km}, yaklaşık ${x.sure_dk} dakika`, onClick: () => rotaSec(n) }, [
            h('span', { class: 'badge', style: { background: '#4a5560' } }, 'Yürü'),
            h('div', { class: 'rk-met' }, [h('strong', ['Yürüyerek', n === 0 ? h('span', { class: 'tag' }, 'EN İYİ') : null]), h('small', x.yuru.secenekler[0].vapur_m ? `${km} yürüme + vapur` : `${km} · toplu taşıma gerekmez`)]),
            h('div', { class: 'rk-top' }, x.sure_dk < 90 ? [h('b', `~${x.sure_dk}`), h('small', 'dk')] : [h('b', `~${Math.round(x.sure_dk / 60)}`), h('small', 'saat')])]),
          aktif ? adimPaneli() : null]);
      }
      const sf = x.sonraki_sefer, sv = x.seviye, o = x.en_yuksek_doluluk;
      const bekle = sf ? sf.bekleme_dk : null, toplam = (bekle ?? 0) + (x.tip === 'aktarmali' ? x.toplam_sure_dk : x.sure_dk) + (x.inis_yuru_dk || 0);
      const baslik = x.tip === 'aktarmali' ? `${x.hat1_kodu} + ${x.hat2_kodu} · ${x.aktarma_durak_adi} aktarma` : `${x.hat_kodu} hattı · ${x.durak_sayisi} durak`;
      const kalk = sf ? kalkisaKalan(sf) : x.tahmini_kalkis ? `yaklaşık ${saatYaz(x.tahmini_kalkis)} kalkış` : 'yakın sefer yok';
      const alt = x.tip === 'aktarmali' ? `${kalk} · aktarma ~${x.aktarma_bekleme_dk} dk · yolculuk ${x.toplam_sure_dk} dk` : `${kalk} · yolculuk ${x.sure_dk} dk`;
      // Ekran okuyucu etiketi saniye saniye değişmesin: sabit metin
      const kalkSabit = sf ? (bekle === 0 ? 'şimdi kalkıyor' : bekle + ' dk sonra kalkar') : kalk;
      const altSabit = x.tip === 'aktarmali' ? `${kalkSabit} · aktarma ~${x.aktarma_bekleme_dk} dk · yolculuk ${x.toplam_sure_dk} dk` : `${kalkSabit} · yolculuk ${x.sure_dk} dk`;
      const rahat = n === rota.rahatNo && rota.rahatFark;
      const inisNot = x.inis_yuru_dk ? `${durakAd(x.inis_durak_id)} durağında in, ${mesafeYaz(x.inis_yuru_m / 1000)} yürü` : '';
      return h('li', { class: ['rkart', aktif && 'sec'], key: n }, [
        h('button', { class: 'rkart-ana', 'aria-expanded': String(aktif), 'aria-label': `${n === 0 ? 'En iyi rota. ' : ''}${baslik}. Toplam yaklaşık ${toplam} dakika. ${altSabit}. En yüksek doluluk ${o == null ? 'bilinmiyor' : Math.round(o) + ' yüzde, ' + sv}`, onClick: () => rotaSec(n) }, [
          rozet(x.hat_kodu || x.hat1_kodu),
          h('div', { class: 'rk-met' }, [h('strong', [baslik, n === 0 ? h('span', { class: 'tag' }, 'EN İYİ') : null, rahat ? h('span', { class: 'tag rahat' }, 'EN RAHAT') : null]), h('small', alt), inisNot ? h('small', { class: 'inis' }, inisNot) : null,
            rahat ? h('small', { class: 'inis' }, `En iyiden ${rota.rahatFark.dk >= 0 ? rota.rahatFark.dk + ' dk uzun' : -rota.rahatFark.dk + ' dk kısa'} ama en yüksek doluluk %${rota.rahatFark.oran} daha düşük`) : null]),
          h('div', { class: 'rk-top' }, [h('b', `~${toplam}`), h('small', 'dk')]),
          h('div', { class: 'rk-dol' }, [
            h('i', { 'aria-hidden': 'true' }, [h('b', { style: { width: Math.min(o ?? 0, 100) + '%', background: SEVIYE_RENK[sv] } })]),
            h('em', o == null ? 'Doluluk verisi yok' : `En yüksek ${oranYaz(o)} · ${sevYaz(sv)}`),
          ]),
        ]),
        aktif ? adimPaneli() : null,
      ]);
    }

    // Rotaları üç ölçüte göre yan yana özetler: en hızlı, en boş, en az yürüyüş. Satıra basınca o rota açılır.
    function karsilastirma() {
      const L = rota.sonuc; if (L.length < 2) return null;
      const toplam = (x) => (x.tip === 'yuruyus' ? x.sure_dk : (x.sonraki_sefer ? x.sonraki_sefer.bekleme_dk : 0) + (x.sure_dk ?? x.toplam_sure_dk ?? 0) + (x.inis_yuru_dk || 0));
      const yuru = (x) => (x.tip === 'yuruyus' ? x.mesafe_m : (x.inis_yuru_m || 0) + (x.hat_kodu && rota.bas && rota.bas.kaynak !== 'durak' ? Math.round((rota.yakin.find((d) => d.durak_id === x.binis_durak_id)?.mesafe_km ?? 0) * 1000) : 0));
      const ad = (x) => (x.tip === 'yuruyus' ? 'Yürüyerek' : x.tip === 'aktarmali' ? `${x.hat1_kodu} + ${x.hat2_kodu}` : `${x.hat_kodu} hattı`);
      const enKucuk = (f) => { let k = -1, v = Infinity; L.forEach((x, i) => { const d = f(x); if (d != null && d < v) { v = d; k = i; } }); return k < 0 ? null : { i: k, v }; };
      const hizli = enKucuk(toplam), bos = enKucuk((x) => (x.tip === 'yuruyus' ? null : x.en_yuksek_doluluk)), az = enKucuk(yuru);
      const satir = (baslik, k, deger) => (k ? h('li', { key: baslik }, h('button', { class: 'karsi', onClick: () => { if (rota.seciliNo !== k.i) rotaSec(k.i); } },
        [h('small', baslik), h('strong', ad(L[k.i])), h('em', deger(k.v))])) : null);
      return h('ul', { class: 'karsilastir', 'aria-label': 'Rota karşılaştırması' }, [
        satir('En hızlı', hizli, (v) => `~${dkYaz(v)}`),
        satir('En boş', bos, (v) => `%${Math.round(v)} doluluk`),
        satir('En az yürüyüş', az, (v) => (v ? metreYaz(Math.round(v)) : 'yürüme yok')),
      ]);
    }
    function rotaPlanla() {
      const bas = rota.bas, vd = s.duraklar.find((d) => d.durak_id === rota.varisId);
      const es = varisEslesen.value;
      const klavye = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); rota.varisAcik = true; rota.vi = Math.min(rota.vi + 1, es.length - 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); rota.vi = Math.max(rota.vi - 1, 0); }
        else if (e.key === 'Enter' && !es.length) { e.preventDefault(); yerAra(); }
        else if (e.key === 'Enter' && es.length) { e.preventDefault(); varisSec(es[Math.max(rota.vi, 0)].durak_id); }
        else if (e.key === 'Escape') { rota.varisAcik = false; rota.secimModu = null; }
      };
      let sonuc;
      if (!rota.arandi) sonuc = null;
      else if (!rota.basDurakId && rota.varisId) sonuc = h('p', { class: 'hint', role: 'status' }, 'Önce başlangıç seçin: Konumum, Haritadan seç ya da Seçili durak.');
      else if (rota.yukleniyor) sonuc = h('p', { class: 'hint', role: 'status' }, 'Rotalar aranıyor…');
      else if (rota.hata) sonuc = h('p', { class: 'err', role: 'alert' }, rota.hata);
      else if (rota.sonuc.length) sonuc = h('section', { class: 'rbloku', 'aria-label': 'Önerilen rotalar' }, [
        h('h3', `Önerilen rotalar (${rota.sonuc.length})`), h('p', { class: 'note' }, 'Bir rotaya basınca adım adım yol tarifi açılır. En iyi rota toplam süreye, eşitlikte düşük doluluğa göre seçilir.'),
        karsilastirma(),
        h('ul', { class: 'rotalar' }, rota.sonuc.map(rotaKarti))]);
      else if (rota.basDurakId && rota.varisId) sonuc = h('div', { class: 'rbos' }, [
        h('div', { class: 'empty', role: 'status' }, 'Bu iki durak arasında doğrudan ya da tek aktarmalı rota bulunamadı.'),
        rota.oneriBas.length ? h('div', [h('p', { class: 'note' }, 'Şu yakın duraklardan varışa doğrudan hat var:'),
          h('div', { class: 'rota-dugmeler' }, rota.oneriBas.map((d) => h('button', { class: 'mini', onClick: () => { basDurakSec(d.durak_id); rotaBul(); } }, `${d.durak_adi} (${mesafeYaz(d.mesafe_km)} yürü)`)))]) : null,
        rota.oneriVaris.length ? h('div', [h('p', { class: 'note' }, 'Varışa yakın şu duraklara doğrudan hat var:'),
          h('div', { class: 'rota-dugmeler' }, rota.oneriVaris.map((d) => h('button', { class: 'mini', onClick: () => { varisSec(d.durak_id); rotaBul(); } }, `${d.durak_adi} (varışa ${mesafeYaz(d.mesafe_km)})`)))]) : null,
        !rota.oneriBas.length && !rota.oneriVaris.length ? h('p', { class: 'note' }, 'Başka bir başlangıç ya da varış durağı deneyin.') : null,
      ]);
      const oz = rota.arandi && !rota.yukleniyor && !rota.hata ? (rota.sonuc[Math.max(rota.seciliNo, 0)] || null) : null;
      const ozet = oz && oz.tip === 'yuruyus' ? h('div', { class: 'rota-ozet', role: 'status' }, [h('strong', `${bas?.ad || 'Konumunuz'} → ${rota.varisNokta?.ad}`), h('span', `${oz.yuru.secenekler[0].vapur_m ? 'Yürüyüş + vapur' : 'Yürüyerek'} · yaklaşık ${dkYaz(oz.sure_dk)}`), h('button', { class: 'mini ozet-paylas', onClick: paylas }, 'Rotayı paylaş')]) : oz ? (() => {
        const sf = oz.sonraki_sefer, tp = (sf ? sf.bekleme_dk : 0) + (oz.tip === 'aktarmali' ? oz.toplam_sure_dk : oz.sure_dk) + (oz.inis_yuru_dk || 0);
        return h('div', { class: 'rota-ozet', role: 'status' }, [
          h('strong', `${bas?.ad || durakAd(rota.basDurakId)} → ${rota.varisNokta ? rota.varisNokta.ad : durakAd(rota.varisId)}`),
          h('span', `${oz.tip === 'aktarmali' ? oz.hat1_kodu + ' + ' + oz.hat2_kodu + ' (aktarmalı)' : oz.hat_kodu + ' hattı'} · yaklaşık ${tp} dk${sf ? ' · ' + (sf.bekleme_dk === 0 ? 'şimdi kalkıyor' : sf.bekleme_dk + ' dk sonra kalkar') : oz.tahmini_kalkis ? ' · yaklaşık ' + saatYaz(oz.tahmini_kalkis) + ' kalkış' : ''}`),
          rota.saatOneri ? h('small', { class: 'saat-oneri' }, rota.saatOneri) : null,
          h('button', { class: 'mini ozet-paylas', onClick: paylas }, 'Rotayı paylaş')]);
      })() : null;
      return h('section', { class: 'rota', 'aria-labelledby': 'rota-baslik' }, [
        ozet,
        h('div', { class: 'rota-baslik' }, [h('h2', { id: 'rota-baslik' }, 'Nereden nereye?'),
          rota.bas || rota.varisId ? h('button', { class: 'linkbtn', onClick: rotaTemizle }, 'Temizle') : null]),
        h('div', { class: 'rota-satir' }, [h('span', { class: 'nokta bas', 'aria-hidden': 'true' }),
          h('div', { class: 'rota-alan' }, [h('small', 'Nereden'), h('strong', bas ? bas.ad : 'Başlangıç seçilmedi')])]),
        h('div', { class: 'rota-dugmeler', role: 'group', 'aria-label': 'Başlangıç seçimi' }, [
          h('button', { class: 'mini', onClick: konumumuKullan, disabled: rota.konumYukleniyor }, rota.konumYukleniyor ? 'Konum alınıyor…' : 'Konumum'),
          h('button', { class: 'mini', 'aria-pressed': String(rota.secimModu === 'bas'), onClick: () => modSec('bas') }, 'Haritadan seç'),
          durak.value && s.durakElle ? h('button', { class: 'mini', onClick: () => durakBaslangic(s.durakId) }, 'Seçili durak') : null,
        ]),
        h('input', { type: 'search', class: 'bas-ara', placeholder: 'Başlangıç yeri ara… (ör. Turgutlu Garı)', autocomplete: 'off', 'aria-label': 'Başlangıç yeri veya adres ara',
          value: rota.basQ, onInput: (e) => { rota.basQ = e.target.value; basOtomatik(); }, onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); basYerAra(); } } }),
        basEslesen.value.length ? h('div', { class: 'sugg yer', role: 'group', 'aria-label': 'Başlangıç durakları' }, [h('small', { class: 'yer-baslik' }, 'Duraklar'), ...basEslesen.value.map((x) => h('button', { onClick: () => { rota.basQ = ''; rota.basYerler = []; rota.basHata = ''; clearTimeout(basZamani); durakBaslangic(x.durak_id); } }, [h('span', x.durak_adi), h('small', [x.ilce_adi, (x.hatlar || []).join(' · ')].filter(Boolean).join(' — '))]))]) : null,
        rota.basAraniyor ? h('p', { class: 'note', role: 'status' }, 'Yer aranıyor…') : null,
        rota.basYerler.length ? h('div', { class: 'sugg yer', role: 'group', 'aria-label': 'Başlangıç yeri sonuçları' }, [h('small', { class: 'yer-baslik' }, 'Başlangıç için yerler (birini seçin)'), ...rota.basYerler.map((y) => h('button', { onClick: () => basYerSec(y) }, [h('span', y.ad), h('small', y.ayrinti)]))]) : null,
        rota.basHata ? h('p', { class: 'err', role: 'status' }, rota.basHata) : null,
        rota.konumHata ? h('p', { class: 'err', role: 'alert' }, rota.konumHata) : null,
        rota.secimModu ? h('p', { class: 'hint', role: 'status' }, rota.secimModu === 'bas' ? 'Haritaya dokunarak başlangıç noktasını seçin.' : 'Haritada bir durağa ya da herhangi bir noktaya dokunun. Hat dışı noktada en yakın duraktan inip yürürsünüz.') : null,
        rota.yakin.length && rota.yakin[0].mesafe_km > 5 ? h('p', { class: 'note', role: 'status' }, `Burada toplu taşıma durağı yok (en yakını ${mesafeYaz(rota.yakin[0].mesafe_km)} uzakta). Varışı seçip Rota bul'a basın, yürüyüş rotası verilir.`) : null,
        rota.varisId && secili.value?.tip !== 'yuruyus' && rota.yakin.length && rota.yakin[0].mesafe_km <= 5 ? h('details', { class: 'binis' }, [
          h('summary', `Biniş durağı: ${durakAd(rota.basDurakId)} (değiştir)`),
          h('div', { class: 'rota-ust' }, [h('small', 'Yakın duraklar'),
            sesVar ? h('button', { class: 'linkbtn', onClick: () => oku(yakinMetni()) }, 'Sesli oku') : null]),
          h('ul', { class: 'yakin', role: 'radiogroup', 'aria-label': 'Başlangıç durağı' }, rota.yakin.map((d) => h('li', { key: d.durak_id }, [
            h('button', { class: 'yk', role: 'radio', 'aria-checked': String(d.durak_id === rota.basDurakId), onClick: () => basDurakSec(d.durak_id) },
              [h('span', d.durak_adi), h('small', `${mesafeYaz(d.mesafe_km)} · ${(d.hatlar || []).join(' · ')}`)])]))),
        ]) : null,
        h('div', { class: 'rota-satir' }, [h('span', { class: 'nokta var', 'aria-hidden': 'true' }),
          h('div', { class: 'rota-alan' }, [h('small', 'Nereye'), h('strong', rota.varisNokta ? rota.varisNokta.ad : vd ? vd.durak_adi : 'Varış seçilmedi')]),
          rota.basDurakId && rota.varisId && !rota.varisNokta ? h('button', { class: 'mini', 'aria-label': 'Başlangıç ve varışı yer değiştir', onClick: yerDegistir }, '⇅') : null]),
        h('div', { class: 'search' }, [
          h('input', { type: 'search', placeholder: 'Varış durağı veya yer ara… (ör. Bakırköy)', autocomplete: 'off', role: 'combobox', 'aria-label': 'Varış durağı veya yer ara',
            'aria-expanded': String(rota.varisAcik && es.length > 0), 'aria-controls': 'varis-liste', 'aria-autocomplete': 'list',
            'aria-activedescendant': rota.vi >= 0 && es[rota.vi] ? 'varis-' + es[rota.vi].durak_id : undefined,
            value: rota.varisQ, onInput: (e) => { rota.varisQ = e.target.value; rota.varisAcik = true; rota.vi = -1; yerOtomatik(); },
            onFocus: () => (rota.varisAcik = true), onBlur: () => setTimeout(() => (rota.varisAcik = false), 200), onKeydown: klavye }),
                    rota.varisAcik && es.length ? h('div', { class: 'sugg', role: 'listbox', id: 'varis-liste' }, es.map((x, i) => h('button', {
            role: 'option', id: 'varis-' + x.durak_id, 'aria-selected': String(i === rota.vi), class: i === rota.vi ? 'aktif' : '', onClick: () => varisSec(x.durak_id),
          }, [h('span', [x.durak_adi, ' ', h('small', x.ilce_adi)]), h('small', (x.hatlar || []).join(' · '))]))) : null,
          rota.varisAcik && rota.varisQ.trim().length >= 3 ? h('div', { class: 'sugg yer', role: 'group', 'aria-label': 'Yerler ve adresler (Türkiye geneli)' }, [
            h('small', { class: 'yer-baslik' }, 'Yerler ve adresler (Türkiye geneli)'),
            h('button', { class: 'yer-ara', onMousedown: (e) => e.preventDefault(), onClick: yerAra, disabled: rota.yerAraniyor }, rota.yerAraniyor ? 'Yer aranıyor…' : rota.yerler.length ? 'Yeniden ara' : `“${rota.varisQ.trim()}” yerini/adresini ara`),
            ...rota.yerler.map((y) => h('button', { onMousedown: (e) => e.preventDefault(), onClick: () => varisNoktaSec(y.enlem, y.boylam, y.ad) }, [h('span', y.ad), h('small', y.ayrinti)])),
            rota.yerHata ? h('p', { class: 'yok', role: 'status' }, rota.yerHata) : null,
            !es.length && !rota.yerler.length && !rota.yerHata ? h('p', { class: 'yok' }, 'Bu adda durak yok. Aşağıda yerler listelenir; haritadan da seçebilirsiniz.') : null]) : null,
        ]),
        h('div', { class: 'rota-dugmeler', role: 'group', 'aria-label': 'Kayıtlı yerler' }, [
          ...['ev', 'is'].map((t) => rota.kayitli[t] ? h('button', { class: 'mini', onClick: () => yereGit(t) }, `${t === 'ev' ? 'Eve' : 'İşe'} git`) : null),
          ...(varisOzet() ? ['ev', 'is'].map((t) => h('button', { class: 'mini ikinci', onClick: () => yerKaydet(t), 'aria-label': `Varışı ${t === 'ev' ? 'ev' : 'iş'} olarak kaydet` }, `${t === 'ev' ? 'Ev' : 'İş'} olarak kaydet`)) : [])]),
        h('div', { class: 'rota-dugmeler', role: 'group', 'aria-label': 'Varış seçimi' }, [
          h('button', { class: 'mini', 'aria-pressed': String(rota.secimModu === 'varis'), onClick: () => modSec('varis') }, 'Haritadan seç'),
          SesTanima ? h('button', { class: 'mini', 'aria-pressed': String(rota.dinliyor), onClick: dinle, 'aria-label': 'Mikrofonla varış söyle' }, rota.dinliyor ? 'Dinleniyor… (kapatmak için bas)' : 'Mikrofonla söyle') : null,
        ]),
        rota.sesHata ? h('p', { class: 'err', role: 'alert' }, rota.sesHata) : null,
        rota.varisNot ? h('p', { class: 'hint', role: 'status' }, rota.varisNot) : null,
        h('div', { class: 'tercih', role: 'group', 'aria-label': 'Rota tercihi' }, [h('small', 'Tercih'),
          ...[['hizli', 'Hızlı'], ['dengeli', 'Dengeli'], ['rahat', 'Rahat']].map(([k, t]) => h('button', { class: 'mini', 'aria-pressed': String(rota.tercih === k),
            onClick: () => { rota.tercih = k; kayitYaz('icomfort-tercih', k); rotaSifirla(); } }, t))]),
        h('div', { class: 'tercih', role: 'group', 'aria-label': 'Kalkış zamanı' }, [h('small', 'Kalkış'),
          h('button', { class: 'mini', 'aria-pressed': String(!rota.kalkisSaat), onClick: () => { rota.kalkisSaat = ''; rotaSifirla(); } }, 'Şimdi'),
          h('input', { type: 'time', 'aria-label': 'Kalkış saati', class: 'saat', value: rota.kalkisSaat, onChange: (e) => { rota.kalkisSaat = e.target.value; rotaSifirla(); } })]),
        h('button', { class: 'btn rota-bul', disabled: !(rota.basDurakId && rota.varisId) || rota.yukleniyor, onClick: rotaBul },
          rota.yukleniyor ? 'Rotalar aranıyor…' : rota.arandi ? 'Rotayı yeniden bul' : 'Rota bul'),
        !rota.arandi && !(rota.basDurakId && rota.varisId) ? h('p', { class: 'note' }, 'Başlangıç ve varışı seçtikten sonra “Rota bul”a basın.') : null,
        h('div', { 'aria-live': 'polite' }, [sonuc]),
        !rota.arandi && rota.son.length ? h('div', { class: 'sonlar' }, [h('small', 'Son rotalar'),
          ...rota.son.map((r) => h('button', { class: 'mini', onClick: () => sonaGit(r) }, `${r.bas.ad} → ${r.varis.ad}`))]) : null,
      ]);
    }

    // -------------------- Yolcu katkıları: görünüm --------------------
    const tarihYaz = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'Europe/Istanbul' });
    const puanYaz = (p) => (p == null ? '–' : Number(p).toFixed(1).replace('.', ','));
    const yildizlar = (deger, ayarla, etiket) => h('div', { class: 'yildiz', role: 'radiogroup', 'aria-label': etiket },
      [1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(deger === n), 'aria-label': `${n} yıldız`,
        class: n <= deger ? 'dolu' : '', onClick: () => ayarla(n) }, '★')));
    const secenekler = (liste, deger, ayarla, etiket) => h('div', { class: 'secim', role: 'radiogroup', 'aria-label': etiket },
      liste.map(([n, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(deger === n), onClick: () => ayarla(n) }, t)));

    function bindimDugmesi(r) {
      if (s.mod !== 'canli' || r.bekleme_dk == null || r.bekleme_dk > 10) return null;
      const bu = T.yolculuk?.sefer_id === r.sefer_id;
      return h('button', { class: ['bindim', bu && 'secili'], 'aria-pressed': String(bu),
        title: 'Bu sefere bindiysen işaretle; indikten sonra değerlendirip XP kazan',
        onClick: () => (bu ? yolculukKaydet(null) : bindim(r.sefer_id, s.durakId, r.hat_kodu, r.varis_zamani)) }, bu ? 'Bindin ✓' : 'Bindim');
    }
    function adimYolculukDugmesi(ge) {
      if (s.mod !== 'canli') return null;
      if (ge.tip === 'bin' && ge.sefer) {
        const bu = T.yolculuk?.sefer_id === ge.sefer.sefer_id;
        return h('button', { class: 'mini', 'aria-pressed': String(bu), onClick: () => bindim(ge.sefer.sefer_id, ge.durakId, ge.hat, ge.sefer.varis) },
          bu ? 'Bindin ✓ İndiğinde değerlendir' : 'Bu sefere bindim');
      }
      if ((ge.tip === 'in' || ge.tip === 'var') && degerlendirilebilir(T.yolculuk) && s.kullanici)
        return h('button', { class: 'btn', onClick: degerlendirmeAc }, 'Yolculuğunu değerlendir (+10 XP)');
      return null;
    }
    function aktifYolculuk() {
      const y = T.yolculuk; if (!y || !s.kullanici) return null;
      const hazir = degerlendirilebilir(y);
      return h('div', { class: 'yolculuk-aktif', role: 'status' }, [
        rozet(y.hat_kodu),
        h('div', { class: 'ya-metin' }, [h('strong', `${y.durak_adi || 'Durak'} durağından bindin · ${saatYaz(y.varis)}`),
          h('small', hazir ? 'Yolculuğun nasıl geçti? Değerlendir, +10 XP kazan.' : 'Araç durağa geldiğinde değerlendirebilirsin.')]),
        h('button', { class: 'btn', disabled: !hazir, onClick: degerlendirmeAc }, 'Değerlendir'),
        h('button', { class: 'mini', 'aria-label': 'Yolculuğu kaldır', title: 'Yolculuğu kaldır', onClick: () => yolculukKaydet(null) }, '✕'),
      ]);
    }
    function bildirimSatiri() {
      const b = T.bildirim; if (!b || b.durak_id !== s.durakId) return null;
      const kod = secHat.value?.hat_kodu;
      const hatlar = b.hatlar.filter((x) => !kod || x.hat_kodu === kod);
      return h('p', { class: 'bildirim' }, hatlar.length
        ? [h('span', { class: 'canli-nokta', 'aria-hidden': 'true' }), 'Yolcu bildirimleri, son 30 dk: ',
           ...hatlar.flatMap((x, k) => [k ? ' · ' : '', h('b', x.hat_kodu), ` ${x.bildirim_sayisi} kişi, çoğunluk ${x.baskin_doluluk.toLocaleLowerCase('tr')}, trafik ${x.baskin_trafik.toLocaleLowerCase('tr')}`])]
        : 'Son 30 dakikada bu durak için yolcu bildirimi yok.');
    }
    // Hat ve durak yorumlarının ortak görünümü; g: { baslik, veri, form, acik, tumu, not, yazDugmesi, soru, kaydet, acikYaz, tumuYaz }
    function yorumBlogu(g) {
      const o = g.veri.ozet, f = g.form, benim = g.veri.yorumlar.find((x) => x.benim);
      const liste = g.tumu ? g.veri.yorumlar : g.veri.yorumlar.slice(0, 3);
      return h('div', { class: 'yorum-bolum' }, [
        adim(g.no, g.baslik, h('span', { style: { marginLeft: 'auto', fontWeight: 400 } },
          o.yorum_sayisi ? `★ ${puanYaz(o.ort_yorum_puani)} · ${o.yorum_sayisi} yorum` : 'Henüz yorum yok')),
        g.not ? h('p', { class: 'note yorum-not' }, g.not) : null,
        ...liste.map((x) => h('div', { class: ['yorum', x.benim && 'benim'], key: x.yorum_id }, [
          h('div', { class: 'yorum-ust' }, [
            h('span', { class: 'yild', 'aria-label': `${x.puan} yıldız` }, '★'.repeat(x.puan) + '☆'.repeat(5 - x.puan)),
            h('b', x.benim ? 'Senin yorumun' : x.yazar), h('small', tarihYaz(x.guncelleme))]),
          x.metin ? h('p', x.metin) : null])),
        g.veri.yorumlar.length > 3 ? h('button', { class: 'linkbtn', onClick: () => g.tumuYaz(!g.tumu) },
          g.tumu ? 'Daha az göster' : `Tüm yorumlar (${g.veri.yorumlar.length})`) : null,
        !s.kullanici ? h('button', { class: 'mini', onClick: () => (s.giris.acik = true) }, 'Yorum yazmak için giriş yap')
        : !g.acik ? h('button', { class: 'mini', onClick: () => g.acikYaz(true) }, benim ? 'Yorumunu düzenle' : g.yazDugmesi)
        : h('form', { class: 'yorum-form', onSubmit: g.kaydet }, [
            yildizlar(f.puan, (n) => (f.puan = n), g.puanEtiketi),
            h('textarea', { rows: 3, maxlength: 500, placeholder: g.soru, 'aria-label': 'Yorum',
              value: f.metin, onInput: (e) => (f.metin = e.target.value) }),
            f.hata ? h('p', { class: 'err' }, f.hata) : null,
            h('div', { class: 'satir' }, [h('button', { class: 'btn', type: 'submit', disabled: f.kaydediliyor }, 'Kaydet'),
              h('button', { class: 'mini', type: 'button', onClick: () => g.acikYaz(false) }, 'Vazgeç')])]),
      ]);
    }
    function durakYorumlari() {
      const y = T.dYorum; if (!y || y.yok || y.id !== s.durakId) return null;
      return yorumBlogu({ no: 3, baslik: `${durakAd(y.id)} durağı hakkında yolcular`, veri: y, form: T.dYorumForm, acik: T.dYorumAcik, tumu: T.dYorumTumu,
        yazDugmesi: 'Bu durağa yorum yaz', puanEtiketi: 'Durak puanı', soru: 'Bu durak nasıl? Kalabalık, temizlik, aydınlatma… (isteğe bağlı)',
        kaydet: durakYorumKaydet, acikYaz: (v) => (T.dYorumAcik = v), tumuYaz: (v) => (T.dYorumTumu = v) });
    }
    function hatYorumlari() {
      const y = T.yorum; if (!secHat.value || !y || y.yok || y.kod !== secHat.value.hat_kodu) return null;
      const o = y.ozet;
      return yorumBlogu({ no: 4, baslik: `${y.kod} hattı hakkında yolcular`, veri: y, form: T.yorumForm, acik: T.yorumAcik, tumu: T.yorumTumu,
        not: o.yolculuk_sayisi ? `${o.yolculuk_sayisi} yolculuk değerlendirmesi · ortalama ★ ${puanYaz(o.ort_yolculuk_puani)}` : '',
        yazDugmesi: 'Bu hatta yorum yaz (+5 XP)', puanEtiketi: 'Hat puanı', soru: 'Bu hat hakkında ne düşünüyorsun? (isteğe bağlı)',
        kaydet: hatYorumKaydet, acikYaz: (v) => (T.yorumAcik = v), tumuYaz: (v) => (T.yorumTumu = v) });
    }
    function degerlendirmePenceresi() {
      const f = T.form, y = T.yolculuk; if (!f || !y) return null;
      return h('div', { class: 'veil', onClick: (e) => { if (e.target === e.currentTarget) T.form = null; } },
        h('form', { class: 'dialog degerlendir', onSubmit: degerlendirmeGonder, 'aria-label': 'Yolculuk değerlendirmesi' }, [
          h('h2', 'Yolculuğun nasıl geçti?'),
          h('p', { class: 'note', style: { margin: 0 } }, `${y.hat_kodu} · ${y.durak_adi} · ${saatYaz(y.varis)}`),
          h('div', { class: 'alan' }, [h('span', 'Araç ne kadar doluydu?'), secenekler(DOLULUK_SEC, f.doluluk, (n) => (f.doluluk = n), 'Araç doluluğu')]),
          h('div', { class: 'alan' }, [h('span', 'Yol ve trafik nasıldı?'), secenekler(TRAFIK_SEC, f.trafik, (n) => (f.trafik = n), 'Trafik')]),
          h('div', { class: 'alan' }, [h('span', 'Genel puan'), yildizlar(f.puan, (n) => (f.puan = n), 'Genel puan')]),
          h('label', ['Kısa yorum (isteğe bağlı)', h('textarea', { rows: 3, maxlength: 280, value: f.yorum, onInput: (e) => (f.yorum = e.target.value) }),
            h('small', { class: 'sayac' }, `${f.yorum.length}/280`)]),
          f.hata ? h('p', { class: 'err' }, f.hata) : null,
          h('button', { class: 'btn', type: 'submit', disabled: f.gonderiliyor }, f.gonderiliyor ? 'Gönderiliyor…' : 'Gönder (+10 XP)'),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => (T.form = null) }, 'Vazgeç'),
        ]));
    }
    const toast = () => (T.toast ? h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' }, T.toast) : null);
    function profilim() {
      const bas = h('h1', 'Profilim');
      if (!s.kullanici) return h('main', { class: 'page' }, [bas, h('p', { class: 'lead' }, 'Profilini görmek için giriş yap.'),
        h('button', { class: 'btn', onClick: () => (s.giris.acik = true) }, 'Giriş yap')]);
      if (T.profilHata) return h('main', { class: 'page' }, [bas, h('p', { class: 'err' }, T.profilHata)]);
      const v = T.profil, p = v?.profil;
      if (!p) return h('main', { class: 'page' }, [bas, h('p', { class: 'note' }, 'Yükleniyor…')]);
      return h('main', { class: 'page profil' }, [
        bas,
        h('p', { class: 'lead' }, 'Yolculuklarını değerlendirip hat yorumları yazdıkça XP ve rozet kazanırsın. Bildirimlerin durakta diğer yolculara görünür ve tahminlerin ne kadar doğru olduğunu ölçmemize yardım eder.'),
        h('div', { class: 'profil-ust' }, [
          h('section', { class: 'card seviye-kart' }, [
            h('div', { class: 'seviye-no' }, [h('small', 'Seviye'), h('strong', String(p.seviye))]),
            h('div', { style: { flex: 1 } }, [h('h3', `${p.toplam_xp} XP`),
              h('div', { class: 'xpbar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(p.seviye_ici_xp), 'aria-label': 'Sonraki seviyeye ilerleme' },
                h('i', { style: { width: p.seviye_ici_xp + '%' } })),
              h('p', { class: 'note', style: { margin: '6px 0 0' } }, `Seviye ${p.seviye + 1} için ${100 - p.seviye_ici_xp} XP kaldı`)])]),
          h('section', { class: 'card sayilar' }, [['Yolculuk', p.yolculuk_sayisi], ['Hat yorumu', p.yorum_sayisi], ['Rozet', `${p.rozet_sayisi}/${v.rozetler.length}`]]
            .map(([t, n]) => h('div', [h('strong', String(n)), h('small', t)]))),
        ]),
        T.siralama?.length ? h('section', { class: 'card' }, [h('h3', 'Haftalık sıralama'),
          h('p', { class: 'note' }, 'Son 7 günde kazanılan XP. Adlar maskelidir; yalnızca ilk 10 görünür.'),
          h('ol', { class: 'siralama' }, T.siralama.map((r) => h('li', { key: r.sira, class: r.benim && 'benim' }, [
            h('b', { class: 'mono' }, String(r.sira)), h('span', r.benim ? `${r.ad} (sen)` : r.ad), h('em', `${r.haftalik_xp} XP`)])))]) : null,
        h('section', { class: 'card' }, [h('h3', 'Rozetler'), h('p', { class: 'note' }, 'Rozetleri veritabanı verir; katkı yaptıkça kendiliğinden açılır.'),
          h('ul', { class: 'rozetler' }, v.rozetler.map((r) => h('li', { class: r.kazanildi ? 'var' : 'yok', key: r.rozet_kodu }, [
            h('span', { class: 'rozet-ikon', 'aria-hidden': 'true' }, r.kazanildi ? '★' : '☆'),
            h('div', [h('strong', r.ad), h('small', r.kazanildi ? `Kazanıldı · ${tarihYaz(r.kazanma)} · ${r.aciklama}` : `Henüz yok · ${r.aciklama}`)])])))]),
        h('section', { class: 'card' }, [h('h3', 'Son katkıların'),
          v.katkilar.length ? h('ul', { class: 'katkilar' }, v.katkilar.map((k) => h('li', { key: k.tur + k.kayit_id }, [
            rozet(k.hat_kodu),
            h('div', { style: { flex: 1, minWidth: 0 } }, [
              h('strong', k.tur === 'yolculuk' ? `${k.durak_adi} · ${k.doluluk}, trafik ${String(k.trafik).toLocaleLowerCase('tr')}` : 'Hat yorumu'),
              h('small', `★ ${k.puan} · ${tarihYaz(k.olusturma)}${k.metin ? ` · “${k.metin}”` : ''}`)]),
            k.xp ? h('span', { class: 'pill' }, `+${k.xp} XP`) : null])))
          : h('p', { class: 'note' }, 'Henüz katkın yok. Yolculuk sekmesinde bir sefere "Bindim" deyip indikten sonra değerlendirebilirsin.')]),
      ]);
    }

    function durakArama() {
      return h('div', { class: 'search' }, [
            h('input', { id: 'durak-ara', type: 'search', placeholder: 'Durak ara… (ör. Kadıköy)', autocomplete: 'off', 'aria-label': 'Durak ara',
              value: s.q, onInput: (e) => { s.q = e.target.value; s.listeAcik = true; }, onFocus: () => (s.listeAcik = true),
              onBlur: () => setTimeout(() => (s.listeAcik = false), 200),
              onKeydown: (e) => { if (e.key === 'Enter' && eslesen.value[0]) durakSec(eslesen.value[0].durak_id); if (e.key === 'Escape') s.listeAcik = false; } }),
            s.listeAcik && eslesen.value.length ? h('div', { class: 'sugg', role: 'listbox' }, eslesen.value.map((x) => h('button', {
              role: 'option', onClick: () => durakSec(x.durak_id),
            }, [h('span', [x.durak_adi, ' ', h('small', x.ilce_adi)]), h('small', (x.hatlar || []).join(' · '))]))) : null,
          ]);
    }
    function yolculuk() {
      const d = s.durakAcik ? durak.value : null;
      return h('main', { id: 'icerik', class: 'trip', style: { display: s.sekme === 'yolculuk' ? '' : 'none' } }, [
        h('h1', { class: 'sr-only' }, 'iComfort: kalabalık tahminli yolculuk planı'),
        h('section', { class: 'panel', 'aria-label': 'Durak paneli' }, [
          s.favoriler.length ? h('div', { class: 'favs' }, s.favoriler.map((f) => h('button', {
            class: 'fav', onClick: () => durakSec(f.durak_id, f.hat_id ?? null),
          }, `★ ${f.etiket ? f.etiket + ' · ' : ''}${f.durak_adi}${f.hat_kodu ? ' · ' + f.hat_kodu : ''}`))) : null,
          aktifYolculuk(),
          // Durak seçiliyken panelde yalnızca durağın bilgileri; rota planı geri düğmesinin arkasında durur
          ...(d ? [h('div', { id: 'durak-bilgi', class: 'durak-ust' }, [
            h('button', { class: 'mini', onClick: () => (s.durakAcik = false) }, '‹ Rota planına dön'),
            h('button', { class: 'mini', onClick: () => durakBaslangic(d.durak_id) }, 'Buradan başla'),
            h('button', { class: 'mini', onClick: () => varisSec(d.durak_id) }, 'Buraya git')])]
          : [rotaPlanla(), adim(1, 'Durak bilgisi'), durakArama(),
            h('p', { class: 'note' }, 'Durağın seferlerini, doluluğunu ve yorumlarını görmek için durak arayın ya da haritada bir durağa dokunun.')]),
          d ? h('div', { class: 'stopcard' }, [
            h('div', { class: 'stophead' }, [
              h('div', { style: { flex: 1 } }, [h('h2', d.durak_adi),
                h('p', [d.ilce_adi ? d.ilce_adi + ' · ' : '', s.hava ? `${Math.round(s.hava.sicaklik_c)}°C ${(s.hava.aciklama || '').toLocaleLowerCase('tr')} · ` : '', d.durak_kodu])]),
              h('button', { class: 'star', 'aria-pressed': String(!!favMi.value), title: s.kullanici ? 'Favorilere ekle/çıkar' : 'Favori için giriş yapın', onClick: favoriDegistir }, favMi.value ? '★' : '☆'),
            ]),
            h('div', { class: 'chips', role: 'group', 'aria-label': 'Bineceğiniz hat' }, [
              h('button', { class: 'chip', 'aria-pressed': String(s.hatId == null), onClick: () => { s.hatId = null; seferleriYukle(); } }, 'Tüm hatlar'),
              ...(d.hatlar || []).filter(Boolean).map((k) => {
                const ht = hatByKod.value[k];
                return h('button', { class: 'chip', 'aria-pressed': String(s.hatId === ht?.hat_id), onClick: () => hatSec(ht.hat_id) },
                  [h('span', { style: { width: '10px', height: '10px', borderRadius: '50%', background: hatRenk(k) } }), k]);
              }),
            ]),
            bildirimSatiri(),
          ]) : null,
          // Analiz bölümleri yalnızca bir durak seçiliyken anlamlı
          ...(d ? [
          adim(1, 'Kalabalık analizi ve öneri', s.yukleniyor ? h('span', { style: { marginLeft: 'auto', fontWeight: 400 } }, 'güncelleniyor…') : null),
          oneriKarti(),
          pano(),
          adim(2, 'Gün içi doluluk', h('div', { class: 'seg', role: 'group' }, [['hafta_ici', 'Hafta içi'], ['hafta_sonu', 'Hafta sonu']].map(([k, t]) =>
            h('button', { 'aria-pressed': String(s.gun === k), onClick: () => { s.gun = k; profilYukle(); } }, t)))),
          gunProfili(),
          durakYorumlari(),
          hatYorumlari(),
          ] : []),
        ]),
        h('div', { class: 'mapwrap' }, [h('div', { id: 'harita', ref: haritaEl, role: 'application', 'aria-label': 'Hat ve durak haritası' })]),
      ]);
    }

    // F2: seçilen hattın durakları x saat ortalama doluluğu
    const isi = reactive({ hat: '', gun: 'hafta_ici', veri: null, yukleniyor: false });
    async function isiYukle() {
      const hat = isi.hat || s.hatlar[0]?.hat_kodu; if (!hat) return;
      isi.hat = hat; isi.yukleniyor = true;
      const g = s.hatlar.find((x) => x.hat_kodu === hat)?.guzergah?.G;
      if (!g) { isi.veri = []; isi.yukleniyor = false; return; }
      const pr = await Promise.all(g.duraklar.map((id) => profilOnbellekten(id, hat, isi.gun)));
      isi.veri = g.duraklar.map((id, k) => ({ ad: durakAd(id), saat: pr[k] || {} })); isi.yukleniyor = false;
    }
    const ISI_SAATLER = Array.from({ length: 19 }, (_, k) => k + 5);
    function csvIndir(ad, satirlar) {
      const kacis = (v) => { const t = String(v ?? ''); return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
      const blob = new Blob(['\ufeff' + satirlar.map((r) => r.map(kacis).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = ad; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    function isiKarti() {
      const v = isi.veri;
      return h('section', { class: 'card isi-kart' }, [
        h('h3', 'Duraklara göre saatlik doluluk (ısı haritası)'),
        h('p', { class: 'note' }, 'Seçilen hattın gidiş yönündeki duraklar, saat saat geçmiş ortalama doluluk (%).'),
        h('div', { class: 'rota-dugmeler noprint' }, [
          ...s.hatlar.map((x) => h('button', { class: 'mini', 'aria-pressed': String(isi.hat === x.hat_kodu), onClick: () => { isi.hat = x.hat_kodu; isiYukle(); } }, x.hat_kodu)),
          h('button', { class: 'mini', 'aria-pressed': String(isi.gun === 'hafta_ici'), onClick: () => { isi.gun = 'hafta_ici'; isiYukle(); } }, 'Hafta içi'),
          h('button', { class: 'mini', 'aria-pressed': String(isi.gun === 'hafta_sonu'), onClick: () => { isi.gun = 'hafta_sonu'; isiYukle(); } }, 'Hafta sonu')]),
        isi.yukleniyor ? h('p', { class: 'note' }, 'Yükleniyor…') : !v?.length ? h('p', { class: 'note' }, 'Bu hat için profil verisi yok.') :
          h('div', { class: 'scroll' }, h('table', { class: 'isi', 'aria-label': `${isi.hat} hattı saatlik doluluk` }, [
            h('thead', h('tr', [h('th', 'Durak'), ...ISI_SAATLER.map((sa) => h('th', String(sa).padStart(2, '0')))])),
            h('tbody', v.map((r) => h('tr', [h('th', { scope: 'row' }, r.ad), ...ISI_SAATLER.map((sa) => {
              const o = r.saat[sa]; return h('td', { style: o == null ? {} : { background: SEVIYE_RENK[seviye(o)], color: '#fff' }, title: o == null ? 'veri yok' : `%${Math.round(o)} · ${seviye(o)}` }, o == null ? '–' : String(Math.round(o)));
            })])))])),
      ]);
    }
    function analiz() {
      const hv = s.analiz.hava, yag = hv.find((r) => r.kategori === 'yagmurlu'), ac = hv.find((r) => r.kategori === 'acik');
      const maks = Math.max(...hv.map((r) => r.ort_doluluk), 1);
      const hatlar = [...new Set(s.analiz.perf.map((r) => r.hat_kodu))];
      const yuzde = yag ? Math.round((yag.genel_ortalamaya_orani - 1) * 100) : null;
      if (s.analiz.hata) return h('main', { class: 'page' }, [h('h1', 'Doluluk analizi'), h('div', { class: 'empty' }, s.analiz.hata)]);
      return h('main', { class: 'page' }, [
        h('h1', yuzde != null ? `Yağmurlu saatlerde araçlar ortalamanın %${yuzde} üstünde dolu` : 'Doluluk analizi'),
        h('p', { class: 'lead' }, 'Geçmiş yolcu sayımları ile saatlik hava durumu eşleştirildi. Tahmin modeli bu farkı katsayı olarak kullanır. Veriler salt okunur görünümlerden (kişisel veri içermez) gelir.'),
        h('div', { class: 'rota-dugmeler noprint' }, [
          h('button', { class: 'mini', onClick: () => csvIndir('hat-performans.csv', [['hat', 'gun', 'ort_doluluk'], ...s.analiz.perf.map((r) => [r.hat_kodu, r.gun, r.ort_doluluk])]) }, 'CSV: hat performansı'),
          h('button', { class: 'mini', onClick: () => csvIndir('hava-doluluk.csv', [['kategori', 'ort_doluluk', 'genel_ortalamaya_orani', 'olcum_sayisi'], ...s.analiz.hava.map((r) => [r.kategori, r.ort_doluluk, r.genel_ortalamaya_orani, r.olcum_sayisi])]) }, 'CSV: hava etkisi'),
          h('button', { class: 'mini', disabled: !isi.veri?.length, onClick: () => csvIndir(`isi-haritasi-${isi.hat}-${isi.gun}.csv`, [['durak', ...ISI_SAATLER], ...isi.veri.map((r) => [r.ad, ...ISI_SAATLER.map((sa) => (r.saat[sa] == null ? '' : Math.round(r.saat[sa])))])]) }, 'CSV: ısı haritası'),
          h('button', { class: 'mini', onClick: () => window.print() }, 'Yazdır / PDF')]),
        h('div', { class: 'grid2' }, [
          h('section', { class: 'card' }, [
            h('h3', 'Hava durumuna göre ortalama doluluk'),
            h('p', { class: 'note' }, 'v_hava_doluluk_etkisi · ölçüm başına araç doluluğu'),
            ...hv.map((r) => h('div', { class: 'hbar' }, [
              h('span', KATEGORI[r.kategori] || r.kategori),
              h('i', [h('b', { style: { width: (r.ort_doluluk / maks) * 100 + '%', background: r.kategori === 'yagmurlu' ? 'var(--h-14M)' : 'var(--muted)' } })]),
              h('em', { class: 'mono' }, '%' + r.ort_doluluk.toFixed(1)),
            ])),
            h('p', { class: 'note', style: { marginTop: '12px' } }, 'Not: sis daha çok sabah zirvesinde görüldüğü için ortalaması yüksek; model saat etkisini ayrıca hesaba katar.'),
          ]),
          h('section', { class: 'card' }, [
            h('h3', 'Hat bazında günlük ortalama doluluk'),
            h('p', { class: 'note' }, 'v_hat_gunluk_performans · son 14 gün, açık renkli çubuklar hafta sonu'),
            ...hatlar.map((k) => {
              const g = s.analiz.perf.filter((r) => r.hat_kodu === k); const mx = 45;
              return h('div', { class: 'spark' }, [rozet(k),
                h('div', { class: 'bars' }, g.map((r) => {
                  const gun = new Date(r.gun + 'T12:00:00').getDay(); const hs = gun === 0 || gun === 6;
                  return h('div', { title: `${r.gun}: %${r.ort_doluluk}`, style: { height: Math.min(r.ort_doluluk / mx, 1) * 100 + '%', background: hatRenk(k), opacity: hs ? 0.35 : 1 } });
                })),
                h('em', { class: 'mono' }, '%' + Number(g.at(-1)?.ort_doluluk ?? 0).toFixed(1))]);
            }),
          ]),
        ]),
        h('div', { class: 'grid2' }, [modelKarti(), uyumKarti()]),
        isiKarti(),
      ]);
    }
    // Doluluk modelinin (gbr-v1) geçmiş ortalamaya göre doğruluğu: ml/sonuclar/metrikler.csv, docs/model-degerlendirme.md
    const MODEL_OLCUM = [['Tüm saatler', 2721, 8.52, 7.48, 11.26, 10.34], ['Kuru saatler', 2623, 8.47, 7.51, 11.21, 10.39], ['Yağışlı saatler', 98, 9.89, 6.69, 12.32, 9.12]];
    function modelKarti() {
      const mk = Math.max(...MODEL_OLCUM.flatMap((r) => [r[2], r[3]]));
      return h('section', { class: 'card' }, [
        h('h3', 'Model doğruluğu: gbr-v1'),
        h('p', { class: 'note' }, 'Ortalama mutlak hata (MAE, doluluk puanı). Düşük daha iyi. Gerçek İstanbulkart sayımlarıyla, eğitimde görülmeyen dönemde ölçüldü.'),
        ...MODEL_OLCUM.flatMap(([ad, n, gecmis, model, , rm]) => [
          h('p', { class: 'model-baslik' }, [h('b', ad), h('small', ` · ${n} ölçüm · hata %${Math.round((1 - model / gecmis) * 100)} azaldı`)]),
          h('div', { class: 'hbar' }, [h('span', 'Geçmiş ort.'), h('i', [h('b', { style: { width: (gecmis / mk) * 100 + '%', background: 'var(--muted)' } })]), h('em', { class: 'mono' }, gecmis.toFixed(2).replace('.', ','))]),
          h('div', { class: 'hbar' }, [h('span', 'gbr-v1'), h('i', [h('b', { style: { width: (model / mk) * 100 + '%', background: '#2f7de1' } })]), h('em', { class: 'mono' }, model.toFixed(2).replace('.', ','))]),
        ]),
        h('p', { class: 'note', style: { marginTop: '10px' } }, 'En büyük kazanç yağışlı saatlerde: model hava etkisini öğrendiği için hata %32 düşüyor.'),
      ]);
    }
    // Yolcuların bildirdiği doluluk ile tahmin seviyesinin uyumu (hat bazında, kişi bilgisi yok)
    function uyumKarti() {
      const u = s.analiz.uyum, top = u.reduce((t, r) => t + r.bildirim_sayisi, 0);
      return h('section', { class: 'card' }, [
        h('h3', 'Yolcu bildirimi ile tahmin uyumu'),
        h('p', { class: 'note' }, 'Yolcu "araç şu kadar doluydu" dedi; tahmin aynı seviyeyi söylemiş mi? Bildirim arttıkça bu ölçü modelin gerçek hayattaki sınavı olur.'),
        u.length ? [...u.map((r) => h('div', { class: 'hbar', key: r.hat_kodu }, [
          h('span', [rozet(r.hat_kodu), h('small', ` ${r.bildirim_sayisi} bildirim`)]),
          h('i', [h('b', { style: { width: r.uyum_yuzdesi + '%', background: SEVIYE_RENK['Rahat'] } })]),
          h('em', { class: 'mono' }, `%${Math.round(r.uyum_yuzdesi)}`)])),
          top < 20 ? h('p', { class: 'note' }, `Toplam ${top} bildirim var; sayı az olduğu için yüzdeler kesin sonuç değil, eğilimdir.`) : null]
          : h('p', { class: 'empty' }, 'Henüz bildirim yok. Yolcular yolculuklarını değerlendirdikçe burada görünür.'),
      ]);
    }

    function yonetim() {
      const k = s.kullanici;
      if (!k || !['operator', 'admin'].includes(k.rol)) return h('main', { class: 'page' }, [h('div', { class: 'lock card' }, [
        h('h3', 'Bu bölüm operatör ve yöneticilere açık'),
        h('p', { class: 'note' }, k ? `“${k.rol}” rolüyle giriş yaptınız; API 403 döndürür.` : 'Operatör veya yönetici hesabıyla giriş yapın.'),
        h('button', { class: 'btn', onClick: () => { s.giris.acik = true; } }, k ? 'Başka hesapla giriş' : 'Giriş yap'),
      ])]);
      const matris = [
        ['rol_uygulama', 'uygulama_rolu', 'Durak/hat/sefer okuma, kendi favorileri (RLS), giriş fonksiyonları', 'e-posta, telefon, şifre hash'],
        ['rol_analist', 'analist_rolu', 'Rapor view\'ları, maskeli kullanıcı listesi (salt okunur)', 'Her türlü yazma, ham tablolar'],
        ['rol_admin', 'yonetici', 'Tüm nesneler, maskesiz görünüm', '—'],
        ['rol_operator', '', 'Hat, durak, araç, sefer yönetimi; sayım ve sefer planlama prosedürleri', 'Ham kullanıcı tablosu'],
        ['rol_ml_servis', '', 'Eğitim verisi okuma, tahmin ve hava verisi yazma', 'Tüm kullanıcı verisi'],
      ];
      const oneriler = RM.ekSeferOnerileri(s.analiz.perf);
      const ekSefer = h('section', { class: 'card' }, [h('h3', 'Ek sefer önerileri'),
        h('p', { class: 'note' }, 'Son 7 günün ortalama dolulukları (v_hat_gunluk_performans): %70 üstü ek sefer önerilir, %85 üstü acildir.'),
        oneriler.length ? h('ul', { class: 'oneri-liste' }, oneriler.map((r) => h('li', { key: r.hat_kodu }, [rozet(r.hat_kodu),
          h('span', [h('strong', r.seviye === 'acil' ? 'Acil ek sefer' : 'Ek sefer önerilir'), h('small', ` · son 7 gün ortalama %${r.ortalama}`)])])))
          : h('p', { class: 'note' }, s.analiz.perf.length ? 'Şu an ek sefer gerektiren hat yok.' : 'Veri yükleniyor…')]);
      return h('main', { class: 'page' }, [
        h('h1', 'Kullanıcılar ve yetkiler'), ekSefer,
        h('p', { class: 'lead' }, 'Kişisel veriler v_kullanici_maskeli view\'ından gelir: yönetici dışındaki her rol adı, e-postayı ve telefonu maskeli görür. Şifre hash\'i hiçbir view\'da yoktur.'),
        h('div', { class: 'grid1' }, [
          h('section', { class: 'card' }, [h('h3', 'Kayıtlı kullanıcılar'), h('p', { class: 'note' }, 'Gateway veritabanına admin olmayan uygulama rolüyle bağlandığı için yönetici girişinde bile maskeli gelir.'),
            s.yonetimHata ? h('p', { class: 'err' }, s.yonetimHata) :
            h('div', { class: 'scroll' }, h('table', { class: 'stack' }, [
              h('thead', h('tr', ['#', 'Ad soyad', 'E-posta', 'Telefon', 'Rol'].map((t) => h('th', t)))),
              h('tbody', s.kullanicilar.map((u) => h('tr', [h('td', { 'data-l': '#' }, u.kullanici_id), h('td', { 'data-l': 'Ad soyad' }, u.ad_soyad), h('td', { 'data-l': 'E-posta' }, u.eposta),
                h('td', { class: 'mono', 'data-l': 'Telefon' }, u.telefon || '—'), h('td', { 'data-l': 'Rol' }, h('span', { class: 'pill' }, u.rol))]))),
            ]))]),
          h('section', { class: 'card' }, [h('h3', 'Veritabanı rol matrisi'), h('p', { class: 'note' }, '07_guvenlik.sql + 15_roles.sql · en az yetki ilkesi · ayrıntılı GRANT listesi: v_yetki_matrisi'),
            h('table', { class: 'stack' }, [h('thead', h('tr', ['Rol', 'Görevlendirmedeki adı', 'Yapabilir', 'Erişemez'].map((t) => h('th', t)))),
              h('tbody', matris.map((r) => h('tr', [h('td', { class: 'mono', 'data-l': 'Rol' }, r[0]), h('td', { class: 'mono', 'data-l': 'Görev adı' }, r[1] || '—'),
                h('td', { 'data-l': 'Yapabilir' }, r[2]), h('td', { 'data-l': 'Erişemez' }, r[3])])))])]),
        ]),
      ]);
    }

    function girisPenceresi() {
      if (!s.giris.acik) return null;
      const doldur = (e, p) => { s.giris.eposta = e; s.giris.sifre = p; };
      const alan = (etiket, ad, ek) => h('label', [etiket, h('input', { value: s.giris[ad] || '', onInput: (e) => (s.giris[ad] = e.target.value), ...ek })]);
      return h('div', { class: 'veil', onClick: (e) => { if (e.target === e.currentTarget) s.giris.acik = false; } },
        h('form', { class: 'dialog', onSubmit: girisYap, 'aria-label': s.kayit ? 'Kayıt' : 'Giriş' }, [
          h('h2', s.kayit ? 'Kayıt ol' : 'Giriş yap'),
          s.kayit ? alan('Ad soyad', 'ad_soyad', { required: true, autocomplete: 'name' }) : null,
          alan('E-posta', 'eposta', { type: 'email', required: true, autocomplete: 'username' }),
          alan('Şifre', 'sifre', { type: 'password', required: true, minlength: s.kayit ? 8 : null, autocomplete: s.kayit ? 'new-password' : 'current-password' }),
          s.kayit ? alan('Telefon (isteğe bağlı)', 'telefon', { type: 'tel', pattern: '05[0-9]{9}', placeholder: '05XXXXXXXXX', autocomplete: 'tel' }) : null,
          s.kayit ? h('p', { class: 'note', style: { margin: 0, fontSize: '13px' } }, 'Şifreniz veritabanında pgcrypto (bcrypt) ile özetlenerek saklanır; e-posta ve telefonunuz diğer rollere maskeli görünür.') : null,
          s.giris.hata ? h('p', { class: 'err' }, s.giris.hata) : null,
          h('button', { class: 'btn', type: 'submit' }, s.kayit ? 'Kayıt ol ve giriş yap' : 'Giriş'),
          h('button', { class: 'linkbtn', type: 'button', onClick: () => { s.kayit = !s.kayit; s.giris.hata = ''; } },
            s.kayit ? 'Hesabınız var mı? Giriş yapın' : 'Hesabınız yok mu? Kayıt olun'),
          s.kayit ? null : h('div', { class: 'hint' }, ['Örnek hesaplar: ',
            h('button', { type: 'button', onClick: () => doldur('ayse.demir@example.com', 'Yolcu1234!') }, 'yolcu'), ' · ',
            h('button', { type: 'button', onClick: () => doldur('mehmet.op@icomfort.app', 'Operator123!') }, 'operatör'), ' · ',
            h('button', { type: 'button', onClick: () => doldur('admin@icomfort.app', 'Admin1234!') }, 'yönetici')]),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => (s.giris.acik = false) }, 'Vazgeç'),
        ]));
    }

    return () => h('div', [
      h('a', { class: 'skip', href: '#icerik', onClick: (e) => { const m = [...document.querySelectorAll('main')].find((x) => x.offsetParent); if (m) { e.preventDefault(); m.setAttribute('tabindex', '-1'); m.focus(); } } }, 'Ana içeriğe geç'),
      h('header', { class: 'top' }, [
        h('div', { class: 'brand' }, [
          h('svg', { width: 34, height: 34, viewBox: '0 0 34 34', 'aria-hidden': 'true', innerHTML:
            '<rect x="15" y="14" width="4" height="20" fill="currentColor" opacity=".55"/><circle cx="17" cy="12" r="11" fill="#ffd200"/><circle cx="17" cy="6.6" r="2" fill="#121417"/><rect x="15.4" y="9.8" width="3.2" height="8.4" rx="1" fill="#121417"/>' }),
          h('div', ['iComfort', h('small', 'Kalabalık tahminli yolculuk')]),
        ]),
        h('span', { class: ['mode', s.mod === 'canli' && 'live'], title: s.mod === 'demo' ? 'API bulunamadı; veritabanından alınmış örnek veriyle çalışıyor' : '' },
          s.mod === 'canli' ? 'Canlı veri' : s.mod === 'demo' ? 'Demo verisi' : 'Bağlanıyor…'),
        h('div', { class: 'yazi', role: 'group', 'aria-label': 'Yazı boyutu' }, [
          h('button', { 'aria-label': 'Yazıyı küçült', disabled: s.yaziBoyu === 0, onClick: () => yaziDegistir(-1) }, 'A−'),
          h('button', { 'aria-label': 'Yazıyı büyüt', disabled: s.yaziBoyu === 3, onClick: () => yaziDegistir(1) }, 'A+')]),
        h('div', { class: 'yazi ayar', role: 'group', 'aria-label': 'Görünüm' }, [
          h('button', { 'aria-pressed': String(gorunum.kontrast), title: 'Yüksek kontrast', onClick: () => gorunumDegistir('kontrast') }, 'Kontrast'),
          h('button', { 'aria-pressed': String(gorunum.basit), title: 'Basit mod: büyük düğmeler, az seçenek', onClick: () => gorunumDegistir('basit') }, 'Basit')]),
        h('nav', { class: 'tabs', role: 'tablist' }, [['yolculuk', 'Yolculuk'], ['analiz', 'Analiz'], ['yonetim', 'Yönetim'], ...(s.kullanici ? [['profil', 'Profil']] : [])].map(([k, t]) =>
          h('button', { class: 'tab', role: 'tab', 'aria-selected': String(s.sekme === k), onClick: () => sekmeSec(k) }, t))),
        s.kullanici
          ? h('button', { class: 'who', onClick: cikis, title: 'Çıkış yap' }, `${s.kullanici.ad_soyad.split(' ')[0]} · ${s.kullanici.rol} ✕`)
          : h('button', { class: 'who', onClick: () => (s.giris.acik = true) }, 'Giriş yap'),
      ]),
      !gorunum.cevrimici ? h('div', { class: 'cevrimdisi', role: 'status' }, 'İnternet bağlantısı yok. Son yüklenen veriyle çalışıyorsunuz; yeni rota, yer araması ve canlı sefer bilgisi alınamayabilir.') : null,
      yolculuk(),
      s.sekme === 'analiz' ? analiz() : null,
      s.sekme === 'yonetim' ? yonetim() : null,
      s.sekme === 'profil' ? profilim() : null,
      girisPenceresi(),
      degerlendirmePenceresi(),
      toast(),
    ]);
  },
};

const app = createApp(Uygulama);
app.mount('#app');
}
