# WebSSH

Terminal SSH et gestionnaire SFTP dans le navigateur, avec comptes, serveurs enregistrés et favoris.
Tout est open source et gratuit : Node.js, SQLite (intégré à Node), ssh2, ws, xterm.js.

## Installation sur Mac

1. Installez Node.js (version LTS, 22.13 minimum) depuis https://nodejs.org
2. Dans le Terminal, placez-vous dans ce dossier puis lancez :

       npm install
       npm start

3. Ouvrez http://localhost:3000 et cliquez sur « Créer le compte ».

Seul le premier compte peut être créé. Pour autoriser d'autres inscriptions :
`ALLOW_REGISTRATION=1 npm start`

## Sauvegarde

Le dossier `data/` contient la base et `master.key`, la clé qui chiffre vos mots de passe SSH.
Sauvegardez les deux ensemble et ne les partagez jamais.

## L'héberger sur un VPS

L'application n'écoute que sur 127.0.0.1. Ne l'exposez jamais en HTTP sur Internet :
elle donne accès à vos serveurs.

- Le plus sûr, sans nom de domaine : un tunnel depuis votre Mac, puis http://localhost:3000

      ssh -L 3000:127.0.0.1:3000 utilisateur@ip_du_vps

- Avec un nom de domaine : Caddy (gratuit) fournit le HTTPS. Créez d'abord votre compte
  par le tunnel, puis lancez l'application avec `COOKIE_SECURE=1 npm start` et ce Caddyfile :

      ssh.exemple.fr {
          reverse_proxy 127.0.0.1:3000
      }

  Derrière ce proxy, la limite d'essais de connexion (10 par 15 minutes) est partagée
  entre tous les visiteurs.

Variables : `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR`, `COOKIE_SECURE`, `ALLOW_REGISTRATION`.

## Limites

Supprimez le contenu d'un dossier avant le dossier. Envoi de fichiers, pas de dossiers entiers.
Un envoi interrompu laisse un fichier incomplet sur le serveur.
