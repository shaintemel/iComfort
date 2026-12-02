// =====================================================================
//  iComfort — Sunum katmanı (Vue 3 + Leaflet)
//  Şablonlar render fonksiyonu (h) ile yazıldı: derleme adımı ve
//  eval gerektirmez, sıkı CSP altında da çalışır.
//  /api erişilebilirse CANLI, değilse DEMO modunda (veritabanından alınmış
//  anlık görüntü + aynı iş kurallarının JS karşılığı) çalışır.
// =====================================================================
{
const { createApp, reactive, computed, h, onMounted, watch, nextTick, ref } = Vue;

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

  const hata = (mesaj, durum = 400) => Object.assign(new Error(mesaj), { durum });

  async function istek(yontem, yol, govde, kullanici) {
    const [p, qs] = yol.split('?'); const q = new URLSearchParams(qs || ''); let m;
    if (p === '/duraklar') { const s = (q.get('q') || '').toLocaleLowerCase('tr'); return duraklar.filter((d) => d.durak_adi.toLocaleLowerCase('tr').includes(s)); }
    if (p === '/hatlar') return hatlar;
    if ((m = p.match(/^\/duraklar\/(\d+)\/alternatifler$/))) return alternatifler(+m[1], q.get('hat') ? +q.get('hat') : null, +(q.get('pencere') || 60));
    if ((m = p.match(/^\/duraklar\/(\d+)\/profil$/))) return profilGetir(+m[1], q.get('hat') ? +q.get('hat') : null, q.get('gun'));
    if ((m = p.match(/^\/duraklar\/(\d+)\/hava$/))) return havaBul(durak[+m[1]]?.ilce_id, Date.now());
    if (p === '/auth/giris') {
      const hs = hesaplar[(govde.eposta || '').toLowerCase()];
      if (!hs || hs.sifre !== govde.sifre) throw hata('E-posta veya şifre hatalı', 401);
      const { sifre, ...k } = hs; return { token: 'demo-' + k.kullanici_id, kullanici: k };
    }
    if (p === '/favoriler') {
      if (!kullanici) throw hata('Giriş yapmanız gerekiyor', 401);
      if (yontem === 'GET') return favoriler.filter((f) => f.kullanici_id === kullanici.kullanici_id);   // RLS karşılığı
      if (favoriler.some((f) => f.kullanici_id === kullanici.kullanici_id && f.durak_id === govde.durak_id && (f.hat_id ?? null) === (govde.hat_id ?? null)))
        throw hata('duplicate key value violates unique constraint "uq_favori"');
      const ht = hatlar.find((x) => x.hat_id === govde.hat_id);
      const f = { favori_id: favSayac++, kullanici_id: kullanici.kullanici_id, etiket: govde.etiket || null, ...pick(durak[govde.durak_id]), hat_id: govde.hat_id ?? null, hat_kodu: ht?.hat_kodu ?? null };
      favoriler.push(f); return { favori_id: f.favori_id };
    }
    if ((m = p.match(/^\/favoriler\/(\d+)$/))) {
      const i = favoriler.findIndex((f) => f.favori_id === +m[1] && f.kullanici_id === kullanici?.kullanici_id);
      if (i >= 0) favoriler.splice(i, 1); return null;
    }
    if (p === '/analiz/hava') return D.havaEtki || [];
    if (p === '/analiz/hat-performans') return D.hatPerformans || [];
    if (p === '/yonetim/kullanicilar') {
      if (!kullanici || !['operator', 'admin'].includes(kullanici.rol)) throw hata('Bu işlem için yetkiniz yok', 403);
      return D.kullanicilar || [];
    }
    throw hata('Bulunamadı', 404);
  }
  return { istek, uretim: D.uretim };
})();

