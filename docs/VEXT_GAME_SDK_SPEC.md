# 🎮 Vext Game SDK & Launcher Contract (Spécification)

Ce document définit le contrat complet entre le **Launcher Vext** (`apps/frontend` + Tauri) et **tout jeu distribué sur Vext** (Unity, Godot, Unreal, Web/JS, etc.), en s'inspirant des standards de **Steamworks**, **Epic Online Services (EOS)**, **Discord Rich Presence** et **itch.io (`butler` / `.itch.toml`)**.

> Guide pratique pour les développeurs (variables reçues, routes autorisées, règles de sécurité, checklist) : [`VEXT_GAME_INTEGRATION.md`](./VEXT_GAME_INTEGRATION.md).

L'objectif est de permettre à un jeu d'avoir une intégration **minimale (Plug & Play)** ou **avancée (Rich Presence, Join/Spectate, Badges, Cloud Saves)** selon ses besoins.

---

## 1. Ce que le Launcher Vext garantit au Jeu

### 🔴 Obligatoire (Socle minimum)
| Élément | Détail technique | État actuel dans Vext |
| :--- | :--- | :--- |
| **Extraction & Dossier de travail** | Décompression dans `<installPath>/VEXT/<slug>/` et lancement avec `current_dir` pointant sur ce dossier. | ✅ Implémenté (`launcher.rs`, `installation.rs`) |
| **Identité & Session Joueur** | Injection au lancement via **arguments CLI** ET **variables d'environnement** :<br>• `--vext-api` / `VEXT_API_URL`<br>• `VEXT_TOKEN` (jeton de jeu : 12 h, limité aux routes de jeu, transmis uniquement par variable d'environnement)<br>• `--vext-user-id` / `VEXT_USER` (JSON)<br>• `--vext-username` | ✅ Implémenté (`launcher.rs`, `GameDetails.vue`, `Library.vue`) |
| **Cycle de vie du processus** | Détection lancement/fermeture (`game:status` → `in-game` avec `gameName`, `game:exited` → `online`). | ✅ Implémenté (`launcher.rs`, `App.vue`) |
| **Mises à jour & Intégrité** | Endpoint `/api/games/<slug>/manifest` + téléchargement `/api/games/files/<slug>/<fichier>`. | ✅ Implémenté (`game-files.routes.ts`) |

### 🟡 Optionnel (Selon les capacités du Launcher)
| Élément | Détail technique (inspiré Steam / Discord / itch) | État actuel dans Vext |
| :--- | :--- | :--- |
| **Paramètres de Lobby / Join / Spectate** | Passer `--vext-lobby <id>`, `--vext-join-secret <secret>`, `--vext-spectate-secret <secret>` quand le joueur lance le jeu via *Rejoindre* ou *Regarder* sur un ami. | 🟡 Partiel (CLI prêt côté jeu, passage depuis `joinLobby`/`watchLobby` à brancher) |
| **Protocole Deep-Link (`vext://`)** | URI `vext://launch/<slug>?lobby=<id>` pour ouvrir/rejoindre un jeu depuis le navigateur, Discord ou une invitation. | ⬜ À faire |
| **IPC Local temps réel (`127.0.0.1:<port>` ou Pipe)** | Mini-serveur local côté Tauri (comme Discord IPC) permettant au jeu de pousser sa **Rich Presence** en direct sans re-authentification HTTP. | ⬜ À faire |
| **Langue & Préférences (`--vext-lang`)** | Transmission de la locale utilisateur (`fr`, `en`, etc.) au démarrage du jeu. | ⬜ À faire |
| **Overlay & Invitations in-game** | Raccourci overlay ou pont WebSocket pour recevoir/accepter une invitation d'ami sans quitter le jeu. | ⬜ À faire |

---

## 2. Ce que le Jeu doit / peut fournir au Launcher

### 🔴 Obligatoire (Pour tout jeu Vext)
| Élément | Détail technique | État actuel (`Breachline`) |
| :--- | :--- | :--- |
| **Manifeste `manifest.json`** | Fichier à la racine du `.zip` contenant au minimum :<br>`id` (slug), `name` (nom affiché dans *"En jeu - <name>"*), `version`, `entryPoint` (ex: `Breachline.exe`). | ✅ Prêt (`Builds/Windows/manifest.json`) |
| **Tolérance hors-ligne / hors-launcher** | Si `VEXT_TOKEN` est absent, le jeu ne doit **pas** crasher : il bascule en mode invité ou propose un login Vext in-game. | ✅ Implémenté (`VextBridge.cs`) |
| **Code de sortie propre** | Retourner `0` à la fermeture normale pour que Vext clôture la session de jeu et restaure le statut `online`. | ✅ Natif Unity |

