# Mission : mettre en production le backend et le serveur WebSocket VEXT (notifications push + temps réel)

Tu travailles sur le dépôt `Vext-platform` (monorepo Bun) et sur le VPS qui héberge `https://hoopslive.ch/vext`.
Objectif : déployer la dernière version de `vext-backend` et `vext-ws`, corriger le routage Caddy du WebSocket,
et ajouter la configuration des notifications push. **Ne modifie pas le code applicatif** sauf si une étape échoue
à cause du code ; dans ce cas, arrête-toi et explique le problème avant de corriger.

## Contexte

- Code à déployer : branche `feat/mobile-app` (PR #15), commit `88af828` ou plus récent.
  Elle n'est pas encore fusionnée dans `main` : déploie cette branche, ou fusionne d'abord la PR si on te le confirme.
- Services Docker (voir `docker-compose.yml` et `docs/DEPLOY.md`) :
  - `vext-backend` : API REST, port 3001, servi sous `/vext/api/*`
  - `vext-ws` : WebSocket temps réel, port 3002, doit être servi sous `/vext/ws*` (et `/vext` pour les anciens clients)
  - Reverse proxy partagé : conteneur Caddy `hoopslive-caddy`, Caddyfile dans `/etc/caddy/Caddyfile`
- Secrets : uniquement dans le fichier `.env` à côté du `docker-compose.yml` sur le VPS. **Ne jamais** les commiter,
  les afficher en entier dans tes réponses ou les écrire dans un fichier du dépôt.

## Problème constaté à corriger

Le WebSocket de l'app mobile ne se connecte jamais en production :

```
curl -s --http1.1 -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  "https://hoopslive.ch/vext/ws?token=x"
→ HTTP 404 {"success":false,"code":"ERR_NOT_FOUND","message":"Route not found"}
```

Cette réponse vient de `vext-backend` : Caddy envoie `/vext/ws` au backend au lieu de `vext-ws`.
Résultat : pas de temps réel (messages, présence, demandes d'ami) ; l'app se rabat sur un rechargement toutes les 4 s.

## Ce que contient la nouvelle version (pour comprendre ce que tu déploies)

- Notifications push Expo : jetons stockés sur l'utilisateur (`push_tokens`), routes
  `POST/DELETE /api/users/me/push-token`, envoi depuis le backend (demandes d'ami, nouvelle connexion,
  messages envoyés en HTTP) et depuis `vext-ws` (messages privés et de groupe). Code partagé : `packages/database/src/push.ts`.
- Le backend relaie maintenant des événements temps réel vers `vext-ws` via `POST http://vext-ws:3002/internal/publish`
  (variable `WS_INTERNAL_URL`, déjà dans le compose) : `chat:message-received`, `group:message-received`,
  `friend:request-sent`, `friend:request-accepted-notification`.
- Nouvelle route `POST /api/groups/:groupId/messages` (envoi de message de groupe en HTTP).
- Sécurité : seul le destinataire d'une demande d'ami peut l'accepter.
- Correctif : les réponses d'erreur gardent `requiresVerification` / `email` (redirection vers l'écran du code de vérification).

## Étapes

### 1. État des lieux (lecture seule)
1. Sur le VPS : `docker ps` pour confirmer les noms `vext-backend`, `vext-ws`, `hoopslive-caddy`.
2. Note le commit actuellement déployé et fais une copie de sauvegarde du Caddyfile
   (`cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%F)` dans le conteneur ou sur l'hôte selon le montage).
3. Vérifie que `.env` contient bien `JWT_SECRET` (identique pour les deux services), `MONGODB_URI`, `SMTP_PASS`.
   N'affiche que « présent / absent », jamais les valeurs.

### 2. Configuration des notifications push
1. Dans `docker-compose.yml`, ajoute aux **deux** services `vext-backend` et `vext-ws`, dans `environment` :
   `- EXPO_ACCESS_TOKEN=${EXPO_ACCESS_TOKEN:-}`
   (optionnel mais recommandé : avec l'option « Enhanced push security » activée sur le projet Expo, seul ce jeton
   permet d'envoyer des push). Commite ce changement sur la branche déployée avec un message clair.
2. Si l'utilisateur te fournit un jeton d'accès Expo, ajoute `EXPO_ACCESS_TOKEN=...` dans le `.env` du VPS.
   Sinon laisse vide : les push fonctionnent quand même tant que l'option n'est pas activée.
3. Rien d'autre à configurer côté serveur : les envois passent par `https://exp.host/--/api/v2/push/send`.
   Vérifie seulement que les conteneurs ont un accès HTTPS sortant.

### 3. Déployer le code
1. Récupère la branche (`git fetch && git checkout feat/mobile-app && git pull`) dans le dossier de déploiement.
2. Reconstruis et redémarre uniquement les deux services :
   `docker compose up -d --build vext-backend vext-ws`
3. Vérifie les logs : `docker logs --tail 100 vext-backend` et `docker logs --tail 100 vext-ws`
   (aucune erreur de démarrage ; le backend refuse de démarrer si `JWT_SECRET` fait moins de 32 caractères).
4. `curl -s https://hoopslive.ch/vext/health` doit répondre `{"status":"ok",...}`.

### 4. Corriger le routage Caddy
Dans le bloc `hoopslive.ch` du Caddyfile, le WebSocket doit être routé **avant** la règle générale `/vext/*`.
Bloc de référence (déjà documenté dans `docs/DEPLOY.md`) :

```caddy
# 1. WebSocket /vext/ws* (mobile + desktop récent) — matcher plus spécifique, prioritaire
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

	# ... conserver ici les règles existantes pour /vext/storage* et le front statique /vext
}
```

Adapte-le à la structure existante **sans supprimer** les autres sites ni les règles `/vext/storage*` et du front.
Puis :
```bash
docker exec hoopslive-caddy caddy validate --config /etc/caddy/Caddyfile
docker exec hoopslive-caddy caddy reload --config /etc/caddy/Caddyfile
```
Si la validation échoue, ne recharge pas : corrige ou restaure la sauvegarde.

### 5. Vérifications (toutes obligatoires)
1. WebSocket : la commande ci-dessous doit renvoyer `HTTP/1.1 101 Switching Protocols`
   (avec un JWT valide ; sans jeton valide la connexion s'ouvre puis se ferme, mais le code doit être 101, plus 404) :
   ```bash
   curl -i -N --http1.1 --max-time 5 \
     -H "Connection: Upgrade" -H "Upgrade: websocket" \
     -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Sec-WebSocket-Version: 13" \
     "https://hoopslive.ch/vext/ws?token=<JWT>"
   ```
2. L'ancien chemin `wss://hoopslive.ch/vext?token=<JWT>` doit aussi renvoyer 101 (desktop ancien).
3. Le site web `https://hoopslive.ch/vext` s'affiche toujours, et `https://hoopslive.ch/vext/api/...` répond toujours.
4. Nouvelles routes présentes (doivent renvoyer 401 sans jeton, **pas** 404) :
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://hoopslive.ch/vext/api/users/me/push-token
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://hoopslive.ch/vext/api/groups/x/messages
   ```
5. Relais interne : `docker exec vext-backend wget -qO- --post-data='{}' http://vext-ws:3002/internal/publish`
   (ou `curl` si disponible) doit renvoyer une erreur HTTP (403 secret manquant, ou 400/422 corps invalide),
   **pas** « connection refused » ni un délai dépassé : cela prouve que le backend joint `vext-ws`.
6. Logs après quelques minutes : aucune erreur `[VEXT Push]` ou `[wsRelay]` répétée.

### 6. E-mails de vérification (à signaler, ne pas modifier sans accord)
Les codes de vérification partent via SMTP Infomaniak (`noreply@hoopslive.ch`) mais arrivent en spam.
Le DNS de `hoopslive.ch` a un SPF correct et `DMARC p=quarantine`, mais aucune signature DKIM n'a été trouvée sur
les sélecteurs courants. Indique à l'utilisateur s'il faut activer DKIM dans le Manager Infomaniak (section e-mail du
domaine) et publier l'enregistrement DNS fourni. Ne change pas le DNS toi-même sans confirmation.

## Règles
- Ne touche qu'à `vext-backend`, `vext-ws`, au Caddyfile (bloc `hoopslive.ch`) et au `.env` du projet VEXT.
- Ne redémarre ni ne modifie les bases de données, ni les autres sites servis par Caddy.
- Pas de `docker compose down` global, pas de suppression de volumes.
- En cas d'échec à une étape, restaure l'état précédent (ancien commit / Caddyfile sauvegardé) et explique.

## Compte rendu attendu
À la fin, donne :
1. Le commit déployé et la liste des fichiers modifiés (compose, Caddyfile — sans secrets).
2. Le résultat brut (code HTTP) de chaque vérification de l'étape 5.
3. Ce qui reste à faire par l'utilisateur (jeton Expo, DKIM, fusion de la PR #15).
