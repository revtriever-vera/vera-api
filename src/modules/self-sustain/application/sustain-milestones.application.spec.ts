import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { SustainCoverageMonthDomain } from '../domain/sustain-coverage-month.domain';
import { Sustain } from '../domain/sustain.types';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainReaderService } from '../services/sustain-reader.service';
import { SustainMilestonesApplication } from './sustain-milestones.application';

const COMPANY: string = '0199b5b8-1c2d-7000-8000-000000000001';
const NOW: Date = new Date('2026-11-01T08:00:00Z');

function sustainOf(totalBps: number | null, sample: boolean = false): Sustain {
    return {
        state: totalBps === null ? 'needs_spending_data' : 'ready',
        rateBps: 400,
        currency: 'BRL',
        portfolio: { totalMinor: 1, asOf: '2026-11-01', missingQuotes: 0, hasSample: sample },
        sustainable: null,
        spending: null,
        coverage: totalBps === null ? null : { totalBps, fixedBps: null },
        target: null,
        income: null
    };
}

function rig(sustain: Sustain, stored: { coverage?: number; last?: number | null } = {}) {
    ContextHolder.set({ get: () => ({}), run: (_context: unknown, fn: () => Promise<unknown>) => fn() } as unknown as AppContext);
    const months = {
        record: vi.fn().mockImplementation((_month: string, bps: number) => Promise.resolve(stored.coverage ?? bps)),
        lastMilestoneBps: vi.fn().mockResolvedValue(stored.last ?? null),
        markMilestone: vi.fn().mockResolvedValue(undefined)
    };
    const raise = vi.fn().mockResolvedValue({ raised: 1, skipped: 0 });
    const application: SustainMilestonesApplication = new SustainMilestonesApplication(
        { read: vi.fn().mockResolvedValue(sustain) } as unknown as SustainReaderService,
        months as unknown as SustainCoverageMonthDomain,
        { raise } as unknown as NoticeCenterService,
        { todayInCompany: vi.fn().mockResolvedValue('2026-11-01') } as unknown as CompanyTimezoneService,
        { milestoneEvaluated: vi.fn() } as unknown as SustainLogService
    );
    return { application, months, raise };
}

describe('marco da cobertura quando o Raio-X do mês fica guardado', () => {
    it('guarda a cobertura do mês e avisa no sino o marco mais alto que passou, uma vez', async () => {
        const { application, months, raise } = rig(sustainOf(5_300), { last: 1_000 });

        expect(await application.recordMonth(COMPANY, '2026-10', NOW)).toBe('notified');

        expect(months.record).toHaveBeenCalledWith('2026-10', 5_300);
        expect(raise).toHaveBeenCalledWith(COMPANY, {
            type: 'self_sustain_milestone',
            key: 'vera:self_sustain_milestone:5000',
            data: { milestoneBps: '5000' },
            expiresOn: '2026-12-01'
        });
        expect(months.markMilestone).toHaveBeenCalledWith('2026-10', 5_000);
    });

    it('uma nova tentativa lê o número guardado, não o de agora', async () => {
        const { application, raise } = rig(sustainOf(1_100), { coverage: 900 });

        expect(await application.recordMonth(COMPANY, '2026-10', NOW)).toBe('unchanged');
        expect(raise).not.toHaveBeenCalled();
    });

    it('sem marco novo guarda o mês e não avisa', async () => {
        const { application, months, raise } = rig(sustainOf(2_400), { last: 1_000 });

        expect(await application.recordMonth(COMPANY, '2026-10', NOW)).toBe('unchanged');
        expect(months.record).toHaveBeenCalled();
        expect(raise).not.toHaveBeenCalled();
        expect(months.markMilestone).not.toHaveBeenCalled();
    });

    it('sem cobertura (módulo desligado, sem dado) ou com dado de exemplo não guarda nem avisa', async () => {
        const notReady = rig(sustainOf(null));
        const sample = rig(sustainOf(5_000, true));

        expect(await notReady.application.recordMonth(COMPANY, '2026-10', NOW)).toBe('not_ready');
        expect(await sample.application.recordMonth(COMPANY, '2026-10', NOW)).toBe('sample');
        expect(notReady.months.record).not.toHaveBeenCalled();
        expect(sample.months.record).not.toHaveBeenCalled();
        expect(sample.raise).not.toHaveBeenCalled();
    });
});
