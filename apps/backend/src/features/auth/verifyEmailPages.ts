// Small standalone pages for the e-mail confirmation link (opened in any browser).

function escapeHtml(value: string): string {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function layout(title: string, body: string): string {
    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex">
  <title>${escapeHtml(title)} · VEXT</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0c0812; color: #fff; padding: 24px; box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    .card { max-width: 420px; width: 100%; background: #140d1f; border: 1px solid rgba(255,117,143,0.25);
      border-radius: 18px; padding: 36px 28px; text-align: center; }
    .logo { display: inline-block; font-size: 22px; font-weight: 800; letter-spacing: 5px; color: #ff758f;
      padding: 6px 16px; border-radius: 12px; background: rgba(255,117,143,0.1);
      border: 1px solid rgba(255,117,143,0.3); margin-bottom: 22px; }
    h1 { font-size: 21px; margin: 0 0 10px; }
    p { color: #b3a9c4; font-size: 15px; line-height: 1.55; margin: 0 0 8px; }
    button { margin-top: 18px; background: #ff758f; color: #0c0812; font-weight: 800; font-size: 16px;
      border: 0; border-radius: 12px; padding: 14px 28px; cursor: pointer; width: 100%; }
    .icon { font-size: 42px; margin-bottom: 8px; }
  </style>
</head>
<body><main class="card"><div class="logo">VEXT</div>${body}</main></body>
</html>`;
}

export function renderVerifyConfirmPage(token: string): string {
    return layout(
        'Confirmer mon adresse',
        `<h1>Confirmer votre adresse e-mail</h1>
<p>Appuyez sur le bouton pour activer votre compte VEXT.</p>
<form method="post" action="">
  <input type="hidden" name="token" value="${escapeHtml(token)}">
  <button type="submit">Confirmer mon adresse</button>
</form>`
    );
}

export type VerifyPageResult = 'verified' | 'invalid' | 'expired' | 'rate-limited';

export function renderVerifyResultPage(result: VerifyPageResult, username?: string): string {
    switch (result) {
        case 'verified':
            return layout(
                'Adresse confirmée',
                `<div class="icon">✅</div>
<h1>Adresse confirmée</h1>
<p>${username ? `Bienvenue <strong>${escapeHtml(username)}</strong> ! ` : ''}Votre compte VEXT est actif.</p>
<p>Retournez sur l'appareil où vous vous êtes inscrit : il se connecte tout seul. Vous pouvez fermer cette page.</p>`
            );
        case 'expired':
            return layout(
                'Lien expiré',
                `<div class="icon">⏱️</div>
<h1>Ce lien a expiré</h1>
<p>Reconnectez-vous dans VEXT avec votre mot de passe : un nouveau lien vous sera envoyé.</p>`
            );
        case 'rate-limited':
            return layout(
                'Trop de tentatives',
                `<h1>Trop de tentatives</h1>
<p>Patientez quelques minutes, puis rouvrez le lien depuis l'e-mail.</p>`
            );
        default:
            return layout(
                'Lien invalide',
                `<div class="icon">⚠️</div>
<h1>Lien invalide</h1>
<p>Ce lien n'est pas valide ou a été remplacé. Ouvrez le lien du dernier e-mail reçu, ou reconnectez-vous pour en recevoir un nouveau.</p>`
            );
    }
}
