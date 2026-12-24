# Vigie

Coffre-fort de mots de passe chiffré, bilan de sécurité et détecteur d'arnaques. Application web installable, sans serveur ni dépendance.

- Essayer sur ordinateur : `python3 -m http.server 8080`, puis http://localhost:8080
- Installer sur téléphone : déposer ce dossier sur un hébergement **https** (GitHub Pages, Netlify…), ouvrir l'adresse dans Chrome, menu « Ajouter à l'écran d'accueil ».
- Tests : `node --test tests/core.test.js`
- Après toute modification, changer `V` dans `sw.js`.

## Sécurité
- Données : AES-256-GCM, clé aléatoire protégée par PBKDF2-SHA256 (600 000 tours). Mot de passe maître jamais enregistré, impossible à récupérer.
- Fuites : API Pwned Passwords par k-anonymat (5 caractères de l'empreinte SHA-1, réponses remplies).
- Adresses e-mail : envoyées en entier à l'API XposedOrNot (gratuite, 25/heure et 100/jour), seulement pour celles que vous ajoutez.
- Limites : code non audité par un tiers ; ne protège pas d'un appareil infecté, d'une extension malveillante ou d'un hébergement compromis ; pas de remplissage automatique, de synchronisation, d'antivirus ni d'alerte quand l'application est fermée.

Police : Schibsted Grotesk (SIL OFL, voir `font-LICENSE.txt`).

## Version Android (APK)
`apk.json` décrit la version Android autonome : tous les fichiers sont embarqués, sans dépendance à ce dépôt. Augmenter `versionCode` à chaque version. La clé de signature ne doit jamais être déposée ici.
