import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { HeldDocumentsFeedService } from '../../portfolio-watch/services/held-documents-feed.service';
import { MonthlyReviewPostsService } from '../../portfolio-watch/services/monthly-review-posts.service';
import { SustainCoverageHistoryService } from '../../self-sustain/services/sustain-coverage-history.service';
import { StudyFeedService } from '../../study/services/study-feed.service';
import { encodeFeedCursor } from '../domain/learn-feed-cursor';
import { LearnFeedPageQuery } from '../domain/learn-feed-query.types';
import { LearnFeedLogService } from '../services/learn-feed-log.service';
import { LearnFeedApplication } from './learn-feed.application';

const QUERY: LearnFeedPageQuery = { cursor: null, limit: 20, search: null, filter: 'all', holder: ANY_HOLDER };

function rig(portfolio: boolean = true, spending: boolean = true) {
    const read = vi.fn().mockResolvedValue([]);
    const coverage = vi.fn().mockResolvedValue(new Map([['2026-10', 537]]));
    const reviews = vi.fn().mockResolvedValue([]);
    const study = vi.fn().mockResolvedValue({ suggestions: [], materials: [] });
    const served = vi.fn();
    const application: LearnFeedApplication = new LearnFeedApplication(
        { read, notice: () => 'aviso' } as unknown as HeldDocumentsFeedService,
        { read: reviews } as unknown as MonthlyReviewPostsService,
        { read: study } as unknown as StudyFeedService,
        { current: vi.fn().mockResolvedValue({ portfolio, spending }) } as unknown as AccountModulesService,
        { ofMonths: coverage } as unknown as SustainCoverageHistoryService,
        { served } as unknown as LearnFeedLogService
    );
    return { application, read, reviews, study, served, coverage };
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

    it('merges the monthly posts with the documents newest first, cut at one more than the page', async () => {
        const { application, read, reviews } = rig();
        read.mockResolvedValue([
            { id: 'd2', date: '2026-11-20T10:00:00.000Z', symbol: 'PETR4' },
            { id: 'd1', date: '2026-10-05T10:00:00.000Z', symbol: 'PETR4' }
        ]);
        reviews.mockResolvedValue([
            { id: 'r2', month: '2026-11', date: '2026-12-01T08:00:00.000Z', topMover: null },
            { id: 'r1', month: '2026-10', date: '2026-11-01T08:00:00.000Z', topMover: { symbol: 'X', variationPct: 3 } }
        ]);

        const page = await application.page({ ...QUERY, filter: 'assets', limit: 3 });

        expect(page.items.map((item) => `${item.type}:${item.id}`)).toEqual(['review:r2', 'document:d2', 'review:r1']);
        expect(reviews).toHaveBeenCalledWith({ before: null, search: null, limit: 4 });
        expect(page.nextCursor).not.toBeNull();
    });

    it('leaves the monthly posts out for a holder other than any', async () => {
        const all = rig();
        await all.application.page({ ...QUERY, holder: { kind: 'all' } });
        const person = rig();
        await person.application.page({ ...QUERY, holder: { kind: 'person', userId: 'u1' } });

        expect(all.reviews).not.toHaveBeenCalled();
        expect(person.reviews).not.toHaveBeenCalled();
        expect(all.read).toHaveBeenCalledTimes(1);
    });

    it('puts the coverage of the month on the monthly post, null for a month without it or with Spending off', async () => {
        const on = rig();
        const off = rig(true, false);
        const posts = [
            { id: 'r2', month: '2026-11', date: '2026-12-01T08:00:00.000Z', topMover: null },
            { id: 'r1', month: '2026-10', date: '2026-11-01T08:00:00.000Z', topMover: null }
        ];
        on.reviews.mockResolvedValue(posts);
        off.reviews.mockResolvedValue(posts);

        const withSpending = await on.application.page({ ...QUERY, filter: 'assets' });
        const withoutSpending = await off.application.page({ ...QUERY, filter: 'assets' });

        expect(withSpending.items.map((item) => ('sustainCoveragePct' in item ? item.sustainCoveragePct : 'none'))).toEqual([null, 5.37]);
        expect(on.coverage).toHaveBeenCalledWith(['2026-11', '2026-10']);
        expect(withoutSpending.items.map((item) => ('sustainCoveragePct' in item ? item.sustainCoveragePct : 'none'))).toEqual([
            null,
            null
        ]);
        expect(off.coverage).not.toHaveBeenCalled();
    });
});
