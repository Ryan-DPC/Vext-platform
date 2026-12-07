import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import Stripe from 'stripe';
import mongoose from 'mongoose';
import { Users, UserModel } from '@vext/database';
import { TransactionModel } from './transaction.model';
import { InvoiceModel } from './invoice.model';
import * as mongoTx from '../../utils/mongoTx';
import { setStripeClientForTests, stripeService } from './stripe.service';
import { stripeWebhookRoutes } from './stripe-webhook.routes';

const WEBHOOK_SECRET = 'whsec_test_secret_1234567890abcdef';
const TEST_KEY = 'sk_test_mock_key_12345';

describe('StripeService & stripeWebhookRoutes', () => {
    const spies: Array<{ mockRestore: () => void }> = [];
    const track = <T extends { mockRestore: () => void }>(spy: T): T => {
        spies.push(spy);
        return spy;
    };

    const fakeSession = () =>
        ({
            startTransaction: () => {},
            commitTransaction: async () => {},
            abortTransaction: async () => {},
            endSession: () => {}
        }) as unknown as mongoose.ClientSession;

    beforeEach(() => {
        process.env.STRIPE_SECRET_KEY = TEST_KEY;
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
        process.env.FRONTEND_URL = 'https://vext.test';
        track(spyOn(mongoTx, 'beginTx').mockImplementation(async () => fakeSession()));
    });

    afterEach(() => {
        setStripeClientForTests(null);
        delete process.env.STRIPE_SECRET_KEY;
        delete process.env.STRIPE_WEBHOOK_SECRET;
        for (const s of spies.splice(0)) {
            s.mockRestore();
        }
    });

    test('webhook rejette une signature absente ou invalide avec 400', async () => {
        setStripeClientForTests(new Stripe(TEST_KEY));

        const resNoSig = await stripeWebhookRoutes.handle(
            new Request('http://localhost/api/webhooks/stripe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            })
        );
        expect(resNoSig.status).toBe(400);

        const resBadSig = await stripeWebhookRoutes.handle(
            new Request('http://localhost/api/webhooks/stripe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=1,v1=invalid' },
                body: '{"id":"evt_bad","type":"checkout.session.completed"}'
            })
        );
        expect(resBadSig.status).toBe(400);
    });

    test('webhook signé checkout.session.completed crédite une seule fois puis reste idempotent au replay', async () => {
        const realStripe = new Stripe(TEST_KEY);
        setStripeClientForTests(realStripe);

        const storedRefs = new Set<string>();
        track(
            spyOn(TransactionModel, 'findOne').mockImplementation(((query: any) => ({
                lean: async () => (storedRefs.has(query?.referenceId) ? { _id: 'tx-existing' } : null)
            })) as any)
        );
        track(
            spyOn(TransactionModel, 'create').mockImplementation((async (docs: any[]) => {
                const d = docs[0];
                storedRefs.add(d.referenceId);
                return [{ ...d, _id: 'tx-100', toObject: () => d }];
            }) as any)
        );
        const invoiceSpy = track(spyOn(InvoiceModel, 'create').mockResolvedValue([] as any));
        const incSpy = track(spyOn(Users, 'incrementBalance').mockResolvedValue(1));

        const payload = JSON.stringify({
            id: 'evt_checkout_1',
            object: 'event',
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_test_unique_1',
                    object: 'checkout.session',
                    payment_status: 'paid',
                    amount_total: 5000,
                    currency: 'chf',
                    payment_intent: 'pi_test_1',
                    client_reference_id: 'user-1',
                    metadata: { userId: 'user-1', currency: 'CHF' }
                }
            }
        });

        const sig1 = await realStripe.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: WEBHOOK_SECRET
        });
        const res1 = await stripeWebhookRoutes.handle(
            new Request('http://localhost/api/webhooks/stripe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'stripe-signature': sig1 },
                body: payload
            })
        );
        expect(res1.status).toBe(200);
        expect(incSpy).toHaveBeenCalledTimes(1);
        expect(incSpy).toHaveBeenCalledWith('user-1', 'CHF', 50, expect.anything());
        expect(invoiceSpy).toHaveBeenCalledTimes(1);

        // Deuxième livraison du même événement
        const sig2 = await realStripe.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: WEBHOOK_SECRET
        });
        const res2 = await stripeWebhookRoutes.handle(
            new Request('http://localhost/api/webhooks/stripe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'stripe-signature': sig2 },
                body: payload
            })
        );
        expect(res2.status).toBe(200);
        const body2 = (await res2.json()) as { result?: { alreadyProcessed?: boolean } };
        expect(body2.result?.alreadyProcessed).toBe(true);
        expect(incSpy).toHaveBeenCalledTimes(1);
    });

    test('charge.refunded calcule le delta remboursé et déduit le solde sans double déduction', async () => {
        const storedRefs = new Set<string>();
        const refunds: any[] = [];
        track(
            spyOn(TransactionModel, 'findOne').mockImplementation(((query: any) => ({
                lean: async () => {
                    if (query?.type === 'DEPOSIT' && query?.stripePaymentIntentId === 'pi_ref_1') {
                        return { _id: 'tx-dep-1', userId: 'user-r1', currency: 'CHF', amount: 50 };
                    }
                    if (query?.referenceId && storedRefs.has(query.referenceId)) {
                        return { _id: 'tx-refund-prev' };
                    }
                    return null;
                }
            })) as any)
        );
        track(
            spyOn(TransactionModel, 'find').mockImplementation((() => ({
                lean: async () => refunds
            })) as any)
        );
        track(
            spyOn(TransactionModel, 'create').mockImplementation((async (docs: any[]) => {
                const d = docs[0];
                storedRefs.add(d.referenceId);
                refunds.push(d);
                return [{ ...d, _id: `tx-r-${refunds.length}` }];
            }) as any)
        );
        const decSpy = track(spyOn(Users, 'decrementBalanceIfSufficient').mockResolvedValue(true));

        const res1 = await stripeService.handleChargeRefunded({
            id: 'ch_1',
            payment_intent: 'pi_ref_1',
            amount_refunded: 2000,
            currency: 'chf',
            metadata: {}
        } as any);
        expect(res1.refunded).toBe(true);
        expect(res1.delta).toBe(20);
        expect(decSpy).toHaveBeenCalledWith('user-r1', 'CHF', 20, expect.anything());

        // Replay exact même remboursement -> idempotent
        const resReplay = await stripeService.handleChargeRefunded({
            id: 'ch_1',
            payment_intent: 'pi_ref_1',
            amount_refunded: 2000,
            currency: 'chf',
            metadata: {}
        } as any);
        expect(resReplay.alreadyProcessed).toBe(true);
        expect(decSpy).toHaveBeenCalledTimes(1);
    });

    test('litige Stripe gèle le portefeuille à l’ouverture puis le dégèle si gagné', async () => {
        let currentDisputeTx: any = null;
        let frozenState = false;

        track(
            spyOn(TransactionModel, 'findOne').mockImplementation(((query: any) => {
                if (query?.type === 'DEPOSIT') {
                    return {
                        lean: async () => ({ _id: 'tx-dep', userId: 'user-d1', currency: 'CHF' })
                    };
                }
                if (query?.referenceId === 'dispute:dp_1') {
                    // Supporte .lean() pour create et await direct pour closed
                    if (currentDisputeTx) {
                        const doc = currentDisputeTx;
                        return Object.assign(Promise.resolve(doc), { lean: async () => doc });
                    }
                    return Object.assign(Promise.resolve(null), { lean: async () => null });
                }
                return Object.assign(Promise.resolve(null), { lean: async () => null });
            }) as any)
        );
        track(
            spyOn(TransactionModel, 'create').mockImplementation((async (docs: any[]) => {
                const d = docs[0];
                currentDisputeTx = {
                    ...d,
                    _id: 'tx-disp-1',
                    userId: { toString: () => d.userId },
                    save: async function () {
                        return this;
                    }
                };
                return [currentDisputeTx];
            }) as any)
        );
        track(spyOn(TransactionModel, 'countDocuments').mockResolvedValue(0));
        track(
            spyOn(UserModel, 'updateOne').mockImplementation((async (_filter: any, update: any) => {
                if (typeof update?.$set?.wallet_frozen === 'boolean') {
                    frozenState = update.$set.wallet_frozen;
                }
                return { modifiedCount: 1 };
            }) as any)
        );

        const opened = await stripeService.handleDisputeCreated({
            id: 'dp_1',
            payment_intent: 'pi_d1',
            amount: 3000,
            currency: 'chf',
            reason: 'fraudulent',
            status: 'needs_response',
            metadata: {}
        } as any);
        expect(opened.walletFrozen).toBe(true);
        expect(frozenState).toBe(true);

        const closed = await stripeService.handleDisputeClosed({
            id: 'dp_1',
            status: 'won'
        } as any);
        expect(closed.walletFrozen).toBe(false);
        expect(frozenState).toBe(false);
        expect(currentDisputeTx.status).toBe('CANCELLED');
    });

    test('createConnectWithdrawal transfère les fonds ou rollback atomiquement si Stripe échoue', async () => {
        track(
            spyOn(Users, 'getUserById').mockResolvedValue({
                id: 'user-w1',
                email: 'u@vext.test',
                wallet_frozen: false,
                stripe_account_id: 'acct_123',
                stripe_payouts_enabled: true,
                stripe_onboarding_complete: true
            })
        );
        const decSpy = track(spyOn(Users, 'decrementBalanceIfSufficient').mockResolvedValue(true));
        const incSpy = track(spyOn(Users, 'incrementBalance').mockResolvedValue(1));
        track(
            spyOn(TransactionModel, 'create').mockImplementation((async (docs: any[]) => [
                { ...docs[0], _id: 'tx-w1', toObject: () => docs[0] }
            ]) as any)
        );
        const updateTxSpy = track(spyOn(TransactionModel, 'updateOne').mockResolvedValue({ modifiedCount: 1 } as any));
        const invoiceSpy = track(spyOn(InvoiceModel, 'create').mockResolvedValue({ _id: 'inv-w1' } as any));

        // 1. Succès
        setStripeClientForTests({
            transfers: { create: async () => ({ id: 'tr_success_1' }) }
        } as any);

        const ok = await stripeService.createConnectWithdrawal('user-w1', 25, 'CHF');
        expect(ok.status).toBe('COMPLETED');
        expect(ok.stripeTransferId).toBe('tr_success_1');
        expect(decSpy).toHaveBeenCalledTimes(1);
        expect(incSpy).toHaveBeenCalledTimes(0);
        expect(invoiceSpy).toHaveBeenCalledTimes(1);

        // 2. Échec Stripe => rollback atomique du solde
        setStripeClientForTests({
            transfers: {
                create: async () => {
                    throw new Error('Stripe transfer error');
                }
            }
        } as any);

        await expect(stripeService.createConnectWithdrawal('user-w1', 25, 'CHF')).rejects.toThrow('Stripe transfer error');
        expect(incSpy).toHaveBeenCalledTimes(1);
        expect(incSpy).toHaveBeenCalledWith('user-w1', 'CHF', 25);
        expect(updateTxSpy).toHaveBeenCalledWith(
            { _id: 'tx-w1' },
            expect.objectContaining({
                $set: expect.objectContaining({ status: 'FAILED' })
            })
        );
    });

    test('Connect Accounts v2 crée un compte recipient, vérifie le statut et génère les liens onboarding/dashboard', async () => {
        let storedAccountId: string | null = null;
        let onboardingComplete = false;

        track(
            spyOn(Users, 'getUserById').mockImplementation((async () => ({
                id: 'user-v2',
                username: 'VextPlayer',
                email: 'player@vext.test',
                wallet_frozen: false,
                stripe_account_id: storedAccountId,
                stripe_payouts_enabled: false,
                stripe_onboarding_complete: onboardingComplete
            })) as any)
        );
        track(
            spyOn(UserModel, 'updateOne').mockImplementation((async (_f: any, upd: any) => {
                if (upd?.$set?.stripe_account_id) storedAccountId = upd.$set.stripe_account_id;
                if (typeof upd?.$set?.stripe_onboarding_complete === 'boolean') {
                    onboardingComplete = upd.$set.stripe_onboarding_complete;
                }
                return { modifiedCount: 1 };
            }) as any)
        );

        let capturedCreateParams: any = null;
        const capturedLinkParams: any[] = [];
        let retrieveResponse: any = {
            id: 'acct_v2_1',
            object: 'v2.core.account',
            configuration: {
                recipient: {
                    capabilities: {
                        stripe_balance: {
                            stripe_transfers: { status: 'pending', status_details: [] }
                        }
                    }
                }
            },
            requirements: {
                summary: { minimum_deadline: { status: 'currently_due' } },
                entries: [{ minimum_deadline: { status: 'currently_due' } }]
            }
        };

        setStripeClientForTests({
            v2: {
                core: {
                    accounts: {
                        create: async (params: any) => {
                            capturedCreateParams = params;
                            return { ...retrieveResponse };
                        },
                        retrieve: async () => retrieveResponse
                    },
                    accountLinks: {
                        create: async (params: any) => {
                            capturedLinkParams.push(params);
                            return { url: `https://connect.stripe.com/mock/${params.use_case.type}` };
                        }
                    }
                }
            }
        } as any);

        const onboard = await stripeService.createConnectOnboardingLink('user-v2', 'CH');
        expect(onboard.accountId).toBe('acct_v2_1');
        expect(onboard.url).toBe('https://connect.stripe.com/mock/account_onboarding');
        expect(capturedCreateParams.dashboard).toBe('express');
        expect(capturedCreateParams.contact_email).toBe('player@vext.test');
        expect(capturedCreateParams.identity.country).toBe('CH');
        expect(capturedCreateParams.defaults.responsibilities).toEqual({
            fees_collector: 'application',
            losses_collector: 'application'
        });
        expect(
            capturedCreateParams.configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested
        ).toBe(true);
        expect(capturedLinkParams[0].use_case.type).toBe('account_onboarding');

        const pendingStatus = await stripeService.syncConnectAccountStatus('user-v2');
        expect(pendingStatus).toEqual({
            connected: true,
            accountId: 'acct_v2_1',
            payoutsEnabled: false,
            detailsSubmitted: false
        });

        retrieveResponse = {
            id: 'acct_v2_1',
            object: 'v2.core.account',
            configuration: {
                recipient: {
                    capabilities: {
                        stripe_balance: {
                            stripe_transfers: { status: 'active', status_details: [] },
                            payouts: { status: 'active', status_details: [] }
                        }
                    }
                }
            },
            requirements: {
                summary: {},
                entries: []
            }
        };

        const activeStatus = await stripeService.syncConnectAccountStatus('user-v2');
        expect(activeStatus).toEqual({
            connected: true,
            accountId: 'acct_v2_1',
            payoutsEnabled: true,
            detailsSubmitted: true
        });

        const dash = await stripeService.createConnectDashboardLink('user-v2');
        expect(dash.url).toBe('https://connect.stripe.com/mock/account_dashboard');
        expect(capturedLinkParams[1].use_case.type).toBe('account_dashboard');
    });
});
