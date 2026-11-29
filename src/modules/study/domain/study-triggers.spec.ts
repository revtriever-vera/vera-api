import { describe, expect, it } from 'vitest';
import { ClassFact, FiredTrigger, StudyFacts } from './study-situation.types';
import {
    classConcentration,
    cutSuggested,
    fgcOverLimit,
    firedTriggers,
    goalBehind,
    issuerConcentration,
    maturitySoon,
    spendingAboveAverage,
    targetDeviation
} from './study-triggers';

const EMPTY: StudyFacts = {
    portfolio: null,
    issuers: null,
    fgcGroups: null,
    maturities: null,
    spending: null,
    cuts: null,
    goals: null
};

function classFact(overrides: Partial<ClassFact>): ClassFact {
    return { classId: 'c1', systemKey: 'fii', displayName: 'FIIs', shareBps: 1000, targetBps: 700, ...overrides };
}

function withClasses(classes: readonly ClassFact[]): StudyFacts {
    return { ...EMPTY, portfolio: { classes, largestDeviation: null } };
}

describe('fgcOverLimit', () => {
    it('dispara com o grupo de maior excesso acima do limite', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            fgcGroups: [
                { groupName: 'Banco A', overMinor: 0 },
                { groupName: 'Banco B', overMinor: 5_000_00 },
                { groupName: 'Banco C', overMinor: 9_000_00 }
            ]
        };

        expect(fgcOverLimit(facts)).toEqual({ trigger: 'fgc_over_limit', groupName: 'Banco C' });
    });

    it('não dispara quando nenhum grupo passa do limite ou a cobertura não foi lida', () => {
        expect(fgcOverLimit({ ...EMPTY, fgcGroups: [{ groupName: 'Banco A', overMinor: 0 }] })).toBeNull();
        expect(fgcOverLimit(EMPTY)).toBeNull();
    });
});

describe('maturitySoon', () => {
    it('dispara com o título que vence primeiro dentro de 365 dias, com a classe dele', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            maturities: [
                { name: 'CDB Banco A', maturityDate: '2027-09-01', daysToMaturity: 300, classKey: 'rf_pos' },
                { name: 'Tesouro IPCA+ 2027', maturityDate: '2027-06-15', daysToMaturity: 200, classKey: 'rf_ipca' }
            ]
        };

        expect(maturitySoon(facts)).toEqual({
            trigger: 'maturity_soon',
            name: 'Tesouro IPCA+ 2027',
            maturityDate: '2027-06-15',
            classKey: 'rf_ipca'
        });
    });

    it('vale até 365 dias, inclusive, e ignora o que já venceu ou vence depois', () => {
        const at365: StudyFacts = {
            ...EMPTY,
            maturities: [{ name: 'LCI', maturityDate: '2027-11-29', daysToMaturity: 365, classKey: null }]
        };
        const outside: StudyFacts = {
            ...EMPTY,
            maturities: [
                { name: 'LCA', maturityDate: '2027-11-30', daysToMaturity: 366, classKey: null },
                { name: 'CDB', maturityDate: '2026-11-28', daysToMaturity: -1, classKey: null }
            ]
        };

        expect(maturitySoon(at365)?.trigger).toBe('maturity_soon');
        expect(maturitySoon(outside)).toBeNull();
    });
});

describe('classConcentration', () => {
    it('dispara com a maior classe do sistema em 30% ou mais do patrimônio', () => {
        const facts: StudyFacts = withClasses([
            classFact({ classId: 'a', systemKey: 'acoes_br', shareBps: 3100 }),
            classFact({ classId: 'f', systemKey: 'fii', shareBps: 4200 })
        ]);

        expect(classConcentration(facts)).toEqual({ trigger: 'class_concentration', classKey: 'fii', shareBps: 4200 });
    });

    it('não dispara abaixo de 30% nem para uma classe criada pela pessoa', () => {
        expect(classConcentration(withClasses([classFact({ shareBps: 2999 })]))).toBeNull();
        expect(classConcentration(withClasses([classFact({ systemKey: null, shareBps: 9000 })]))).toBeNull();
    });

    it('30% exatos já disparam', () => {
        expect(classConcentration(withClasses([classFact({ shareBps: 3000 })]))?.trigger).toBe('class_concentration');
    });
});

describe('issuerConcentration', () => {
    it('dispara com o maior grupo emissor em 20% ou mais, fora o Tesouro e os baldes', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            issuers: [
                { sovereign: true, kind: 'group', name: 'Tesouro Nacional', shareBps: 6000 },
                { sovereign: false, kind: 'bucket', name: null, shareBps: 3000 },
                { sovereign: false, kind: 'group', name: 'Banco A', shareBps: 2000 }
            ]
        };

        expect(issuerConcentration(facts)).toEqual({ trigger: 'issuer_concentration', groupName: 'Banco A', shareBps: 2000 });
    });

    it('não dispara abaixo de 20%', () => {
        const facts: StudyFacts = { ...EMPTY, issuers: [{ sovereign: false, kind: 'group', name: 'Banco A', shareBps: 1999 }] };

        expect(issuerConcentration(facts)).toBeNull();
    });
});

