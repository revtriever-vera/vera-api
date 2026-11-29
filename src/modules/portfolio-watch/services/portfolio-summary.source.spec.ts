import { describe, expect, it, vi } from 'vitest';
import { FixedIncomeCompaniesService } from '../../fixed-income/services/fixed-income-companies.service';
import { SummaryLine, SummaryRequest } from '../../notices/services/weekly-summary-source.port';
import { InvestmentOperationsReaderService } from '../../positions/services/investment-operations-reader.service';
import { PositionReaderService } from '../../positions/services/position-reader.service';
import { AgendaItem } from '../domain/portfolio-agenda.types';
import { ChangeItem } from '../domain/portfolio-changes.types';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { PortfolioAgendaService } from './portfolio-agenda.service';
import { PortfolioChangesReaderService } from './portfolio-changes-reader.service';
import { PortfolioActivitySummarySource, PortfolioSummarySource } from './portfolio-summary.source';

const REQUEST: SummaryRequest = {
    companyId: 'c1',
    date: '2026-11-23',
    timeZone: 'America/Sao_Paulo',
    locale: 'pt-BR',
    now: new Date('2026-11-23T12:30:00Z')
};

function agendaItem(overrides: Partial<AgendaItem>): AgendaItem {
    return {
        id: 'i',
        kind: 'dividend',
        assetId: null,
        holdingId: null,
        name: 'ITUB4',
        date: '2026-11-25',
        exDate: null,
        paymentDate: '2026-11-25',
        eventDate: null,
        amountPerUnit: null,
        currency: 'BRL',
        amountForAccountMinor: 8_420,
        estimated: true,
        documentUrl: null,
        ...overrides
    };
}

function change(relevance: number, title: string): ChangeItem {
    return {
        id: title,
        assetId: 'a',
        symbol: 'ITUB4',
        source: 'cvm_ipe',
        category: 'relevant_fact',
        title,
        kind: null,
        date: '2026-11-20',
        summary: 's',
        summaryAvailable: true,
        relevance,
        weightBps: 100,
        weightLine: null,
        documentUrl: 'https://example.com'
    };
}

function build(operations: (from: string) => { kind: string }[]): {
    source: { linesFor: (request: SummaryRequest) => Promise<SummaryLine[]>; companyIdsWithData: () => Promise<readonly string[]> };
    paidBetween: ReturnType<typeof vi.fn>;
} {
    const paidBetween = vi.fn().mockResolvedValue([{ assetId: 'a', amountMinor: 21_240, currency: 'BRL' }]);
    const glance: PortfolioSummarySource = new PortfolioSummarySource(
        { paidBetween } as unknown as PortfolioIncomeLedgerDomain,
        {
            build: vi.fn().mockResolvedValue([
                agendaItem({}),
                agendaItem({ id: 'late', paymentDate: '2026-12-02', amountForAccountMinor: 99_999 }),
                agendaItem({
                    id: 'm1',
                    kind: 'treasury_maturity',
                    name: 'Tesouro IPCA+ 2029',
                    date: '2026-12-20',
                    paymentDate: null,
                    amountForAccountMinor: 1_240_000
                })
            ])
        } as unknown as PortfolioAgendaService,
        { companyIdsWithRealPositions: vi.fn().mockResolvedValue(['c1', 'c2']) } as unknown as PositionReaderService,
        { companyIdsWithRealTitles: vi.fn().mockResolvedValue(['c2', 'c3']) } as unknown as FixedIncomeCompaniesService
    );
    const activity: PortfolioActivitySummarySource = new PortfolioActivitySummarySource(
        { tradedBetween: vi.fn((from: string) => Promise.resolve(operations(from))) } as unknown as InvestmentOperationsReaderService,
        {
            items: vi.fn().mockResolvedValue([change(3, 'Fato relevante.'), change(1, 'Baixo'), change(2, 'Comunicado')])
        } as unknown as PortfolioChangesReaderService
    );
    const source = {
        linesFor: async (request: SummaryRequest): Promise<SummaryLine[]> => [
            ...(await glance.linesFor(request)),
            ...(await activity.linesFor(request))
        ],
        companyIdsWithData: async (): Promise<readonly string[]> => [
            ...(await glance.companyIdsWithData()),
            ...(await activity.companyIdsWithData())
        ]
    };
    expect([glance.order, activity.order]).toEqual([10, 30]);
    return { source, paidBetween };
}

describe('PortfolioSummarySource', () => {
    it('monta as quatro linhas na ordem do card, sem passar do que está gravado', async () => {
        const { source, paidBetween } = build((from: string) => (from === '2026-08-01' ? [{ kind: 'buy' }] : []));

        const lines: SummaryLine[] = await source.linesFor(REQUEST);

        expect(paidBetween).toHaveBeenCalledWith('2026-11-16', '2026-11-22');
        expect(lines.map((line: SummaryLine): string => line.text)).toEqual([
            'Proventos: R$ 212,40 recebidos na semana passada. Nesta semana, cerca de R$ 84,20.',
            'Vence em até 30 dias: Tesouro IPCA+ 2029 (20/12), cerca de R$ 12.400,00.',
            'Você ainda não aportou em novembro.',
            'Mudou na carteira: ITUB4: Fato relevante; ITUB4: Comunicado.'
        ]);
    });

    it('sem compra nos 3 meses anteriores, ou com compra no mês, não fala de aporte', async () => {
        const never: SummaryLine[] = await build(() => []).source.linesFor(REQUEST);
        const bought: SummaryLine[] = await build(() => [{ kind: 'buy' }]).source.linesFor(REQUEST);

        expect(never.some((line: SummaryLine): boolean => line.text.includes('aportou'))).toBe(false);
        expect(bought.some((line: SummaryLine): boolean => line.text.includes('aportou'))).toBe(false);
    });

    it('as contas com dado são as que têm posição ou título real, sem repetir', async () => {
        expect([...(await build(() => []).source.companyIdsWithData())].sort()).toEqual(['c1', 'c2', 'c3']);
    });
});
