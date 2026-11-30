import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { StudyFacts } from '../domain/study-situation.types';
import { StudyFactsReaderService } from './study-facts-reader.service';
import { StudyFeedReading, StudyFeedService } from './study-feed.service';
import { StudySuggestionsService } from './study-suggestions.service';

const FACTS: StudyFacts = { portfolio: null, issuers: null, fgcGroups: null, maturities: null, spending: null, cuts: null, goals: null };

function rig(modules: { portfolio: boolean; spending: boolean }) {
    const read = vi.fn().mockResolvedValue(FACTS);
    const fromFacts = vi.fn().mockReturnValue([{ trigger: 'goal_behind', classKey: null, reason: 'r', material: { id: 'x' } }]);
    const service: StudyFeedService = new StudyFeedService(
        { current: vi.fn().mockResolvedValue(modules) } as unknown as AccountModulesService,
        { read } as unknown as StudyFactsReaderService,
        { fromFacts } as unknown as StudySuggestionsService,
        { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext
    );
    return { service, read, fromFacts };
}

describe('StudyFeedService', () => {
    it('without search, reads the facts once for the suggestions and the order', async () => {
        const { service, read, fromFacts } = rig({ portfolio: true, spending: true });

        const reading: StudyFeedReading = await service.read(null);

        expect(read).toHaveBeenCalledTimes(1);
        expect(fromFacts).toHaveBeenCalledWith({ portfolio: true, spending: true }, FACTS);
        expect(reading.suggestions).toHaveLength(1);
        expect(reading.materials).toHaveLength(38);
        expect(reading.materials.find((item) => item.id === 'b3-fiis')?.imageUrl).toMatch(/^https:\/\/cdn\.borainvestir\.b3\.com\.br\//);
    });

    it('with search, returns only the matching visible materials, without facts nor suggestions', async () => {
        const { service, read } = rig({ portfolio: false, spending: true });

        const reading: StudyFeedReading = await service.read('orçamento');

        expect(read).not.toHaveBeenCalled();
        expect(reading.suggestions).toEqual([]);
        expect(reading.materials.length).toBeGreaterThan(0);
        expect(reading.materials.every((item) => ['orcamento', 'dividas', 'reserva', 'objetivos'].includes(item.theme))).toBe(true);
    });
});
