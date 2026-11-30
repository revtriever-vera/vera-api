import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTitle, seriesOf, weekdayPoints } from '../../../../test/support/fixed-income-fixtures';
import { FixedIncomeTitleDomain } from '../domain/fixed-income-title.domain';
import { IndexSeriesDomain } from '../domain/index-series.domain';
import { FixedIncomeCurveFactorService, TitleCurveFactors } from './fixed-income-curve-factor.service';

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('FixedIncomeCurveFactorService', () => {
    it('lê só o banco: os títulos pedidos e a curva, uma vez, sem chamada externa', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const listReal: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([makeTitle({ id: 'a' }), makeTitle({ id: 'b' })]);
        const loadCurveSeries: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValue(seriesOf(weekdayPoints('2025-01-02', '2025-02-10', '0.04')));
        const service: FixedIncomeCurveFactorService = new FixedIncomeCurveFactorService(
            { listReal } as unknown as FixedIncomeTitleDomain,
            { loadCurveSeries } as unknown as IndexSeriesDomain
        );

        const found: TitleCurveFactors = await service.factorsOf(['a'], ['2025-01-10', '2025-01-17'], '2025-02-05');

        expect([...found.keys()]).toEqual(['a']);
        expect(found.get('a')?.length).toBe(2);
        expect(loadCurveSeries).toHaveBeenCalledTimes(1);
        expect(fetchMock).not.toHaveBeenCalled();
        expect((await service.factorsOf([], ['2025-01-10'], '2025-02-05')).size).toBe(0);
    });
});
