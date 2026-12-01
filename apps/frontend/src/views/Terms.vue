<template>
  <div class="legal-page">
    <div class="legal-card">
      <button type="button" class="back-btn" @click="$router.back()">
        <i class="fas fa-arrow-left"></i> Retour
      </button>

      <h1>Conditions Générales d'Utilisation (CGU)</h1>
      <p class="updated">Dernière mise à jour : 1er décembre 2026</p>

      <section>
        <h2>1. Objet</h2>
        <p>
          Les présentes Conditions Générales d'Utilisation régissent l'accès et l'utilisation de la plateforme
          <strong>VEXT</strong> (application desktop et services web associés). En créant un compte ou en utilisant
          VEXT, vous acceptez sans réserve les présentes conditions.
        </p>
      </section>

      <section>
        <h2>2. Compte utilisateur</h2>
        <p>
          L'inscription nécessite une adresse e-mail valide vérifiée par code de confirmation. Vous êtes responsable de
          la confidentialité de vos identifiants et de toute activité effectuée depuis votre compte. Tout compte
          compromis ou utilisé de manière abusive peut être suspendu.
        </p>
      </section>

      <section>
        <h2>3. Jeux, licences et plateformes tierces</h2>
        <p>
          VEXT permet de gérer et lancer vos jeux VEXT ainsi que vos bibliothèques tierces compatibles (Steam, Epic
          Games). Les achats et lancements effectués via des plateformes tierces restent soumis aux conditions
          d'utilisation respectives de ces éditeurs.
        </p>
      </section>

      <section>
        <h2>4. Comportement et contenu</h2>
        <p>
          Il est interdit d'utiliser VEXT pour diffuser des contenus illicites, harceler d'autres utilisateurs, tenter
          de contourner les mesures de sécurité ou perturber le bon fonctionnement des serveurs.
        </p>
      </section>

      <section>
        <h2>5. Propriété intellectuelle</h2>
        <p>
          La marque VEXT, son interface, son code source et ses éléments graphiques sont protégés. Les marques et
          visuels des jeux tiers appartiennent à leurs éditeurs respectifs.
        </p>
      </section>

      <section>
        <h2>6. Disponibilité et responsabilité</h2>
        <p>
          VEXT est fourni en l'état. Nous nous efforçons d'assurer une disponibilité maximale du service, sans pouvoir
          garantir l'absence totale d'interruption lors des opérations de maintenance ou de mise à jour.
        </p>
      </section>

      <section>
        <h2>7. Contact</h2>
        <p>
          Pour toute question relative aux présentes CGU : <a href="mailto:support@hoopslive.ch">support@hoopslive.ch</a>.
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
