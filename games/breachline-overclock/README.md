# Breachline: Overclock (Unity 2D)

Shooter tactique **2v2 en vue du dessus** combinant **cônes de vision 2D** et **draft de cartes Overclock** entre les manches (BO5), conçu pour s'intégrer à la plateforme **Vext**.

## Architecture du Projet

* `Packages/manifest.json` : Unity **6000.0** URP 2D + `com.unity.netcode.gameobjects` (`2.1.1`) + `com.unity.inputsystem` + `com.unity.test-framework`.
* `Assets/Scripts/Cards/OverclockCard.cs` : Catalogue des 8 cartes Overclock (`ricochet_rounds`, `hollow_point`, `thermal_optics`, `adrenaline_rush`, `kevlar_plating`, `rapid_receiver`, `blink_dash`, `glass_cannon`) et cumul des `PlayerModifiers`.
* `Assets/Scripts/Vision/FieldOfView2D.cs` : Cône de vision 2D temps réel bloqué par les murs (`Physics2D.Raycast` + `Mesh`).
* `Assets/Scripts/Player/NetworkPlayerController2D.cs` : Déplacement ZQSD, visée souris, dash et PV synchronisés par le serveur.
* `Assets/Scripts/Combat/NetworkWeapon2D.cs` & `NetworkProjectile2D.cs` : Tir autoritaire serveur + ricochets sur les murs.
* `Assets/Scripts/Game/MatchManager2v2.cs` : Boucle de manches 2v2 BO5, assignation d'équipes et phase de draft Overclock pour l'équipe perdante.
* `Assets/Scripts/Vext/VextBridge.cs` : Lecture des arguments `--vext-api`, `--vext-lobby` et de la variable d'environnement `VEXT_TOKEN` (jeton de jeu) passés par le launcher Vext.
* `Assets/Tests/EditMode/OverclockCardTests.cs`, `VextBridgeSecurityTests.cs` : Tests unitaires EditMode NUnit.

Intégration Vext (variables reçues, routes autorisées, sécurité) : voir [`docs/VEXT_GAME_INTEGRATION.md`](../../docs/VEXT_GAME_INTEGRATION.md).

## Ouvrir & Builder dans Unity

1. Ouvrir **Unity Hub** → *Add* → sélectionner `games/breachline-overclock`.
2. Installer/ouvrir avec Unity **6000.0.23f1** (ou Unity 6 LTS).
3. Créer les 2 prefabs réseau et la scène Arena :
   * **Player Prefab** : `NetworkObject` + `NetworkTransform` + `Rigidbody2D` + `CircleCollider2D` + `NetworkPlayerController2D` + `NetworkWeapon2D` + enfant `FieldOfView2D`.
   * **Projectile Prefab** : `NetworkObject` + `Rigidbody2D` + `CircleCollider2D` + `NetworkProjectile2D`.
   * **Scene Arena** : `NetworkManager` (UnityTransport + Player/Projectile prefabs enregistrés), `MatchManager2v2`, murs sur le layer `Obstacle`.
4. Lancer les tests unitaires : *Window → General → Test Runner → EditMode → Run All*.
5. Builder pour Windows (`Breachline.exe`), compresser en `Breachline.zip` et publier sur Vext :
   ```bash
   curl -X POST https://hoopslive.ch/vext/api/games/files/breachline-overclock \
     -H "x-update-token: $UPDATE_PUBLISH_TOKEN" \
     -F version=v0.1.0 -F entryPoint=Breachline.exe -F "file=@Breachline.zip"
   ```

## Serveur dédié (sans joueur local)

Module Unity requis : *Linux Dedicated Server Build Support*. Build (sortie dans `Builds/LinuxServer`) :

```bash
Unity -batchmode -quit -projectPath . -executeMethod Breachline.EditorTools.BreachlineBuild.BuildLinuxServer
```

Lancement (`--server` est implicite dans le build serveur) :

```bash
BREACHLINE_SERVER_KEY=… ./Breachline.x86_64 --server --port 7777 --format 5 --public-address 203.0.113.7:7777 -batchmode -nographics -logFile -
```

