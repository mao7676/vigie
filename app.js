/* Vigie – interface. Tout texte passe par textContent : aucune donnée n'est interprétée comme du HTML. */
'use strict';
{
  const native = window.AndroidApp; // présent uniquement dans la version APK
  const KEY = 'vigie.vault', PREF = 'vigie.pref';
  const $ = id => document.getElementById(id), app = $('app'), dlg = $('dlg');
  const h = (tag, p = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(p || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat().filter(x => x != null && x !== false));
    return e;
  };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (kids, vb) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('aria-hidden', 'true'); if (vb) s.setAttribute('viewBox', vb); s.append(kids); return s; };
  const icon = d => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); return svg(p, '0 0 24 24'); };
  const lighthouse = () => { const u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#phare'); return svg(u); };
  const btn = (t, onclick, cls) => h('button', { type: 'button', class: cls, onclick }, t);
  const field = (label, input) => h('label', { class: 'f' }, label, input);
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].join('');

  let file = read(KEY), pref = { lock: 5, ...read(PREF) };
  let session = null, data = null, hiddenAt = 0, mailDraft = '', demo = false, view = 'home', query = '', kind = 'all', last = Date.now(), timer = 0, scamText = '', saving = Promise.resolve(), busy = false, breachMsg = '', mailBusy = '', mailMsg = '';
  let gen = { length: 20, lower: true, upper: true, digit: true, symbol: true, clear: false };

  // Suggestions et remplissage du clavier coupés : sur Android, ils peuvent remplacer la première lettre tapée.
  const PLAIN = { autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' };

  /* ---- messages ---- */
  let toastT;
  function toast(text, action, fn) {
    clearTimeout(toastT);
    $('toast').replaceChildren(text, ...(action ? [btn(action, () => { $('toast').className = ''; fn(); })] : []));
    $('toast').className = 'on'; toastT = setTimeout(() => $('toast').className = '', action ? 8000 : 3500);
  }
  function dialog(title, ...kids) {
    dlg.replaceChildren(h('div', { class: 'stack' }, h('h2', { id: 'dlg-t' }, title), kids));
    if (!dlg.open) dlg.showModal();
  }
  const closeDlg = () => { if (dlg.open) dlg.close(); };
  dlg.addEventListener('close', () => { clearInterval(timer); dlg.replaceChildren(); });
  let clipT;
  async function copy(text, what) {
    if (native) { native.copy(text, 30); return toast(`${what} : copié. Effacement dans 30 s.`); }
    try { await navigator.clipboard.writeText(text); } catch { return toast('Copie refusée par le navigateur. Affichez la valeur et copiez-la à la main.'); }
    toast(`${what} : copié. Effacement dans 30 s.`);
    clearTimeout(clipT);
    clipT = setTimeout(() => navigator.clipboard.writeText('').catch(() => {}), 30000);
  }

  /* ---- enregistrement ---- */
  // Toute écriture du coffre passe par cette file, une à la fois : deux écritures croisées pourraient le rendre illisible.
  function queue(fn) { const r = saving.then(fn); saving = r.catch(() => {}); return r; }
  function persist() {
    if (demo) return Promise.resolve();
    const snap = structuredClone(data), s = session;
    return queue(async () => {
      if (!file || s.dead) return; // coffre effacé ou remplacé entre-temps
      const next = await Core.save(file, s.key, snap); // clé lue maintenant : elle a pu changer dans la file
      write(KEY, next); file = next;
    }).catch(() => toast("Enregistrement impossible : l'espace de stockage est plein ou bloqué. Faites une sauvegarde."));
  }
  function lock(msg) {
    session = data = null; demo = false; mailDraft = ''; mailMsg = ''; mailBusy = ''; query = ''; scamText = ''; breachMsg = ''; view = 'home';
    closeDlg(); $('toast').className = ''; gate(msg);
  }
  const idle = () => { if (data && (Date.now() - last > pref.lock * 60000 || (hiddenAt && Date.now() - hiddenAt > 60000))) { lock('Coffre verrouillé après inactivité.'); return true; } };
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, ev => { if (idle()) { ev.preventDefault(); ev.stopPropagation(); } last = Date.now(); }, true);
  setInterval(idle, 5000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else { idle(); hiddenAt = 0; } });
  addEventListener('storage', e => { // un autre onglet a modifié le coffre : repartir de sa version
    if (e.key !== KEY && e.key !== null) return;
    file = read(KEY); if (data && !demo) lock('Coffre modifié dans un autre onglet. Déverrouillez-le de nouveau.'); else if (!data) gate();
  });

  /* ---- écran de verrouillage ---- */
  function gate(msg = '') {
    const isNew = !file, pw = h('input', { id: 'master', type: 'password', autocomplete: isNew ? 'new-password' : 'current-password', required: true });
    const pw2 = h('input', { id: 'master2', type: 'password', autocomplete: 'new-password', required: true });
    const err = h('p', { class: 'err', role: 'alert' }, msg), go = h('button', { class: 'main' }, isNew ? 'Créer mon coffre' : 'Déverrouiller');
    const m = meter();
    pw.addEventListener('input', () => m.set(pw.value));
    app.replaceChildren(h('div', { class: 'gate' }, h('div', { class: 'sea' }, lighthouse()),
      h('form', { class: 'stack', onsubmit: async e => {
        e.preventDefault(); err.textContent = '';
        if (isNew && pw.value.length < 12) return err.textContent = 'Choisissez au moins 12 caractères.';
        if (isNew && Core.strength(pw.value).level < 3) return err.textContent = 'Trop facile à deviner. Essayez quatre ou cinq mots sans rapport entre eux.';
        if (isNew && pw.value !== pw2.value) return err.textContent = 'Les deux saisies sont différentes.';
        go.disabled = true; go.textContent = isNew ? 'Création…' : 'Déverrouillage…';
        try {
          if (isNew) {
            const d = { items: [] }, r = await Core.create(pw.value, d);
            write(KEY, r.file); file = r.file; session = { key: r.key }; data = d;
            navigator.storage?.persist?.().catch(() => {});
          } else { await saving; const r = await Core.open(file, pw.value); session = { key: r.key }; data = r.data; }
          last = Date.now(); render(); autoMail();
        } catch (x) {
          err.textContent = x.message === 'password' ? 'Mot de passe incorrect.' : x.message === 'format' ? 'Coffre endommagé. Restaurez une sauvegarde.' : "Impossible d'enregistrer ou de chiffrer sur cet appareil. Ouvrez Vigie en https, hors navigation privée.";
          go.disabled = false; go.textContent = isNew ? 'Créer mon coffre' : 'Déverrouiller'; pw.select();
        }
      } },
      h('h1', {}, isNew ? 'Vos mots de passe, sous bonne garde' : 'Vigie est verrouillée'),
      isNew && h('p', { class: 'mute' }, "Choisissez un mot de passe maître. Il n'est enregistré nulle part : si vous l'oubliez, personne ne pourra rouvrir le coffre."),
      field('Mot de passe maître', pw), isNew && m.el, isNew && field('Répétez-le', pw2), err, go,
      h('div', { class: 'row' }, isNew && btn('Essayer avec des exemples', startDemo, 'link'), btn('Restaurer une sauvegarde', restore, 'link')))));
    if (matchMedia('(pointer:fine)').matches) pw.focus();
  }
  function meter() {
    const i = h('i'), bar = h('div', { class: 'bar' }, i), t = h('span', { class: 'mute' }), el = h('div', { class: 'stack' }, bar, t);
    el.style.gap = '4px';
    const set = (v, hints) => { const s = Core.strength(v, hints); i.style.width = Math.min(100, s.bits / .9) + '%'; bar.className = 'bar l' + s.level; t.textContent = v ? `Solidité : ${s.label.toLowerCase()}` : 'Solidité'; };
    set(''); return { el, set };
  }
  function startDemo() {
    const now = Date.now(), L = (title, url, user, password, x) => ({ id: uid(), type: 'login', title, url, user, password, note: '', otp: '', changed: now, ...x });
    demo = true; last = now;
    data = { items: [L('Messagerie', 'https://mail.example.com', 'camille@example.com', Core.generate(), { otp: 'JBSWY3DPEHPK3PXP' }), L('Boutique en ligne', 'https://boutique.example.com', 'camille@example.com', 'Soleil2023'),
      L('Forum jardinage', 'https://forum.example.com', 'camille75', 'Soleil2023'), L('Banque', 'https://banque.example.com', '00482913', Core.generate()), L('Billets de train', 'https://train.example.com', 'camille@example.com', Core.generate({ length: 16 }), { changed: now - 3 * 365 * 864e5 }),
      { id: uid(), type: 'note', title: 'Code du portail', note: 'Entrée A : 4417B', changed: now }],
      emails: [{ email: 'camille@example.com', at: now, known: ['Boutique Exemple'], done: [], list: [
        { name: 'Boutique Exemple', domain: 'boutique.example.com', year: '2023', risk: 'easytocrack', records: 184000, data: ['Email addresses', 'Passwords', 'Names', 'Physical addresses'] },
        { name: 'Forum Exemple', domain: 'forum.example.com', year: '2025', risk: 'hardtocrack', data: ['Email addresses', 'Usernames', 'IP addresses'] }] }] };
    render();
  }

  /* ---- structure ---- */
  const NAV = [['home', 'Bilan', 'M3 11 12 3l9 8v10h-6v-6H9v6H3z'], ['mail', 'Fuites', 'M3 6h18v12H3zM3 7l9 7 9-7'], ['vault', 'Coffre', 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4'], ['gen', 'Créer', 'M12 3v18M4.500 7.500l15 9M19.500 7.500l-15 9'], ['scam', 'Arnaques', 'M12 3l9 17H3zM12 10v4M12 17v.1'], ['set', 'Options', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4']];
  const VIEWS = { home, mail, vault, gen: generator, scam, set: settings };
  function render() {
    if (!data) return gate();
    const act = document.activeElement, id = act?.id, at = act?.selectionStart; // garder la saisie en cours
    app.replaceChildren(h('div', { class: 'shell' },
      h('nav', { 'aria-label': 'Principal' }, h('b', {}, 'Vigie'), NAV.map(([id, t, d]) => h('button', { type: 'button', 'aria-current': view === id && 'page', onclick: () => go(id) }, icon(d), t))),
      h('main', { class: 'stack' }, demo && h('div', { class: 'demo row' }, h('span', { class: 'grow' }, 'Exemples fictifs, rien n’est enregistré.'), btn('Créer mon coffre', () => lock())), VIEWS[view]())));
    if (id && !dlg.open && $(id)) { $(id).focus(); try { if (at != null) $(id).setSelectionRange(at, at); } catch {} }
  }
  const go = v => { view = v; render(); scrollTo(0, 0); };

  /* ---- bilan ---- */
  const WHY = { breached: 'Apparu dans une fuite', reused: 'Réutilisé', weak: 'Trop faible', old: 'Inchangé depuis 2 ans' };
  function home() {
    const a = Core.audit(data.items), bad = data.items.filter(i => a.issues.has(i.id));
    const say = a.score == null ? 'Votre coffre est vide' : a.healthy === a.total ? 'Aucun problème trouvé' : `${a.total - a.healthy} sur ${a.total} à changer`;
    return [
      h('div', { class: 'hero' }, h('div', {}, h('h2', {}, say), a.score != null && h('strong', {}, a.score + ' %'),
        h('p', {}, a.score == null ? 'Ajoutez un premier identifiant ou importez ceux de votre navigateur.' : 'de mots de passe sans problème connu'),
        a.score == null ? h('div', { class: 'row' }, btn('Ajouter', () => edit()), btn('Importer', () => go('set'))) : h('button', { type: 'button', disabled: busy, onclick: checkBreaches }, busy ? 'Vérification…' : 'Vérifier les fuites')), lighthouse()),
      a.total > 0 && h('p', { class: breachMsg ? '' : 'mute', role: 'status' }, breachMsg || (a.unchecked ? `${a.unchecked} mot(s) de passe jamais comparé(s) aux fuites connues.` : 'Tous comparés aux fuites connues.')),
      bad.length > 0 && h('h2', {}, 'À corriger'),
      bad.length > 0 && h('ul', { class: 'list' }, bad.map(i => row(i, a.issues.get(i.id).map(x => WHY[x]).join(', ')))),
      h('section', {}, h('h2', {}, 'Vos données ont fuité ?'), h('ol', { class: 'steps' },
        h('li', {}, 'Changez le mot de passe du site touché, puis partout où vous l’aviez réutilisé.'),
        h('li', {}, 'Commencez par votre messagerie : elle permet de réinitialiser tous les autres comptes. Activez-y la double authentification.'),
        h('li', {}, 'Carte bancaire exposée : faites opposition auprès de votre banque ou au 0 892 705 705.'),
        h('li', {}, 'Suivez le diagnostic officiel sur ', ext('https://www.cybermalveillance.gouv.fr', 'cybermalveillance.gouv.fr'), '.'),
        h('li', {}, btn('Voir les fuites de mes adresses e-mail', () => go('mail'), 'link'))))];
  }
  const ext = (href, t) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, t);
  async function checkBreaches() {
    if (busy) return; busy = true; breachMsg = ''; render();
    const mine = data, pws = [...new Set(mine.items.filter(i => i.type === 'login' && i.password).map(i => i.password))];
    let done = 0, failed = false;
    for (const p of pws) {
      try {
        const n = await Core.breachCount(p); if (data !== mine) break;
        for (const i of mine.items) if (i.password === p) i.breach = { n, at: Date.now() };
        done++;
      } catch { failed = true; break; }
    }
    busy = false; if (data !== mine) return;
    if (done) persist();
    const hit = mine.items.filter(i => i.breach?.n > 0).length;
    breachMsg = failed ? `Vérification interrompue (${done} sur ${pws.length}) : le service Pwned Passwords est injoignable depuis cette page.` : hit ? `${hit} identifiant(s) utilisent un mot de passe déjà apparu dans une fuite. Changez-les.` : 'Aucun de vos mots de passe ne figure dans les fuites connues.';
    if (view === 'home') render(); else toast(breachMsg);
  }

  /* ---- fuites des adresses e-mail ---- */
  const DATA = { 'email addresses': 'adresse e-mail', passwords: 'mot de passe', names: 'nom', usernames: 'pseudo', 'phone numbers': 'téléphone', 'physical addresses': 'adresse postale', 'ip addresses': 'adresse IP',
    'dates of birth': 'date de naissance', genders: 'genre', 'geographic locations': 'localisation', 'credit cards': 'carte bancaire', 'credit card details': 'carte bancaire', 'partial credit card data': 'carte bancaire (partielle)', 'bank account numbers': 'compte bancaire', 'government issued ids': "pièce d'identité", 'passport numbers': 'passeport', 'social security numbers': 'numéro de sécurité sociale',
    'job titles': 'poste', employers: 'employeur', purchases: 'achats', 'social media profiles': 'réseaux sociaux', 'security questions and answers': 'questions secrètes', 'private messages': 'messages privés' };
  const RISK = { plaintext: 'Mot de passe lisible en clair : changez-le tout de suite.', easytocrack: 'Mot de passe mal protégé : changez-le.', hardtocrack: 'Mot de passe chiffré correctement ; changez-le par prudence.' };
  const emails = () => data.emails ||= [];
  async function checkMails(list) {
    if (mailBusy || !list.length) return;
    const mine = data; let done = 0, fresh = 0, err = ''; mailMsg = '';
    for (const m of list) {
      if (done) await new Promise(r => setTimeout(r, 700)); // le service limite à 2 demandes par seconde
      if (data !== mine) return;
      mailBusy = m.email; if (view === 'mail') render();
      try {
        const l = await Core.emailBreaches(m.email); if (data !== mine) return;
        // « Nouveau » : absent de la vérification précédente (rien n'est nouveau la première fois).
        m.known = m.at ? (m.list || []).map(b => b.name) : l.map(b => b.name);
        fresh += l.filter(b => !m.known.includes(b.name)).length;
        m.list = l; m.at = Date.now(); done++;
      } catch (x) { err = x.message; break; }
    }
    if (data !== mine) return;
    mailBusy = ''; if (done) persist();
    mailMsg = err === 'limit' ? 'Limite gratuite atteinte (25 vérifications par heure). Réessayez plus tard.' : err ? 'Vérification impossible : le service XposedOrNot est injoignable depuis cette page. Utilisez les sites ci-dessous.' : fresh ? `${fresh} nouvelle(s) fuite(s) depuis la dernière vérification.` : 'Vérification terminée.';
    const rest = err ? [] : emails().filter(m => !m.at && !list.includes(m)); // adresses ajoutées pendant la vérification
    if (view === 'mail') render(); else if (fresh) toast(mailMsg, 'Voir', () => go('mail'));
    if (rest.length) checkMails(rest);
  }
  function autoMail() { if (!demo && data.autoMail) checkMails(emails().filter(m => Date.now() - (m.at || 0) > 864e5)); }
  function addMail(v) {
    v = v.trim().toLowerCase();
    if (!Core.isEmail(v)) return 'Adresse e-mail invalide.';
    if (emails().some(m => m.email === v)) return 'Cette adresse est déjà suivie.';
    const m = { email: v, at: 0, known: [], done: [], list: [] };
    emails().push(m); mailDraft = ''; persist(); render(); if (!demo) checkMails([m]); return '';
  }
  function mail() {
    const inp = h('input', { id: 'm-mail', type: 'text', inputmode: 'email', ...PLAIN, value: mailDraft, oninput: e => { mailDraft = e.target.value; }, placeholder: 'vous@exemple.fr', 'aria-label': 'Adresse e-mail à suivre' }), err = h('p', { class: 'err', role: 'alert' });
    const found = [...new Set(data.items.map(i => (i.user || '').trim().toLowerCase()).filter(Core.isEmail))].filter(e => !emails().some(m => m.email === e)).slice(0, 5);
    const leak = (m, b) => {
      const done = m.done.includes(b.name), mine = data.items.find(i => { try { const u = new URL(i.url).hostname; return b.domain && (u === b.domain || u.endsWith('.' + b.domain)); } catch { return false; } });
      return h('li', { class: done && 'done' }, h('div', { class: 'row' }, h('b', {}, b.name), h('span', { class: 'mute' }, [b.domain, b.year, b.records > 0 && b.records.toLocaleString('fr-FR') + ' comptes'].filter(Boolean).join(' · ')), !m.known.includes(b.name) && h('span', { class: 'new' }, 'Nouveau')),
        h('p', {}, 'Exposé : ' + (b.data.map(x => DATA[x.toLowerCase()] || x).join(', ') || 'non précisé')), RISK[b.risk] && h('p', { class: b.risk === 'hardtocrack' ? 'mute' : 'tag' }, RISK[b.risk]),
        h('div', { class: 'row' }, h('label', { class: 'c' }, h('input', { type: 'checkbox', checked: done, onchange: e => { m.done = e.target.checked ? [...m.done, b.name] : m.done.filter(x => x !== b.name); persist(); render(); } }), 'J’ai changé ce mot de passe'), mine && btn('Ouvrir dans le coffre', () => show(mine), 'link')));
    };
    const summary = m => {
      const by = new Map();
      for (const b of m.list) for (const x of b.data) { const k = DATA[x.toLowerCase()] || x; by.set(k, [...new Set([...(by.get(k) || []), b.name])]); }
      const rows = [...by].sort((a, b) => (b[0] === 'mot de passe') - (a[0] === 'mot de passe') || b[1].length - a[1].length);
      return rows.length > 0 && h('div', { class: 'box stack' }, h('b', {}, 'Ce qui a été exposé'), h('dl', { class: 'expo' }, rows.map(([k, l]) => h('div', {}, h('dt', {}, `${k[0].toUpperCase() + k.slice(1)} (${l.length})`), h('dd', {}, h('span', {}, l.join(', ')))))));
    };
    const block = m => {
      const left = m.list.filter(b => !m.done.includes(b.name)).length, order = [...m.list].sort((a, b) => m.done.includes(a.name) - m.done.includes(b.name) || (b.year || '').localeCompare(a.year || ''));
      return h('section', {}, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h2', { class: 'wrap' }, m.email), h('p', { class: left ? 'tag' : 'mute' }, mailBusy === m.email ? 'Vérification…' : !m.at ? 'Pas encore vérifiée' : m.list.length ? `${m.list.length} fuite(s) connue(s), ${left} à traiter` : 'Aucune fuite trouvée dans la base XposedOrNot'),
          m.at > 0 && h('p', { class: 'mute' }, 'Vérifiée le ' + new Date(m.at).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }))),
        btn('Ne plus suivre', () => { const mine = data, l = emails(), at = l.indexOf(m); l.splice(at, 1); persist(); render(); toast('Adresse retirée.', 'Annuler', () => { if (data !== mine) return; l.splice(at, 0, m); persist(); render(); }); })),
        summary(m), m.list.length > 0 && h('h3', {}, 'Détail par fuite'), m.list.length > 0 && h('ul', { class: 'leaks' }, order.map(b => leak(m, b))));
    };
    const site = (href, name, t) => h('li', {}, ext(href, name), ' : ' + t);
    return [h('h1', {}, 'Mes adresses e-mail ont-elles fuité ?'),
      h('form', { class: 'row nowrap', onsubmit: e => { e.preventDefault(); err.textContent = addMail(inp.value); } }, inp, h('button', { class: 'main' }, 'Suivre')), err,
      found.length > 0 && h('div', { class: 'row' }, h('span', { class: 'mute' }, 'Dans votre coffre :'), found.map(e => btn(e, () => addMail(e)))),
      h('p', { class: 'mute' }, 'L’adresse est envoyée au service gratuit XposedOrNot. Vos mots de passe, jamais. Les services sérieux indiquent quelles données ont fuité, mais ne montrent pas leur contenu.'),
      mailMsg && h('p', { role: 'status' }, mailMsg),
      emails().length > 0 && !demo && h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', disabled: !!mailBusy, onclick: () => checkMails(emails()) }, mailBusy ? 'Vérification…' : 'Tout vérifier'),
        h('label', { class: 'c' }, h('input', { id: 'm-auto', type: 'checkbox', checked: !!data.autoMail, onchange: e => { data.autoMail = e.target.checked; persist(); } }), 'Vérifier chaque jour à l’ouverture')),
      ...emails().map(block),
      h('section', {}, h('h2', {}, 'Compléter avec les sites spécialisés'), h('p', { class: 'mute' }, 'Aucune base ne contient toutes les fuites. Ces services gratuits peuvent aussi vous prévenir par e-mail, même quand Vigie est fermée.'),
        h('ul', { class: 'steps' }, site('https://haveibeenpwned.com', 'Have I Been Pwned', 'la référence. Recherche gratuite et alertes avec « Notify me ».'), site('https://monitor.mozilla.org', 'Mozilla Monitor', 'surveillance avec conseils pour chaque fuite.'), site('https://xposedornot.com', 'XposedOrNot', 'la base utilisée ici, avec alertes. Les fuites sensibles n’y apparaissent qu’après validation de votre adresse.')))];
  }

  /* ---- coffre ---- */
  function row(i, warn) {
    const sub = i.type === 'login' ? i.user : i.type === 'card' ? '•••• ' + (i.number || '').replace(/\s/g, '').slice(-4) : 'Note';
    return h('li', { class: 'item' }, h('button', { type: 'button', class: 'open', onclick: () => show(i) }, h('span', { class: 'ava', 'aria-hidden': 'true' }, [...(i.title || '?')][0].toUpperCase()),
      h('span', {}, h('b', {}, i.title), h('small', {}, sub || ''), warn && h('span', { class: 'tag' }, warn))),
      i.type === 'login' && i.password && h('button', { type: 'button', 'aria-label': 'Copier le mot de passe de ' + i.title, onclick: () => copy(i.password, 'Mot de passe') }, 'Copier'));
  }
  function vault() {
    const list = h('ul', { class: 'list' }), none = h('p', { class: 'mute' });
    const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const fill = () => {
      const q = norm(query), r = data.items.filter(i => (kind === 'all' || i.type === kind) && norm([i.title, i.user, i.url].join(' ')).includes(q)).sort((a, b) => a.title.localeCompare(b.title, 'fr'));
      list.replaceChildren(...r.map(i => row(i))); none.textContent = r.length ? '' : data.items.length ? 'Aucun résultat.' : 'Rien ici pour le moment.';
    };
    fill();
    const sel = h('select', { id: 'kind', 'aria-label': 'Type', onchange: e => { kind = e.target.value; fill(); } }, [['all', 'Tout'], ['login', 'Identifiants'], ['card', 'Cartes'], ['note', 'Notes']].map(([v, t]) => h('option', { value: v }, t)));
    sel.value = kind; sel.style.width = 'auto';
    return [h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Coffre'), btn('Ajouter', () => edit(), 'main')),
      h('div', { class: 'row nowrap' }, h('input', { id: 'search', type: 'search', ...PLAIN, placeholder: 'Rechercher', 'aria-label': 'Rechercher', value: query, oninput: e => { query = e.target.value; fill(); } }), sel), list, none];
  }
  function show(i) {
    const line = (t, v, secret) => {
      if (!v) return null;
      const s = h('span', { class: secret && 'secret' }, secret ? '••••••••••' : v); let on = false;
      const eye = secret && btn('Voir', () => { on = !on; s.textContent = on ? v : '••••••••••'; eye.textContent = on ? 'Cacher' : 'Voir'; });
      return h('div', {}, h('dt', {}, t), h('dd', {}, s, eye, btn('Copier', () => copy(v, t))));
    };
    const parts = i.type === 'login' ? [line('Identifiant', i.user), line('Mot de passe', i.password, true)] : i.type === 'card' ? [line('Titulaire', i.holder), line('Numéro', i.number, true), line('Expiration', i.exp), line('Cryptogramme', i.cvv, true)] : [];
    let otp;
    if (i.otp) {
      const c = h('span', { class: 'secret big' }), l = h('span', { class: 'mute' }); l.style.flex = 'none'; let code = '';
      const tick = async () => { try { const r = await Core.totp(i.otp); code = r.code; c.textContent = code.replace(/^(\d{3})/, '$1 '); l.textContent = r.left + ' s'; } catch { c.textContent = 'Clé invalide'; } };
      clearInterval(timer); tick(); timer = setInterval(tick, 1000);
      otp = h('div', {}, h('dt', {}, 'Code à usage unique'), h('dd', {}, c, l, btn('Copier', () => copy(code, 'Code'))));
    }
    const safe = /^https?:\/\//i.test(i.url || '') && i.url;
    dialog(i.title, h('dl', {}, parts, otp, i.url && h('div', {}, h('dt', {}, 'Site'), h('dd', {}, safe ? ext(safe, i.url) : h('span', {}, i.url))), line('Note', i.note)),
      h('div', { class: 'row' }, btn('Modifier', () => edit(i), 'main'), btn('Fermer', closeDlg), h('span', { class: 'grow' }), btn('Supprimer', () => {
        const at = data.items.indexOf(i), mine = data; data.items.splice(at, 1); persist(); closeDlg(); render();
        toast(`« ${i.title} » supprimé.`, 'Annuler', () => { if (data !== mine) return; data.items.splice(at, 0, i); persist(); render(); });
      }, 'bad')));
  }
  function edit(i, preset) {
    clearInterval(timer);
    const d = { type: 'login', ...preset, ...i }, inp = {}, err = h('p', { class: 'err', role: 'alert' }), body = h('div', { class: 'stack' });
    const I = (k, label, p = {}) => field(label, inp[k] = h('input', { id: 'e-' + k, ...PLAIN, value: d[k] || '', ...p }));
    const keep = () => { for (const k in inp) d[k] = inp[k].value; };
    const draw = () => {
      for (const k in inp) delete inp[k];
      const note = field('Note', inp.note = h('textarea', { id: 'e-note', value: d.note || '' }));
      if (d.type === 'login') {
        const m = meter(), pw = I('password', 'Mot de passe', { class: 'secret', autocomplete: 'new-password' });
        const up = () => m.set(inp.password.value, [d.title, inp.user?.value]);
        body.replaceChildren(I('title', 'Nom', { autocapitalize: 'sentences' }), I('url', 'Site', { inputmode: 'url', placeholder: 'https://' }), I('user', 'Identifiant ou e-mail'), pw,
          m.el, btn('Générer un mot de passe', () => { inp.password.value = Core.generate(gen); up(); }), I('otp', 'Clé de double authentification (facultatif)'), note);
        inp.password.addEventListener('input', up); up();
      } else if (d.type === 'card') body.replaceChildren(I('title', 'Nom', { autocapitalize: 'sentences' }), I('holder', 'Titulaire'), I('number', 'Numéro', { inputmode: 'numeric' }), I('exp', 'Expiration', { placeholder: 'MM/AA' }), I('cvv', 'Cryptogramme', { inputmode: 'numeric', type: 'password' }), note);
      else body.replaceChildren(I('title', 'Nom', { autocapitalize: 'sentences' }), note);
    };
    draw();
    const type = !i && h('select', { id: 'e-type', 'aria-label': 'Type', onchange: e => { keep(); d.type = e.target.value; draw(); } }, h('option', { value: 'login' }, 'Identifiant'), h('option', { value: 'card' }, 'Carte'), h('option', { value: 'note' }, 'Note'));
    dialog(i ? 'Modifier' : 'Ajouter', h('form', { class: 'stack', onsubmit: e => {
      e.preventDefault(); keep(); d.title = d.title.trim();
      if (!d.title) return err.textContent = 'Donnez un nom à cet élément.';
      if (d.type === 'login') {
        d.url = d.url.trim(); d.otp = d.otp.trim(); if (d.url && !/^[a-z][a-z\d+.-]*:/i.test(d.url)) d.url = 'https://' + d.url;
        if (d.otp) try { Core.parseTotp(d.otp); } catch { return err.textContent = 'Clé de double authentification invalide.'; }
        if (!i || i.password !== d.password) { d.changed = Date.now(); delete d.breach; }
      }
      if (i) { const at = data.items.findIndex(x => x.id === i.id); data.items[at] = d; } else data.items.push({ ...d, id: uid(), changed: Date.now() });
      persist(); closeDlg(); render(); toast(demo ? 'Ajouté aux exemples.' : 'Enregistré et chiffré.');
    } }, type, body, err, h('div', { class: 'row' }, h('button', { class: 'main' }, 'Enregistrer'), btn('Annuler', closeDlg))));
  }

  /* ---- générateur ---- */
  function generator() {
    let pw = ''; const out = h('p', { class: 'secret big', 'aria-live': 'polite' }), m = meter(), n = h('b', {}, gen.length);
    const roll = () => { pw = Core.generate(gen); out.textContent = pw; m.set(pw); };
    const opt = (k, t) => h('label', { class: 'c' }, h('input', { id: 'g-' + k, type: 'checkbox', checked: gen[k], onchange: e => {
      gen[k] = e.target.checked; if (!gen.lower && !gen.upper && !gen.digit && !gen.symbol) { gen[k] = e.target.checked = true; toast('Gardez au moins un type de caractères.'); } roll(); } }), t);
    roll();
    return [h('h1', {}, 'Créer un mot de passe'), h('div', { class: 'box stack' }, out, m.el, h('div', { class: 'row' }, btn('Copier', () => copy(pw, 'Mot de passe'), 'main'), btn('Un autre', roll), btn('Enregistrer dans le coffre', () => edit(null, { password: pw })))),
      h('label', { class: 'f' }, h('span', {}, 'Longueur : ', n), h('input', { id: 'g-len', type: 'range', min: 8, max: 64, value: gen.length, oninput: e => { gen.length = +e.target.value; n.textContent = gen.length; roll(); } })),
      h('div', {}, opt('upper', 'Majuscules'), opt('lower', 'Minuscules'), opt('digit', 'Chiffres'), opt('symbol', 'Symboles'), opt('clear', 'Éviter les caractères qui se ressemblent (l, 1, O, 0)'))];
  }

  /* ---- arnaques ---- */
  function scam() {
    const res = h('div', { role: 'status' });
    const t = h('textarea', { id: 'scam', 'aria-label': 'Message ou lien suspect', placeholder: 'Collez ici le SMS, l’e-mail ou le lien', value: scamText, oninput: e => { scamText = e.target.value; res.replaceChildren(); } });
    const run = () => {
      if (!scamText.trim()) return res.replaceChildren(h('p', { class: 'err' }, 'Collez d’abord un message ou un lien.'));
      const r = Core.scam(scamText);
      res.replaceChildren(h('div', { class: 'verdict v' + r.level }, h('h2', {}, ['Aucun signe connu', 'Prudence', 'Très probablement une arnaque'][r.level]),
        r.signs.length ? h('ul', {}, r.signs.map(s => h('li', {}, s))) : h('p', {}, 'Cela ne prouve pas que le message est sûr. Au moindre doute, passez par l’application ou le site habituel, jamais par le lien.')));
    };
    return [h('h1', {}, 'Ce message est-il une arnaque ?'), h('p', { class: 'mute' }, 'L’analyse se fait sur votre appareil. Le texte n’est ni envoyé ni conservé.'), t,
      h('div', { class: 'row' }, btn('Analyser', run, 'main'), btn('Voir un exemple', () => { scamText = t.value = 'Votre colis est en attente. Réglez les frais de livraison (1,99 €) sous 24h : https://laposte-suivi.top/colis'; run(); })), res,
      h('section', {}, h('h2', {}, 'Signaler'), h('p', {}, 'SMS ou appel : transférez-le au 33700. Site ou contenu illicite : ', ext('https://www.internet-signalement.gouv.fr', 'internet-signalement.gouv.fr'), '.'))];
  }

  /* ---- réglages ---- */
  function pick(accept, fn) { const f = h('input', { type: 'file', accept, onchange: async () => { if (f.files[0]) { if (f.files[0].size > 2e7) return toast('Fichier trop volumineux.'); fn(await f.files[0].text()); } } }); f.click(); }
  async function backup() {
    await saving;
    const text = JSON.stringify(file), d = new Date(), name = `vigie-sauvegarde-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    if (native) return native.saveFile(name, 'application/json', btoa(text)); // JSON en base64 : ASCII seulement
    try {
      if (window.claude?.use) {
        const dl = await window.claude.use('downloads'); if (!dl) throw 0;
        await dl.save({ filename: name, data: text });
      } else {
        const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      toast('Sauvegarde chiffrée prête. Rangez-la hors de cet appareil.');
    } catch { toast('La sauvegarde n’a pas été enregistrée.'); }
  }
  function restore() {
    pick('.json,application/json', text => {
      let f; try { f = JSON.parse(text); } catch { return toast('Ce fichier n’est pas une sauvegarde Vigie.'); }
      const pw = h('input', { id: 'r-pw', type: 'password', autocomplete: 'off' }), err = h('p', { class: 'err', role: 'alert' });
      dialog('Restaurer la sauvegarde', file && h('p', {}, 'Elle remplacera entièrement le coffre présent sur cet appareil.'), h('form', { class: 'stack', onsubmit: async e => {
        e.preventDefault(); err.textContent = '';
        try { const r = await Core.open(f, pw.value); if (!Array.isArray(r.data.items)) throw new Error('format'); await queue(() => { write(KEY, f); if (session) session.dead = true; file = f; session = { key: r.key }; }); data = r.data; demo = false; last = Date.now(); closeDlg(); go('home'); toast('Coffre restauré.'); }
        catch (x) { err.textContent = x.message === 'password' ? 'Mot de passe incorrect pour cette sauvegarde.' : 'Sauvegarde illisible ou stockage indisponible.'; }
      } }, field('Mot de passe maître de la sauvegarde', pw), err, h('div', { class: 'row' }, h('button', { class: 'main' }, 'Restaurer'), btn('Annuler', closeDlg))));
    });
  }
  function importCsv() {
    pick('.csv,text/csv', text => {
      if (!data) return toast('Coffre verrouillé entre-temps. Déverrouillez-le et recommencez.');
      let r; try { r = Core.csv(text); } catch { return toast('Fichier non reconnu : il faut une colonne « password ».'); }
      const has = new Set(data.items.map(i => JSON.stringify([i.url, i.user, i.password]))), fresh = r.filter(i => !has.has(JSON.stringify([i.url, i.user, i.password])));
      for (const i of fresh) data.items.push({ ...i, id: uid(), type: 'login', changed: Date.now() });
      persist(); go('home'); toast(`${fresh.length} identifiant(s) importé(s). Supprimez maintenant le fichier CSV : il n’est pas chiffré.`);
    });
  }
  function changeMaster() {
    const P = id => h('input', { id, type: 'password', autocomplete: id === 'old' ? 'current-password' : 'new-password' }), a = P('old'), b = P('new1'), c = P('new2'), m = meter(), err = h('p', { class: 'err', role: 'alert' });
    b.addEventListener('input', () => m.set(b.value));
    const ok = h('button', { class: 'main' }, 'Changer');
    dialog('Changer le mot de passe maître', h('form', { class: 'stack', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      if (b.value.length < 12 || Core.strength(b.value).level < 3) return err.textContent = 'Le nouveau doit être plus solide (12 caractères au moins).';
      if (b.value !== c.value) return err.textContent = 'Les deux saisies sont différentes.';
      ok.disabled = true;
      const s = session;
      try { await queue(async () => { const r = await Core.rekey(file, a.value, b.value); write(KEY, r.file); file = r.file; s.key = r.key; }); closeDlg(); toast('Mot de passe maître changé. Refaites une sauvegarde.'); }
      catch (x) { ok.disabled = false; err.textContent = x.message === 'password' ? 'Mot de passe actuel incorrect.' : 'Changement impossible, rien n’a été modifié.'; }
    } }, field('Actuel', a), field('Nouveau', b), m.el, field('Répétez le nouveau', c), err, h('div', { class: 'row' }, ok, btn('Annuler', closeDlg))));
  }
  function wipe() {
    dialog('Effacer le coffre ?', h('p', {}, 'Tous les éléments de cet appareil seront supprimés. Sans sauvegarde, ils seront perdus.'), h('div', { class: 'row' }, btn('Effacer définitivement', async () => { await queue(() => { localStorage.removeItem(KEY); file = null; if (session) session.dead = true; }); lock('Coffre effacé.'); }, 'bad'), btn('Annuler', closeDlg)));
  }
  async function diagnose() {
    const out = h('ul', { class: 'steps' }), end = h('p', { role: 'status' }, 'Essais en cours…'), log = [];
    const add = (ok, t) => { log.push(`${ok === null ? 'INFO' : ok ? 'OK' : 'ÉCHEC'} ${t}`); out.append(h('li', { class: ok === false && 'tag' }, (ok === null ? '' : ok ? 'OK : ' : 'Échec : ') + t)); return ok; };
    dialog('Autodiagnostic', out, end, h('div', { class: 'row' }, btn('Copier le rapport', () => copy(log.join('\n'), 'Rapport')), btn('Fermer', closeDlg)));
    add(isSecureContext, 'environnement protégé');
    add(null, `${native ? 'Application Android' : 'Navigateur'}, moteur Chrome ${(navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || 'inconnu'}`);
    try {
      const t = await Core.selfTest();
      add(t.opens, 'un coffre d’essai s’ouvre avec le bon mot de passe'); add(t.wrong, 'un mauvais mot de passe est refusé');
      add(t.tamper, 'un coffre modifié est refusé'); add(t.hidden, 'rien n’est lisible sans le mot de passe'); add(t.random, 'les mots de passe créés sont tous différents');
    } catch { add(false, 'chiffrement indisponible'); }
    if (data && !demo) {
      await saving; const raw = Object.keys(localStorage).map(k => localStorage[k]).join('\n');
      const words = [...data.items.flatMap(i => [i.password, i.user, i.number, i.note, i.otp]), ...emails().map(m => m.email)].filter(x => x && x.length > 5);
      add(await Core.intact(read(KEY), session.key), 'votre coffre enregistré est intact');
      add(!words.some(w => raw.includes(w)), 'aucune de vos données n’est enregistrée en clair');
    }
    try { add(await Core.breachCount('password') > 0, 'service de fuites de mots de passe joignable'); } catch { add(null, 'Service de fuites injoignable (pas de réseau ?)'); }
    const bad = log.filter(x => x.startsWith('ÉCHEC')).length;
    end.textContent = bad ? `${bad} essai(s) en échec. Copiez le rapport : il ne contient aucune donnée personnelle.` : 'Tous les essais sont réussis.';
  }
  function settings() {
    const s = h('select', { id: 'autolock', onchange: e => { pref.lock = +e.target.value; try { write(PREF, pref); } catch {} } }, [[1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [60, '1 heure']].map(([v, t]) => h('option', { value: v }, t))); s.value = pref.lock;
    return [h('h1', {}, 'Options'),
      h('section', {}, h('h2', {}, 'Verrouillage'), field('Verrouiller après une inactivité de', s), h('p', { class: 'mute' }, 'Et toujours après 1 minute en arrière-plan.'), h('div', { class: 'row' }, btn('Verrouiller maintenant', () => lock(), 'main'), !demo && btn('Changer le mot de passe maître', changeMaster))),
      !demo && h('section', {}, h('h2', {}, 'Sauvegarde'), h('p', { class: 'mute' }, (native ? 'Le coffre n’existe que dans cette application : la désinstaller l’efface aussi.' : 'Le coffre n’existe que dans ce navigateur : effacer ses données l’efface aussi.') + ' La sauvegarde reste chiffrée avec votre mot de passe maître.'), h('div', { class: 'row' }, btn('Télécharger une sauvegarde', backup, 'main'), btn('Restaurer', restore))),
      h('section', {}, h('h2', {}, 'Importer'), h('p', { class: 'mute' }, 'Fichier CSV exporté depuis Chrome, Edge, Firefox ou Bitwarden.'), h('div', { class: 'row' }, btn('Choisir un fichier CSV', importCsv))),
      h('section', {}, h('h2', {}, 'Comment vos données sont protégées'), h('p', {}, 'Chiffrement AES-256-GCM, clé dérivée par PBKDF2 (600 000 tours). La vérification des fuites n’envoie que les 5 premiers caractères d’une empreinte, jamais le mot de passe. Le suivi des e-mails envoie l’adresse à XposedOrNot, seulement si vous l’ajoutez. Vigie ne protège pas un appareil déjà infecté.'), h('div', { class: 'row' }, btn('Lancer l’autodiagnostic', diagnose))),
      !demo && h('section', {}, h('h2', {}, 'Zone sensible'), h('div', { class: 'row' }, btn('Effacer le coffre', wipe, 'bad')))];
  }

  window.onAndroidBack = () => { // touche Retour de la version APK
    if (dlg.open) { closeDlg(); return true; }
    if (data && view !== 'home') { go('home'); return true; }
    return false;
  };

  gate();
  if (!native && !window.claude && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
