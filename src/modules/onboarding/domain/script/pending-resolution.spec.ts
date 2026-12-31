import { describe, expect, it } from 'vitest';
import type { PendingFact } from '../../services/onboarding-pending-fact.port';
import { factsToMeasure, PendingCounts, resolvePending } from './pending-resolution';
import { PendingItem } from './script.types';

function counts(entries: [PendingFact, number | null][]): PendingCounts {
    return new Map<PendingFact, number | null>(entries);
}

const C6: PendingItem = { key: 'portfolio.c6', label: 'Investimentos: cadastrar o C6 Global Invest à mão' };
const TARGET: PendingItem = { key: 'portfolio.target', label: 'Investimentos: definir a carteira-alvo' };
const OLD_TARGET: PendingItem = { key: 'setup.target', label: 'Configuração: Carteira-alvo' };
const OLD_STATEMENT: PendingItem = { key: 'setup.statement', label: 'Configuração: Extrato do banco' };
const UNCATEGORIZED: PendingItem = { key: 'spending.uncategorized', label: 'Gastos: revisar 12 transações sem categoria' };

describe('resolvePending', () => {
    it('mede só os fatos das pendências que estão na lista', () => {
        expect([...factsToMeasure([C6])]).toEqual([]);
        expect([...factsToMeasure([TARGET, OLD_TARGET, OLD_STATEMENT, UNCATEGORIZED])].sort()).toEqual([
            'targets',
            'transactions',
            'uncategorized'
        ]);
    });

    it('a pendência que os dados não verificam fica, marcada como manual', () => {
        expect(resolvePending([C6], counts([]))).toEqual([{ ...C6, automatic: false }]);
    });

    it('tira a carteira-alvo e o extrato quando os dados já resolveram', () => {
        const items: PendingItem[] = [TARGET, OLD_TARGET, OLD_STATEMENT];
        expect(
            resolvePending(
                items,
                counts([
                    ['targets', 1],
                    ['transactions', 30]
                ])
            )
        ).toEqual([]);
    });

    it('reescreve os rótulos antigos no padrão "Módulo: ação"', () => {
        expect(
            resolvePending(
                [OLD_TARGET, OLD_STATEMENT],
                counts([
                    ['targets', 0],
                    ['transactions', 0]
                ])
            )
        ).toEqual([
            { key: 'setup.target', label: 'Investimentos: definir a carteira-alvo', automatic: true },
            { key: 'setup.statement', label: 'Gastos: mandar o extrato do banco', automatic: true }
        ]);
    });

    it('as transações sem categoria usam a contagem atual e somem no zero', () => {
        expect(resolvePending([UNCATEGORIZED], counts([['uncategorized', 1]]))).toEqual([
            { key: 'spending.uncategorized', label: 'Gastos: revisar 1 transação sem categoria', automatic: true }
        ]);
        expect(resolvePending([UNCATEGORIZED], counts([['uncategorized', 0]]))).toEqual([]);
    });

    it('um fato que falhou mantém a pendência', () => {
        expect(resolvePending([TARGET], counts([['targets', null]]))).toEqual([{ ...TARGET, automatic: true }]);
        expect(resolvePending([TARGET], counts([]))).toEqual([{ ...TARGET, automatic: true }]);
    });

    it('conecta bankConnect e passos antigos da Pluggy ao fato transactions e reescreve os rótulos sem Pluggy', () => {
        const items: PendingItem[] = [
            { key: 'setup.bankConnect', label: 'Gastos: conectar o banco' },
            { key: 'setup.pluggySecret', label: 'Gastos: salvar a credencial do Meu Pluggy' },
            { key: 'setup.pluggyWidget', label: 'Gastos: entrar no Meu Pluggy' },
            { key: 'setup.pluggyRange', label: 'Gastos: escolher o período dos gastos' }
        ];

        expect([...factsToMeasure(items)]).toEqual(['transactions']);
        expect(resolvePending(items, counts([['transactions', 0]]))).toEqual([
            { key: 'setup.bankConnect', label: 'Gastos: conectar o banco', automatic: true },
            { key: 'setup.pluggySecret', label: 'Gastos: conectar o banco', automatic: true },
            { key: 'setup.pluggyWidget', label: 'Gastos: conectar o banco', automatic: true },
            { key: 'setup.pluggyRange', label: 'Gastos: trazer as transações', automatic: true }
        ]);
        expect(resolvePending(items, counts([['transactions', 5]]))).toEqual([]);
    });
});
