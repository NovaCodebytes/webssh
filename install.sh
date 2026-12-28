#!/usr/bin/env bash
# Installe WebSSH en site HTTPS sur un VPS Debian ou Ubuntu.
# Usage : sudo bash install.sh [domaine]   (sans domaine : adresse gratuite via sslip.io)
set -euo pipefail

DOMAIN="${1:-}"
SRC="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Lancez ce script avec sudo."; exit 1; }
if [ -z "$DOMAIN" ]; then
  command -v curl >/dev/null || { apt-get update; apt-get install -y curl ca-certificates; }
  IP="$(curl -4fsS https://api.ipify.org)"
  # sslip.io : 203-0-113-7.sslip.io pointe vers 203.0.113.7, sans inscription.
  DOMAIN="${IP//./-}.sslip.io"
fi
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Domaine invalide : $DOMAIN"; exit 1; }
if ! command -v caddy >/dev/null && ss -ltn | grep -qE ':(80|443)\s'; then
  echo "Les ports 80 ou 443 sont déjà utilisés (autre serveur web ?). Installation arrêtée."; exit 1
fi

apt-get update
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

id webssh >/dev/null 2>&1 || useradd --system --home /var/lib/webssh --shell /usr/sbin/nologin webssh
mkdir -p /opt/webssh /var/lib/webssh
cp -r "$SRC"/*.js "$SRC"/package.json "$SRC"/public /opt/webssh/
(cd /opt/webssh && npm install --omit=dev)
chown -R webssh:webssh /var/lib/webssh
chmod 700 /var/lib/webssh

cat > /etc/systemd/system/webssh.service <<UNIT
[Unit]
Description=WebSSH
After=network.target

[Service]
User=webssh
WorkingDirectory=/opt/webssh
Environment=DATA_DIR=/var/lib/webssh COOKIE_SECURE=1 TRUST_PROXY=1 HOST=127.0.0.1 PORT=3000
ExecStart=$(command -v node) --disable-warning=ExperimentalWarning server.js
Restart=always
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/webssh

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable webssh
systemctl restart webssh
for _ in $(seq 20); do curl -fs http://127.0.0.1:3000/api/me >/dev/null && break; sleep 0.5; done

# Le compte est créé AVANT de rendre le site public, pour que personne ne prenne la place.
if curl -fs http://127.0.0.1:3000/api/me | grep -q '"canRegister":true'; then
  echo "--- Création de votre compte WebSSH ---"
  while true; do
    read -rp "Identifiant : " WUSER
    read -rsp "Mot de passe (10 caractères minimum) : " WPASS; echo
    if WUSER="$WUSER" WPASS="$WPASS" node -e '
      const B = "http://127.0.0.1:3000";
      fetch(B + "/api/register", { method: "POST", headers: { Origin: B },
        body: JSON.stringify({ username: process.env.WUSER, password: process.env.WPASS }) })
        .then(async (r) => { if (!r.ok) { console.log((await r.json()).error); process.exit(1); } });
    '; then break; fi
  done
fi

if ! grep -qF "$DOMAIN {" /etc/caddy/Caddyfile; then
  printf '\n%s {\n    reverse_proxy 127.0.0.1:3000\n}\n' "$DOMAIN" >> /etc/caddy/Caddyfile
fi
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl enable caddy
systemctl reload-or-restart caddy

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi
echo "Terminé : https://$DOMAIN (le certificat peut prendre une minute)."
