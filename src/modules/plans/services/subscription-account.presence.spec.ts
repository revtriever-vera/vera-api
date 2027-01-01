import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { SubscriptionSnapshot, SubscriptionStatus } from '../domain/plans.types';
import { SubscriptionAccountPresence } from './subscription-account.presence';
import { SubscriptionSummaryRegistry } from './subscription-summary.registry';

const runs: AppContextData[] = [];

function snapshotOf(status: SubscriptionStatus, canResume: boolean = false): SubscriptionSnapshot {
    return {
        subscription: {
            status,
            method: 'card',
            since: null,
            paidThrough: null,
            nextChargeAt: null,
            card: null,
            graceEndsAt: null,
            withdrawalEndsAt: null,
            canResume,
            discount: null,
            nextChargeAmountMinor: null
        },
        openInvoice: null
    };
}

function build(snapshot: SubscriptionSnapshot | null): SubscriptionAccountPresence {
    const registry: SubscriptionSummaryRegistry = {
        current: vi.fn().mockResolvedValue(snapshot)
    } as unknown as SubscriptionSummaryRegistry;
    return new SubscriptionAccountPresence(registry);
}

describe('SubscriptionAccountPresence', () => {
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

    it('considera vivas pending, active, trialing, past_due e canceled ainda reativável', async () => {
        runs.length = 0;

        expect(build(null).area).toBe('billing_subscription');
        expect(await build(snapshotOf('pending')).hasRealData('c-1')).toBe(true);
        expect(await build(snapshotOf('active')).hasRealData('c-2')).toBe(true);
        expect(await build(snapshotOf('trialing')).hasRealData('c-3')).toBe(true);
        expect(await build(snapshotOf('past_due')).hasRealData('c-4')).toBe(true);
        expect(await build(snapshotOf('canceled', true)).hasRealData('c-5')).toBe(true);
        expect(runs.map((entry) => entry.companyId)).toEqual(['c-1', 'c-2', 'c-3', 'c-4', 'c-5']);
    });

    it('não bloqueia sem assinatura, expirada ou cancelada fora do período pago', async () => {
        expect(await build(null).hasRealData('c-6')).toBe(false);
        expect(await build(snapshotOf('expired')).hasRealData('c-7')).toBe(false);
        expect(await build(snapshotOf('canceled', false)).hasRealData('c-8')).toBe(false);
    });
});
