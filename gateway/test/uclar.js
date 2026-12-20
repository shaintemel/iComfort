// Gateway'in tüm uçlarını ve hata durumlarını sırayla dener, beklenen
// durum koduyla karşılaştırır. Örnek kimlikleri API'nin kendisinden alır,
// veritabanına doğrudan bağlanmaz.
//
// Kullanım (gateway çalışırken, gateway klasöründe):
//   node test/uclar.js                         -> http://localhost:8080
//   node test/uclar.js https://ornek.onrender.com
const TABAN = (process.argv[2] ?? `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, "") + "/api/v1";

const sonuclar = [];
// Veri eksikliği yüzünden denenemeyen istek: hata sayılmaz, nedeni yazılır.
function atla(ad, istek, neden) {
  sonuclar.push({ tamam: true, atlandi: true, ad, istek, beklenen: "-", durum: "-", ozet: `ATLANDI: ${neden}` });
}
async function dene(ad, beklenen, yontem, yol, { govde, jeton, hamGovde } = {}) {
  const basliklar = {};
  if (govde !== undefined || hamGovde !== undefined) basliklar["Content-Type"] = "application/json";
  if (jeton) basliklar.Authorization = `Bearer ${jeton}`;
  let durum, veri;
  try {
    const y = await fetch(TABAN + yol, {
      method: yontem, headers: basliklar,
      body: hamGovde ?? (govde !== undefined ? JSON.stringify(govde) : undefined),
    });
    durum = y.status;
    const metin = await y.text();
    try { veri = metin ? JSON.parse(metin) : null; } catch { veri = metin; }
  } catch (e) {
    durum = "BAĞLANTI YOK"; veri = e.cause?.code ?? e.message;
  }
  const beklenenler = [].concat(beklenen);
  const tamam = beklenenler.includes(durum);
  const ozet = veri?.hata ?? (Array.isArray(veri) ? `[${veri.length} kayıt]` : JSON.stringify(veri)?.slice(0, 60));
  sonuclar.push({ tamam, ad, istek: `${yontem} ${yol}`, beklenen: beklenenler.join("/"), durum, ozet });
  return veri;
}

(async () => {
  console.log(`Hedef: ${TABAN}\n`);

  // --- örnek kimlikler
  const saglik = await dene("Sağlık", 200, "GET", "/health");
  const duraklar = await dene("Tüm duraklar", 200, "GET", "/stops");
  const hatlar = await dene("Hatlar", 200, "GET", "/lines");
  let durakId, seferId;
  // Gateway dakikada 120 istek kabul eder; örnek sefer aranırken sınırı
  // zorlamamak için en çok 10 durağa bakılır.
  for (const d of Array.isArray(duraklar) ? duraklar.slice(0, 10) : []) {
    const y = await (await fetch(`${TABAN}/stops/${d.durak_id}/arrivals`)).json().catch(() => []);
    if (y.length) { durakId = d.durak_id; seferId = y[0].sefer_id; var hatKodu = y[0].hat_kodu; break; }
  }
  durakId ??= duraklar?.[0]?.durak_id ?? 1; hatKodu ??= hatlar?.[0]?.hat_kodu ?? "34";

  // --- duraklar
  await dene("Durak adıyla arama", 200, "GET", "/stops?q=a");
  await dene("Yakın duraklar", 200, "GET", "/stops?lat=41.0&lng=29.0&r=2");
  await dene("Yalnızca lat verilmiş", 400, "GET", "/stops?lat=41.0");
  await dene("Yaklaşan seferler", 200, "GET", `/stops/${durakId}/arrivals`);
  await dene("Yaklaşan seferler, harf kimlik", 400, "GET", "/stops/abc/arrivals");
  await dene("Saatlik profil", 200, "GET", `/stops/${durakId}/profile?gun=hafta_ici`);
  await dene("Saatlik profil, geçersiz gün", 400, "GET", `/stops/${durakId}/profile?gun=pazar`);
  await dene("Hava durumu", [200, 404], "GET", `/stops/${durakId}/weather`);

  // --- hatlar
  await dene("Hat güzergâhı", 200, "GET", `/lines/${encodeURIComponent(hatKodu)}/route?yon=G`);
  await dene("Alternatif seferler", 200, "GET", `/lines/${encodeURIComponent(hatKodu)}/alternatives?stop_id=${durakId}`);
  await dene("Alternatif, stop_id yok", 400, "GET", `/lines/${encodeURIComponent(hatKodu)}/alternatives`);
  await dene("Alternatif, olmayan hat", 404, "GET", `/lines/YOKHAT/alternatives?stop_id=${durakId}`);

  // --- rota (from/to için listedeki ilk iki durak)
  const d1 = duraklar?.[0]?.durak_id ?? 1, d2 = duraklar?.[1]?.durak_id ?? 2;
  const rota = await dene("Rota", 200, "GET", `/routes?from=${d1}&to=${d2}`);
  if (Array.isArray(rota) && rota.length === 0)
    sonuclar[sonuclar.length - 1].ozet = "[0 kayıt] (bu çift için yaklaşan seferli hat yok)";
  await dene("Rota, aynı durak", 400, "GET", `/routes?from=${d1}&to=${d1}`);
  await dene("Rota, olmayan durak", 404, "GET", `/routes?from=${d1}&to=99999`);
  await dene("Rota, harf içeren değer", 400, "GET", `/routes?from=abc&to=${d2}`);
  await dene("Rota, geçersiz tarih", 400, "GET", `/routes?from=${d1}&to=${d2}&at=yarin`);

  // --- canlı
  await dene("Canlı araçlar (son 30 dk)", 200, "GET", "/live/vehicles");

  // --- tahmin
  const seferYok = "yaklaşan sefer yok, örnek veri eski (seferleri yenileyin)";
  if (seferId) {
    await dene("Tahmin", 200, "POST", "/predict", { govde: { sefer_id: seferId, durak_id: durakId } });
    await dene("Tahmin, olmayan durak", 404, "POST", "/predict", { govde: { sefer_id: seferId, durak_id: 99999 } });
  } else {
    atla("Tahmin", "POST /predict", seferYok);
    atla("Tahmin, olmayan durak", "POST /predict", seferYok);
  }
  await dene("Tahmin, olmayan sefer", 404, "POST", "/predict", { govde: { sefer_id: 99999999, durak_id: durakId } });
  await dene("Tahmin, harf kimlik", 400, "POST", "/predict", { govde: { sefer_id: "abc", durak_id: durakId } });
  await dene("Tahmin, eksik alan", 400, "POST", "/predict", { govde: { sefer_id: 1 } });
  await dene("Tahmin, bozuk JSON", 400, "POST", "/predict", { hamGovde: "{sefer_id:" });
  await dene("Öneri", [200, 404], "GET", `/recommend?stop_id=${durakId}&hat_kodu=${encodeURIComponent(hatKodu)}&esik=150`);
  await dene("Öneri, olmayan hat", 404, "GET", `/recommend?stop_id=${durakId}&hat_kodu=YOKHAT`);
  await dene("Öneri, olmayan durak", 404, "GET", `/recommend?stop_id=99999&hat_kodu=${encodeURIComponent(hatKodu)}`);
  await dene("Öneri, harf durak", 400, "GET", `/recommend?stop_id=abc&hat_kodu=${encodeURIComponent(hatKodu)}`);
  await dene("Öneri, eşik aralık dışı", 400, "GET", `/recommend?stop_id=${durakId}&hat_kodu=${encodeURIComponent(hatKodu)}&esik=500`);

  // --- analiz
  await dene("Hava etkisi", 200, "GET", "/analytics/weather");
  await dene("Hat performansı", 200, "GET", "/analytics/line-performance?gun=14");

  // --- kimlik ve favoriler (her çalıştırmada yeni bir test kullanıcısı)
  const eposta = `uc-testi-${Date.now()}@ornek.com`, sifre = "UcTesti!2026";
  await dene("Kayıt", 201, "POST", "/auth/register", { govde: { ad_soyad: "Uç Testi", eposta, sifre } });
  await dene("Kayıt, aynı e-posta", 409, "POST", "/auth/register", { govde: { ad_soyad: "Uç Testi", eposta, sifre } });
  await dene("Kayıt, eksik alan", 400, "POST", "/auth/register", { govde: { eposta } });
  const giris = await dene("Giriş", 200, "POST", "/auth/login", { govde: { eposta, sifre } });
  await dene("Giriş, yanlış şifre", 401, "POST", "/auth/login", { govde: { eposta, sifre: "yanlis" } });
  const jeton = giris?.token;
  await dene("Favoriler, jetonsuz", 401, "GET", "/favorites");
  await dene("Favoriler, sahte jeton", 401, "GET", "/favorites", { jeton: "sahte.jeton.degeri" });
  const fav = await dene("Favori ekle", 201, "POST", "/favorites", { jeton, govde: { durak_id: durakId, etiket: "uç testi" } });
  await dene("Favori ekle, durak_id yok", 400, "POST", "/favorites", { jeton, govde: {} });
  await dene("Favorilerim", 200, "GET", "/favorites", { jeton });
  await dene("Favori sil", 204, "DELETE", `/favorites/${fav?.favori_id ?? 0}`, { jeton });
  await dene("Yönetim, yolcu rolü", 403, "GET", "/admin/users", { jeton });
  await dene("Yönetim, jetonsuz", 401, "GET", "/admin/users");

  // --- rapor
  const gen = (k, n) => String(k).padEnd(n).slice(0, n);
  console.log(`${gen("", 2)} ${gen("Durum", 34)} ${gen("İstek", 52)} ${gen("Bekl.", 7)} ${gen("Gelen", 6)} Yanıt`);
  console.log("-".repeat(150));
  for (const r of sonuclar)
    console.log(`${r.atlandi ? "--" : r.tamam ? "OK" : "!!"} ${gen(r.ad, 34)} ${gen(r.istek, 52)} ${gen(r.beklenen, 7)} ${gen(r.durum, 6)} ${r.ozet ?? ""}`);
  const hatali = sonuclar.filter((r) => !r.tamam).length;
  if (sonuclar.some((r) => r.durum === 429))
    console.log("\nNot: 429 = gateway'in dakikada 120 istek sınırı aşıldı. Betik üst üste çalıştırıldıysa bir dakika bekleyip tekrar deneyin.");
  const atlanan = sonuclar.filter((r) => r.atlandi).length;
  const denenen = sonuclar.length - atlanan;
  console.log(`\n${denenen} istek, ${denenen - hatali} beklendiği gibi, ${hatali} farklı` +
    (atlanan ? `, ${atlanan} atlandı (veri eksik).` : ".") +
    (saglik ? `  gRPC: ${saglik.grpc ? "açık" : "kapalı (tahmin ve öneri veritabanından)"}` : ""));
  process.exitCode = hatali ? 1 : 0;
})();
