# 📋 Vext Project Kanban

Ce document centralise les tâches, bugs et améliorations pour le projet **Vext**.

## 📌 Légende
- 🔴 **Critique** : Bloquant ou essentiel pour la MVP / Sécurité.
- 🟡 **Important** : À faire rapidement.
- 🟢 **Faible** : Amélioration "Nice to have".
- 🚀 **Feature** : Nouvelle fonctionnalité.
- 🐛 **Bug / Sécurité** : Correction de problème ou durcissement.
- ⚡ **Perf** : Optimisation.

---

## 📝 To Do (À Faire)

### 🚀 Features (Fonctionnalités)

| Priorité | Titre | Description Technique | Fichiers Affectés |
| :---: | --- | --- | --- |
| 🟢 | **Mode Clair / Sombre** | Déjà implémenté dans `themeStore.ts` (`darkMode` + `localStorage`). Reste à finaliser les thèmes visuels personnalisés si souhaité. | `apps/frontend/src/stores/themeStore.ts` |

### 🐛 Bugs, Sécurité & Maintenance

| Priorité | Titre | Description Technique | Fichiers Affectés |
| :---: | --- | --- | --- |
| 🔴 | **Rotation des Secrets Externes** | `.env.example` a été nettoyé ; effectuer la rotation des anciens identifiants exposés dans l'historique Git (Cloudinary, Mongo, Redis, Postgres, JWT). | `.env.example` |

### ⚡ Performance & DevOps

| Priorité | Titre | Description Technique | Fichiers Affectés |
| :---: | --- | --- | --- |
| 🟢 | **Lazy Loading Composants Lourds** | Utiliser `defineAsyncComponent` sur les composants lourds internes aux vues (les routes sont déjà lazy-loadées dans `router/index.ts`). | `apps/frontend/src/views/*` |
| 🟢 | **Tests dans Build Tauri** | Optionnel : conditionner `build.yml` à la réussite de `ci.yml` ou exécuter `bun test` avant `tauri build`. | `.github/workflows/build.yml` |

---

## 🏗️ In Progress (En Cours)

| Type | Titre | Description | Assigné à |
| :---: | --- | --- | --- |
| 🚀 | **Prototype Nexus Wars** | ❌ Annulé (Bloqué par permissions Antivirus). | **@Antigravity** |
| ⚡ | **Refonte Architecture Socket** | Serveur WebSocket migré vers Elysia (`apps/server`, port 3002). Support natif Bun actif. | **@Antigravity** |
| 📝 | **Documentation Community** | Guides de contribution, déploiement VPS et Kanban maintenus à jour. | **@Antigravity** |

---

## ✅ Done (Terminé)

- [x] **Système de Badges** : Modèles `BadgeModel` / `UserBadgeModel` dans `packages/database/src/models/Badge.ts`, service d'évaluation automatique `BadgesService` (`apps/backend/src/features/users/badges.service.ts`) et endpoints `/api/users/me/badges`, `/api/users/me/badges/evaluate` et `/api/users/:userId/badges`.

- [x] **Recherche Avancée Marketplace** : Indexation `genre`/`price` dans `packages/database/src/models/Game.ts`, filtrage/tri (`q`, `genre`, `minPrice`, `maxPrice`, `minRating`, `sort`) dans `games.service.ts` / `games.routes.ts` et filtres recherche/prix dans `Store.vue`.

- [x] **Cache Redis (Invalidation Items)** : Invalidation de `items:all:*` activée lors de l'achat et de l'archivage d'un item (`apps/backend/src/features/items/items.service.ts`).

- [x] **Validation des Inputs (routes secondaires & WebSocket)** : Schémas `t.Object` sur `chat`, `lobby`, `game-categories`, `game-ownership` et `stick-arena` (`apps/backend/src/utils/validation.ts`), et validation TypeBox des événements WS chat, lobby et stick-arena (`apps/server/src/utils/wsValidation.ts`).

- [x] **Validation des Inputs (toutes les routes)** : corps, paramètres d'URL et de recherche typés et bornés sur l'ensemble de l'API. `apps/backend/src/features/route-schemas.test.ts` échoue si une nouvelle route oublie son schéma, et vérifie que les requêtes des apps déjà installées restent acceptées.

- [x] **Validation & Durcissement API** : Swagger restreint hors production (`apps/backend/src/index.ts`) et schémas `t.Object` ajoutés sur `items`, `friends`, `groups` et `library`.

- [x] **CORS & Rate-Limiting WebSocket** : Origines CORS de `apps/server/src/index.ts` alignées sur `apps/backend` (`tauri://localhost`, `CORS_ORIGINS`) et rate-limiter ajouté sur `apps/server/src/socket.handlers.ts`.
- [x] **Notifications Push Desktop** : Service `OneSignalService` (`apps/frontend/src/services/OneSignal.ts`) et plugin Tauri `tauri-plugin-notification` intégrés pour les messages, demandes d'amis et invitations lobby en arrière-plan.
- [x] **Standardisation des Erreurs** : Middleware global `.onError()` / `.onAfterHandle()` (`apps/backend/src/utils/error.ts` & `apps/backend/src/index.ts`) garantissant le format `{ success: false, code: 'ERR_TYPE', message: '...' }`.
- [x] **Activer Version Checker** : `VersionCheckerJob` activé et planifié toutes les 3h dans `apps/server/src/index.ts`.
- [x] **Cache Redis (Invalidation Jeux)** : Invalidation de `games:all` et `game:details:*` implémentée dans `apps/backend/src/features/games/games.service.ts`.
- [x] **Lazy Loading Routes Frontend** : Toutes les vues sont chargées dynamiquement via `() => import(...)` dans `apps/frontend/src/router/index.ts`.
- [x] **CI/CD Tests** : Workflow `.github/workflows/ci.yml` exécutant `bun test`, `bun build`, `vue-tsc` et `vitest run` sur `main`.
- [x] **Hébergement Jeux & Auto-Updater VPS** : Endpoints `/api/games/files/*` et `/api/updates/*` documentés dans `docs/DEPLOY.md` et connectés à `release.yml`.
- [x] **Chat Global Handler** : Implémentation du broadcast `chat:broadcast` (`apps/server/src/handlers/chat.ts`).
- [x] **Setup Monorepo Bun** : Structure du projet migrée vers Bun workspaces.
- [x] **Backend Authentication** : JWT Auth implémenté sur Elysia avec `auth.routes.ts`.
- [x] **Structure Base de Données** : Package `@vext/database` partagé créé.
- [x] **Documentation & Outils** : README, CONTRIBUTING, Templates Issues, et CI/CD (GitHub Actions).
