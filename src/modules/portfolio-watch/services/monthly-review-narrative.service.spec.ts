import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { MonthlyReviewSummaryService } from '../../ai-assistant/services/monthly-review-summary.service';
import { ClassDisplayNameService } from '../../allocation/services/class-display-name.service';
import { ClassReaderService } from '../../allocation/services/class-reader.service';
import { MonthlyReviewNarrativeService } from './monthly-review-narrative.service';

function make() {
    const storedOf = vi.fn().mockResolvedValue({ paragraphs: ['Um.', 'Dois.'], generatedAt: new Date() });
    const paragraphsOf = vi.fn().mockResolvedValue(['Um.']);
    const service: MonthlyReviewNarrativeService = new MonthlyReviewNarrativeService(
        { storedOf, paragraphsOf } as unknown as MonthlyReviewSummaryService,
        { listForCompany: vi.fn().mockResolvedValue([{ id: 'c1', systemKey: 'acoes_br', name: null }]) } as unknown as ClassReaderService,
        { nameOf: vi.fn().mockReturnValue('Ações Brasil') } as unknown as ClassDisplayNameService,
        { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext
    );
    return { service, storedOf, paragraphsOf };
}

describe('MonthlyReviewNarrativeService', () => {
    it('devolve os parágrafos guardados separados por linha em branco, em qualquer plano', async () => {
        expect(await make().service.storedOf('2026-10')).toBe('Um.\n\nDois.');
    });

    it('sem texto guardado devolve nulo', async () => {
        const { service, storedOf } = make();
        storedOf.mockResolvedValue(null);

        expect(await service.storedOf('2026-10')).toBeNull();
    });

    it('passa à IA a revisão com os nomes das classes da conta', async () => {
        const { service, paragraphsOf } = make();

        await service.paragraphsOf({ month: '2026-10' } as never);

        expect(paragraphsOf).toHaveBeenCalledWith({
            review: { month: '2026-10' },
            labels: [{ classId: 'c1', systemKey: 'acoes_br', displayName: 'Ações Brasil' }]
        });
    });
});