| Option | Rôle | Défaut |
|---|---|---|
| `--port` | Port UDP, de 1024 à 65535 | 7777 |
| `--format` | Joueurs par équipe (3, 4 ou 5) ; les connexions au-delà sont refusées | 5 |
| `--empty-minutes` | Arrêt après ce nombre de minutes sans joueur | 5 |
| `--public-address` | `ip:port` que les joueurs rejoignent : le serveur s'annonce à Vext sous cette adresse, et un ticket émis pour une autre est refusé | pas d'annonce, aucun contrôle |
| `--allow-guests` | Accepte les joueurs sans compte Vext (tests locaux) | désactivé |

Un processus gère une seule partie à la fois. Les joueurs attendent dans une salle d'attente : la partie démarre quand
le format est complet, ou quand tous les présents (2 au minimum) sont prêts. Après le score final, tout le monde y
revient pour une revanche. Côté joueur, l'adresse accepte `ip:port`, et un code de salon utilise le port renvoyé par
l'API.

Départs et retours pendant une partie :

- Un joueur qui revient retrouve son équipe et son argent. S'il est parti en plein combat, il perd son équipement, comme
  à une élimination.
- Qui arrive pendant la phase d'achat joue la manche ; plus tard, il la regarde et entre à la suivante.
- Après un plantage, il peut revenir aussitôt : la nouvelle connexion remplace l'ancienne.
- Une équipe restée vide 60 secondes perd par abandon. Si tout le monde part, l'équipe partie la première perd, sauf si
  les deux sont parties à moins de 5 secondes d'intervalle : le match n'a alors pas de résultat.

### Bouton « Jouer en ligne »

Toutes les 5 secondes, le serveur s'annonce à l'API avec sa clé (`POST /api/games/breachline/servers`) ; sans nouvelle de
lui pendant 15 secondes, il sort de la liste. Le bouton lit cette liste (`GET /api/games/breachline/servers`), prend le
premier serveur de la même version, demande un ticket et s'y connecte : le joueur ne saisit aucune adresse. Si le serveur est
complet, en redémarrage ou injoignable, le menu l'indique et réessaie seul pendant 10 minutes. La saisie d'une
adresse `ip:port` reste possible dans « Salon privé / adresse IP ».

### Contrôle des déplacements

Chaque joueur calcule sa position et le serveur la vérifie (`MovementGuard`, `WallCheck`) : vitesse de course avec 3 % de
marge, nombre de dashs limité à celui de la manche, aucun mur traversé. Une position impossible est annulée, et un jeu qui
ignore 5 corrections de suite est déconnecté. À la fin de chaque match, le journal du serveur indique combien de joueurs
ont été replacés et à quel point les joueurs s'approchent de la limite.

Les petites accélérations répétées sont aussi repérées : le serveur mesure la vitesse des courses toutes les 0,6 s et
compare la médiane des 9 dernières mesures de la manche à la vitesse normale. Au-delà de 15 % de trop, le joueur est replacé là où il
était environ 1,2 s plus tôt. Des allers-retours de moins de 1,2 s échappent à cette mesure.

### Vérification des comptes Vext

Le joueur connecté à Vext demande un ticket à usage unique, valable 60 secondes (`POST /api/games/breachline/join-ticket`),
et le présente au serveur de jeu. Le serveur l'échange contre l'identité du compte
(`POST /api/games/breachline/join-ticket/redeem`) avec sa clé `BREACHLINE_SERVER_KEY` : il ne voit jamais le jeton du
joueur. Le nom affiché est celui du compte, et un compte n'a qu'une connexion : la plus récente remplace l'autre.

`BREACHLINE_SERVER_KEY` (32 caractères au minimum, par exemple `openssl rand -hex 32`) doit être identique sur le backend
et sur le serveur de jeu, et passe uniquement par l'environnement : jamais en argument, ni dans le dépôt ou le build.
Le serveur appelle l'API en HTTPS : l'image du conteneur doit contenir les certificats racine (`ca-certificates`).

### Résultats des matchs

Sur un serveur dédié, c'est le serveur qui envoie le score final et la liste des joueurs vérifiés
(`POST /api/games/breachline/match-results`, avec la même clé) ; les jeux des joueurs n'envoient plus rien. Un joueur qui
quitte avant la fin reçoit le résultat de son équipe ; celui qui n'a joué aucune manche n'en a pas. En cas de panne, le
serveur réessaie jusqu'à 4 fois sans créer de doublon. Sur une partie hébergée par un joueur, chaque jeu envoie encore son propre résultat, sans la marque `verified`.
