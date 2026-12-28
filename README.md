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

- Pour un vrai site en HTTPS (Debian ou Ubuntu) : copiez ce dossier sur le VPS, puis

      sudo bash install.sh

  Le script installe Node.js et Caddy, crée votre compte et démarre le site sur une adresse
  gratuite tirée de l'IP (service sslip.io). Avec votre propre domaine :
  `sudo bash install.sh ssh.exemple.fr`. Relancez-le pour mettre à jour : vos données sont conservées.

Variables : `PORT` (3000), `HOST` (127.0.0.1), `DATA_DIR`, `COOKIE_SECURE`, `TRUST_PROXY`, `ALLOW_REGISTRATION`.

## Limites

Supprimez le contenu d'un dossier avant le dossier. Envoi de fichiers, pas de dossiers entiers.
Un envoi interrompu laisse un fichier incomplet sur le serveur.
