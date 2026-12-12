import type { NotificationInput } from '@vext/database';

function formatAmount(amount: unknown, currency: unknown): string {
    const value = Number(amount);
    const code = typeof currency === 'string' && currency ? currency.toUpperCase() : 'CHF';
    return Number.isFinite(value) ? `${value.toFixed(2)} ${code}` : code;
}

/**
 * Maps a `wallet:updated` payload to the persistent notification shown in the bell,
 * or null for events that only refresh the UI. The transaction id makes Stripe
 * webhook retries idempotent.
 */
export function walletNotification(payload: Record<string, unknown>): NotificationInput | null {
    const txId = typeof payload.transactionId === 'string' ? payload.transactionId : undefined;
    const dedupeKey = txId ? `wallet:${String(payload.type)}:${txId}` : undefined;
    const amount = formatAmount(payload.amount, payload.currency);

    switch (payload.type) {
        case 'deposit':
            return { title: 'Portefeuille crédité', message: `Votre dépôt de ${amount} a été confirmé.`, type: 'success', actionUrl: '/wallet', dedupeKey };
        case 'withdrawal':
            return { title: 'Retrait envoyé', message: `Un transfert de ${amount} a été envoyé vers votre compte Stripe.`, type: 'success', actionUrl: '/wallet', dedupeKey };
        case 'refund':
            return { title: 'Remboursement traité', message: `Un remboursement de ${amount} a été débité de votre portefeuille.`, type: 'info', actionUrl: '/wallet', dedupeKey };
        case 'dispute':
            return { title: 'Litige ouvert', message: 'Votre portefeuille est temporairement gelé pendant la vérification du litige.', type: 'warning', actionUrl: '/wallet', dedupeKey };
        case 'dispute_closed':
            return payload.disputeStatus === 'won' && !payload.walletFrozen
                ? { title: 'Litige clos', message: 'Le litige a été clos en votre faveur, votre portefeuille est débloqué.', type: 'success', actionUrl: '/wallet', dedupeKey }
                : { title: 'Litige clos', message: 'Le litige Stripe est clôturé.', type: 'info', actionUrl: '/wallet', dedupeKey };
        case 'connect_updated':
            return payload.payoutsEnabled
                ? { title: 'Retraits activés', message: 'Votre compte Stripe Connect est prêt pour les retraits.', type: 'success', actionUrl: '/wallet', dedupeKey: 'wallet:connect_enabled' }
                : null;
        default:
            return null;
    }
}