describe('targetDeviation', () => {
    it('dispara quando a classe de maior desvio está fora da tolerância', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            portfolio: {
                classes: [classFact({ classId: 'f', displayName: 'FIIs', shareBps: 1500, targetBps: 700 })],
                largestDeviation: { classId: 'f', status: 'above' }
            }
        };

        expect(targetDeviation(facts)).toEqual({ trigger: 'target_deviation', className: 'FIIs', shareBps: 1500, targetBps: 700 });
    });

    it('não dispara quando o maior desvio está dentro da faixa ou não existe', () => {
        const within: StudyFacts = {
            ...EMPTY,
            portfolio: { classes: [classFact({ classId: 'f' })], largestDeviation: { classId: 'f', status: 'within' } }
        };

        expect(targetDeviation(within)).toBeNull();
        expect(targetDeviation(withClasses([classFact({})]))).toBeNull();
    });
});

describe('spendingAboveAverage', () => {
    it('dispara com a categoria de maior diferença em reais entre as que estão 10% ou mais acima da média', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            spending: {
                averageMonths: 3,
                categories: [
                    { name: 'Lazer', spentMinor: 200_00, averageMinor: 100_00, deltaBps: 10000 },
                    { name: 'Mercado', spentMinor: 1350_00, averageMinor: 1000_00, deltaBps: 3500 },
                    { name: 'Casa', spentMinor: 5000_00, averageMinor: 4900_00, deltaBps: 204 },
                    { name: 'Nova', spentMinor: 9000_00, averageMinor: null, deltaBps: null }
                ]
            }
        };

        expect(spendingAboveAverage(facts)).toEqual({
            trigger: 'spending_above_average',
            categoryName: 'Mercado',
            deltaBps: 3500,
            averageMonths: 3
        });
    });

    it('10% exatos disparam; 9,99% não', () => {
        const at: StudyFacts = {
            ...EMPTY,
            spending: { averageMonths: 3, categories: [{ name: 'Mercado', spentMinor: 110_00, averageMinor: 100_00, deltaBps: 1000 }] }
        };
        const below: StudyFacts = {
            ...EMPTY,
            spending: { averageMonths: 3, categories: [{ name: 'Mercado', spentMinor: 110_00, averageMinor: 100_00, deltaBps: 999 }] }
        };

        expect(spendingAboveAverage(at)?.trigger).toBe('spending_above_average');
        expect(spendingAboveAverage(below)).toBeNull();
    });
});

describe('cutSuggested', () => {
    it('dispara com corte sugerido e com corte maior que os gastos flexíveis', () => {
        expect(cutSuggested({ ...EMPTY, cuts: { status: 'cut_suggested', goalBps: 2000 } })).toEqual({
            trigger: 'cut_suggested',
            goalBps: 2000
        });
        expect(cutSuggested({ ...EMPTY, cuts: { status: 'exceeds_flexible', goalBps: 2000 } })?.trigger).toBe('cut_suggested');
    });

    it('não dispara com a meta batida ou sem renda', () => {
        expect(cutSuggested({ ...EMPTY, cuts: { status: 'goal_met', goalBps: 2000 } })).toBeNull();
        expect(cutSuggested({ ...EMPTY, cuts: { status: 'no_income', goalBps: 2000 } })).toBeNull();
    });
});

describe('goalBehind', () => {
    it('dispara com o primeiro objetivo atrasado', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            goals: [
                { name: 'Carro', status: 'on_track' },
                { name: 'Viagem', status: 'behind' },
                { name: 'Casa', status: 'behind' }
            ]
        };

        expect(goalBehind(facts)).toEqual({ trigger: 'goal_behind', goalName: 'Viagem' });
    });

    it('não dispara com objetivos em dia, concluídos ou vencidos', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            goals: [
                { name: 'Carro', status: 'on_track' },
                { name: 'Casa', status: 'done' },
                { name: 'Moto', status: 'overdue' }
            ]
        };

        expect(goalBehind(facts)).toBeNull();
    });
});

describe('firedTriggers', () => {
    it('conta sem nenhum estado não dispara nada', () => {
        expect(firedTriggers(EMPTY)).toEqual([]);
    });

    it('devolve os gatilhos na ordem de prioridade', () => {
        const facts: StudyFacts = {
            ...EMPTY,
            goals: [{ name: 'Viagem', status: 'behind' }],
            fgcGroups: [{ groupName: 'Banco A', overMinor: 1_00 }],
            portfolio: { classes: [classFact({ shareBps: 5000 })], largestDeviation: null }
        };

        expect(firedTriggers(facts).map((fired: FiredTrigger): string => fired.trigger)).toEqual([
            'fgc_over_limit',
            'class_concentration',
            'goal_behind'
        ]);
    });
});