### 🟡 Optionnel — Paliers d'intégration (le jeu donne « plus ou moins » d'infos)

#### Palier 1 : Identité & Social (style Steamworks de base)
* **Lecture du profil** (`GET /api/users/me`) : pseudo, avatar, langue.
* **Liste d'amis & Groupes** (`GET /api/friends/list`, `GET /api/groups/my-groups`) : savoir qui est en ligne/en jeu et afficher ses groupes dans le menu du jeu.
* *État dans `Breachline`* : ✅ Implémenté dans `VextBridge.cs`.

#### Palier 2 : Rich Presence & Join / Spectate (style Discord / Steam Friends)
Le jeu remonte périodiquement (ou à chaque changement d'état) un objet de présence vers Vext :
* `state` : `"Menu"`, `"En lobby"`, `"En match"`
* `details` : `"Mid Plaza • Round 3/5"` (carte, mode, score)
* `partySize` / `partyMax` : `2 / 4` (permet d'afficher *"En jeu - Breachline (2/4)"* et de griser *Rejoindre* si plein)
* `joinSecret` / `spectateSecret` : jeton/IP/lobbyId chiffré ou identifiant de room pour que le clic droit **Rejoindre la partie** ou **Regarder la partie** dans Vext lance directement le jeu sur la bonne session.
* `allowSpectate` : booléen indiquant si le jeu supporte le mode spectateur.
* *État* : Menu clic droit prêt dans `FriendsPopup.vue` ; remontée `details`/`partySize`/`spectateSecret` depuis le jeu à spécifier via IPC/WS.

#### Palier 3 : Stats, Classement & Badges
* **Fin de match** (`POST /api/stats/match`) : `gameKey`, `lobbyId`, `outcome` (`win`/`loss`/`draw` du point de vue du joueur), `teamScore`, `opponentScore`. ✅ Implémenté (backend + `Breachline`). Le temps de jeu reste compté par le launcher.
* **Déblocage de Badges / Succès** (`POST /api/users/me/badges/evaluate`) : déclenchement automatique côté backend après une partie.

#### Palier 4 : Cloud Saves & Économie VTX
* **Cloud Saves** : upload/download d'un JSON/fichier de sauvegarde (ex: réglages, loadouts, progression) lié au compte Vext (à la Steam Cloud).
* **Inventaire / Cosmétiques VTX** : lecture des items possédés (`GET /api/items/my-items`) pour débloquer des skins/armes dans le jeu.

---

## 3. Matrice Récapitulative

| Fonctionnalité | Obligatoire ? | Responsable principal | Impact utilisateur |
| :--- | :---: | :--- | :--- |
| `manifest.json` (`name`, `version`, `entryPoint`) | **Oui** | Jeu | Installation, lancement, affichage *"En jeu - <name>"* |
| `VEXT_TOKEN` / `--vext-username` / `--vext-api` | **Oui** | Launcher | Auto-login sans ressaisir ses identifiants |
| Détection `running` / `exited` | **Oui** | Launcher | Statut *"En jeu"* puis retour *"En ligne"*, temps de jeu |
| Mode invité / login fallback | **Oui** | Jeu | Jouable même lancé directement hors Vext |
| Amis & Groupes in-game | Optionnel | Jeu + API | Inviter/voir ses amis directement depuis le jeu |
| Rich Presence (`details`, `partySize/Max`) | Optionnel | Jeu → Launcher | *"En jeu - Breachline (2/4 • Round 3)"* |
| Join / Spectate (`joinSecret`, `spectateSecret`) | Optionnel | Jeu ↔ Launcher | Clic droit *Rejoindre* / *Regarder* fonctionnel |
| Stats, Badges, Cloud Saves | Optionnel | Jeu → API | Succès, historique et sauvegarde multi-PC |

---

## 4. Prochaines étapes techniques (avant d'implémenter à 100%)
1. **Valider cette spec** (champs du `manifest.json` et format Rich Presence).
2. **Ajouter le serveur IPC local Tauri** (ou relais WebSocket) pour que le jeu puisse envoyer sa Rich Presence (`details`, `partySize`, `joinSecret`, `spectateSecret`) en temps réel au launcher.
3. **Brancher `joinLobby` / `watchLobby`** dans `FriendsPopup.vue` pour lancer le jeu automatiquement avec `--vext-lobby` / `--vext-join-secret` / `--vext-spectate` si le jeu n'est pas encore ouvert.
4. **Ajouter les endpoints Cloud Saves** (`GET/PUT /api/users/me/saves/:slug`) si souhaité pour la persistance multi-PC.
