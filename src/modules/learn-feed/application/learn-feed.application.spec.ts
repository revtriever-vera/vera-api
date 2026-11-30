import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { HeldDocumentsFeedService } from '../../portfolio-watch/services/held-documents-feed.service';
import { StudyFeedService } from '../../study/services/study-feed.service';
import { encodeFeedCursor } from '../domain/learn-feed-cursor';
import { LearnFeedPageQuery } from '../domain/learn-feed-query.types';
import { LearnFeedLogService } from '../services/learn-feed-log.service';
import { LearnFeedApplication } from './learn-feed.application';

const QUERY: LearnFeedPageQuery = { cursor: null, limit: 20, search: null, filter: 'all', holder: ANY_HOLDER };

function rig(portfolio: boolean = true) {
    const read = vi.fn().mockResolvedValue([]);
    const study = vi.fn().mockResolvedValue({ suggestions: [], materials: [] });
    const served = vi.fn();
    const application: LearnFeedApplication = new LearnFeedApplication(
        { read, notice: () => 'aviso' } as unknown as HeldDocumentsFeedService,
        { read: study } as unknown as StudyFeedService,
        { current: vi.fn().mockResolvedValue({ portfolio, spending: true }) } as unknown as AccountModulesService,
        { served } as unknown as LearnFeedLogService
    );
    return { application, read, study, served };
}

describe('LearnFeedApplication', () => {
    it('reads one more document than the page, after the cursor, with the search and the holder', async () => {
        const { application, read, study } = rig();
        const cursor: string = encodeFeedCursor({
            version: 1,
            last: { date: '2026-11-20T10:00:00.000Z', id: 'd1' },
            datedDone: false,
            datedOut: 4,
            materialsOut: 1,
            suggested: []
        });

        await application.page({ ...QUERY, cursor, search: 'petr', limit: 10 });

        expect(read).toHaveBeenCalledWith({
            holder: ANY_HOLDER,
            before: { date: '2026-11-20T10:00:00.000Z', id: 'd1' },
            search: 'petr',
            limit: 11
        });
        expect(study).toHaveBeenCalledWith('petr');
    });

    it('does not read documents with Investments off, with filter=study or once they ran out', async () => {
        const off = rig(false);
        await off.application.page(QUERY);
        const studyOnly = rig();
        await studyOnly.application.page({ ...QUERY, filter: 'study' });
        const done = rig();
        await done.application.page({
            ...QUERY,
            cursor: encodeFeedCursor({ version: 1, last: null, datedDone: true, datedOut: 3, materialsOut: 2, suggested: [] })
        });

        expect(off.read).not.toHaveBeenCalled();
        expect(studyOnly.read).not.toHaveBeenCalled();
        expect(done.read).not.toHaveBeenCalled();
    });

    it('does not read the study library with filter=assets, and logs the page without the search text', async () => {
        const { application, study, served } = rig();

        await expect(application.page({ ...QUERY, filter: 'assets', search: 'segredo' })).resolves.toEqual({
            notice: 'aviso',
            items: [],
            nextCursor: null
        });

        expect(study).not.toHaveBeenCalled();
        expect(served).toHaveBeenCalledWith(expect.objectContaining({ filter: 'assets', searched: true, firstPage: true, items: 0 }));
        expect(JSON.stringify(served.mock.calls)).not.toContain('segredo');
    });
});
