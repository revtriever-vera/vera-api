import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { XlsxCell } from '../../../shared/spreadsheet/xlsx';
import { IdUtil } from '../../../shared/utils/id.util';
import { HoldingGroupsService } from '../../portfolio/services/holding-groups.service';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { InvestmentBalancesAccountSpreadsheet } from './investment-balances-account.spreadsheet';

describe('InvestmentBalancesAccountSpreadsheet', () => {
    it('shows the replaced target name and current group for unnamed overrides and skips stale overrides', async () => {
        const activeId = IdUtil.newId();
        const staleId = IdUtil.newId();
        const snapshot = { kind: 'position' as const, quantity: '1000', averagePrice: null };
        const records = [
            {
                balance: {
                    id: IdUtil.newId(),
                    group: 'stocks' as const,
                    currency: 'BRL' as const,
                    source: 'manual' as const,
                    isGroupTotal: false,
                    name: null,
                    bank: null,
                    product: null,
                    uncertain: false,
                    valueMinor: 3_000_000,
                    valueDate: '2027-01-02',
                    replaces: { kind: 'position' as const, id: activeId }
                },
                snapshot
            },
            {
                balance: {
                    id: IdUtil.newId(),
                    group: 'stocks' as const,
                    currency: 'BRL' as const,
                    source: 'manual' as const,
                    isGroupTotal: false,
                    name: null,
                    bank: null,
                    product: null,
                    uncertain: false,
                    valueMinor: 900_000,
                    valueDate: '2027-01-02',
                    replaces: { kind: 'position' as const, id: staleId }
                },
                snapshot
            }
        ];
        const exporter = new InvestmentBalancesAccountSpreadsheet(
            { listRecords: vi.fn().mockResolvedValue(records) } as unknown as InvestmentBalancesDomain,
            {
                listTargets: vi.fn().mockResolvedValue([
                    {
                        kind: 'position',
                        id: activeId,
                        group: 'fixed_income',
                        name: '=Itau Unibanco',
                        symbol: 'ITUB4',
                        snapshot
                    }
                ])
            } as unknown as HoldingGroupsService,
            { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext
        );

        const sheets = await exporter.sheets();

        expect(sheets).toHaveLength(1);
        const rows: (readonly XlsxCell[])[] = [];
        for await (const row of sheets[0]!.rows) {
            rows.push(row);
        }
        expect(rows).toHaveLength(1);
        expect(rows[0]?.[0]).toBe("'=Itau Unibanco");
        expect(rows[0]?.[1]).toBe('Renda fixa');
        expect(rows[0]?.[4]).toBe(30_000);
    });
});
