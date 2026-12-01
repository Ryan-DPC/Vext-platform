<template>
  <div class="legal-page">
    <div class="legal-card">
      <button type="button" class="back-btn" @click="$router.back()">
        <i class="fas fa-arrow-left"></i> Retour
      </button>

      <h1>Politique de Confidentialité</h1>
      <p class="updated">Dernière mise à jour : 1er décembre 2026</p>

      <section>
        <h2>1. Données collectées</h2>
        <p>
          Lors de votre utilisation de VEXT, nous collectons uniquement les données nécessaires au fonctionnement du
          service : nom d'utilisateur, tag, adresse e-mail, mot de passe chiffré (bcrypt), liste d'amis, messages de
          chat et métadonnées de bibliothèque de jeux.
        </p>
      </section>

      <section>
        <h2>2. Finalités du traitement</h2>
        <p>
          Ces données servent à authentifier votre compte, envoyer les codes de vérification par e-mail, synchroniser
          votre bibliothèque et permettre les fonctionnalités sociales (amis, groupes, statut en jeu).
        </p>
      </section>

      <section>
        <h2>3. Stockage et sécurité</h2>
        <p>
          Les données sont hébergées sur nos serveurs sécurisés (HTTPS/TLS). Les mots de passe ne sont jamais stockés
          en clair. Les échanges avec l'API sont protégés par jetons JWT.
        </p>
      </section>

      <section>
        <h2>4. Services tiers</h2>
        <p>
          Lorsque vous utilisez l'intégration Steam ou Epic Games, VEXT lit localement les manifestes installés sur
          votre machine et interroge les métadonnées publiques du catalogue. Aucun mot de passe Steam ou Epic n'est
          collecté ni stocké par VEXT.
        </p>
      </section>

      <section>
        <h2>5. Conservation et vos droits</h2>
        <p>
          Vos données sont conservées tant que votre compte est actif. Conformément au RGPD et à la LPD suisse, vous
          pouvez demander l'accès, la rectification ou la suppression de vos données personnelles à tout moment.
        </p>
      </section>

      <section>
        <h2>6. Contact</h2>
        <p>
          Pour exercer vos droits : <a href="mailto:support@hoopslive.ch">support@hoopslive.ch</a>.
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.legal-page {
  min-height: 100vh;
  padding: 40px 20px;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  color: #e2e8f0;
}

.legal-card {
  width: min(820px, 100%);
  background: rgba(20, 14, 30, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 16px;
  padding: 32px;
  backdrop-filter: blur(12px);
}

.back-btn {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #fff;
  padding: 7px 14px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
  margin-bottom: 20px;
}

h1 {
  margin: 0 0 6px;
  font-size: 1.8rem;
  color: #fff;
}

.updated {
  color: #94a3b8;
  font-size: 0.85rem;
  margin-bottom: 24px;
}

section {
  margin-bottom: 20px;
}

h2 {
  font-size: 1.1rem;
  color: #ff7eb3;
  margin-bottom: 6px;
}

p {
  line-height: 1.6;
  color: #cbd5e1;
  margin: 0;
}

a {
  color: #ff7eb3;
}
</style>
