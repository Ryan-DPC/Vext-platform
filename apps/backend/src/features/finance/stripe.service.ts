import Stripe from 'stripe';
import crypto from 'crypto';
import { Users, UserModel } from '@vext/database';
import { TransactionModel } from './transaction.model';
import { InvoiceModel } from './invoice.model';
import { beginTx } from '../../utils/mongoTx';
import { relayToUsers } from '../../services/wsRelay';
import { notifyUser } from '../notifications/notifications.service';
import { walletNotification } from './walletNotification';
import { logger } from '../../utils/logger';

export const SUPPORTED_CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP'] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

let cachedStripeKey: string | null = null;
let cachedStripeClient: Stripe | null = null;
let overrideStripeClient: Stripe | null = null;

function httpError(message: string, status: number): Error & { status: number } {
    const err = new Error(message) as Error & { status: number };
    err.status = status;
    return err;
}

export function generateInvoiceNumber(): string {
    return `INV-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
}

export function getFrontendUrl(): string {
    return (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
}

export function isStripeConfigured(): boolean {
    if (overrideStripeClient) return true;
    return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export function setStripeClientForTests(client: Stripe | null): void {
    overrideStripeClient = client;
}

export function getStripeClient(): Stripe {
    if (overrideStripeClient) {
        return overrideStripeClient;
    }
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!key) {
        throw httpError('Stripe n’est pas configuré sur le serveur (STRIPE_SECRET_KEY manquant).', 503);
    }
    if (!cachedStripeClient || cachedStripeKey !== key) {
        cachedStripeKey = key;
        cachedStripeClient = new Stripe(key);
    }
    return cachedStripeClient;
}

async function notifyWalletUpdated(userId: string, payload: Record<string, unknown>): Promise<void> {
    try {
        await relayToUsers([userId], 'wallet:updated', payload);
    } catch (err: any) {
        logger.warn(`[Stripe] relay wallet:updated failed for ${userId}: ${err?.message || err}`);
    }
    const notification = walletNotification(payload);
    if (notification) await notifyUser(userId, notification);
}

function getId(ref: string | { id: string } | null | undefined): string | undefined {
    if (!ref) return undefined;
    return typeof ref === 'string' ? ref : ref.id;
}

function roundMoney(value: number): number {
    return Math.round(value * 100) / 100;
}

async function safeDeductUpTo(
    userId: string,
    currency: string,
    targetAmount: number,
    session: any
): Promise<{ deducted: number; shortfall: number }> {
    const cleanTarget = roundMoney(Math.max(0, targetAmount));
    if (cleanTarget === 0) return { deducted: 0, shortfall: 0 };

    const fullOk = await Users.decrementBalanceIfSufficient(userId, currency, cleanTarget, session);
    if (fullOk) {
        return { deducted: cleanTarget, shortfall: 0 };
    }

    const user = await Users.getUserById(userId);
    const key = currency.toLowerCase();
    const available = roundMoney(Math.max(0, Number(user?.balances?.[key] || 0)));
    if (available > 0) {
        const partialOk = await Users.decrementBalanceIfSufficient(userId, currency, available, session);
        if (partialOk) {
            return {
                deducted: available,
                shortfall: roundMoney(cleanTarget - available)
            };
        }
    }
    return { deducted: 0, shortfall: cleanTarget };
}

function extractV2AccountStatus(account: Stripe.V2.Core.Account): {
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
} {
    const recipientBalance = account.configuration?.recipient?.capabilities?.stripe_balance;
    const merchantBalance = account.configuration?.merchant?.capabilities?.stripe_balance;

    const transfersActive = recipientBalance?.stripe_transfers?.status === 'active';
    const payoutsCapStatus = recipientBalance?.payouts?.status ?? merchantBalance?.payouts?.status;
    const payoutsEnabled =
        transfersActive &&
        (payoutsCapStatus === undefined || payoutsCapStatus === 'active');

    const deadlineStatus = account.requirements?.summary?.minimum_deadline?.status;
    const entries = account.requirements?.entries;
    const hasBlockingEntries =
        Array.isArray(entries) &&
        entries.some(
            (e) =>
                e.minimum_deadline?.status === 'currently_due' ||
                e.minimum_deadline?.status === 'past_due'
        );
    const hasBlockingRequirements =
        deadlineStatus === 'currently_due' ||
        deadlineStatus === 'past_due' ||
        hasBlockingEntries;

    const detailsSubmitted =
        payoutsEnabled || (Boolean(account.requirements) && !hasBlockingRequirements);

    return { payoutsEnabled, detailsSubmitted };
}

export class StripeService {
    static isConfigured(): boolean {
        return isStripeConfigured();
    }

    static async createCheckoutSession(userId: string, amount: number, currency: string) {
        const cleanCurrency = currency.toUpperCase() as SupportedCurrency;
        if (!SUPPORTED_CURRENCIES.includes(cleanCurrency)) {
            throw httpError('Devise non supportée.', 400);
        }
        const cleanAmount = roundMoney(Number(amount));
        if (!Number.isFinite(cleanAmount) || cleanAmount < 1 || cleanAmount > 100_000) {
            throw httpError('Montant invalide (minimum 1.00).', 400);
        }

        const stripe = getStripeClient();
        const user = await Users.getUserById(userId);
        if (!user) {
            throw httpError('Utilisateur introuvable.', 404);
        }
        if (user.wallet_frozen) {
            throw httpError('Votre portefeuille est temporairement gelé suite à un litige en cours.', 403);
        }

        const frontendUrl = getFrontendUrl();
        const configuredMethods = (process.env.STRIPE_PAYMENT_METHOD_TYPES || '')
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean) as Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[];

        const sessionParams: Stripe.Checkout.SessionCreateParams = {
            mode: 'payment',
            line_items: [
                {
                    quantity: 1,
                    price_data: {
                        currency: cleanCurrency.toLowerCase(),
                        unit_amount: Math.round(cleanAmount * 100),
                        product_data: {
                            name: `Recharge portefeuille VEXT (${cleanAmount.toFixed(2)} ${cleanCurrency})`
                        }
                    }
                }
            ],
            client_reference_id: userId,
            ...(user.email ? { customer_email: user.email } : {}),
            metadata: {
                userId,
                currency: cleanCurrency,
                kind: 'wallet_deposit'
            },
            payment_intent_data: {
                metadata: {
                    userId,
                    currency: cleanCurrency,
                    kind: 'wallet_deposit'
                }
            },
            success_url: process.env.FRONTEND_URL
                ? `${frontendUrl}/#/wallet?stripe=success&session_id={CHECKOUT_SESSION_ID}`
                : `${(process.env.BACKEND_URL || 'https://hoopslive.ch/vext').replace(/\/$/, '')}/api/finance/stripe/return?status=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: process.env.FRONTEND_URL
                ? `${frontendUrl}/#/wallet?stripe=cancel`
                : `${(process.env.BACKEND_URL || 'https://hoopslive.ch/vext').replace(/\/$/, '')}/api/finance/stripe/return?status=cancel`
        };

        if (configuredMethods.length > 0) {
            sessionParams.allowed_payment_method_types = configuredMethods;
        }

        const session = await stripe.checkout.sessions.create(sessionParams);
        if (!session.url) {
            throw httpError('Impossible de générer le lien de paiement Stripe.', 502);
        }

        return {
            url: session.url,
            sessionId: session.id
        };
    }

    static async getCheckoutSessionStatus(sessionId: string, userId: string): Promise<{
        sessionId: string;
        status: string | null;
        paymentStatus: string;
        credited: boolean;
        amount: number;
        currency: string;
    }> {
        const stripe = getStripeClient();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        const ownerId = session.metadata?.userId || session.client_reference_id;
        if (!ownerId || String(ownerId) !== String(userId)) {
            throw httpError('Accès refusé à cette session de paiement.', 403);
        }

        let tx = await TransactionModel.findOne({ referenceId: session.id, status: 'COMPLETED' }).lean();
        if (!tx && session.payment_status === 'paid') {
            await this.fulfillCheckoutSession(session);
            tx = await TransactionModel.findOne({ referenceId: session.id, status: 'COMPLETED' }).lean();
        }
        const currency = String(session.metadata?.currency || session.currency || 'CHF').toUpperCase();
        return {
            sessionId: session.id,
            status: session.status ? String(session.status) : null,
            paymentStatus: String(session.payment_status),
            credited: Boolean(tx),
            amount: roundMoney(Number(session.amount_total || 0) / 100),
            currency
        };
    }

    static async fulfillCheckoutSession(session: Stripe.Checkout.Session) {
        if (session.payment_status !== 'paid') {
            return { ignored: true, reason: 'payment_not_paid' };
        }

        const userId = session.metadata?.userId || session.client_reference_id;
        if (!userId) {
            throw httpError('Session Stripe sans userId dans metadata.', 400);
        }

        const currency = String(session.metadata?.currency || session.currency || 'CHF').toUpperCase();
        if (!SUPPORTED_CURRENCIES.includes(currency as SupportedCurrency)) {
            throw httpError(`Devise non supportée dans session Stripe: ${currency}`, 400);
        }

        const amount = roundMoney(Number(session.amount_total || 0) / 100);
        if (!Number.isFinite(amount) || amount <= 0) {
            throw httpError('Montant de session Stripe invalide.', 400);
        }

        const existing = await TransactionModel.findOne({ referenceId: session.id }).lean();
        if (existing) {
            return { alreadyProcessed: true, transactionId: existing._id.toString() };
        }

        const paymentIntentId = getId(session.payment_intent as any);
        const txSession = await beginTx();
        try {
            let txDoc: any;
            try {
                const created = await TransactionModel.create(
                    [
                        {
                            userId,
                            amount,
                            currency,
                            type: 'DEPOSIT',
                            status: 'COMPLETED',
                            description: `Stripe Checkout (${currency})`,
                            referenceId: session.id,
                            ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
                            metadata: {
                                method: 'STRIPE_CHECKOUT',
                                stripeSessionId: session.id,
                                stripePaymentIntentId: paymentIntentId || null
                            }
                        }
                    ],
                    { session: txSession }
                );
                txDoc = created[0];
            } catch (err: any) {
                if (err?.code === 11000) {
                    await txSession.abortTransaction();
                    txSession.endSession();
                    return { alreadyProcessed: true };
                }
                throw err;
            }

            await InvoiceModel.create(
                [
                    {
                        userId,
                        transactionId: txDoc._id,
                        invoiceNumber: generateInvoiceNumber(),
                        amount,
                        currency,
                        billingDetails: {
                            method: 'STRIPE_CHECKOUT',
                            stripeSessionId: session.id,
                            stripePaymentIntentId: paymentIntentId || null
                        }
                    }
                ],
                { session: txSession }
            );

            await Users.incrementBalance(userId, currency, amount, txSession);
            await txSession.commitTransaction();
            txSession.endSession();

            await notifyWalletUpdated(userId, {
                type: 'deposit',
                amount,
                currency,
                transactionId: txDoc._id.toString(),
                referenceId: session.id
            });

            return {
                credited: true,
                transactionId: txDoc._id.toString(),
                amount,
                currency
            };
        } catch (error) {
            await txSession.abortTransaction();
            txSession.endSession();
            throw error;
        }
    }

    static async handleChargeRefunded(charge: Stripe.Charge) {
        const paymentIntentId = getId(charge.payment_intent as any);
        const depositTx = paymentIntentId
            ? await TransactionModel.findOne({ stripePaymentIntentId: paymentIntentId, type: 'DEPOSIT' }).lean()
            : null;

        const userId = depositTx?.userId?.toString() || charge.metadata?.userId;
        if (!userId) {
            logger.warn(`[Stripe] charge.refunded ignoré (userId introuvable pour charge ${charge.id})`);
            return { ignored: true, reason: 'user_not_found' };
        }

        const currency = String(depositTx?.currency || charge.currency || 'CHF').toUpperCase();
        const totalRefunded = roundMoney(Number(charge.amount_refunded || 0) / 100);
        const refId = `refund:${charge.id}:${charge.amount_refunded}`;

        const alreadyByRef = await TransactionModel.findOne({ referenceId: refId }).lean();
        if (alreadyByRef) {
            return { alreadyProcessed: true, transactionId: alreadyByRef._id.toString() };
        }

        const existingRefunds = paymentIntentId
            ? await TransactionModel.find({ stripePaymentIntentId: paymentIntentId, type: 'REFUND' }).lean()
            : [];
        const previousRefunded = roundMoney(existingRefunds.reduce((sum, r) => sum + Math.abs(Number(r.amount || 0)), 0));
        const delta = roundMoney(totalRefunded - previousRefunded);
        if (delta <= 0) {
            return { alreadyProcessed: true };
        }

        const txSession = await beginTx();
        try {
            const { deducted, shortfall } = await safeDeductUpTo(userId, currency, delta, txSession);

            let txDoc: any;
            try {
                const created = await TransactionModel.create(
                    [
                        {
                            userId,
                            amount: -delta,
                            currency,
                            type: 'REFUND',
                            status: 'COMPLETED',
                            description: `Remboursement Stripe (${charge.id})`,
                            referenceId: refId,
                            ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
                            metadata: {
                                method: 'STRIPE_REFUND',
                                stripeChargeId: charge.id,
                                stripePaymentIntentId: paymentIntentId || null,
                                deducted,
                                shortfall
                            }
                        }
                    ],
                    { session: txSession }
                );
                txDoc = created[0];
            } catch (err: any) {
                if (err?.code === 11000) {
                    await txSession.abortTransaction();
                    txSession.endSession();
                    return { alreadyProcessed: true };
                }
                throw err;
            }

            await txSession.commitTransaction();
            txSession.endSession();

            await notifyWalletUpdated(userId, {
                type: 'refund',
                amount: delta,
                currency,
                shortfall,
                transactionId: txDoc._id.toString()
            });

            return {
                refunded: true,
                delta,
                deducted,
                shortfall,
                transactionId: txDoc._id.toString()
            };
        } catch (error) {
            await txSession.abortTransaction();
            txSession.endSession();
            throw error;
        }
    }

    static async handleDisputeCreated(dispute: Stripe.Dispute) {
        const refId = `dispute:${dispute.id}`;
        const existing = await TransactionModel.findOne({ referenceId: refId }).lean();
        if (existing) {
            return { alreadyProcessed: true, transactionId: existing._id.toString() };
        }

        const paymentIntentId = getId(dispute.payment_intent as any);
        const depositTx = paymentIntentId
            ? await TransactionModel.findOne({ stripePaymentIntentId: paymentIntentId, type: 'DEPOSIT' }).lean()
            : null;
        const userId = depositTx?.userId?.toString() || dispute.metadata?.userId;
        if (!userId) {
            logger.warn(`[Stripe] dispute.created ignoré (userId introuvable pour ${dispute.id})`);
            return { ignored: true, reason: 'user_not_found' };
        }

        const currency = String(depositTx?.currency || dispute.currency || 'CHF').toUpperCase();
        const disputeAmount = roundMoney(Number(dispute.amount || 0) / 100);

        const txSession = await beginTx();
        try {
            let txDoc: any;
            try {
                const created = await TransactionModel.create(
                    [
                        {
                            userId,
                            amount: -disputeAmount,
                            currency,
                            type: 'DISPUTE',
                            status: 'DISPUTED',
                            description: `Litige Stripe ouvert (${dispute.reason || dispute.id})`,
                            referenceId: refId,
                            ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
                            metadata: {
                                stripeDisputeId: dispute.id,
                                reason: dispute.reason || 'unknown',
                                stripeStatus: dispute.status
                            }
                        }
                    ],
                    { session: txSession }
                );
                txDoc = created[0];
            } catch (err: any) {
                if (err?.code === 11000) {
                    await txSession.abortTransaction();
                    txSession.endSession();
                    return { alreadyProcessed: true };
                }
                throw err;
            }

            await UserModel.updateOne({ _id: userId }, { $set: { wallet_frozen: true } }, { session: txSession });
            await txSession.commitTransaction();
            txSession.endSession();

            await notifyWalletUpdated(userId, {
                type: 'dispute',
                amount: disputeAmount,
                currency,
                walletFrozen: true,
                transactionId: txDoc._id.toString()
            });

            return { disputed: true, walletFrozen: true, transactionId: txDoc._id.toString() };
        } catch (error) {
            await txSession.abortTransaction();
            txSession.endSession();
            throw error;
        }
    }

    static async handleDisputeClosed(dispute: Stripe.Dispute): Promise<{
        ignored?: boolean;
        reason?: string;
        resolved?: boolean;
        updated?: boolean;
        disputeStatus?: string;
        walletFrozen?: boolean;
        deducted?: number;
        shortfall?: number;
    }> {
        const refId = `dispute:${dispute.id}`;
        const disputeTx = await TransactionModel.findOne({ referenceId: refId });
        if (!disputeTx) {
            return { ignored: true, reason: 'dispute_tx_not_found' };
        }

        const userId = disputeTx.userId.toString();
        const currency = String(disputeTx.currency || dispute.currency || 'CHF').toUpperCase();
        const status = String(dispute.status);

        if (status === 'won' || status === 'warning_closed') {
            disputeTx.status = 'CANCELLED';
            disputeTx.metadata = { ...(disputeTx.metadata || {}), stripeStatus: status, closedAt: new Date().toISOString() };
            await disputeTx.save();

            const remainingDisputes = await TransactionModel.countDocuments({
                userId: disputeTx.userId,
                type: 'DISPUTE',
                status: 'DISPUTED',
                _id: { $ne: disputeTx._id }
            });
            const stillFrozen = remainingDisputes > 0;
            if (!stillFrozen) {
                await UserModel.updateOne({ _id: userId }, { $set: { wallet_frozen: false } });
            }

            await notifyWalletUpdated(userId, {
                type: 'dispute_closed',
                disputeStatus: status,
                walletFrozen: stillFrozen,
                transactionId: disputeTx._id.toString()
            });

            return { resolved: true, disputeStatus: status, walletFrozen: stillFrozen };
        }

        if (status === 'lost') {
            let deducted = 0;
            let shortfall = 0;
            if (disputeTx.status !== 'COMPLETED') {
                const txSession = await beginTx();
                try {
                    const lostAmount = Math.abs(Number(disputeTx.amount || 0));
                    const res = await safeDeductUpTo(userId, currency, lostAmount, txSession);
                    deducted = res.deducted;
                    shortfall = res.shortfall;
                    await TransactionModel.updateOne(
                        { _id: disputeTx._id },
                        {
                            $set: {
                                status: 'COMPLETED',
                                metadata: {
                                    ...(disputeTx.metadata || {}),
                                    stripeStatus: 'lost',
                                    deducted,
                                    shortfall,
                                    closedAt: new Date().toISOString()
                                }
                            }
                        },
                        { session: txSession }
                    );
                    await txSession.commitTransaction();
                    txSession.endSession();
                } catch (err) {
                    await txSession.abortTransaction();
                    txSession.endSession();
                    throw err;
                }
            }

            const u = await Users.getUserById(userId);
            const walletFrozen = Boolean(u?.wallet_frozen);
            await notifyWalletUpdated(userId, {
                type: 'dispute_closed',
                disputeStatus: 'lost',
                deducted,
                shortfall,
                walletFrozen,
                transactionId: disputeTx._id.toString()
            });

            return { resolved: true, disputeStatus: 'lost', deducted, shortfall, walletFrozen };
        }

        disputeTx.metadata = { ...(disputeTx.metadata || {}), stripeStatus: status };
        await disputeTx.save();
        return { updated: true, disputeStatus: status };
    }

    static async createConnectOnboardingLink(userId: string, country = 'CH') {
        const cleanCountry = String(country || 'CH').trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(cleanCountry)) {
            throw httpError('Code pays ISO invalide (ex. CH, FR, BE, DE).', 400);
        }

        const stripe = getStripeClient();
        const user = await Users.getUserById(userId);
        if (!user) {
            throw httpError('Utilisateur introuvable.', 404);
        }

        let accountId = user.stripe_account_id as string | null | undefined;
        if (!accountId) {
            if (!user.email) {
                throw httpError('Une adresse email est requise sur votre compte pour activer Stripe Connect.', 400);
            }
            const account = await stripe.v2.core.accounts.create({
                contact_email: user.email,
                display_name: user.username || user.email,
                dashboard: 'express',
                identity: {
                    country: cleanCountry
                },
                defaults: {
                    responsibilities: {
                        fees_collector: 'application',
                        losses_collector: 'application'
                    }
                },
                configuration: {
                    recipient: {
                        capabilities: {
                            stripe_balance: {
                                stripe_transfers: { requested: true }
                            }
                        }
                    }
                },
                include: ['configuration.recipient', 'requirements'],
                metadata: { userId }
            });
            accountId = account.id;
            const { payoutsEnabled, detailsSubmitted } = extractV2AccountStatus(account);
            await UserModel.updateOne(
                { _id: userId },
                {
                    $set: {
                        stripe_account_id: accountId,
                        stripe_payouts_enabled: payoutsEnabled,
                        stripe_onboarding_complete: detailsSubmitted
                    }
                }
            );
        }

        const frontendUrl = getFrontendUrl();
        const link = await stripe.v2.core.accountLinks.create({
            account: accountId,
            use_case: {
                type: 'account_onboarding',
                account_onboarding: {
                    refresh_url: `${frontendUrl}/#/wallet?connect=refresh`,
                    return_url: `${frontendUrl}/#/wallet?connect=return`
                }
            }
        });

        return {
            url: link.url,
            accountId
        };
    }

    static async syncConnectAccountStatus(userId: string) {
        if (!isStripeConfigured()) {
            return {
                connected: false,
                accountId: null,
                payoutsEnabled: false,
                detailsSubmitted: false
            };
        }

        const user = await Users.getUserById(userId);
        if (!user) {
            throw httpError('Utilisateur introuvable.', 404);
        }

        const accountId = user.stripe_account_id as string | null | undefined;
        if (!accountId) {
            return {
                connected: false,
                accountId: null,
                payoutsEnabled: false,
                detailsSubmitted: false
            };
        }

        const stripe = getStripeClient();
        const account = await stripe.v2.core.accounts.retrieve(accountId, {
            include: ['configuration.recipient', 'requirements']
        });
        const { payoutsEnabled, detailsSubmitted } = extractV2AccountStatus(account);

        await UserModel.updateOne(
            { _id: userId },
            {
                $set: {
                    stripe_payouts_enabled: payoutsEnabled,
                    stripe_onboarding_complete: detailsSubmitted
                }
            }
        );

        return {
            connected: true,
            accountId,
            payoutsEnabled,
            detailsSubmitted
        };
    }

    static async createConnectDashboardLink(userId: string) {
        const stripe = getStripeClient();
        const user = await Users.getUserById(userId);
        if (!user) {
            throw httpError('Utilisateur introuvable.', 404);
        }
        if (!user.stripe_account_id || !user.stripe_onboarding_complete) {
            throw httpError('Veuillez d’abord finaliser la configuration Stripe Connect.', 400);
        }

        const frontendUrl = getFrontendUrl();
        const link = await stripe.v2.core.accountLinks.create({
            account: user.stripe_account_id,
            use_case: {
                type: 'account_dashboard',
                account_dashboard: {
                    refresh_url: `${frontendUrl}/#/wallet?connect=return`
                }
            }
        });
        return { url: link.url };
    }

    static async handleConnectAccountUpdated(account: Stripe.Account | Stripe.V2.Core.Account) {
        let userId = account.metadata?.userId;
        if (!userId) {
            const byAccount = await Users.getUserByStripeAccountId(account.id);
            userId = byAccount?.id;
        }
        if (!userId) {
            logger.warn(`[Stripe] account.updated ignoré (utilisateur introuvable pour ${account.id})`);
            return { ignored: true };
        }

        let payoutsEnabled: boolean;
        let onboardingComplete: boolean;
        if (account.object === 'v2.core.account') {
            const parsed = extractV2AccountStatus(account);
            payoutsEnabled = parsed.payoutsEnabled;
            onboardingComplete = parsed.detailsSubmitted;
        } else {
            payoutsEnabled = Boolean(account.payouts_enabled);
            onboardingComplete = Boolean(account.details_submitted);
        }

        await UserModel.updateOne(
            { _id: userId },
            {
                $set: {
                    stripe_account_id: account.id,
                    stripe_payouts_enabled: payoutsEnabled,
                    stripe_onboarding_complete: onboardingComplete
                }
            }
        );

        await notifyWalletUpdated(userId, {
            type: 'connect_updated',
            payoutsEnabled,
            detailsSubmitted: onboardingComplete
        });

        return { updated: true, userId, payoutsEnabled, detailsSubmitted: onboardingComplete };
    }

    static async createConnectWithdrawal(userId: string, amount: number, currency: string) {
        const cleanCurrency = currency.toUpperCase() as SupportedCurrency;
        if (!SUPPORTED_CURRENCIES.includes(cleanCurrency)) {
            throw httpError('Devise non supportée.', 400);
        }
        const cleanAmount = roundMoney(Number(amount));
        if (!Number.isFinite(cleanAmount) || cleanAmount < 1 || cleanAmount > 100_000) {
            throw httpError('Montant de retrait invalide (minimum 1.00).', 400);
        }

        const stripe = getStripeClient();
        const user = await Users.getUserById(userId);
        if (!user) {
            throw httpError('Utilisateur introuvable.', 404);
        }
        if (user.wallet_frozen) {
            throw httpError('Votre portefeuille est temporairement gelé suite à un litige en cours.', 403);
        }

        const accountId = user.stripe_account_id as string | null | undefined;
        let payoutsEnabled = Boolean(user.stripe_payouts_enabled);
        if (accountId && !payoutsEnabled) {
            const synced = await this.syncConnectAccountStatus(userId);
            payoutsEnabled = synced.payoutsEnabled;
        }
        if (!accountId || !payoutsEnabled) {
            throw httpError('Veuillez configurer et valider votre compte Stripe Connect avant de retirer des fonds.', 403);
        }

        // Phase 1 : déduction atomique + enregistrement PENDING
        const refId = `withdraw:${crypto.randomUUID()}`;
        const txSession = await beginTx();
        let txDoc: any;
        try {
            const hasFunds = await Users.decrementBalanceIfSufficient(userId, cleanCurrency, cleanAmount, txSession);
            if (!hasFunds) {
                await txSession.abortTransaction();
                txSession.endSession();
                throw httpError('Fonds insuffisants.', 400);
            }

            const created = await TransactionModel.create(
                [
                    {
                        userId,
                        amount: -cleanAmount,
                        currency: cleanCurrency,
                        type: 'WITHDRAWAL',
                        status: 'PENDING',
                        description: `Retrait Stripe Connect (${cleanCurrency})`,
                        referenceId: refId,
                        metadata: {
                            method: 'STRIPE_CONNECT',
                            stripeAccountId: accountId
                        }
                    }
                ],
                { session: txSession }
            );
            txDoc = created[0];
            await txSession.commitTransaction();
            txSession.endSession();
        } catch (err) {
            await txSession.abortTransaction();
            txSession.endSession();
            throw err;
        }

        // Phase 2 : transfert Stripe Connect Express (avec rollback atomique si échec)
        try {
            const transfer = await stripe.transfers.create(
                {
                    amount: Math.round(cleanAmount * 100),
                    currency: cleanCurrency.toLowerCase(),
                    destination: accountId,
                    metadata: {
                        userId,
                        transactionId: txDoc._id.toString(),
                        currency: cleanCurrency
                    }
                },
                { idempotencyKey: refId }
            );

            await TransactionModel.updateOne(
                { _id: txDoc._id },
                {
                    $set: {
                        status: 'COMPLETED',
                        metadata: {
                            method: 'STRIPE_CONNECT',
                            stripeAccountId: accountId,
                            stripeTransferId: transfer.id
                        }
                    }
                }
            );

            await InvoiceModel.create({
                userId,
                transactionId: txDoc._id,
                invoiceNumber: generateInvoiceNumber(),
                amount: cleanAmount,
                currency: cleanCurrency,
                billingDetails: {
                    method: 'STRIPE_CONNECT',
                    stripeTransferId: transfer.id,
                    stripeAccountId: accountId
                }
            });

            await notifyWalletUpdated(userId, {
                type: 'withdrawal',
                amount: cleanAmount,
                currency: cleanCurrency,
                stripeTransferId: transfer.id,
                transactionId: txDoc._id.toString()
            });

            const baseObj = typeof txDoc.toObject === 'function' ? txDoc.toObject() : txDoc;
            return {
                ...baseObj,
                id: txDoc._id.toString(),
                status: 'COMPLETED',
                stripeTransferId: transfer.id
            };
        } catch (stripeErr: any) {
            // Rollback atomique du solde si le transfert Stripe échoue
            await Users.incrementBalance(userId, cleanCurrency, cleanAmount);
            await TransactionModel.updateOne(
                { _id: txDoc._id },
                {
                    $set: {
                        status: 'FAILED',
                        metadata: {
                            method: 'STRIPE_CONNECT',
                            stripeAccountId: accountId,
                            error: stripeErr?.message || String(stripeErr)
                        }
                    }
                }
            );
            throw httpError(stripeErr?.message || 'Le transfert Stripe Connect a échoué.', 502);
        }
    }

    static async constructAndProcessWebhook(rawBody: string, signature: string) {
        const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
        if (!webhookSecret) {
            throw httpError('STRIPE_WEBHOOK_SECRET non configuré.', 503);
        }

        const stripe = getStripeClient();
        const event = await stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret);
        let result: any = { handled: false };

        switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded':
                result = await this.fulfillCheckoutSession(event.data.object as Stripe.Checkout.Session);
                break;
            case 'charge.refunded':
                result = await this.handleChargeRefunded(event.data.object as Stripe.Charge);
                break;
            case 'charge.dispute.created':
                result = await this.handleDisputeCreated(event.data.object as Stripe.Dispute);
                break;
            case 'charge.dispute.closed':
                result = await this.handleDisputeClosed(event.data.object as Stripe.Dispute);
                break;
            case 'account.updated':
                result = await this.handleConnectAccountUpdated(event.data.object as Stripe.Account);
                break;
            case 'payout.paid': {
                const payout = event.data.object as Stripe.Payout;
                logger.info(`[Stripe] payout.paid: ${payout.id} (${payout.amount / 100} ${payout.currency})`);
                result = { logged: 'payout.paid', id: payout.id };
                break;
            }
            case 'payout.failed': {
                const payout = event.data.object as Stripe.Payout;
                logger.warn(`[Stripe] payout.failed: ${payout.id} (${payout.failure_message || 'unknown'})`);
                result = { logged: 'payout.failed', id: payout.id };
                break;
            }
            default:
                result = { ignored: true, eventType: String(event.type) };
        }

        return { received: true, eventType: String(event.type), result };
    }
}

export const stripeService = StripeService;
