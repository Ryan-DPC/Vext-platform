# VEXT Mobile

Compagnon mobile officiel de la plateforme **VEXT** (Expo / React Native + TypeScript).

## Fonctionnalités

- **Authentification VEXT** : Connexion, création de compte avec tag (`Pseudo#1234`) et vérification e-mail à 6 chiffres.
- **Connexion rapide par QR Code** : Scannez le QR code affiché sur le launcher PC pour autoriser ou refuser la connexion avec aperçu de l'appareil.
- **Code rapide à 6 chiffres (`3 - 3`) bidirectionnel** :
  - **Mobile → PC** : Générez un code temporaire `XXX - XXX` (valide 90 s, usage unique) façon Steam Guard à saisir sur le PC.
  - **PC → Mobile** : Saisissez le code `XXX - XXX` affiché sous le QR du launcher PC si vous ne pouvez pas utiliser la caméra.
- **Social Hub temps réel** : Liste d'amis avec présence en jeu, demandes d'amis, ajout d'amis par recherche, groupes et chat direct/groupe via WebSocket.
- **Profil & Paramètres** : Consultation du profil (ELO, niveau, portefeuille) et configuration dynamique de l'URL du serveur API.

## Démarrage rapide (Expo Go)

Depuis la racine du monorepo :

```bash
bun install
cd apps/mobile
bun run start
```

Scannez le QR code affiché dans le terminal avec **Expo Go** (iOS / Android).

### Tester avec un backend local

Par défaut, l'app pointe vers `https://hoopslive.ch/vext`.
Pour tester avec votre backend local sur votre réseau Wi-Fi :
1. Définissez `EXPO_PUBLIC_API_URL=http://<IP-LOCALE>:3000` avant de lancer Expo, **ou**
2. Modifiez directement l'URL du serveur depuis l'écran de connexion (« Configurer le serveur ») ou dans **Profil → Serveur API**.

## Vérifications & Tests

```bash
bun x tsc --noEmit
bun test
```
