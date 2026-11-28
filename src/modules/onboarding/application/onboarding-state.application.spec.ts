import { describe, expect, it, vi } from 'vitest';
import { OnboardingStateDomain } from '../domain/onboarding-state.domain';
import { OnboardingState } from '../domain/onboarding.types';
import { OnboardingLogService } from '../services/onboarding-log.service';
import type { PendingFact } from '../services/onboarding-pending-fact.port';
import { OnboardingStateViewService } from '../services/onboarding-state-view.service';
import { OnboardingStateApplication } from './onboarding-state.application';
import { OnboardingStateView, viewOf } from './onboarding-state.view';

const T0: Date = new Date('2026-10-11T10:00:00.000Z');

function stateOf(patch: Partial<OnboardingState> = {}): OnboardingState {
    return {
        id: 'state-1',
        companyId: 'company-1',
        startedAt: null,
        assetsDoneAt: null,
        assetsSkippedAt: null,
        banksDoneAt: null,
        banksSkippedAt: null,
        completedAt: null,
        dismissedAt: null,
        sampleLoadedAt: null,
        script: null,
        createdAt: T0,
        updatedAt: T0,
        deletedAt: null,
        ...patch
    };
}

function build(domain: Partial<Record<keyof OnboardingStateDomain, unknown>>): {
    application: OnboardingStateApplication;
    log: Record<'started' | 'stepSettled' | 'closed' | 'pendingResolved', ReturnType<typeof vi.fn>>;
} {
    const log: Record<'started' | 'stepSettled' | 'closed' | 'pendingResolved', ReturnType<typeof vi.fn>> = {
        pendingResolved: vi.fn(),
        started: vi.fn(),
        stepSettled: vi.fn(),
        closed: vi.fn()
    };
    const application: OnboardingStateApplication = new OnboardingStateApplication(
        domain as unknown as OnboardingStateDomain,
        log as unknown as OnboardingLogService,
        {
            viewOf: async (current: OnboardingState): Promise<OnboardingStateView> =>
                Promise.resolve(viewOf(current, true, new Map<PendingFact, number | null>()))
        } as unknown as OnboardingStateViewService
    );
    return { application, log };
}

describe('OnboardingStateApplication', () => {
    it('monta a visão com status derivado e carimbos em ISO', async () => {
        const { application } = build({
            current: vi.fn().mockResolvedValue(stateOf({ startedAt: T0, assetsDoneAt: T0, sampleLoadedAt: T0 }))
        });

        await expect(application.current()).resolves.toEqual({
            status: 'banks',
            startedAt: T0.toISOString(),
            steps: {
                assets: { doneAt: T0.toISOString(), skippedAt: null },
                banks: { doneAt: null, skippedAt: null }
            },
            completedAt: null,
            dismissedAt: null,
            sample: { active: true, available: true },
            script: null
        });
    });

    it('expõe onde a conversa do roteiro está, sem as falas', async () => {
        const script: OnboardingState['script'] = {
            version: 1,
            status: 'done',
            step: 'summary',
            plan: [],
            chosen: true,
            modules: { portfolio: true, spending: false },
            pending: [{ key: 'setup.sources', label: 'Trazer os investimentos' }],
            offered: null
        };
        const { application } = build({ current: vi.fn().mockResolvedValue(stateOf({ completedAt: T0, script })) });

        await expect(application.current()).resolves.toMatchObject({
            status: 'closed',
            script: {
                status: 'done',
                step: 'done',
                remainingSteps: 0,
                pending: [{ key: 'setup.sources', label: 'Investimentos: trazer os investimentos', automatic: true }]
            }
        });
    });

    it('"Já resolvi" loga só quando a pendência saiu da lista', async () => {
        const removed = build({ resolvePending: vi.fn().mockResolvedValue({ state: stateOf(), removed: true }) });
        await removed.application.resolvePending('portfolio.c6');
        expect(removed.log.pendingResolved).toHaveBeenCalledWith('portfolio.c6');

        const unchanged = build({ resolvePending: vi.fn().mockResolvedValue({ state: stateOf(), removed: false }) });
        await unchanged.application.resolvePending('portfolio.c6');
        expect(unchanged.log.pendingResolved).not.toHaveBeenCalled();
    });

    it('start loga só na primeira vez', async () => {
        const first = build({
            current: vi.fn().mockResolvedValue(stateOf()),
            start: vi.fn().mockResolvedValue(stateOf({ startedAt: T0 }))
        });
        await first.application.start();
        expect(first.log.started).toHaveBeenCalledTimes(1);

        const again = build({
            current: vi.fn().mockResolvedValue(stateOf({ startedAt: T0 })),
            start: vi.fn().mockResolvedValue(stateOf({ startedAt: T0 }))
        });
        await again.application.start();
        expect(again.log.started).not.toHaveBeenCalled();
    });

    it('registra o desfecho da etapa', async () => {
        const { application, log } = build({
            complete: vi.fn().mockResolvedValue(stateOf({ assetsDoneAt: T0 })),
            skip: vi.fn().mockResolvedValue(stateOf({ banksSkippedAt: T0 }))
        });

        await application.completeStep('assets');
        await application.skipStep('banks');

        expect(log.stepSettled).toHaveBeenNthCalledWith(1, 'assets', 'done');
        expect(log.stepSettled).toHaveBeenNthCalledWith(2, 'banks', 'skipped');
    });

    it('fecha medindo o tempo desde a criação e não repete a métrica ao refechar', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(T0.getTime() + 90_000));
        const open = build({
            current: vi.fn().mockResolvedValue(stateOf()),
            close: vi.fn().mockResolvedValue(stateOf({ completedAt: T0 }))
        });
        const view = await open.application.finish();
        expect(view.status).toBe('closed');
        expect(open.log.closed).toHaveBeenCalledWith('finished', 90);

        const closed = build({
            current: vi.fn().mockResolvedValue(stateOf({ dismissedAt: T0 })),
            close: vi.fn().mockResolvedValue(stateOf({ dismissedAt: T0 }))
        });
        await closed.application.dismiss();
        expect(closed.log.closed).not.toHaveBeenCalled();
        vi.useRealTimers();
    });
});
