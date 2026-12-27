const test = require('node:test'), assert = require('node:assert');
require('../core.js');
const C = globalThis.Core;
test('coffre : ouverture, mauvais mot de passe, altération', async () => {
  const { file, key } = await C.create('Maître-2026!', { items: [{ password: 'secret-visible' }] });
  assert(!JSON.stringify(file).includes('secret-visible'));
  assert.equal((await C.open(file, 'Maître-2026!')).data.items[0].password, 'secret-visible');
  await assert.rejects(C.open(file, 'autre'), /password/);
  const f2 = await C.save(file, key, { items: [] });
  assert.notEqual(f2.data.iv, file.data.iv);
  const bad = structuredClone(file); bad.data.ct = (bad.data.ct[0] === 'A' ? 'B' : 'A') + bad.data.ct.slice(1);
  await assert.rejects(C.open(bad, 'Maître-2026!'), /format/);
  const slow = structuredClone(file); slow.lock.iter = 1e12;
  await assert.rejects(C.open(slow, 'Maître-2026!'), /format/);
});
test('changement du mot de passe maître', async () => {
  const a = await C.create('ancien', { x: 1 }), b = await C.rekey(a.file, 'ancien', 'nouveau');
  await assert.rejects(C.open(b.file, 'ancien'));
  assert.equal((await C.open(b.file, 'nouveau')).data.x, 1);
});
test('autodiagnostic et intégrité', async () => {
  assert.deepEqual(await C.selfTest(), { opens: true, hidden: true, wrong: true, tamper: true, random: true });
  const a = await C.create('x', {}), b = await C.create('x', {});
  assert(await C.intact(a.file, a.key)); assert(!await C.intact(a.file, b.key)); assert(!await C.intact(null, a.key));
});
test('générateur', () => {
  for (let i = 0; i < 300; i++) {
    const p = C.generate({ length: 12, clear: true });
    assert.equal(p.length, 12);
    assert(/[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^\w]|_/.test(p) && !/[Il1O0o]/.test(p));
  }
  assert.match(C.generate({ length: 6, lower: false, upper: false, symbol: false }), /^\d{6}$/);
});
test('solidité', () => {
  for (const p of ['azerty123', 'Password2024!', '11111111111111', 'abcdefghijkl', 'M0tdepasse', 'Soleil2023', 'monchienrex', 'Jaimelesvacances'])
    assert(C.strength(p).level < 3, p + ' ' + C.strength(p).bits);
  for (let i = 0; i < 200; i++) assert(C.strength(C.generate({ length: 20 })).level >= 3);
});
test('TOTP : vecteurs RFC 6238', async () => {
  const k = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', u = `otpauth://totp/a:b?secret=${k}&digits=8`;
  assert.equal((await C.totp(u, 59000)).code, '94287082');
  assert.equal((await C.totp(u, 1111111109000)).code, '07081804');
  assert.equal((await C.totp(u, 20000000000000)).code, '65353130');
  assert.equal((await C.totp(k, 59000)).code, '287082');
  assert.throws(() => C.parseTotp('pas une clé !'));
});
test('fuites : seul le préfixe est envoyé', async () => {
  let url;
  const f = async u => { url = u; return { ok: true, text: async () => 'AAAA:0\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n' }; };
  assert.equal(await C.breachCount('password', f), 42);
  assert(url.endsWith('/range/5BAA6'));
  assert.equal(await C.breachCount('autre', f), 0);
});
test('bilan', () => {
  const g = C.generate(), a = C.audit([{ id: 1, type: 'login', password: 'azerty' }, { id: 2, type: 'login', password: g }, { id: 3, type: 'login', password: C.generate(), breach: { n: 3 } }, { id: 4, type: 'note' }]);
  assert.equal(a.score, 33); assert.deepEqual(a.issues.get(3), ['breached']); assert(!a.issues.has(2));
});
test('arnaques', () => {
  const l = t => C.scam(t).level;
  assert.equal(l('Votre colis est en attente, frais de livraison 1,99€ : https://laposte-suivi.top/x'), 2);
  assert.equal(l('http://192.168.4.2/login'), 2);
  assert.equal(l('https://paypal.com@evil.example/a'), 2);
  assert.equal(l('https://www.paypal.com.secure-id.com'), 2);
  assert.equal(l('Coucou maman, mon téléphone est cassé, voici mon nouveau numéro'), 2);
  for (const t of ['https://www.impots.gouv.fr/accueil', 'https://www.laposte.fr/outils', 'https://www.amazon.fr/dp/1', 'https://mobile.free.fr', 'On mange où ce soir ?', 'Écris-moi à jean@free.fr'])
    assert.equal(l(t), 0, t + JSON.stringify(C.scam(t)));
});
test('import CSV', () => {
  const r = C.csv('name,url,username,password,note\r\n"A, B",https://a.fr,moi,"p""w,1",\r\n,https://www.b.fr,x,yy,"l1\nl2"\r\n');
  assert.equal(r.length, 2); assert.equal(r[0].password, 'p"w,1'); assert.equal(r[1].title, 'b.fr'); assert.equal(r[1].note, 'l1\nl2');
  assert.throws(() => C.csv('a,b\n1,2'));
});
test('fuites par e-mail (format XposedOrNot)', async () => {
  const f = (status, body) => async u => (assert(u.endsWith('email=a%2Bb%40ex.fr')), { ok: status === 200, status, json: async () => body });
  const r = await C.emailBreaches('a+b@ex.fr', f(200, { ExposedBreaches: { breaches_details: [{ breach: 'X', domain: 'X.com', xposed_date: '2020', password_risk: 'plaintext', xposed_records: 5, xposed_data: 'Passwords;Names' }] } }));
  assert.deepEqual(r, [{ name: 'X', domain: 'x.com', year: '2020', risk: 'plaintext', records: 5, data: ['Passwords', 'Names'] }]);
  assert.deepEqual(await C.emailBreaches('a+b@ex.fr', f(200, { ExposedBreaches: null })), []);
  await assert.rejects(C.emailBreaches('a+b@ex.fr', f(429, {})), /limit/);
  await assert.rejects(C.emailBreaches('a+b@ex.fr', f(404, {})), /http/);
  await assert.rejects(C.emailBreaches('nul'), /email/);
});
