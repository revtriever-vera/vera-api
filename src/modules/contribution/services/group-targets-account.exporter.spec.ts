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

    it('exporta a divisão ativa e a mudança pendente dentro do contexto da company pedida', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const changeId = IdUtil.newId();
        const exporter = new GroupTargetsAccountExporter({
            findCurrent: vi.fn().mockResolvedValue({ targets: ITEMS, updatedAt: '2027-01-02T10:00:00.000Z' }),
            pendingChange: vi.fn().mockResolvedValue({ changeId, kind: 'empty' })
        } as unknown as GroupTargetsDomain);

        const exported = await exporter.exportAll(companyId);

        expect(runs.map((entry) => entry.companyId)).toEqual([companyId]);
        expect(exported).toEqual({
            targets: ITEMS,
            updatedAt: '2027-01-02T10:00:00.000Z',
            pendingChange: { changeId, kind: 'empty' }
        });
    });

    it('exporta tudo nulo quando a company não escolheu divisão', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const exporter = new GroupTargetsAccountExporter({
            findCurrent: vi.fn().mockResolvedValue(null),
            pendingChange: vi.fn().mockResolvedValue(null)
        } as unknown as GroupTargetsDomain);

        await expect(exporter.exportAll(companyId)).resolves.toEqual({
            targets: null,
            updatedAt: null,
            pendingChange: null
        });
    });
});
