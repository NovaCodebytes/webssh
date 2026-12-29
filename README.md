# WebSSH

Terminal SSH et SFTP dans le navigateur, avec comptes, serveurs enregistrés et favoris.
Comptes et données : Supabase. Hébergement du Node.js : Render (offres gratuites).

## 1. Supabase

1. Créez un projet sur https://supabase.com (région Europe).
2. SQL Editor : collez le contenu de `schema.sql`, puis Run.
3. Authentication > Users > Add user : votre e-mail et un mot de passe long, avec "Auto Confirm User".
4. Notez l'URL du projet (`https://xxxx.supabase.co`) et la clé **publishable** (Settings > API Keys, `sb_publishable_…`).

## 2. Render

1. https://render.com : New > Blueprint, puis choisissez ce dépôt.
2. Saisissez `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` et `ALLOWED_EMAILS` (votre e-mail).
3. Déployez, puis ouvrez l'adresse `https://….onrender.com`.

## Limites des offres gratuites

- Render met le site en veille après 15 minutes sans trafic : environ 1 minute pour le réveil.
- Supabase met le projet en pause après environ une semaine sans activité : bouton "Resume project".
- `MASTER_KEY` (générée par Render) déchiffre vos mots de passe SSH. Si elle est perdue,
  il faudra les ressaisir.
- Les connexions SSH partent des serveurs de Render : votre VPS doit accepter SSH depuis Internet.

## En local

Copiez `.env.example` en `.env`, remplissez-le, puis :

    npm install
    node --env-file=.env server.js
