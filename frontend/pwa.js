// Uygulama kurulumu ve otomatik güncelleme.
// 1) Servis çalışanını kaydeder (yalnızca localhost veya https üzerinde çalışır).
// 2) Çalışırken yeni sürüm yayınlanmış mı diye bakar; varsa sayfayı yeniler.
(function () {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((kayit) => {
    setInterval(() => kayit.update().catch(() => {}), 10 * 60e3);
  }).catch(() => {});

  const DOSYALAR = ['index.html', 'app.js', 'demo-veri.js'];
  const imza = async () => {
    const parcalar = await Promise.all(DOSYALAR.map(async (d) => {
      const r = await fetch(d + '?v=' + Date.now(), { cache: 'no-store' });
      const m = await r.text();
      let h = 0; for (let i = 0; i < m.length; i++) h = (Math.imul(h, 31) + m.charCodeAt(i)) | 0;
      return h + ':' + m.length;
    }));
    return parcalar.join('|');
  };

  let ilk = null, bekliyor = false;
  imza().then((s) => { ilk = s; }).catch(() => {});

  async function kontrolEt() {
    if (!ilk || bekliyor || !navigator.onLine) return;
    try {
      if ((await imza()) === ilk) return;
      bekliyor = true;                                   // yeni sürüm var
      // Kullanıcı yazarken yenileme yapma: uygulama arka plana geçince ya da
      // 30 sn etkileşimsiz kalınca yenile.
      const yenile = () => location.reload();
      if (document.hidden) return yenile();
      document.addEventListener('visibilitychange', () => { if (document.hidden) yenile(); });
      let son = Date.now();
      ['pointerdown', 'keydown'].forEach((o) => addEventListener(o, () => { son = Date.now(); }, { passive: true }));
      setInterval(() => { if (Date.now() - son > 30e3 && !document.querySelector('dialog[open]')) yenile(); }, 5e3);
    } catch {}
  }
  setInterval(kontrolEt, 2 * 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kontrolEt(); });
})();
