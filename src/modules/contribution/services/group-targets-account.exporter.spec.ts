import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem } from '../domain/group-targets.types';
import { GroupTargetsAccountExporter } from './group-targets-account.exporter';

const runs: AppContextData[] = [];

const ITEMS: GroupTargetItem[] = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
];

describe('GroupTargetsAccountExporter', () => {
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

    it('exporta a divisão ativa e a mudança pendente em uma única leitura dentro do contexto da company pedida', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const changeId = IdUtil.newId();
        const snapshot = {
            targets: ITEMS,
            updatedAt: '2027-01-02T10:00:00.000Z',
            pendingChange: { changeId, kind: 'empty' as const }
        };
        const findCurrentForExport = vi.fn().mockResolvedValue(snapshot);
        const exporter = new GroupTargetsAccountExporter({ findCurrentForExport } as unknown as GroupTargetsDomain);

        const exported = await exporter.exportAll(companyId);

        expect(runs.map((entry) => entry.companyId)).toEqual([companyId]);
        expect(findCurrentForExport).toHaveBeenCalledTimes(1);
        expect(exported).toEqual(snapshot);
    });

    it('exporta tudo nulo quando a company não escolheu divisão', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const empty = { targets: null, updatedAt: null, pendingChange: null };
        const exporter = new GroupTargetsAccountExporter({
            findCurrentForExport: vi.fn().mockResolvedValue(empty)
        } as unknown as GroupTargetsDomain);

        await expect(exporter.exportAll(companyId)).resolves.toEqual(empty);
    });
});
