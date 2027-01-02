import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { InvestmentBalancesAccountExporter } from './investment-balances-account.exporter';
import { InvestmentBalancesService } from './investment-balances.service';

const runs: AppContextData[] = [];

describe('InvestmentBalancesAccountExporter', () => {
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

    it('exports effective balances with current target groups alongside the pending change inside the company context', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const balance = {
            id: IdUtil.newId(),
            group: 'fixed_income' as const,
            currency: 'BRL' as const,
            source: 'manual' as const,
            isGroupTotal: false,
            name: null,
            bank: null,
            product: null,
            uncertain: false,
            valueMinor: 3_000_000,
            valueDate: '2027-01-02',
            replaces: { kind: 'position' as const, id: IdUtil.newId() }
        };
        const pendingChange = { balanceId: balance.id, kind: 'insert' as const, replacedIds: [] };
        const list = vi.fn().mockResolvedValue([balance]);
        const domainPending = vi.fn().mockResolvedValue(pendingChange);
        const exporter = new InvestmentBalancesAccountExporter(
            { pendingChange: domainPending } as unknown as InvestmentBalancesDomain,
            { list } as unknown as InvestmentBalancesService
        );

        const exported = await exporter.exportAll(companyId);

        expect(runs.map((entry) => entry.companyId)).toEqual([companyId]);
        expect(list).toHaveBeenCalledTimes(1);
        expect(exported).toEqual({ balances: [balance], pendingChange });
    });
});
