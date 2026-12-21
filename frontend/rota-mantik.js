// Rota hesabının saf (arayüzden bağımsız) yardımcıları. Tarayıcıda window.RotaMantik,
// Node'da require('./rota-mantik.js') olarak kullanılır; testleri: node --test frontend/test
(function (kok) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;

  function haversine(la1, lo1, la2, lo2) {
    const dla = rad(la2 - la1), dlo = rad(lo2 - lo1);
    const a = Math.sin(dla / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dlo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // Aksansız, büyük/küçük harf duyarsız karşılaştırma: "kadikoy" -> "kadıköy" ile eşleşir
  function katla(t) {
    return String(t ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ü/g, 'u')
      .replace(/ş/g, 's').replace(/ç/g, 'c').replace(/ğ/g, 'g').trim();
  }

  // hatlar: [{hat_kodu, guzergah: {G: {duraklar:[id], varis_dk:[dk]}, D: {...}}}]
  // from'dan to'ya tek aktarmalı yollar; en kısa toplam yolculuk süresine göre sıralı
  function aktarmaliAdaylar(hatlar, from, to, enFazla = 2) {
    const par = [];
    for (const ht of hatlar) for (const yon of ['G', 'D']) {
      const g = ht.guzergah?.[yon]; if (g) par.push({ ht, yon, g });
    }
    const sonuc = [];
    for (const a of par) {
      const i = a.g.duraklar.indexOf(from); if (i < 0) continue;
      for (const b of par) {
        if (a.ht.hat_kodu === b.ht.hat_kodu) continue;
        const j = b.g.duraklar.indexOf(to); if (j < 0) continue;
        for (let x1 = i + 1; x1 < a.g.duraklar.length; x1++) {
          const x = a.g.duraklar[x1]; if (x === to) continue;
          const i2 = b.g.duraklar.indexOf(x);
          if (i2 < 0 || i2 >= j) continue;
          const sure = (a.g.varis_dk[x1] - a.g.varis_dk[i]) + (b.g.varis_dk[j] - b.g.varis_dk[i2]);
          sonuc.push({ x, sure, p1: { ht: a.ht, yon: a.yon, g: a.g, i, j: x1 }, p2: { ht: b.ht, yon: b.yon, g: b.g, i: i2, j } });
        }
      }
    }
    sonuc.sort((m, n) => m.sure - n.sure);
    const gorulen = new Set(), cikti = [];
    for (const r of sonuc) {
      const k = `${r.p1.ht.hat_kodu}|${r.p2.ht.hat_kodu}|${r.x}`;
      if (gorulen.has(k)) continue; gorulen.add(k); cikti.push(r);
      if (cikti.length >= enFazla) break;
    }
    return cikti;
  }

  // Nokta ile kırık çizgi (enlem/boylam çiftleri) arasındaki en kısa uzaklık, km
  function sapmaKm(la, lo, cizgi) {
    if (!cizgi.length) return Infinity;
    if (cizgi.length === 1) return haversine(la, lo, cizgi[0][0], cizgi[0][1]);
    const kx = Math.cos(rad(la)) * 111.32, ky = 110.57;     // yerel düzleme yaklaşık dönüşüm (km)
    let en = Infinity;
    for (let k = 0; k < cizgi.length - 1; k++) {
      const ax = (cizgi[k][1] - lo) * kx, ay = (cizgi[k][0] - la) * ky;
      const bx = (cizgi[k + 1][1] - lo) * kx, by = (cizgi[k + 1][0] - la) * ky;
      const dx = bx - ax, dy = by - ay, uz = dx * dx + dy * dy;
      const t = uz === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / uz));
      en = Math.min(en, Math.hypot(ax + t * dx, ay + t * dy));
    }
    return en;
  }

  // "HH:MM" -> bir sonraki o saatin zaman damgası (geçmişse yarın)
  function sonrakiSaatMs(hhmm, simdi = Date.now()) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); if (!m) return null;
    const d = new Date(simdi); d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() < simdi - 60e3) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  // Seçilen sefer çok doluysa ve kısa süre sonra belirgin biçimde boş bir sefer varsa öneri
  function seferUyarisi(seferler, esik = 85, fark = 20, enGec = 20) {
    const ilk = seferler?.[0]; if (!ilk || ilk.oran == null || ilk.oran < esik) return null;
    const alt = seferler.slice(1).find((x) => x.oran != null && x.oran <= ilk.oran - fark && x.bekleme_dk - ilk.bekleme_dk <= enGec);
    return alt ? { ilk, alt, bekle_dk: alt.bekleme_dk - ilk.bekleme_dk } : null;
  }

  // Aşırı dolu hatlar için ek sefer önerisi (son günlerin ortalamasına göre)
  function ekSeferOnerileri(perf, gun = 7) {
    const hatlar = {};
    for (const r of perf) (hatlar[r.hat_kodu] ||= []).push(r);
    return Object.entries(hatlar).map(([hat, rows]) => {
      const son = rows.sort((a, b) => String(a.gun).localeCompare(String(b.gun))).slice(-gun);
      const ort = son.reduce((t, r) => t + Number(r.ort_doluluk), 0) / son.length;
      return { hat_kodu: hat, ortalama: Math.round(ort * 10) / 10, seviye: ort >= 85 ? 'acil' : ort >= 70 ? 'onerilir' : 'yok' };
    }).filter((r) => r.seviye !== 'yok').sort((a, b) => b.ortalama - a.ortalama);
  }

  const API = { haversine, katla, aktarmaliAdaylar, sapmaKm, sonrakiSaatMs, seferUyarisi, ekSeferOnerileri };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else kok.RotaMantik = API;
})(typeof window !== 'undefined' ? window : globalThis);
