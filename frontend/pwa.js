// Uygulama kurulumu ve otomatik güncelleme.
// 1) Sayfanın altındaki "Ana ekrana ekle" düğmesi.
// 2) Servis çalışanını kaydeder (yalnızca localhost veya https üzerinde çalışır).
// 3) Çalışırken yeni sürüm yayınlanmış mı diye bakar; varsa sayfayı yeniler.

// --- 1) Ana ekrana ekle düğmesi --------------------------------------------
// Tarayıcı kurulumu destekliyorsa (beforeinstallprompt) tek dokunuşla yükleme
// penceresi açılır. Desteklemiyorsa (ör. https olmayan adres, iPhone) o cihaza
// uygun kısa yönerge gösterilir. Uygulama zaten kuruluysa hiç görünmez.
(function () {
  const kuruluMu = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (kuruluMu()) return;
  if (/[?&]temiz/.test(location.search)) return;                 // ekran kaydı ve görüntü için düğmeyi gizler
  let kapali = false; try { kapali = sessionStorage.getItem('icomfort_ekle_kapali') === '1'; } catch {}
  if (kapali) return;

  const st = document.createElement('style');
  st.textContent = `
  .ekle-sarmal{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(12px + env(safe-area-inset-bottom));z-index:2000;display:flex;align-items:stretch;
    background:#ffd200;color:#121417;border-radius:999px;box-shadow:0 6px 22px rgba(0,0,0,.35);font:700 15px/1 Overpass,system-ui,sans-serif;max-width:calc(100vw - 24px)}
  .ekle-sarmal button{all:unset;cursor:pointer;box-sizing:border-box}
  .ekle-sarmal .ekle-ana{display:flex;align-items:center;gap:8px;padding:13px 10px 13px 18px;white-space:nowrap}
  .ekle-sarmal .ekle-kapat{padding:13px 16px 13px 8px;opacity:.6;font-size:18px;line-height:1}
  .ekle-sarmal button:focus-visible{outline:3px solid #121417;outline-offset:-3px;border-radius:999px}
  .ekle-yonerge{position:fixed;inset:0;z-index:2100;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}
  .ekle-kutu{background:#fff;color:#121417;width:min(460px,100%);border-radius:18px 18px 0 0;padding:20px 20px calc(20px + env(safe-area-inset-bottom));font:16px/1.5 Overpass,system-ui,sans-serif}
  .ekle-kutu h3{margin:0 0 8px;font-size:19px}.ekle-kutu ol{margin:8px 0 14px;padding-left:22px}.ekle-kutu li{margin:6px 0}
  .ekle-kutu small{display:block;color:#5a626c;margin-bottom:14px}
  .ekle-kutu .ekle-tamam{all:unset;cursor:pointer;display:block;text-align:center;background:#121417;color:#fff;border-radius:10px;padding:12px;font-weight:700}
  @media (prefers-color-scheme:dark){.ekle-kutu{background:#191c20;color:#eef0f2}.ekle-kutu small{color:#9aa3ad}.ekle-kutu .ekle-tamam{background:#ffd200;color:#121417}}`;
  document.head.appendChild(st);

  let istem = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); istem = e; });

  const sarmal = document.createElement('div');
  sarmal.className = 'ekle-sarmal';
  sarmal.innerHTML = '<button type="button" class="ekle-ana" aria-label="Uygulamayı ana ekrana ekle"><span aria-hidden="true">＋</span><span>Ana ekrana ekle</span></button>' +
                     '<button type="button" class="ekle-kapat" aria-label="Kapat">✕</button>';
  const sayfayaEkle = () => document.body.appendChild(sarmal);
  document.body ? sayfayaEkle() : document.addEventListener('DOMContentLoaded', sayfayaEkle);

  sarmal.querySelector('.ekle-kapat').addEventListener('click', () => {
    sarmal.remove(); try { sessionStorage.setItem('icomfort_ekle_kapali', '1'); } catch {}
  });
  addEventListener('appinstalled', () => sarmal.remove());

  function yonerge() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const opera = /opr\/|opera/i.test(navigator.userAgent);
    const adimlar = ios
      ? ["Safari'de alttaki <b>Paylaş</b> simgesine (kare ve ok) dokunun.", "Aşağı kaydırıp <b>Ana Ekrana Ekle</b>'yi seçin.", "Sağ üstten <b>Ekle</b>'ye basın."]
      : ['Tarayıcının <b>⋮</b> menüsünü açın' + (opera ? ' (Opera simgesi ya da ⋮).' : '.'), '<b>Uygulamayı yükle</b> ya da <b>Ana ekrana ekle</b> satırına dokunun.', "Çıkan pencerede <b>Yükle</b> / <b>Ekle</b>'ye basın."];
    const kaplama = document.createElement('div');
    kaplama.className = 'ekle-yonerge';
    kaplama.innerHTML = '<div class="ekle-kutu" role="dialog" aria-modal="true" aria-label="Ana ekrana ekleme"><h3>Ana ekrana ekle</h3><ol>' +
      adimlar.map((a) => '<li>' + a + '</li>').join('') + '</ol>' +
      (isSecureContext ? '' : '<small>Bu adres https olmadığı için tarayıcı tek dokunuşla kurulum sunmuyor. Menüdeki "Ana ekrana ekle" yine de çalışır.</small>') +
      '<button type="button" class="ekle-tamam">Tamam</button></div>';
    const kapat = () => kaplama.remove();
    kaplama.addEventListener('click', (e) => { if (e.target === kaplama) kapat(); });
    kaplama.querySelector('.ekle-tamam').addEventListener('click', kapat);
    document.body.appendChild(kaplama);
    kaplama.querySelector('.ekle-tamam').focus();
  }

  sarmal.querySelector('.ekle-ana').addEventListener('click', async () => {
    if (istem) {
      istem.prompt();
      const { outcome } = await istem.userChoice.catch(() => ({}));
      istem = null;
      if (outcome === 'accepted') sarmal.remove();
    } else yonerge();
  });
})();

// --- 2-3) Servis çalışanı ve otomatik güncelleme -------------------------------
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
