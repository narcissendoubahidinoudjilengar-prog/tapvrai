# TransferTchad — Plateforme nationale de transfert d’argent

Application web full-stack pour les transferts nationaux en francs CFA (XAF), développée avec **React + TypeScript** côté client et **Node.js + Express + SQLite** côté serveur.

## Fonctionnalités implémentées

- Création de compte et connexion/récupération par **code OTP envoyé sur téléphone ou email**.
- Inscription client réservée aux **personnes majeures (18 ans et plus)** avec date de naissance et acceptation des règles/confidentialité.
- Page d’accueil publique avec visuel bancaire, message de bienvenue, règles d’utilisation et confidentialité.
- Espaces dédiés par rôle : client, agent, responsable agence, responsable provincial, administrateur.
- Rôles : `ADMIN`, `PROVINCE_MANAGER`, `AGENCY_MANAGER`, `AGENT`, `CUSTOMER`.
- Clients et KYC : fiches, recherche, vérification/rejet, niveau de risque, dépôt de justificatifs.
- Transferts : frais calculés, référence unique, code de retrait à usage unique, expiration, tentative plafonnée, historique.
- Moyens de paiement/traçabilité : espèces en agence, Airtel Money, Moov Money et carte bancaire (numéro carte masqué, seuls les 4 derniers chiffres sont conservés).
- Paiement sécurisé : contrôle d’identité du bénéficiaire, caisse de l’agence de paiement, protection contre le double paiement.
- Annulation/remboursement tracé pour les transferts disponibles.
- Agences : création, province, responsable, suspension, seuil d’alerte liquidité.
- Caisses : ouverture, mouvements, transferts internes entre agences, clôture et écart de caisse.
- Liquidité : solde par agence, alerte sous seuil, blocage si fonds insuffisants.
- Notifications internes, rapports, commissions, export CSV et journal d’audit.
- API REST versionnée `/api/v1`, documentation OpenAPI minimale sur `/api/v1/openapi.json`.

## Démarrage rapide

```bash
npm install
npm --prefix client install
npm run build
npm start
```

Puis ouvrir : `http://localhost:3000`

En développement :

```bash
# terminal 1
npm run dev

# terminal 2
npm --prefix client run dev
```

Le frontend Vite est alors disponible sur `http://localhost:5173` avec proxy `/api` vers le port 3000.

## Configuration

Copier `.env.example` vers `.env` et adapter :

```bash
cp .env.example .env
```

Variables principales :

- `JWT_SECRET` : obligatoire en production.
- `OTP_PEPPER` : poivre de hachage des codes OTP.
- `DATABASE_PATH` : chemin du fichier SQLite.
- `OTP_WEBHOOK_URL` : endpoint HTTP qui reçoit les OTP.
- `AUTH_DEV_CODES` : `true` uniquement pour les tests/démonstrations ; ne jamais l’activer en production.

### Fournisseur OTP

Sans `OTP_WEBHOOK_URL`, l’OTP est affiché dans les logs du serveur en développement. En production, l’application appelle :

```http
POST OTP_WEBHOOK_URL
Content-Type: application/json

{
  "channel": "phone|email",
  "to": "+235... ou email",
  "code": "123456",
  "purpose": "REGISTER|LOGIN",
  "expiresInMinutes": 10
}
```

Le webhook doit retourner un code HTTP 2xx. Vous pouvez l’adapter à un fournisseur SMS tchadien ou à un service email transactionnel.

## Comptes de démonstration

La base est amorcée avec :

- `admin@transfert.td` — administrateur
- `manager.ndj@transfert.td` — responsable agence N’Djaména
- `agent.ndj@transfert.td` — agent N’Djaména
- `agent.mou@transfert.td` — agent Moundou
- `province.oua@transfert.td` — responsable provincial Ouaddaï

Il n’y a pas de mot de passe : la connexion se fait par OTP. En développement, le code est renvoyé par l’API si `AUTH_DEV_CODES=true` ou affiché dans les logs.

Agences initiales : N’Djaména, Moundou, Abéché. Trois caisses sont ouvertes avec 10 000 000 XAF chacune.

## Tests

```bash
npm test
npm --prefix client run build
```

Le test d’intégration couvre : OTP, création de transfert, idempotence, paiement, rejet du mauvais code, impossibilité de double paiement et mise à jour de la liquidité.

## Déploiement Docker

```bash
docker build -t transfert-tchad .
docker run -d -p 3000:3000 \
  -e JWT_SECRET="votre-secret" \
  -e OTP_PEPPER="votre-poivre" \
  -e OTP_WEBHOOK_URL="https://..." \
  -e COOKIE_SECURE=true \
  -v transfert-data:/app/data \
  transfert-tchad
```

Le conteneur sert l’API et le frontend construit sur le port 3000. Prévoir HTTPS en production pour sécuriser les cookies et les communications.

## Sauvegarde

La base SQLite est un fichier unique. Sauvegarder `DATABASE_PATH` et le dossier `uploads/` :

```bash
sqlite3 data/transfert.db ".backup 'backup/transfert-$(date +%F).db'"
```

Pour une plateforme nationale en production, prévoir une montée de charge vers PostgreSQL, Redis pour les sessions/fichiers d’attente et un stockage objet pour les justificatifs.

## Limites à connaître

- SQLite est adapté à un pilote/de déploiement simple ; PostgreSQL reste recommandé pour la montée en charge nationale.
- L’OTP SMS/email dépend du webhook configuré ; aucun fournisseur n’est codé en dur.
- Les justificatifs sont stockés localement dans `uploads/clients` ; en production, utiliser un stockage sécurisé et des règles de conservation.
- Le modèle réglementaire CEMAC/LBC-FT, les autorisations et le partenariat financier doivent être validés avant exploitation commerciale.
