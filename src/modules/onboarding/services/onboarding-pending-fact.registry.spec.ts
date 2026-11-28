import { DiscoveryService } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingLogService } from './onboarding-log.service';
import { OnboardingPendingFactPort, PendingFact } from './onboarding-pending-fact.port';
import { OnboardingPendingFactRegistry, PendingFactCounts } from './onboarding-pending-fact.registry';

class FakeFact extends OnboardingPendingFactPort {
    public constructor(
        public readonly fact: PendingFact,
        private readonly outcome: number | Error
    ) {
        super();
    }

    public count(): Promise<number> {
        if (this.outcome instanceof Error) {
            return Promise.reject(this.outcome);
        }
        return Promise.resolve(this.outcome);
    }
}

function registryOver(instances: readonly unknown[]): { registry: OnboardingPendingFactRegistry; failed: ReturnType<typeof vi.fn> } {
    const discovery: DiscoveryService = {
        getProviders: () => instances.map((instance: unknown) => ({ instance }))
    } as unknown as DiscoveryService;
    const failed: ReturnType<typeof vi.fn> = vi.fn();
    const log: OnboardingLogService = { pendingFactFailed: failed } as unknown as OnboardingLogService;
    return { registry: new OnboardingPendingFactRegistry(discovery, log), failed };
}

describe('OnboardingPendingFactRegistry', () => {
    it('mede só os fatos pedidos e repassa o companyId', async () => {
        const targets: FakeFact = new FakeFact('targets', 1);
        const spy = vi.spyOn(targets, 'count');
        const assets: FakeFact = new FakeFact('assets', 3);
        const assetsSpy = vi.spyOn(assets, 'count');
        const { registry } = registryOver([targets, assets, { other: true }]);

        const counts: PendingFactCounts = await registry.measure('company-1', new Set<PendingFact>(['targets']));

        expect([...counts.entries()]).toEqual([['targets', 1]]);
        expect(spy).toHaveBeenCalledWith('company-1');
        expect(assetsSpy).not.toHaveBeenCalled();
    });

    it('fato que lança vira null com aviso e não derruba os outros', async () => {
        const boom: Error = new Error('boom');
        const { registry, failed } = registryOver([new FakeFact('transactions', boom), new FakeFact('uncategorized', 0)]);

        const counts: PendingFactCounts = await registry.measure('company-1', new Set<PendingFact>(['transactions', 'uncategorized']));

        expect(counts.get('transactions')).toBeNull();
        expect(counts.get('uncategorized')).toBe(0);
        expect(failed).toHaveBeenCalledWith('transactions', boom);
    });
});
