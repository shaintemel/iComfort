const test = require('node:test');
const assert = require('node:assert/strict');
const RM = require('../rota-mantik.js');

const hatlar = [
  { hat_kodu: 'A', guzergah: { G: { duraklar: [1, 2, 3], varis_dk: [0, 10, 20] } } },
  { hat_kodu: 'B', guzergah: { G: { duraklar: [3, 4, 5], varis_dk: [0, 8, 16] } } },
  { hat_kodu: 'C', guzergah: { G: { duraklar: [2, 9, 5], varis_dk: [0, 5, 30] } } },
];

test('haversine: aynı nokta 0, Kadıköy-Bakırköy yaklaşık 14 km', () => {
  assert.equal(RM.haversine(41, 29, 41, 29), 0);
  const km = RM.haversine(40.9905, 29.0285, 40.9783, 28.8723);
  assert.ok(km > 12 && km < 15, String(km));
});

test('katla: aksansız ve büyük/küçük harf duyarsız', () => {
  assert.equal(RM.katla('Kadıköy İskele'), RM.katla('kadikoy iskele'));
  assert.ok(RM.katla('Şişli').includes('sisli'));
});

test('aktarmaliAdaylar: 1->5 için A+B (3. durakta) ve A+C (2. durakta) bulunur, kısa olan önce', () => {
  const r = RM.aktarmaliAdaylar(hatlar, 1, 5);
  assert.equal(r.length, 2);
  assert.equal(r[0].p1.ht.hat_kodu, 'A'); assert.equal(r[0].x, 3); assert.equal(r[0].sure, 20 + 16);
  assert.equal(r[1].p2.ht.hat_kodu, 'C'); assert.equal(r[1].x, 2);
});

test('aktarmaliAdaylar: ters yönde ya da bağlantı yoksa boş', () => {
  assert.deepEqual(RM.aktarmaliAdaylar(hatlar, 5, 1), []);
  assert.deepEqual(RM.aktarmaliAdaylar(hatlar, 1, 4).length, 1);
});

test('sapmaKm: çizgi üzerindeki nokta ~0, uzaktaki nokta büyük', () => {
  const c = [[41.0, 29.0], [41.0, 29.1]];
  assert.ok(RM.sapmaKm(41.0, 29.05, c) < 0.01);
  assert.ok(RM.sapmaKm(41.05, 29.05, c) > 5);
});

test('sonrakiSaatMs: geçmiş saat yarına atılır', () => {
  const simdi = new Date(2026, 11, 18, 15, 0).getTime();
  assert.equal(new Date(RM.sonrakiSaatMs('16:30', simdi)).getDate(), 18);
  assert.equal(new Date(RM.sonrakiSaatMs('08:00', simdi)).getDate(), 19);
  assert.equal(RM.sonrakiSaatMs('abc', simdi), null);
});

test('seferUyarisi: dolu ilk sefer + 20 dk içinde rahat sefer uyarı verir', () => {
  const u = RM.seferUyarisi([{ oran: 92, bekleme_dk: 2 }, { oran: 55, bekleme_dk: 10 }]);
  assert.equal(u.bekle_dk, 8);
  assert.equal(RM.seferUyarisi([{ oran: 60, bekleme_dk: 2 }, { oran: 40, bekleme_dk: 10 }]), null);
  assert.equal(RM.seferUyarisi([{ oran: 92, bekleme_dk: 2 }, { oran: 88, bekleme_dk: 6 }]), null);
});

test('ekSeferOnerileri: yüksek ortalamalı hatlar sıralı gelir', () => {
  const perf = [
    ...[1, 2, 3].map((g) => ({ hat_kodu: '34', gun: `2026-12-0${g}`, ort_doluluk: 90 })),
    ...[1, 2, 3].map((g) => ({ hat_kodu: '12', gun: `2026-12-0${g}`, ort_doluluk: 40 })),
    ...[1, 2, 3].map((g) => ({ hat_kodu: '14M', gun: `2026-12-0${g}`, ort_doluluk: 75 })),
  ];
  const o = RM.ekSeferOnerileri(perf);
  assert.deepEqual(o.map((x) => x.hat_kodu), ['34', '14M']);
  assert.equal(o[0].seviye, 'acil'); assert.equal(o[1].seviye, 'onerilir');
});
