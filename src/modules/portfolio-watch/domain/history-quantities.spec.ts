import { describe, expect, it } from 'vitest';
import { assetQuantityOn, lineQuantityOn } from './history-quantities';
import { HolderLine, QuantityOperation } from './history-rebuild.types';

function op(kind: string, tradeDate: string, quantity: string, lineNumber: number = 1): QuantityOperation {
    return { kind, tradeDate, lineNumber, quantity };
}

const IMPORTED_TODAY: string = '2026-11-28';

describe('quantidade reconstruída de cada mês', () => {
    const operations: QuantityOperation[] = [
        op('buy', '2024-01-10', '100'),
        op('sell', '2024-03-05', '30'),
        op('split', '2024-05-02', '2'),
        op('reverse_split', '2024-08-01', '4'),
        op('bonus', '2024-10-15', '5'),
        op('buy', '2024-12-20', '10')
    ];
    const line: HolderLine = { quantity: '50', createdOn: IMPORTED_TODAY, operations };

    it.each([
        ['2023-12-31', '0'],
        ['2024-01-31', '100'],
        ['2024-03-31', '70'],
        ['2024-05-31', '140'],
        ['2024-08-31', '35'],
        ['2024-10-31', '40'],
        ['2024-12-31', '50']
    ])('em %s a quantidade é %s, desfazendo compra, venda, desdobro, grupamento e bonificação', (date: string, expected: string) => {
        expect(lineQuantityOn(line, date)).toEqual({ quantity: expected, notClosing: false });
    });

    it('a partir da criação da posição a âncora é a posição de hoje menos as operações depois da data', () => {
        const anchored: HolderLine = { quantity: '50', createdOn: '2024-01-01', operations };

        expect(lineQuantityOn(anchored, '2024-08-31')).toEqual({ quantity: '35', notClosing: false });
        expect(lineQuantityOn(anchored, '2026-10-31')).toEqual({ quantity: '50', notClosing: false });
    });

    it('a quantidade sem operação só entra a partir do mês em que a posição foi criada', () => {
        const manual: HolderLine = { quantity: '10', createdOn: '2026-09-27', operations: [] };

        expect(lineQuantityOn(manual, '2026-08-31')).toEqual({ quantity: '0', notClosing: false });
        expect(lineQuantityOn(manual, '2026-09-30')).toEqual({ quantity: '10', notClosing: false });
    });

    it('a venda sem a compra correspondente fica zero e marca que não fecha', () => {
        const broken: HolderLine = { quantity: '0', createdOn: IMPORTED_TODAY, operations: [op('sell', '2025-02-10', '20')] };

        expect(lineQuantityOn(broken, '2025-02-28')).toEqual({ quantity: '0', notClosing: true });
        expect(lineQuantityOn(broken, '2025-01-31')).toEqual({ quantity: '0', notClosing: false });
    });

    it('a falta de compra ancorada na posição de hoje também marca que não fecha', () => {
        const anchored: HolderLine = { quantity: '10', createdOn: '2020-01-01', operations: [op('buy', '2025-02-10', '30')] };

        expect(lineQuantityOn(anchored, '2025-01-31')).toEqual({ quantity: '0', notClosing: true });
    });

    it('soma os titulares do mesmo ativo e propaga o não fecha', () => {
        const first: HolderLine = { quantity: '10', createdOn: IMPORTED_TODAY, operations: [op('buy', '2025-01-10', '10')] };
        const second: HolderLine = { quantity: '0', createdOn: IMPORTED_TODAY, operations: [op('sell', '2025-01-12', '5')] };

        expect(assetQuantityOn([first, second], '2025-01-31')).toEqual({ quantity: '10', notClosing: true });
    });

    it('ordena pelo dia e pela linha, mesmo quando as operações chegam fora de ordem', () => {
        const unordered: HolderLine = {
            quantity: '5',
            createdOn: IMPORTED_TODAY,
            operations: [op('sell', '2025-01-10', '5', 2), op('buy', '2025-01-10', '10', 1)]
        };

        expect(lineQuantityOn(unordered, '2025-01-10')).toEqual({ quantity: '5', notClosing: false });
    });
});
