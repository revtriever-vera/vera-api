import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { StudyFacts } from '../domain/study-situation.types';
import { StudyFactsReaderService } from './study-facts-reader.service';
import { StudyLogService } from './study-log.service';
import { StudyPortfolioFactsService } from './study-portfolio-facts.service';
import { StudySpendingFactsService } from './study-spending-facts.service';

interface Mocks {
    readonly portfolio: { [K in keyof StudyPortfolioFactsService]: ReturnType<typeof vi.fn> };
    readonly spending: { [K in keyof StudySpendingFactsService]: ReturnType<typeof vi.fn> };
    readonly logs: { sourceFailed: ReturnType<typeof vi.fn> };
    readonly reader: StudyFactsReaderService;
}

function setup(): Mocks {
    const portfolio: Mocks['portfolio'] = {
        snapshot: vi.fn().mockResolvedValue({
            classes: [{ classId: 'c', systemKey: 'fii', displayName: 'FIIs', shareBps: 4000, targetBps: 700 }],
            holdings: [{ id: 'h1', classId: 'c' }],
            largestDeviation: null
        }),
        issuers: vi.fn().mockResolvedValue([]),
        fgcGroups: vi.fn().mockRejectedValue(new Error('index data missing')),
        maturityItems: vi.fn().mockResolvedValue([{ id: 'h1', name: 'Título', maturityDate: '2027-06-01', daysToMaturity: 180 }])
    };
    const spending: Mocks['spending'] = {
        spending: vi.fn().mockResolvedValue(null),
        goalFacts: vi.fn().mockResolvedValue([{ name: 'Viagem', status: 'behind' }])
    };
    const logs: Mocks['logs'] = { sourceFailed: vi.fn() };
    const context: AppContext = { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext;
    const reader: StudyFactsReaderService = new StudyFactsReaderService(
        portfolio as unknown as StudyPortfolioFactsService,
        spending as unknown as StudySpendingFactsService,
        context,
        logs as unknown as StudyLogService
    );
    return { portfolio, spending, logs, reader };
}

describe('StudyFactsReaderService', () => {
    it('um leitor que falha vira null, é logado pela fonte e os outros respondem', async () => {
        const mocks: Mocks = setup();

        const facts: StudyFacts = await mocks.reader.read({ portfolio: true, spending: true });

        expect(facts.fgcGroups).toBeNull();
        expect(mocks.logs.sourceFailed).toHaveBeenCalledWith('fgc', expect.any(Error));
        expect(facts.maturities).toEqual([{ name: 'Título', maturityDate: '2027-06-01', daysToMaturity: 180, classKey: 'fii' }]);
        expect(facts.goals).toEqual([{ name: 'Viagem', status: 'behind' }]);
    });

    it('módulo desligado não é lido', async () => {
        const mocks: Mocks = setup();

        const facts: StudyFacts = await mocks.reader.read({ portfolio: false, spending: true });

        expect(mocks.portfolio.snapshot).not.toHaveBeenCalled();
        expect(mocks.portfolio.fgcGroups).not.toHaveBeenCalled();
        expect(mocks.portfolio.maturityItems).not.toHaveBeenCalled();
        expect(facts.portfolio).toBeNull();
        expect(facts.maturities).toBeNull();
        expect(mocks.spending.goalFacts).toHaveBeenCalled();
    });

    it('com os dois módulos desligados, nem os objetivos são lidos', async () => {
        const mocks: Mocks = setup();

        await mocks.reader.read({ portfolio: false, spending: false });

        expect(mocks.spending.goalFacts).not.toHaveBeenCalled();
        expect(mocks.spending.spending).not.toHaveBeenCalled();
    });
});
