// Yolcu katkısı uçlarını (21_topluluk.sql) sırayla dener, beklenen durum
// koduyla karşılaştırır. Yeni bir test kullanıcısı açar; diğer kullanıcıların
// verisine dokunmaz.
//
// Kullanım (gateway çalışırken, gateway klasöründe):
//   node test/topluluk.js                      -> http://localhost:8080
//   node test/topluluk.js https://ornek.onrender.com
const TABAN = (process.argv[2] ?? `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, "") + "/api/v1";
const sonuclar = [];

async function dene(ad, beklenen, yontem, yol, { govde, jeton } = {}) {
  const y = await fetch(TABAN + yol, {
    method: yontem,
    headers: { "Content-Type": "application/json", ...(jeton ? { Authorization: "Bearer " + jeton } : {}) },
    body: govde ? JSON.stringify(govde) : undefined,
  });
  const j = await y.json().catch(() => null);
  const tamam = [].concat(beklenen).includes(y.status);
  const ozet = j?.hata ?? (Array.isArray(j) ? `[${j.length} kayıt]` : JSON.stringify(j)?.slice(0, 90));
  sonuclar.push({ tamam, ad, istek: `${yontem} ${yol}`, beklenen, durum: y.status, ozet });
  return j;
}

(async () => {
  // Test kullanıcısı
  const eposta = `topluluk.test.${Date.now()}@example.com`;
  await dene("Kayıt", 201, "POST", "/auth/register", { govde: { ad_soyad: "Topluluk Test", eposta, sifre: "TestSifre123" } });
  const g = await dene("Giriş", 200, "POST", "/auth/login", { govde: { eposta, sifre: "TestSifre123" } });
  const jeton = g?.token;

  // Durağa en son gelmiş (değerlendirilebilir) bir sefer bul
  const duraklar = await (await fetch(TABAN + "/stops")).json();
  let secim = null, gelecek = null;
  for (const d of duraklar.slice(0, 30)) {
    const hat = String(d.hatlar || "").split(",")[0]?.trim(); if (!hat) continue;
    const alt = await (await fetch(`${TABAN}/lines/${encodeURIComponent(hat)}/alternatives?stop_id=${d.durak_id}&pencere_dk=60`)).json();
    if (!Array.isArray(alt)) continue;
    secim ??= alt.find((x) => new Date(x.varis_zamani) <= Date.now() + 9 * 60e3) && { ...alt.find((x) => new Date(x.varis_zamani) <= Date.now() + 9 * 60e3), durak_id: d.durak_id };
    gelecek ??= alt.find((x) => new Date(x.varis_zamani) > Date.now() + 20 * 60e3) && { ...alt.find((x) => new Date(x.varis_zamani) > Date.now() + 20 * 60e3), durak_id: d.durak_id };
    if (secim && gelecek) break;
  }

  await dene("Profil, jetonsuz", 401, "GET", "/me/profile");
  await dene("Profil, boş", 200, "GET", "/me/profile", { jeton });
  await dene("Değerlendirme, jetonsuz", 401, "POST", "/trips/1/review", { govde: { durak_id: 1, doluluk: 2, trafik: 1, puan: 4 } });
  await dene("Değerlendirme, doluluk 7", 400, "POST", "/trips/1/review", { jeton, govde: { durak_id: 1, doluluk: 7, trafik: 1, puan: 4 } });
  await dene("Değerlendirme, yorum 300 karakter", 400, "POST", "/trips/1/review", { jeton, govde: { durak_id: 1, doluluk: 2, trafik: 1, puan: 4, yorum: "x".repeat(300) } });

  if (secim) {
    const r = await dene("Değerlendirme, geçerli", 201, "POST", `/trips/${secim.sefer_id}/review`,
      { jeton, govde: { durak_id: secim.durak_id, doluluk: 3, trafik: 2, puan: 4, yorum: "Test yorumu" } });
    if (r && r.kazanilan_xp !== 15) sonuclar.push({ tamam: false, ad: "XP 15 bekleniyordu", istek: "-", beklenen: 15, durum: r.kazanilan_xp, ozet: "" });
    await dene("Değerlendirme, aynı sefer tekrar", 409, "POST", `/trips/${secim.sefer_id}/review`,
      { jeton, govde: { durak_id: secim.durak_id, doluluk: 1, trafik: 1, puan: 5 } });
    await dene("Durak bildirimleri", 200, "GET", `/stops/${secim.durak_id}/reports?dk=30`);
  } else sonuclar.push({ tamam: true, ad: "Değerlendirme, geçerli", istek: "-", beklenen: "-", durum: "-", ozet: "ATLANDI: yakın zamanda gelmiş sefer yok" });

  if (gelecek) {
    await dene("Değerlendirme, gelmemiş sefer", 400, "POST", `/trips/${gelecek.sefer_id}/review`,
      { jeton, govde: { durak_id: gelecek.durak_id, doluluk: 2, trafik: 1, puan: 4 } });
  }
  await dene("Durak bildirimleri, dk 1", 400, "GET", "/stops/1/reports?dk=1");

  const hat = (await (await fetch(TABAN + "/lines")).json())[0]?.hat_kodu;
  await dene("Hat yorumları", 200, "GET", `/lines/${encodeURIComponent(hat)}/reviews`);
  await dene("Hat yorumları, olmayan hat", 404, "GET", "/lines/YOKHAT/reviews");
  await dene("Hat yorumu, jetonsuz", 401, "PUT", `/lines/${encodeURIComponent(hat)}/reviews`, { govde: { puan: 4 } });
  await dene("Hat yorumu, puan 0", 400, "PUT", `/lines/${encodeURIComponent(hat)}/reviews`, { jeton, govde: { puan: 0 } });
  const y1 = await dene("Hat yorumu, ilk", 201, "PUT", `/lines/${encodeURIComponent(hat)}/reviews`, { jeton, govde: { puan: 4, metin: "Test hat yorumu" } });
  const y2 = await dene("Hat yorumu, güncelleme", 200, "PUT", `/lines/${encodeURIComponent(hat)}/reviews`, { jeton, govde: { puan: 3, metin: "Güncellendi" } });
  if (y1 && y2 && y2.kazanilan_xp !== 0) sonuclar.push({ tamam: false, ad: "Güncelleme XP vermemeli", istek: "-", beklenen: 0, durum: y2.kazanilan_xp, ozet: "" });
  const liste = await dene("Hat yorumları, kendi yorumu", 200, "GET", `/lines/${encodeURIComponent(hat)}/reviews`, { jeton });
  if (liste && !liste.yorumlar?.[0]?.benim) sonuclar.push({ tamam: false, ad: "Kendi yorumu ilk sırada ve işaretli olmalı", istek: "-", beklenen: true, durum: false, ozet: "" });
  if (liste?.yorumlar?.some((x) => x.yazar === "Topluluk Test")) sonuclar.push({ tamam: false, ad: "Yazar maskesiz", istek: "-", beklenen: "maskeli", durum: "açık", ozet: "" });
  await dene("Durak yorumları", 200, "GET", "/stops/1/reviews");
  await dene("Durak yorumları, olmayan durak", 404, "GET", "/stops/999999/reviews");
  await dene("Durak yorumu, jetonsuz", 401, "PUT", "/stops/1/reviews", { govde: { puan: 4 } });
  await dene("Durak yorumu, puan 6", 400, "PUT", "/stops/1/reviews", { jeton, govde: { puan: 6 } });
  await dene("Durak yorumu, olmayan durak", 404, "PUT", "/stops/999999/reviews", { jeton, govde: { puan: 4 } });
  await dene("Durak yorumu, ilk", 201, "PUT", "/stops/1/reviews", { jeton, govde: { puan: 4, metin: "Test durak yorumu" } });
  await dene("Durak yorumu, güncelleme", 200, "PUT", "/stops/1/reviews", { jeton, govde: { puan: 2 } });
  const dl = await dene("Durak yorumları, kendi yorumu", 200, "GET", "/stops/1/reviews", { jeton });
  if (dl && !(dl.yorumlar?.[0]?.benim && dl.yorumlar[0].puan === 2)) sonuclar.push({ tamam: false, ad: "Durak yorumu ilk sırada ve güncel olmalı", istek: "-", beklenen: true, durum: false, ozet: "" });
  if (dl?.yorumlar?.some((x) => x.yazar === "Topluluk Test")) sonuclar.push({ tamam: false, ad: "Durak yorumunda yazar maskesiz", istek: "-", beklenen: "maskeli", durum: "açık", ozet: "" });
  const p = await dene("Profil, katkılardan sonra", 200, "GET", "/me/profile", { jeton });
  if (p?.profil) sonuclar.push({ tamam: true, ad: `Profil: ${p.profil.toplam_xp} XP, seviye ${p.profil.seviye}, ${p.rozetler.filter((r) => r.kazanildi).length} rozet`, istek: "-", beklenen: "-", durum: "-", ozet: "" });

  for (const s of sonuclar) {
    console.log(`${s.tamam ? "OK " : "XX "}${s.ad.padEnd(38)}${s.istek.padEnd(42)}${String(s.beklenen).padEnd(8)}${String(s.durum).padEnd(8)}${s.ozet ?? ""}`);
  }
  const hatali = sonuclar.filter((s) => !s.tamam).length;
  console.log(`\n${sonuclar.length} kontrol, ${hatali} farklı.`);
  process.exit(hatali ? 1 : 0);
})().catch((e) => { console.error("Test çalışamadı:", e.message); process.exit(2); });
