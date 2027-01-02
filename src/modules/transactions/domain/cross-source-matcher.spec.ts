import { describe, expect, it } from 'vitest';
import { CandidatePool, MatchCandidate } from './cross-source-matcher';
import { CONFIDENT_AFFINITY } from './description-affinity';

function candidate(
    id: string,
    date: string,
    amountMinor: number,
    normalizedDescription: string = 'COMPRA',
    createdAt: string = '2026-10-01T10:00:00.000Z'
): MatchCandidate {
    return { id, amountMinor, date, createdAt: new Date(createdAt), normalizedDescription };
}

describe('CandidatePool', () => {
    it('mesmo valor com data +1 casa e com data +2 não casa', () => {
        const pool: CandidatePool = new CandidatePool([candidate('a', '2026-09-10', -5000)]);

        expect(pool.take({ amountMinor: -5000, date: '2026-09-12', normalizedDescription: 'COMPRA' })).toBeNull();
        expect(pool.take({ amountMinor: -5000, date: '2026-09-11', normalizedDescription: 'COMPRA' })?.id).toBe('a');
    });

    it('valor diferente nunca casa', () => {
        const pool: CandidatePool = new CandidatePool([candidate('a', '2026-09-10', -5000)]);

        expect(pool.take({ amountMinor: -5001, date: '2026-09-10', normalizedDescription: 'COMPRA' })).toBeNull();
        expect(pool.take({ amountMinor: 5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })).toBeNull();
    });

    it('com duas candidatas de mesma descrição vence a de data mais próxima', () => {
        const pool: CandidatePool = new CandidatePool([candidate('far', '2026-09-09', -5000), candidate('near', '2026-09-10', -5000)]);

        expect(pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })?.id).toBe('near');
    });

    it('descrição mais próxima desempata quando rankByAffinity está ligado e é ignorada quando desligado', () => {
        const candidates: MatchCandidate[] = [
            candidate('same-day-other', '2026-09-10', -5000, 'FARMACIA SAO PAULO'),
            candidate('next-day-same', '2026-09-11', -5000, 'UBER TRIP')
        ];
        const byDescription: CandidatePool = new CandidatePool(candidates);
        const byDateOnly: CandidatePool = new CandidatePool(candidates);
        const subject = { amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'UBER TRIP' };

        expect(byDescription.take(subject)?.id).toBe('next-day-same');
        expect(byDateOnly.take(subject, { rankByAffinity: false })?.id).toBe('same-day-other');
    });

    it('no empate de descrição e data vence a mais antiga e, persistindo, o menor id', () => {
        const older: CandidatePool = new CandidatePool([
            candidate('new', '2026-09-10', -5000, 'COMPRA', '2026-10-02T10:00:00.000Z'),
            candidate('old', '2026-09-10', -5000, 'COMPRA', '2026-10-01T10:00:00.000Z')
        ]);
        const sameAge: CandidatePool = new CandidatePool([candidate('b', '2026-09-10', -5000), candidate('a', '2026-09-10', -5000)]);

        expect(older.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })?.id).toBe('old');
        expect(sameAge.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })?.id).toBe('a');
    });

    it('duas compras iguais no mesmo dia casam uma a uma e a sobra não tem par', () => {
        const pool: CandidatePool = new CandidatePool([candidate('a', '2026-09-10', -5000), candidate('b', '2026-09-10', -5000)]);

        const first = pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' });
        const second = pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' });
        const third = pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' });

        expect([first?.id, second?.id]).toEqual(['a', 'b']);
        expect(third).toBeNull();
    });

    it('linha já tomada ou marcada como usada não casa de novo, mas peek não consome', () => {
        const pool: CandidatePool = new CandidatePool([candidate('a', '2026-09-10', -5000), candidate('b', '2026-09-10', -5000)]);

        expect(pool.peek({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })?.id).toBe('a');
        pool.markUsed('a');
        expect(pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })?.id).toBe('b');
        expect(pool.take({ amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'COMPRA' })).toBeNull();
        expect([...pool.usedIds()]).toEqual(['a', 'b']);
    });

    it('minAffinity filtra descrições sem relação e maxDays restringe a distância', () => {
        const pool: CandidatePool = new CandidatePool([
            candidate('other', '2026-09-10', -5000, 'PADARIA ESTRELA'),
            candidate('shifted', '2026-09-11', -5000, 'UBER TRIP')
        ]);

        const subject = { amountMinor: -5000, date: '2026-09-10', normalizedDescription: 'UBER TRIP' };

        expect(pool.take(subject, { maxDays: 0, minAffinity: CONFIDENT_AFFINITY })).toBeNull();
        expect(pool.take(subject, { maxDays: 1, minAffinity: CONFIDENT_AFFINITY })?.id).toBe('shifted');
    });

    it('gasto igual todo dia com períodos que só se sobrepõem em parte mantém as pontas', () => {
        const pool: CandidatePool = new CandidatePool([candidate('d10', '2026-09-10', -500), candidate('d11', '2026-09-11', -500)]);

        expect(pool.take({ amountMinor: -500, date: '2026-09-11', normalizedDescription: 'COMPRA' })?.id).toBe('d11');
        expect(pool.take({ amountMinor: -500, date: '2026-09-12', normalizedDescription: 'COMPRA' })).toBeNull();
    });
});
