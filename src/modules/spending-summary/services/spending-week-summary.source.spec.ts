import { describe, expect, it, vi } from 'vitest';
import { SummaryLine, SummaryRequest } from '../../notices/services/weekly-summary-source.port';
import { CategoryReaderService } from '../../spending-categories/services/category-reader.service';
import { TransactionAggregatesService } from '../../transactions/services/transaction-aggregates.service';
import { TransactionReaderService } from '../../transactions/services/transaction-reader.service';
import { SpendingWeekSummarySource } from './spending-week-summary.source';

const REQUEST: SummaryRequest = {
    companyId: 'c1',
    date: '2026-11-30',
    timeZone: 'America/Sao_Paulo',
    locale: 'pt-BR',
    now: new Date('2026-11-30T12:30:00Z')
};

const DELIVERY = {
    id: 'eat',
    systemKey: 'eating_out',
    name: null,
    icon: 'UtensilsCrossed',
    kind: 'expense',
    flexibility: 'flexible',
    position: 7
};

function build(latest: string | null): {
    source: SpendingWeekSummarySource;
    aggregates: Record<string, ReturnType<typeof vi.fn>>;
    listForCompany: ReturnType<typeof vi.fn>;
} {
    const aggregates = {
        latestRealDateUntil: vi.fn().mockResolvedValue(latest),
        realNetByCategoryBetween: vi.fn().mockResolvedValue([{ categoryId: 'eat', netMinor: -31_000, outflowMinor: -31_000 }]),
        monthlyNetByCategory: vi.fn().mockResolvedValue(
            ['2026-08', '2026-09', '2026-10'].map((month: string) => ({
                month,
                categoryId: 'eat',
                netMinor: -65_000,
                outflowMinor: -65_000,
                outflowCount: 1,
                transactionCount: 1
            }))
        ),
        monthsWithData: vi.fn().mockResolvedValue(['2026-08', '2026-09', '2026-10', '2026-11'])
    };
    const reader = new CategoryReaderService({} as never);
    const listForCompany = vi.fn().mockResolvedValue([DELIVERY]);
    reader.listForCompany = listForCompany;
    const source: SpendingWeekSummarySource = new SpendingWeekSummarySource(
        aggregates as unknown as TransactionAggregatesService,
        { companyIdsWithRealAcrossTenants: vi.fn().mockResolvedValue(['c1']) } as unknown as TransactionReaderService,
        reader
    );
    return { source, aggregates, listForCompany };
}

describe('SpendingWeekSummarySource', () => {
    it('com transação de sexta a domingo, escreve o gasto da semana fechada e a categoria que mais fugiu, com o nome padrão no idioma', async () => {
        const { source, aggregates } = build('2026-11-28');

        const lines: SummaryLine[] = await source.linesFor(REQUEST);

        expect(aggregates['latestRealDateUntil']).toHaveBeenCalledWith('2026-11-29');
        expect(aggregates['realNetByCategoryBetween']).toHaveBeenCalledWith({ fromDate: '2026-11-23', toDate: '2026-11-29' });
        expect(aggregates['monthlyNetByCategory']).toHaveBeenCalledWith({ fromMonth: '2026-08', toMonth: '2026-10' });
        expect(lines.map((line: SummaryLine): string => line.text)).toEqual([
            'Você gastou R$ 310,00 na semana passada. Sua média por semana é R$ 149,60.',
            'Delivery e restaurantes foi o que mais fugiu: R$ 310,00, contra R$ 149,60 de costume.'
        ]);
        expect(source.module).toBe('spending');
        expect(source.order).toBe(21);
    });

    it('sem transação de sexta a domingo da semana fechada, não escreve linha nem lê o resto', async () => {
        const thursday = build('2026-11-26');
        const none = build(null);

        expect(await thursday.source.linesFor(REQUEST)).toEqual([]);
        expect(await none.source.linesFor(REQUEST)).toEqual([]);
        expect(thursday.aggregates['realNetByCategoryBetween']).not.toHaveBeenCalled();
        expect(thursday.listForCompany).not.toHaveBeenCalled();
    });

    it('as contas do backfill são as que têm transação real', async () => {
        expect(await build(null).source.companyIdsWithData()).toEqual(['c1']);
    });
});
