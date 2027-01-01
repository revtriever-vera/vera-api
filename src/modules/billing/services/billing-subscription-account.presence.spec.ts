import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { BillingSubscriptionDomain } from '../domain/billing-subscription.domain';
import { BillingSubscription } from '../domain/billing.types';
import { BillingEnginePort } from '../ports/billing-engine.port';
import { BillingSubscriptionAccountPresence } from './billing-subscription-account.presence';

const runs: AppContextData[] = [];

function subscriptionOf(overrides: Partial<BillingSubscription>): BillingSubscription {
    return {
        id: 'sub-1',
        companyId: 'c-1',
        engine: 'fake',
        status: 'active',
        engineSubscriptionId: 'eng-1',
        engineCustomerId: 'cust-1',
        planId: 'fake-premium-monthly',
        paymentMethod: 'card',
        firstChargeDate: null,
        chargeDay: null,
        paidThrough: null,
        firstPaidAt: null,
        cancelRequestedAt: null,
        canceledAt: null,
        cardBrand: null,
        cardLast4: null,
        trialStartedAt: null,
        trialEndsAt: null,
        discountRules: [],
        discountCycleOffset: 0,
        createdAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-01T00:00:00Z'),
        ...overrides
    };
}

function build(
    open: BillingSubscription | null,
    current: BillingSubscription | null = open
): {
    presence: BillingSubscriptionAccountPresence;
    findOpen: ReturnType<typeof vi.fn>;
    findCurrent: ReturnType<typeof vi.fn>;
} {
    const findOpen: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(open);
    const findCurrent: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(current);
    const presence: BillingSubscriptionAccountPresence = new BillingSubscriptionAccountPresence(
        { engine: 'fake' } as unknown as BillingEnginePort,
        { findOpen, findCurrent } as unknown as BillingSubscriptionDomain
    );
    return { presence, findOpen, findCurrent };
}

describe('BillingSubscriptionAccountPresence', () => {
    beforeAll(() => {
        const context: AppContext = {
            run: <T>(data: AppContextData, fn: () => T): T => {
                runs.push(data);
                return fn();
            },
            get: (): AppContextData => ({ requestId: 'r', locale: 'pt-BR' }),
            getOrNull: (): AppContextData | null => null,
            enrich: vi.fn()
        };
        ContextHolder.set(context);
    });

    it('considera viva qualquer assinatura aberta em findOpen (inclusive ativa vencida) e interrompe sem ler findCurrent', async () => {
        runs.length = 0;
        const active = build(subscriptionOf({ status: 'active' }));
        const pending = build(subscriptionOf({ status: 'pending' }));

        expect(active.presence.area).toBe('billing_subscription');
        expect(await active.presence.hasRealData('c-1')).toBe(true);
        expect(active.findOpen).toHaveBeenCalledWith('fake');
        expect(active.findCurrent).not.toHaveBeenCalled();
        expect(await pending.presence.hasRealData('c-2')).toBe(true);
        expect(runs.map((entry) => entry.companyId)).toEqual(['c-1', 'c-2']);
    });

    it('considera viva assinatura cancelada dentro do período pago ou trial confirmado e ignora encerrada ou ausente', async () => {
        const future: Date = new Date(Date.now() + 86_400_000);
        const past: Date = new Date(Date.now() - 86_400_000);

        expect(await build(null, subscriptionOf({ status: 'canceled', paidThrough: future })).presence.hasRealData('c-3')).toBe(true);
        expect(
            await build(null, subscriptionOf({ status: 'canceled', trialStartedAt: past, trialEndsAt: future })).presence.hasRealData('c-4')
        ).toBe(true);
        expect(await build(null, subscriptionOf({ status: 'canceled', paidThrough: past })).presence.hasRealData('c-5')).toBe(false);
        expect(
            await build(null, subscriptionOf({ status: 'canceled', trialStartedAt: null, trialEndsAt: future })).presence.hasRealData('c-6')
        ).toBe(false);
        expect(await build(null, null).presence.hasRealData('c-7')).toBe(false);
    });
});
