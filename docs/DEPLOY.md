# Déploiement VPS (hoopslive.ch/vext)

Les secrets ne sont **pas** dans le dépôt : `docker-compose.yml` lit `${MONGODB_URI}`, `${REDIS_URL}`,
`${JWT_SECRET}` (32 caractères minimum, le backend refuse de démarrer sinon), `${CLOUDINARY_URL}`,
`${SMTP_PASS}`, `${UPDATE_PUBLISH_TOKEN}`, `${STEAM_API_KEY}` depuis un fichier `.env` à côté du compose.

## Services

| Conteneur    | Rôle                                                                 |
|--------------|----------------------------------------------------------------------|
| `vext-backend` | API REST (port 3001), mises à jour de l'app (`/api/updates`), catalogue Steam |
| `vext-ws`      | WebSocket temps réel (port 3002) : chat, présence, groupes, lobbies  |

## Caddy (reverse proxy partagé)

Les clients récents (desktop + app mobile Expo) se connectent sur `wss://hoopslive.ch/vext/ws?token=<JWT>`,
et les anciens clients se connectent sur `wss://hoopslive.ch/vext?token=<JWT>`.

Le service `vext-ws` écoute désormais sur `/` **et** `/ws`, mais Caddy v2 doit router **avant** la règle catch-all `/vext/*` (et sans laisser le tri automatique de directives envoyer `/vext/ws` vers `vext-backend`).

Exemple de bloc Caddyfile dans le bloc `hoopslive.ch` :

```caddy
# 1. WebSocket /vext/ws* (mobile + desktop récent)
# Matcher plus spécifique que /vext/* → toujours prioritaire en Caddy v2
handle /vext/ws* {
	uri strip_prefix /vext
	reverse_proxy vext-ws:3002
}

# 2. WebSocket historique /vext et /vext/ + API REST /vext/api/*
route /vext* {
	@vext_ws_root {
		path /vext /vext/
		header Connection *Upgrade*
		header Upgrade websocket
	}
	handle @vext_ws_root {
		uri strip_prefix /vext
		reverse_proxy vext-ws:3002
	}

	handle /vext/api* {
		uri strip_prefix /vext
		reverse_proxy vext-backend:3001
	}

	# ... conserver ici tes règles existantes pour /vext/storage* et le front statique /vext
}
```

Puis valider et recharger Caddy :

```bash
docker exec hoopslive-caddy caddy validate --config /etc/caddy/Caddyfile
docker exec hoopslive-caddy caddy reload --config /etc/caddy/Caddyfile
```

### Validation après déploiement

```bash
# 1. Vérifier les routes QR / Code 3-3 (doit renvoyer 200 + code 6 chiffres)
curl -fsS -X POST https://hoopslive.ch/vext/api/auth/qr/quick-code \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{}'

# 2. Vérifier le handshake WebSocket sur /vext/ws?token=<JWT> (doit renvoyer 101 Switching Protocols)
curl -i -N --http1.1 \
  -H "Connection: Upgrade" \
  -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  -H "Sec-WebSocket-Version: 13" \
  "https://hoopslive.ch/vext/ws?token=<JWT>"
```

## Mises à jour de l'application (Tauri)

La CI (`release.yml`) publie l'installateur signé sur `POST /api/updates/publish`
(en-tête `x-update-token` = secret GitHub `VEXT_UPDATE_TOKEN`). L'app lit `/api/updates/latest.json`.

## Pare-feu : ports des bases de données

Docker publie MongoDB (27017), Redis (6379), Postgres (5432) et S3 (9000) sur toutes les interfaces et
**contourne UFW**. Soit on lie ces ports à `127.0.0.1` dans les compose concernés, soit on filtre :

```
iptables -I DOCKER-USER 1 -i eth0 -p tcp -m multiport --dports 27017,6379,5432,9000 -j DROP
iptables -I DOCKER-USER 1 -i eth0 -s <IP_AUTORISÉE> -p tcp -m multiport --dports 27017,6379,5432,9000 -j ACCEPT
```

(les règles `iptables` ne survivent pas à un redémarrage sans persistance).

Sur le VPS, ces règles sont réappliquées au démarrage par l'unité systemd `vext-db-firewall.service`
(script `/usr/local/sbin/vext-db-firewall.sh`, IP autorisées dans `/etc/vext-db-allowed-ips`).
Si ton IP change, mets-la à jour dans ce fichier puis `systemctl restart vext-db-firewall` (ou passe par un tunnel SSH).

## Rotation de JWT_SECRET

Changer `JWT_SECRET` (identique pour `vext-backend` et `vext-ws`) déconnecte tous les utilisateurs, qui doivent se
reconnecter. Un secret qui a été commité doit être considéré comme compromis : quiconque le connaît peut fabriquer un
jeton administrateur valide.

## Hébergement des jeux (zips) sur le VPS

Les builds de jeux sont servis par le backend (`/api/games/files/<slug>/<fichier>`), plus par GitHub : ça marche avec un dépôt privé.
Publier une version (même token que les mises à jour) :

```bash
curl -X POST https://hoopslive.ch/vext/api/games/files/<slug> \
  -H "x-update-token: $UPDATE_PUBLISH_TOKEN" \
  -F version=v1.0.0 -F entryPoint=Jeu.exe -F "file=@Jeu.zip"
```

Le manifeste du jeu (`/api/games/<slug>/manifest`) pointe alors vers le VPS ; sans build hébergé, il retombe sur GitHub.