// ---------------------------------------------------------------------
// Uygulama
// ---------------------------------------------------------------------
const Uygulama = {
  setup() {
    const s = reactive({
      mod: 'bekleniyor', sekme: (location.hash || '').slice(1) || 'yolculuk',
      duraklar: [], hatlar: [], q: '', listeAcik: false,
      durakId: null, hatId: null, seferler: [], yukleniyor: false, hata: '',
      profil: [], gun: istGunTipi(Date.now()) ? 'hafta_sonu' : 'hafta_ici', hava: null,
      token: null, kullanici: null, favoriler: [],
      giris: { acik: false, eposta: '', sifre: '', hata: '' },
      analiz: { hava: [], perf: [] }, kullanicilar: [], yonetimHata: '',
    });
    if (!['yolculuk', 'analiz', 'yonetim'].includes(s.sekme)) s.sekme = 'yolculuk';

    async function api(yontem, yol, govde) {
      if (s.mod === 'demo') return demoApi.istek(yontem, yol, govde, s.kullanici);
      const r = await fetch('/api' + yol, {
        method: yontem,
        headers: { 'Content-Type': 'application/json', ...(s.token ? { Authorization: 'Bearer ' + s.token } : {}) },
        body: govde ? JSON.stringify(govde) : undefined,
      });
      if (r.status === 204) return null;
      const j = await r.json().catch(() => null);
      if (!r.ok) throw Object.assign(new Error(j?.hata || 'İstek başarısız'), { durum: r.status });
      return j;
    }

    const durak = computed(() => s.duraklar.find((d) => d.durak_id === s.durakId));
    const hatByKod = computed(() => Object.fromEntries(s.hatlar.map((x) => [x.hat_kodu, x])));
    const durakAd = (id) => s.duraklar.find((d) => d.durak_id === id)?.durak_adi || '';
    const hedef = (kod, yon) => { const g = hatByKod.value[kod]?.guzergah?.[yon]; return g ? durakAd(g.duraklar[g.duraklar.length - 1]) : ''; };
    const eslesen = computed(() => {
      const q = s.q.trim().toLocaleLowerCase('tr');
      return q ? s.duraklar.filter((d) => d.durak_adi.toLocaleLowerCase('tr').includes(q)).slice(0, 8) : [];
    });
    const favMi = computed(() => s.favoriler.find((f) => f.durak_id === s.durakId && (f.hat_id ?? null) === (s.hatId ?? null)));

    async function seferleriYukle() {
      if (!s.durakId) return;
      s.yukleniyor = true; s.hata = '';
      try {
        const qs = `?pencere=60${s.hatId ? '&hat=' + s.hatId : ''}`;
        const [sf, pr, hv] = await Promise.all([
          api('GET', `/duraklar/${s.durakId}/alternatifler${qs}`),
          api('GET', `/duraklar/${s.durakId}/profil?gun=${s.gun}${s.hatId ? '&hat=' + s.hatId : ''}`),
          api('GET', `/duraklar/${s.durakId}/hava`).catch(() => null),
        ]);
        s.seferler = sf.map((r) => ({ ...r, tahmini_oran: sayi(r.tahmini_oran), konfor_puani: sayi(r.konfor_puani) }));
        s.profil = pr; s.hava = hv;
      } catch (e) { s.hata = e.message; } finally { s.yukleniyor = false; }
    }
    async function profilYukle() {
      s.profil = await api('GET', `/duraklar/${s.durakId}/profil?gun=${s.gun}${s.hatId ? '&hat=' + s.hatId : ''}`);
    }
    function durakSec(id, hatId = null) {
      s.durakId = id; s.hatId = hatId; s.q = ''; s.listeAcik = false;
      if (s.sekme !== 'yolculuk') sekmeSec('yolculuk');
      seferleriYukle();
    }
    function hatSec(id) { s.hatId = s.hatId === id ? null : id; seferleriYukle(); }

    async function favoriDegistir() {
      if (!s.kullanici) { s.giris.acik = true; return; }
      try {
        if (favMi.value) await api('DELETE', `/favoriler/${favMi.value.favori_id}`);
        else await api('POST', '/favoriler', { durak_id: s.durakId, hat_id: s.hatId });
        s.favoriler = await api('GET', '/favoriler');
      } catch (e) { s.hata = e.message; }
    }
    async function girisYap(ev) {
      ev?.preventDefault(); s.giris.hata = '';
      try {
        const r = await api('POST', '/auth/giris', { eposta: s.giris.eposta, sifre: s.giris.sifre });
        s.token = r.token; s.kullanici = r.kullanici; s.giris.acik = false; s.giris.sifre = '';
        s.favoriler = await api('GET', '/favoriler');
        if (s.sekme === 'yonetim') yonetimYukle();
      } catch (e) { s.giris.hata = e.message; }
    }
    function cikis() { s.token = null; s.kullanici = null; s.favoriler = []; s.kullanicilar = []; }

    async function analizYukle() {
      const [hv, pf] = await Promise.all([api('GET', '/analiz/hava'), api('GET', '/analiz/hat-performans?gun=14')]);
      s.analiz.hava = hv.map((r) => ({ ...r, ort_doluluk: sayi(r.ort_doluluk), genel_ortalamaya_orani: sayi(r.genel_ortalamaya_orani), olcum_sayisi: sayi(r.olcum_sayisi) }));
      s.analiz.perf = pf;
    }
    async function yonetimYukle() {
      s.yonetimHata = '';
      try { s.kullanicilar = await api('GET', '/yonetim/kullanicilar'); } catch (e) { s.kullanicilar = []; s.yonetimHata = e.message; }
    }
    function sekmeSec(t) {
      s.sekme = t; try { history.replaceState(null, '', '#' + t); } catch {}
      if (t === 'analiz' && !s.analiz.hava.length) analizYukle();
      if (t === 'yonetim') yonetimYukle();
      if (t === 'yolculuk') nextTick(() => harita?.invalidateSize());
    }

    // -------------------- Harita (Leaflet) --------------------
    const haritaEl = ref(null); let harita = null; const isaretler = {}; const cizgiler = {};
    function haritaKur() {
      if (!window.L || !haritaEl.value || harita) return;
      const koyu = document.documentElement.dataset.theme === 'dark' ||
        (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
      harita = L.map(haritaEl.value, { zoomControl: true, attributionControl: true }).setView([41.02, 28.99], 12);
      L.tileLayer(`https://{s}.basemaps.cartocdn.com/${koyu ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`, {
        maxZoom: 18, attribution: '&copy; OpenStreetMap, &copy; CARTO',
      }).addTo(harita);
      for (const ht of s.hatlar) {
        const yol = ht.guzergah.G.duraklar.map((id) => { const d = s.duraklar.find((x) => x.durak_id === id); return [d.enlem, d.boylam]; });
        L.polyline(yol, { color: '#fff', weight: 10, opacity: 0.9 }).addTo(harita);
        cizgiler[ht.hat_id] = L.polyline(yol, { color: hatRenk(ht.hat_kodu), weight: 6, opacity: 0.95, lineJoin: 'round' }).addTo(harita);
      }
      for (const d of s.duraklar) {
        const m = L.circleMarker([d.enlem, d.boylam], { radius: 7, color: '#121417', weight: 3, fillColor: '#fff', fillOpacity: 1 })
          .addTo(harita).on('click', () => durakSec(d.durak_id));
        m.bindTooltip(d.durak_adi, { className: 'stoplabel', direction: 'right', offset: [8, 0] });
        isaretler[d.durak_id] = m;
      }
      harita.fitBounds(L.latLngBounds(s.duraklar.map((d) => [d.enlem, d.boylam])).pad(0.08));
      haritaGuncelle();
    }
    function haritaGuncelle() {
      if (!harita) return;
      const secHat = s.hatlar.find((x) => x.hat_id === s.hatId);
      for (const [id, c] of Object.entries(cizgiler)) c.setStyle({ opacity: !secHat || +id === secHat.hat_id ? 0.95 : 0.22 });
      for (const [id, m] of Object.entries(isaretler)) {
        const sec = +id === s.durakId;
        m.setStyle({ radius: sec ? 12 : 7, fillColor: sec ? '#ffd200' : '#fff', weight: sec ? 4 : 3 });
        m.unbindTooltip();
        m.bindTooltip(durakAd(+id), { className: 'stoplabel', direction: 'right', offset: [sec ? 12 : 8, 0], permanent: sec });
        if (sec) { m.bringToFront(); if (!harita.getBounds().pad(-0.1).contains(m.getLatLng())) harita.panTo(m.getLatLng()); }
      }
    }
    watch(() => [s.durakId, s.hatId], haritaGuncelle);

    onMounted(async () => {
      try {
        const r = await fetch('/api/saglik', { signal: AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined });
        const j = await r.json(); s.mod = j?.durum === 'ok' ? 'canli' : 'demo';
      } catch { s.mod = 'demo'; }
      [s.duraklar, s.hatlar] = await Promise.all([api('GET', '/duraklar'), api('GET', '/hatlar')]);
      const baslangic = s.duraklar.find((d) => d.durak_adi === 'Söğütlüçeşme') || s.duraklar[0];
      const hat34 = s.hatlar.find((x) => x.hat_kodu === '34');
      durakSec(baslangic.durak_id, hat34?.hat_id ?? null);
      if (s.sekme !== 'yolculuk') sekmeSec(s.sekme);
      await nextTick(); haritaKur();
      setInterval(() => { if (s.sekme === 'yolculuk') seferleriYukle(); }, 60e3);
      addEventListener('hashchange', () => { const t = location.hash.slice(1); if (['yolculuk', 'analiz', 'yonetim'].includes(t) && t !== s.sekme) sekmeSec(t); });
    });

    // -------------------- Görünüm parçaları --------------------
    const rozet = (kod) => h('span', { class: 'badge', style: { background: hatRenk(kod) } }, kod);
    const adim = (n, metin, ek) => h('div', { class: 'step' }, [h('b', n), metin, ek]);

    function oneriKarti() {
      const r = s.seferler; if (!r.length) return null;
      const en = r.find((x) => x.onerilen);
      const ilk = r.find((x) => x.ayni_hat) || r[0];
      if (!en || en.tahmini_oran == null) return h('div', { class: 'advice none' }, [h('div', { class: 'big' }, '—'), h('strong', 'Tahmin için yeterli veri yok')]);
      const ayni = en === ilk;
      const fark = ilk.tahmini_oran != null ? Math.round(ilk.tahmini_oran - en.tahmini_oran) : null;
      return h('div', { class: 'advice', role: 'status' }, [
        h('div', { class: 'big mono' }, en.bekleme_dk + "'"),
        h('strong', ayni
          ? `İlk gelen ${en.hat_kodu} seferine bin — ${en.seviye.toLocaleLowerCase('tr')} (%${Math.round(en.tahmini_oran)})`
          : `${en.bekleme_dk} dk bekle, ${saatYaz(en.varis_zamani)}'deki ${en.hat_kodu} seferine bin`),
        h('span', ayni
          ? `Önümüzdeki 60 dakikada bundan daha rahat bir seçenek görünmüyor.`
          : `İlk gelen ${ilk.hat_kodu} (${saatYaz(ilk.varis_zamani)}) %${Math.round(ilk.tahmini_oran)} dolu; önerilen sefer %${Math.round(en.tahmini_oran)}${fark > 0 ? ` — ${fark} puan daha rahat` : ''}${en.ayni_hat ? '' : ' (farklı hat, aynı yöne bakın)'}.`),
      ]);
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
            h('small', `${r.ayni_hat ? 'Beklediğiniz hat' : 'Alternatif hat'} · konfor ${r.konfor_puani ?? '–'}`),
          ]),
          h('div', { class: 'eta mono' }, [saatYaz(r.varis_zamani), h('small', r.bekleme_dk === 0 ? 'şimdi' : `${r.bekleme_dk} dk`)]),
          h('div', { class: 'meter' }, [
            h('i', [h('b', { style: { width: Math.min(r.tahmini_oran ?? 0, 100) + '%', background: SEVIYE_RENK[sv] } })]),
            h('em', r.tahmini_oran == null ? 'Veri yok' : `%${Math.round(r.tahmini_oran)} · ${sv}`),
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
        ]) : h('p', { class: 'empty' }, 'Bu seçim için geçmiş veri yok.'),
        h('div', { class: 'legend' }, ['Boş', 'Rahat', 'Kalabalık', 'Çok Kalabalık'].map((k) => h('span', { style: { '--c': SEVIYE_RENK[k] } }, k))),
      ]);
    }

    function yolculuk() {
      const d = durak.value;
      return h('div', { class: 'trip', style: { display: s.sekme === 'yolculuk' ? '' : 'none' } }, [
        h('section', { class: 'panel', 'aria-label': 'Durak paneli' }, [
          s.favoriler.length ? h('div', { class: 'favs' }, s.favoriler.map((f) => h('button', {
            class: 'fav', onClick: () => durakSec(f.durak_id, f.hat_id ?? null),
          }, `★ ${f.etiket ? f.etiket + ' · ' : ''}${f.durak_adi}${f.hat_kodu ? ' · ' + f.hat_kodu : ''}`))) : null,
          adim(1, 'Durak ve hat seçimi'),
          h('div', { class: 'search' }, [
            h('input', { id: 'durak-ara', type: 'search', placeholder: 'Durak ara… (ör. Kadıköy)', autocomplete: 'off', 'aria-label': 'Durak ara',
              value: s.q, onInput: (e) => { s.q = e.target.value; s.listeAcik = true; }, onFocus: () => (s.listeAcik = true),
              onBlur: () => setTimeout(() => (s.listeAcik = false), 200),
              onKeydown: (e) => { if (e.key === 'Enter' && eslesen.value[0]) durakSec(eslesen.value[0].durak_id); if (e.key === 'Escape') s.listeAcik = false; } }),
            s.listeAcik && eslesen.value.length ? h('div', { class: 'sugg', role: 'listbox' }, eslesen.value.map((x) => h('button', {
              role: 'option', onClick: () => durakSec(x.durak_id),
            }, [h('span', [x.durak_adi, ' ', h('small', x.ilce_adi)]), h('small', (x.hatlar || []).join(' · '))]))) : null,
          ]),
          d ? h('div', { class: 'stopcard' }, [
            h('div', { class: 'stophead' }, [
              h('div', { style: { flex: 1 } }, [h('h2', d.durak_adi),
                h('p', [d.ilce_adi, s.hava ? ` · ${Math.round(s.hava.sicaklik_c)}°C ${s.hava.aciklama.toLocaleLowerCase('tr')}` : '', ` · ${d.durak_kodu}`])]),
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
          ]) : null,
          adim(2, 'Kalabalık analizi ve öneri', s.yukleniyor ? h('span', { style: { marginLeft: 'auto', fontWeight: 400 } }, 'güncelleniyor…') : null),
          oneriKarti(),
          pano(),
          adim(3, 'Gün içi doluluk', h('div', { class: 'seg', role: 'group' }, [['hafta_ici', 'Hafta içi'], ['hafta_sonu', 'Hafta sonu']].map(([k, t]) =>
            h('button', { 'aria-pressed': String(s.gun === k), onClick: () => { s.gun = k; profilYukle(); } }, t)))),
          gunProfili(),
        ]),
        h('div', { class: 'mapwrap' }, [h('div', { id: 'harita', ref: haritaEl, role: 'application', 'aria-label': 'Hat ve durak haritası' })]),
      ]);
    }

    function analiz() {
      const hv = s.analiz.hava, yag = hv.find((r) => r.kategori === 'yagmurlu'), ac = hv.find((r) => r.kategori === 'acik');
      const maks = Math.max(...hv.map((r) => r.ort_doluluk), 1);
      const hatlar = [...new Set(s.analiz.perf.map((r) => r.hat_kodu))];
      const yuzde = yag ? Math.round((yag.genel_ortalamaya_orani - 1) * 100) : null;
      return h('main', { class: 'page' }, [
        h('h1', yuzde != null ? `Yağmurlu saatlerde araçlar ortalamanın %${yuzde} üstünde dolu` : 'Doluluk analizi'),
        h('p', { class: 'lead' }, 'Geçmiş yolcu sayımları ile saatlik hava durumu eşleştirildi. Tahmin modeli bu farkı katsayı olarak kullanır. Veriler salt okunur analist rolüyle okunur.'),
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
        ['rol_uygulama', 'Durak/hat/sefer okuma, kendi favorileri (RLS), giriş fonksiyonları', 'e-posta, telefon, şifre hash'],
        ['rol_operator', 'Hat, durak, araç, sefer yönetimi; sayım ve sefer planlama prosedürleri', 'Ham kullanıcı tablosu'],
        ['rol_ml_servis', 'Eğitim verisi okuma, tahmin ve hava verisi yazma', 'Tüm kullanıcı verisi'],
        ['rol_analist', 'Rapor view\'ları, maskeli kullanıcı listesi (salt okunur)', 'Her türlü yazma, ham tablolar'],
        ['rol_admin', 'Tüm nesneler, maskesiz görünüm', '—'],
      ];
      return h('main', { class: 'page' }, [
        h('h1', 'Kullanıcılar ve yetkiler'),
        h('p', { class: 'lead' }, 'Kişisel veriler v_kullanici_maskeli view\'ından gelir: yönetici dışındaki her rol adı, e-postayı ve telefonu maskeli görür. Şifre hash\'i hiçbir view\'da yoktur.'),
        h('div', { class: 'grid1' }, [
          h('section', { class: 'card' }, [h('h3', 'Kayıtlı kullanıcılar'), h('p', { class: 'note' }, 'Bu bağlantı analist rolüyle açıldığı için maskeli.'),
            s.yonetimHata ? h('p', { class: 'err' }, s.yonetimHata) :
            h('div', { class: 'scroll' }, h('table', { class: 'stack' }, [
              h('thead', h('tr', ['#', 'Ad soyad', 'E-posta', 'Telefon', 'Rol'].map((t) => h('th', t)))),
              h('tbody', s.kullanicilar.map((u) => h('tr', [h('td', { 'data-l': '#' }, u.kullanici_id), h('td', { 'data-l': 'Ad soyad' }, u.ad_soyad), h('td', { 'data-l': 'E-posta' }, u.eposta),
                h('td', { class: 'mono', 'data-l': 'Telefon' }, u.telefon || '—'), h('td', { 'data-l': 'Rol' }, h('span', { class: 'pill' }, u.rol))]))),
            ]))]),
          h('section', { class: 'card' }, [h('h3', 'Veritabanı rol matrisi'), h('p', { class: 'note' }, '07_guvenlik.sql · en az yetki ilkesi'),
            h('table', { class: 'stack' }, [h('thead', h('tr', ['Rol', 'Yapabilir', 'Erişemez'].map((t) => h('th', t)))),
              h('tbody', matris.map((r) => h('tr', [h('td', { class: 'mono', 'data-l': 'Rol' }, r[0]), h('td', { 'data-l': 'Yapabilir' }, r[1]), h('td', { 'data-l': 'Erişemez' }, r[2])])))])]),
        ]),
      ]);
    }

    function girisPenceresi() {
      if (!s.giris.acik) return null;
      const doldur = (e, p) => { s.giris.eposta = e; s.giris.sifre = p; };
      return h('div', { class: 'veil', onClick: (e) => { if (e.target === e.currentTarget) s.giris.acik = false; } },
        h('form', { class: 'dialog', onSubmit: girisYap, 'aria-label': 'Giriş' }, [
          h('h2', 'Giriş yap'),
          h('label', ['E-posta', h('input', { type: 'email', required: true, value: s.giris.eposta, onInput: (e) => (s.giris.eposta = e.target.value), autocomplete: 'username' })]),
          h('label', ['Şifre', h('input', { type: 'password', required: true, value: s.giris.sifre, onInput: (e) => (s.giris.sifre = e.target.value), autocomplete: 'current-password' })]),
          s.giris.hata ? h('p', { class: 'err' }, s.giris.hata) : null,
          h('button', { class: 'btn', type: 'submit' }, 'Giriş'),
          h('div', { class: 'hint' }, ['Örnek hesaplar: ',
            h('button', { type: 'button', onClick: () => doldur('ayse.demir@example.com', 'Yolcu1234!') }, 'yolcu'), ' · ',
            h('button', { type: 'button', onClick: () => doldur('mehmet.op@icomfort.app', 'Operator123!') }, 'operatör'), ' · ',
            h('button', { type: 'button', onClick: () => doldur('admin@icomfort.app', 'Admin1234!') }, 'yönetici')]),
          h('button', { class: 'btn ghost', type: 'button', onClick: () => (s.giris.acik = false) }, 'Vazgeç'),
        ]));
    }

    return () => h('div', [
      h('header', { class: 'top' }, [
        h('div', { class: 'brand' }, [
          h('svg', { width: 34, height: 34, viewBox: '0 0 34 34', 'aria-hidden': 'true', innerHTML:
            '<rect x="15" y="14" width="4" height="20" fill="currentColor" opacity=".55"/><circle cx="17" cy="12" r="11" fill="#ffd200"/><circle cx="17" cy="6.6" r="2" fill="#121417"/><rect x="15.4" y="9.8" width="3.2" height="8.4" rx="1" fill="#121417"/>' }),
          h('div', ['iComfort', h('small', 'Kalabalık tahminli yolculuk')]),
        ]),
        h('span', { class: ['mode', s.mod === 'canli' && 'live'], title: s.mod === 'demo' ? 'API bulunamadı; veritabanından alınmış örnek veriyle çalışıyor' : '' },
          s.mod === 'canli' ? 'Canlı veri' : s.mod === 'demo' ? 'Demo verisi' : 'Bağlanıyor…'),
        h('nav', { class: 'tabs', role: 'tablist' }, [['yolculuk', 'Yolculuk'], ['analiz', 'Analiz'], ['yonetim', 'Yönetim']].map(([k, t]) =>
          h('button', { class: 'tab', role: 'tab', 'aria-selected': String(s.sekme === k), onClick: () => sekmeSec(k) }, t))),
        s.kullanici
          ? h('button', { class: 'who', onClick: cikis, title: 'Çıkış yap' }, `${s.kullanici.ad_soyad.split(' ')[0]} · ${s.kullanici.rol} ✕`)
          : h('button', { class: 'who', onClick: () => (s.giris.acik = true) }, 'Giriş yap'),
      ]),
      yolculuk(),
      s.sekme === 'analiz' ? analiz() : null,
      s.sekme === 'yonetim' ? yonetim() : null,
      girisPenceresi(),
    ]);
  },
};

const app = createApp(Uygulama);
app.mount('#app');
}
