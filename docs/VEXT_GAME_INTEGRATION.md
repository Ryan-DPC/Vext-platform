# Intégrer un jeu à Vext — guide développeur

Guide pratique pour brancher un jeu (Unity, Godot, Unreal, natif) sur Vext. La spécification d'ensemble reste [`VEXT_GAME_SDK_SPEC.md`](./VEXT_GAME_SDK_SPEC.md) ; l'implémentation de référence est `games/breachline-overclock/Assets/Scripts/Vext/VextBridge.cs`.

## 1. Ce que Vext donne au jeu au lancement

Le launcher (`apps/frontend/src-tauri/src/launcher.rs`) lance l'exécutable `entryPoint` du `manifest.json`, avec comme dossier de travail le dossier d'installation du jeu.

| Donnée | Argument CLI | Variable d'environnement | Remarques |
| :--- | :--- | :--- | :--- |
| URL de l'API | `--vext-api <url>` | `VEXT_API_URL` | Ex. `https://hoopslive.ch/vext`. |
| Jeton de jeu | — | `VEXT_TOKEN` | **Jamais en argument** (visible par tous les processus). JWT `typ: game`, valable 12 h. |
| Profil joueur | `--vext-user-id`, `--vext-username` | `VEXT_USER` (JSON : `id`, `username`, `elo`, `tokens`…) | |
| Lobby rejoint | `--vext-lobby <id>` | `VEXT_LOBBY_ID` | Présent seulement via *Rejoindre*. |
| Mode spectateur | `--vext-spectate` | — | Présent seulement via *Regarder*. |
| Dossier de données | `--vext-data-dir <chemin>` | `VEXT_DATA_DIR` | Sauvegardes et réglages : écrire ici, pas dans le dossier d'installation. |
| Port Rich Presence | `--vext-ipc-port <port>` | `VEXT_IPC_PORT` | Socket TCP sur `127.0.0.1`. |

Le launcher suit aussi le processus : statut « En jeu – `name` » au lancement, retour « En ligne » et fin du temps de jeu à la fermeture. Le temps de jeu est compté par Vext : le jeu n'a rien à envoyer pour ça.

## 2. Ce que le jeu doit faire (obligatoire)

1. **Livrer un `manifest.json`** à la racine du `.zip` :
   ```json
   { "id": "mon-jeu", "name": "Mon Jeu", "version": "1.0.0", "entryPoint": "MonJeu.exe" }
   ```
2. **Lire le jeton dans `VEXT_TOKEN`** et l'envoyer en `Authorization: Bearer <jeton>` sur chaque appel API.
3. **Démarrer sans Vext** : si `VEXT_TOKEN` est absent, mode invité (ou login in-game), jamais de crash.
4. **Quitter avec le code 0** en fermeture normale.

## 3. Règles de sécurité à respecter

- **N'accepter l'URL d'API qu'en HTTPS** (HTTP seulement sur `localhost`/`127.0.0.1` pour le dev). Sinon, un raccourci modifié avec `--vext-api http://…` enverrait le jeton à un tiers. Voir `VextBridge.SanitizeApiUrl`.
- **Ne jamais écrire le jeton** dans un log, un fichier, une capture ou un rapport de crash.
- **Ne jamais le passer à un sous-processus** (bots, serveur dédié local, outils) : `VextBridge` l'efface pour les instances `--vext-bot`.
- **Échapper toutes les chaînes JSON** construites à la main (pseudo, lobby, détails de présence) : guillemets, `\`, et caractères de contrôle. Voir `VextBridge.JsonEscape`. Mieux : un sérialiseur JSON.
- **Le jeton de jeu est limité** : il ne marche que sur les routes listées ci-dessous. Portefeuille, compte, achats et admin renvoient 401, même si le jeton est volé.
- **Les résultats envoyés par le jeu sont déclaratifs** : Vext les stocke pour l'historique, jamais pour des gains VTX ou un classement.

## 4. Routes accessibles avec le jeton de jeu

Source de vérité : `GAME_TOKEN_ROUTES` dans `apps/backend/src/utils/auth.ts`.

| Méthode | Route | Usage |
| :--- | :--- | :--- |
| `GET` | `/api/users/me` | Profil (pseudo, avatar, elo). |
| `GET` | `/api/friends/list` | Amis et leur statut. |
| `GET` | `/api/groups/my-groups` | Groupes du joueur. |
| `POST` | `/api/stats/match` | Résultat d'un match (voir §5). |
| `POST` | `/api/stats/session/start`, `/end` | Sessions explicites (le launcher s'en charge déjà). |
| `GET` | `/api/stats/:gameId` | Stats du joueur pour un jeu. |
| `*` | `/api/lobby/...` | Lobbies. |
| `POST` | `/api/presence` | Présence. |
| `GET` | `/api/games/...` | Catalogue, manifestes, fichiers. |

## 5. Optionnel : remonter un résultat de match

```http
POST /api/stats/match
Authorization: Bearer <VEXT_TOKEN>
Content-Type: application/json

{ "gameKey": "mon-jeu", "lobbyId": "ABC123", "outcome": "win", "teamScore": 3, "opponentScore": 1 }
```

- `gameKey` : slug du jeu (`[a-z0-9-]`, 64 car. max).
- `outcome` : `win`, `loss` ou `draw`, **du point de vue du joueur du jeton**. Chaque client envoie son propre résultat.
- `teamScore`, `opponentScore` : entiers de 0 à 1000.
- `lobbyId` (optionnel, 128 car. max) : un second envoi pour le même lobby est ignoré (`duplicate: true`), donc le jeu peut réessayer sans risque.
- Limite : 60 résultats par joueur et par heure (au-delà, 429).

## 6. Optionnel : Rich Presence

Ouvrir une connexion TCP sur `127.0.0.1:<VEXT_IPC_PORT>` et envoyer **une ligne JSON par mise à jour** :

```json
{"state":"En match","details":"Maison • Manche 3/5","lobbyId":"ABC123","partySize":2,"partyMax":4}
```

Le launcher ajoute `gameName` et l'affiche dans la liste d'amis. Si le port est absent, ne rien envoyer.

## 7. Publier une version

```bash
curl -X POST https://hoopslive.ch/vext/api/games/files/<slug> \
  -H "x-update-token: $UPDATE_PUBLISH_TOKEN" \
  -F version=v1.0.0 -F entryPoint=MonJeu.exe -F "file=@MonJeu.zip"
```

`UPDATE_PUBLISH_TOKEN` est un secret d'équipe : jamais dans le dépôt ni dans le build du jeu.

## 8. Tester l'intégration en local

1. Backend local : `cd apps/backend && bun run dev`.
2. Lancer le jeu à la main avec les variables du launcher :
   ```powershell
   $env:VEXT_API_URL = "http://127.0.0.1:3000"
   $env:VEXT_TOKEN = "<jeton de jeu obtenu via POST /api/auth/game-token>"
   .\MonJeu.exe --vext-username Testeur
   ```
3. Vérifier : profil chargé, amis visibles, et sans `VEXT_TOKEN` le jeu démarre en invité.

## Checklist avant publication

- [ ] `manifest.json` présent avec `id`, `name`, `version`, `entryPoint`.
- [ ] Le jeu démarre sans `VEXT_TOKEN`.
- [ ] Jeton lu uniquement depuis l'environnement, jamais loggé ni transmis à un sous-processus.
- [ ] URL d'API refusée si non HTTPS (hors loopback).
- [ ] JSON échappé ou sérialisé proprement.
- [ ] Sauvegardes dans `VEXT_DATA_DIR`.
- [ ] Code de sortie 0.
