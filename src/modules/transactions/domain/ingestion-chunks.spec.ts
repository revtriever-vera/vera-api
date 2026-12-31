import { describe, expect, it } from 'vitest';
import { chunkForIngestion } from './ingestion-chunks';
import { PreparedTransaction } from './transactions.types';

function prepared(externalId: string, date: string, amountMinor: number): PreparedTransaction {
    return {
        externalId,
        date,
        amountMinor,
        description: 'COMPRA',
        normalizedDescription: 'COMPRA',
        counterpartyName: null,
        counterpartyKey: null,
        providerCategoryId: null,
        installmentNumber: null,
        installmentTotal: null,
        chosenCategoryId: null
    };
}

describe('chunkForIngestion', () => {
    it('mantém no mesmo pedaço itens do mesmo valor em datas que podem interagir no pareamento e ordena cada pedaço por data', () => {
        const items: PreparedTransaction[] = [
            prepared('a', '2026-09-01', -9000),
            prepared('b', '2026-09-02', -8000),
            prepared('cafe', '2026-09-11', -5000),
            prepared('mercado', '2026-09-12', -5000),
            prepared('c', '2026-09-05', -1000)
        ];

        const chunks: PreparedTransaction[][] = chunkForIngestion(items, 3);

        expect(chunks.map((chunk) => chunk.map((item) => item.externalId))).toEqual([['a', 'b', 'cafe', 'mercado'], ['c']]);
    });

    it('divide em pedaços de tamanho fixo quando o mesmo valor tem só um dia, e separa valores distantes em data', () => {
        const sameDay: PreparedTransaction[] = Array.from({ length: 7 }, (_, index: number) =>
            prepared(`d-${String(index)}`, '2026-09-10', -5000)
        );
        const farDates: PreparedTransaction[] = [
            prepared('early', '2026-09-01', -5000),
            prepared('mid', '2026-09-05', -5000),
            prepared('late', '2026-09-10', -5000)
        ];

        expect(chunkForIngestion(sameDay, 3).map((chunk) => chunk.length)).toEqual([3, 3, 1]);
        expect(chunkForIngestion(farDates, 2).map((chunk) => chunk.map((item) => item.externalId))).toEqual([['early', 'mid'], ['late']]);
        expect(chunkForIngestion([], 3)).toEqual([]);
    });
});
