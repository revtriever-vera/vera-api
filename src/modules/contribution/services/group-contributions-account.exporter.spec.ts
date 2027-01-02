import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupContributionRegistrationsDomain } from '../domain/group-contribution-registrations.domain';
import { GroupContributionsAccountExporter } from './group-contributions-account.exporter';

const runs: AppContextData[] = [];

describe('GroupContributionsAccountExporter', () => {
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

    it('exporta os aportes registrados da company pedida dentro do contexto dela', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const item = {
            requestId: IdUtil.newId(),
            changeId: IdUtil.newId(),
            currency: 'BRL' as const,
            amountMinor: 120_000,
            valueDate: '2027-01-02',
            totalBeforeMinor: 6_240_000,
            totalAfterMinor: 6_360_000,
            allocations: [{ group: 'stocks' as const, amountMinor: 120_000, balanceId: IdUtil.newId() }],
            createdAt: '2027-01-02T10:00:00.000Z',
            undoneAt: null
        };
        const listForExport = vi.fn().mockResolvedValue([item]);
        const exporter = new GroupContributionsAccountExporter({ listForExport } as unknown as GroupContributionRegistrationsDomain);

        const exported = await exporter.exportAll(companyId);

        expect(runs.map((entry) => entry.companyId)).toEqual([companyId]);
        expect(listForExport).toHaveBeenCalledTimes(1);
        expect(exported).toEqual({ registrations: [item] });
    });
});
