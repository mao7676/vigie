/* Vigie – cœur de sécurité. Aucune dépendance, aucun accès à la page : testable avec Node. */
'use strict';
globalThis.Core = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const ITER = 600000, MIN_ITER = 100000, MAX_ITER = 5000000;
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  const b64 = u => { let s = ''; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const hex = u => [...new Uint8Array(u)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();

  /* ---- Coffre : une clé aléatoire chiffre les données ; le mot de passe maître chiffre cette clé. ---- */
  async function kek(password, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base,
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(key, bytes, label) {
    const iv = rand(12);
    return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(label) }, key, bytes)) };
  }
  const unseal = (key, box, label) =>
    crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: enc.encode(label) }, key, unb64(box.ct));
  // La clé reste non extractible en mémoire ; seule sa forme chiffrée est enregistrée.
  const dataKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

  async function wrap(password, raw) {
    const salt = rand(16);
    return { kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), key: await seal(await kek(password, salt, ITER), raw, 'vigie-key-1') };
  }
  function check(f) {
    const ok = f && f.app === 'vigie' && f.v === 1 && f.lock && f.lock.key && f.data &&
      Number.isInteger(f.lock.iter) && f.lock.iter >= MIN_ITER && f.lock.iter <= MAX_ITER;
    if (!ok) throw new Error('format');
  }
  async function create(password, data) {
    const raw = rand(32), key = await dataKey(raw), lock = await wrap(password, raw);
    raw.fill(0);
    return { key, file: await save({ app: 'vigie', v: 1, lock }, key, data) };
  }
  const save = async (file, key, data) =>
    ({ ...file, data: await seal(key, enc.encode(JSON.stringify(data)), 'vigie-data-1') });
  async function rawKey(file, password) {
    check(file);
    try { return new Uint8Array(await unseal(await kek(password, unb64(file.lock.salt), file.lock.iter), file.lock.key, 'vigie-key-1')); }
    catch { throw new Error('password'); }
  }
  async function open(file, password) {
    const raw = await rawKey(file, password), key = await dataKey(raw);
    raw.fill(0);
    try { return { key, data: JSON.parse(dec.decode(await unseal(key, file.data, 'vigie-data-1'))) }; }
    catch { throw new Error('format'); }
  }
  // Nouveau mot de passe maître ET nouvelle clé : une ancienne sauvegarde n'ouvre pas les futures données.
  async function rekey(file, oldPw, newPw) {
    const { data } = await open(file, oldPw), next = await create(newPw, data);
    await open(next.file, newPw); // relecture avant de remplacer quoi que ce soit
    return next;
  }

  // Relit le coffre enregistré avec la clé en mémoire : vrai s'il est intact.
  async function intact(file, key) {
    try { check(file); JSON.parse(dec.decode(await unseal(key, file.data, 'vigie-data-1'))); return true; } catch { return false; }
  }
  // Essais réels sur l'appareil, avec un coffre jetable.
  async function selfTest() {
    const pw = generate(), secret = generate(), { file } = await create(pw, { secret }), txt = JSON.stringify(file);
    const refuses = async (f, p) => { try { await open(f, p); return false; } catch { return true; } };
    const bad = JSON.parse(txt); bad.data.ct = (bad.data.ct[0] === 'A' ? 'B' : 'A') + bad.data.ct.slice(1);
    return { opens: (await open(file, pw)).data.secret === secret, hidden: !txt.includes(secret) && !txt.includes(pw),
      wrong: await refuses(file, pw + 'x'), tamper: await refuses(bad, pw), random: new Set(Array.from({ length: 200 }, () => generate())).size === 200 };
  }

  /* ---- Générateur ---- */
  const SETS = { lower: 'abcdefghijklmnopqrstuvwxyz', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digit: '0123456789', symbol: '!@#$%&*+-=?_:;.' };
  function below(n) { // tirage uniforme, sans biais de modulo
    const max = 4294967296 - (4294967296 % n), a = new Uint32Array(1);
    do crypto.getRandomValues(a); while (a[0] >= max);
    return a[0] % n;
  }
  function generate({ length = 20, lower = true, upper = true, digit = true, symbol = true, clear = false } = {}) {
    let sets = Object.entries({ lower, upper, digit, symbol }).filter(e => e[1]).map(e => SETS[e[0]]);
    if (!sets.length) sets = [SETS.lower];
    if (clear) sets = sets.map(s => s.replace(/[Il1O0o]/g, ''));
    const all = sets.join('');
    const out = sets.map(s => s[below(s.length)]);
    while (out.length < length) out.push(all[below(all.length)]);
    for (let i = out.length - 1; i > 0; i--) { const j = below(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  }

  /* ---- Solidité : estimation prudente, en bits ---- */
  const COMMON = 'password motdepasse azerty qwerty azertyuiop qwertyuiop 123456 12345678 123456789 111111 000000 bonjour soleil doudou loulou chouchou marseille paris france jetaime iloveyou admin welcome letmein dragon monkey football princess secret nicolas camille thomas julien coucou chocolat vacances maison famille bienvenue'.split(' ');
  function strength(pw, hints = []) {
    if (!pw) return { bits: 0, level: 0, label: 'Vide' };
    let s = pw.toLowerCase().replace(/[@4]/g, 'a').replace(/3/g, 'e').replace(/0/g, 'o').replace(/\$/g, 's');
    let bits = 0, rest = pw;
    const words = [...COMMON, ...hints.filter(Boolean).flatMap(h => h.toLowerCase().split(/[^a-z0-9]+/)).filter(w => w.length > 3)].sort((a, b) => b.length - a.length);
    for (const w of words) {
      for (const low of [rest.toLowerCase(), s]) {
        const i = low.indexOf(w);
        if (i >= 0 && low.length === rest.length) { rest = rest.slice(0, i) + rest.slice(i + w.length); s = s.length === low.length ? s.slice(0, i) + s.slice(i + w.length) : rest.toLowerCase(); bits += 7; break; }
      }
    }
    rest = rest.replace(/(19|20)\d\d/g, () => { bits += 6; return ''; });
    // Un mot ou une phrase se devine bien plus vite que des lettres au hasard : environ 2,4 bits par lettre.
    rest = rest.replace(/[\p{Lu}]?[\p{Ll}]{4,}/gu, w => { bits += new Set(w).size < 3 ? 4 : w.length * 2.4; return ''; });
    const pool = (/[a-z]/.test(rest) && 26) + (/[A-Z]/.test(rest) && 26) + (/\d/.test(rest) && 10) + (/[^a-zA-Z0-9]/.test(rest) && 20);
    let n = 0;
    for (let i = 0; i < rest.length; i++) {
      const d = i ? rest.charCodeAt(i) - rest.charCodeAt(i - 1) : 9;
      n += Math.abs(d) <= 1 ? 0.35 : 1; // aaa, abc, 321
    }
    bits = Math.round(bits + (pool ? n * Math.log2(pool) : 0));
    const level = bits < 35 ? 1 : bits < 55 ? 2 : bits < 75 ? 3 : 4;
    return { bits, level, label: ['', 'Faible', 'Moyen', 'Bon', 'Excellent'][level] };
  }

  /* ---- Fuites : seuls les 5 premiers caractères de l'empreinte SHA-1 quittent l'appareil. ---- */
  async function breachCount(pw, fetcher = fetch) {
    const h = hex(await crypto.subtle.digest('SHA-1', enc.encode(pw)));
    const r = await fetcher('https://api.pwnedpasswords.com/range/' + h.slice(0, 5),
      { headers: { 'Add-Padding': 'true' }, referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (!r.ok) throw new Error('http ' + r.status);
    for (const line of (await r.text()).split('\n')) {
      const [suffix, n] = line.trim().split(':');
      if (suffix === h.slice(5)) return parseInt(n, 10) || 0;
    }
    return 0;
  }

  /* ---- Fuites d'une adresse : XposedOrNot reçoit l'adresse complète, donc uniquement sur demande. ---- */
  const isEmail = s => /^[^\s@]{1,64}@[^\s@]+\.[^\s@.]{2,}$/.test(s) && s.length <= 254;
  async function emailBreaches(email, fetcher = fetch) {
    if (!isEmail(email)) throw new Error('email');
    const r = await fetcher('https://api.xposedornot.com/v1/breach-analytics?email=' + encodeURIComponent(email),
      { referrerPolicy: 'no-referrer', credentials: 'omit' });
    if (r.status === 429) throw new Error('limit');
    if (!r.ok) throw new Error('http ' + r.status); // une erreur n'est jamais présentée comme « aucune fuite »
    const j = await r.json();
    if (!j || !('ExposedBreaches' in j)) throw new Error('format');
    const l = j.ExposedBreaches?.breaches_details ?? [];
    if (!Array.isArray(l)) throw new Error('format');
    const t = v => String(v ?? '').slice(0, 300);
    return l.map(b => ({ name: t(b.breach), domain: t(b.domain).toLowerCase(), year: t(b.xposed_date), risk: t(b.password_risk).toLowerCase(), records: Number(b.xposed_records) || 0,
      data: t(b.xposed_data).split(';').map(x => x.trim()).filter(Boolean) })).filter(b => b.name);
  }

  /* ---- Codes à usage unique (RFC 6238) ---- */
  function base32(s) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', out = [];
    let v = 0, n = 0;
    for (const c of s.toUpperCase().replace(/[\s=-]/g, '')) {
      const i = A.indexOf(c); if (i < 0) throw new Error('base32');
      v = (v << 5 | i) & 0xffff; n += 5;
      if (n >= 8) { n -= 8; out.push(v >> n & 255); }
    }
    if (!out.length) throw new Error('base32');
    return new Uint8Array(out);
  }
  function parseTotp(t) {
    t = t.trim();
    let o = { secret: t, digits: 6, period: 30, algo: 'SHA-1' };
    if (/^otpauth:/i.test(t)) {
      if (!/^otpauth:\/\/totp\//i.test(t)) throw new Error('totp');
      const q = new URLSearchParams(t.split('?')[1] || '');
      o = { secret: q.get('secret') || '', digits: +(q.get('digits') || 6), period: +(q.get('period') || 30),
        algo: ({ SHA256: 'SHA-256', SHA512: 'SHA-512' })[(q.get('algorithm') || '').toUpperCase()] || 'SHA-1' };
    }
    base32(o.secret);
    if (!(o.digits >= 6 && o.digits <= 8 && o.period >= 10 && o.period <= 300)) throw new Error('totp');
    return o;
  }
  async function totp(text, now = Date.now()) {
    const o = parseTotp(text), sec = Math.floor(now / 1000), msg = new DataView(new ArrayBuffer(8));
    const c = Math.floor(sec / o.period);
    msg.setUint32(0, Math.floor(c / 4294967296)); msg.setUint32(4, c >>> 0);
    const k = await crypto.subtle.importKey('raw', base32(o.secret), { name: 'HMAC', hash: o.algo }, false, ['sign']);
    const m = new DataView(await crypto.subtle.sign('HMAC', k, msg.buffer));
    const at = m.getUint8(m.byteLength - 1) & 15;
    return { code: String((m.getUint32(at) & 0x7fffffff) % 10 ** o.digits).padStart(o.digits, '0'), left: o.period - sec % o.period };
  }

  /* ---- Bilan du coffre ---- */
  const YEAR = 365 * 864e5;
  function audit(items, now = Date.now()) {
    const logins = items.filter(i => i.type === 'login' && i.password), seen = new Map();
    for (const i of logins) seen.set(i.password, (seen.get(i.password) || 0) + 1);
    const issues = new Map();
    for (const i of logins) {
      const l = [];
      if (i.breach && i.breach.n > 0) l.push('breached');
      if (seen.get(i.password) > 1) l.push('reused');
      if (strength(i.password, [i.title, i.user]).level < 3) l.push('weak');
      if (now - (i.changed || now) > 2 * YEAR) l.push('old');
      if (l.length) issues.set(i.id, l);
    }
    const bad = [...issues.values()].filter(l => l.some(x => x !== 'old')).length;
    return { total: logins.length, issues, healthy: logins.length - bad,
      score: logins.length ? Math.round(100 * (logins.length - bad) / logins.length) : null,
      unchecked: logins.filter(i => !i.breach).length };
  }

  /* ---- Détecteur d'arnaques : indices, jamais une garantie ---- */
  const BRANDS = [ // nom cherché, domaines officiels, mot entier seulement ?
    ['ameli', ['ameli.fr'], 1], ['impots', ['impots.gouv.fr', 'gouv.fr']], ['antai', ['antai.gouv.fr', 'gouv.fr'], 1], ['amendes', ['gouv.fr'], 1],
    ['laposte', ['laposte.fr', 'laposte.net', 'labanquepostale.fr']], ['chronopost', ['chronopost.fr', 'chronopost.com']], ['colissimo', ['laposte.fr', 'colissimo.fr']],
    ['mondialrelay', ['mondialrelay.fr', 'mondialrelay.com']], ['paypal', ['paypal.com', 'paypal.me', 'paypal.fr']], ['netflix', ['netflix.com']],
    ['amazon', ['amazon.fr', 'amazon.com', 'amazon.de', 'amazon.es', 'amazon.it', 'amazon.co.uk', 'amazonaws.com']], ['leboncoin', ['leboncoin.fr']], ['vinted', ['vinted.fr', 'vinted.com'], 1],
    ['creditagricole', ['credit-agricole.fr', 'credit-agricole.com']], ['creditmutuel', ['creditmutuel.fr', 'creditmutuel.com']], ['boursorama', ['boursorama.com', 'boursobank.com']],
    ['microsoft', ['microsoft.com', 'microsoftonline.com']], ['facebook', ['facebook.com']], ['instagram', ['instagram.com']],
    ['apple', ['apple.com'], 1], ['google', ['google.com', 'google.fr'], 1], ['free', ['free.fr'], 1], ['orange', ['orange.fr', 'orange.com'], 1], ['sfr', ['sfr.fr'], 1], ['caf', ['caf.fr'], 1]];
  const SHORT = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy', 'ow.ly', 'shorturl.at', 'tiny.cc', 't.ly', 'urlz.fr'];
  const TLD = ['top', 'xyz', 'icu', 'click', 'buzz', 'cyou', 'sbs', 'cfd', 'rest', 'monster', 'tk', 'ml', 'ga', 'cf', 'gq', 'zip', 'mov', 'support'];
  const under = (h, d) => h === d || h.endsWith('.' + d);
  function scam(text) {
    const signs = [], add = (w, t) => signs.push({ w, t }), hosts = [];
    const urls = text.match(/\bhttps?:\/\/[^\s<>"']+|\b(?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[a-z]{2,}(?:\/[^\s<>"']*)?/giu) || [];
    // Une adresse e-mail n'est pas un lien.
    for (const raw of urls.filter(u => /^https?:/i.test(u) || !text.includes('@' + u))) {
      let u; try { u = new URL(/^https?:/i.test(raw) ? raw : 'https://' + raw); } catch { continue; }
      const h = u.hostname.replace(/\.$/, ''); if (hosts.includes(h)) continue; hosts.push(h);
      if (u.protocol === 'http:') add(1, `${h} : connexion non chiffrée (http)`);
      if (/^[\d.]+$/.test(h) || h.startsWith('[')) { add(3, `${h} : une adresse IP remplace le nom du site`); continue; }
      if (u.username) add(3, `Le lien affiche « ${decodeURIComponentSafe(u.username)} » mais mène en réalité à ${h}`);
      if (h.split('.').some(l => l.startsWith('xn--'))) add(2, `${h} : caractères spéciaux pouvant imiter d'autres lettres`);
      if (SHORT.some(d => under(h, d))) add(2, `${h} : lien raccourci, la vraie destination est cachée`);
      if (TLD.includes(h.split('.').pop())) add(2, `${h} : terminaison souvent utilisée par les sites frauduleux`);
      if (h.split('.').length > 4 || (h.match(/-/g) || []).length > 2) add(1, `${h} : nom inhabituellement compliqué`);
      const joined = h.replace(/-/g, ''), parts = h.split(/[.-]/);
      for (const [b, ok, whole] of BRANDS)
        if ((whole ? parts.includes(b) : joined.includes(b)) && !ok.some(d => under(h, d))) { add(3, `${h} contient « ${b} » mais n'est pas un site officiel connu (${ok[0]})`); break; }
    }
    const t = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/urgent|immediatement|sous (24|48) ?h|dernier (rappel|avis)|sera (suspendu|bloque|ferme)|a ete (suspendu|bloque)|expire/.test(t)) add(1, 'Le message vous presse ou vous menace');
    if (/(frais|payer|regler|paiement|virement).{0,60}(livraison|colis|douane|amende|affranchissement)|(colis|amende|livraison).{0,60}(frais|payer|regler|paiement)/s.test(t)) add(2, 'On vous demande de payer pour un colis ou une amende');
    if (/(numero|coordonnees|code|donnees).{0,25}(carte|bancaire|cvv|secret|sms|confidentiel)|mot de passe.{0,30}(confirm|envoy|communiqu)/s.test(t)) add(2, 'On vous demande une donnée confidentielle');
    if (/(coupon|carte cadeau|pcs|transcash|neosurf|bitcoin|crypto)/.test(t)) add(2, 'Moyen de paiement prisé des escrocs (coupon, crypto…)');
    if (/(gagne|remporte|felicitations).{0,60}(iphone|cadeau|euros|€|lot|cheque)/s.test(t)) add(2, 'Gain inattendu');
    if (/(papa|maman).{0,80}(nouveau numero|telephone (casse|perdu)|change de numero)/s.test(t)) add(3, "Arnaque connue du proche qui a « changé de numéro » : appelez-le sur son ancien numéro");
    signs.sort((a, b) => b.w - a.w);
    const score = signs.reduce((s, x) => s + x.w, 0);
    return { hosts, signs: signs.map(s => s.t), level: score >= 3 ? 2 : score ? 1 : 0 };
  }
  function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

  /* ---- Import CSV (Chrome, Edge, Firefox, Bitwarden…) ---- */
  function csv(text) {
    const rows = [[]]; let cell = '', q = false;
    text = text.replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; rows.at(-1).push(cell); cell = ''; rows.push([]); }
      else cell += c;
    }
    rows.at(-1).push(cell);
    const head = rows.shift().map(x => x.trim().toLowerCase());
    const col = (...n) => head.findIndex(x => n.includes(x));
    const c = { title: col('name', 'title'), url: col('url', 'login_uri', 'website'), user: col('username', 'login_username'),
      password: col('password', 'login_password'), note: col('note', 'notes'), otp: col('login_totp', 'otpauth', 'totp') };
    if (c.password < 0) throw new Error('csv');
    return rows.filter(r => r[c.password]).map(r => {
      const o = {}; for (const k in c) o[k] = (c[k] >= 0 && r[c[k]]) || '';
      if (!o.title) { try { o.title = new URL(o.url).hostname.replace(/^www\./, ''); } catch { o.title = o.user || 'Sans nom'; } }
      return o;
    });
  }

  return { create, save, open, rekey, intact, selfTest, generate, strength, breachCount, isEmail, emailBreaches, parseTotp, totp, audit, scam, csv };
})();
