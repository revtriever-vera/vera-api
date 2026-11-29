import { describe, expect, it } from 'vitest';
import { AgendaItem } from './portfolio-agenda.types';
import { watchCenterNoticesOf } from './watch-center-notices';

const TODAY: string = '2026-12-01';

function item(overrides: Partial<AgendaItem>): AgendaItem {
    return {
        id: 'e1',
        kind: 'dividend',
        assetId: 'a1',
        holdingId: null,
        name: 'ITUB4',
        date: TODAY,
        exDate: null,
        paymentDate: null,
        eventDate: null,
        amountPerUnit: '0.5',
        currency: 'BRL',
        amountForAccountMinor: 5000,
        estimated: true,
        documentUrl: null,
        ...overrides
    };
}

describe('avisos da agenda pela central', () => {
    it('o pagamento de hoje leva o valor para a conta, vale só hoje e soma dois proventos do mesmo ativo', () => {
        const notices = watchCenterNoticesOf(
            [item({ paymentDate: TODAY }), item({ id: 'e2', paymentDate: TODAY, amountForAccountMinor: 3420 })],
            TODAY
        );

        expect(notices).toEqual([
            {
                type: 'portfolio_payment_today',
                key: `portfolio_payment_today:a1:${TODAY}`,
                data: expect.objectContaining({ amountForAccountMinor: '8420', amountPerUnit: '1' }) as Record<string, string>,
                expiresOn: TODAY
            }
        ]);
    });

    it('o vencimento entra de hoje até 30 dias, com os dias que faltam e a mesma chave do aviso de 15 dias', () => {
        const notices = watchCenterNoticesOf(
            [
                item({ id: 't1', kind: 'fixed_income_maturity', assetId: null, holdingId: 'h1', date: '2026-12-31' }),
                item({ id: 't2', kind: 'fixed_income_maturity', assetId: null, holdingId: 'h2', date: '2027-01-01' }),
                item({ id: 't3', kind: 'treasury_maturity', assetId: null, holdingId: 'h3', date: '2026-11-30' })
            ],
            TODAY
        );

        expect(notices).toEqual([
            {
                type: 'fixed_income_maturity_soon',
                key: 'fixed_income_maturity_soon:h1:2026-12-31',
                data: expect.objectContaining({ days: '30', date: '2026-12-31' }) as Record<string, string>,
                expiresOn: '2026-12-31'
            }
        ]);
    });

    it('a data-com de amanhã vale só hoje e a assembleia vale até o dia dela', () => {
        const notices = watchCenterNoticesOf(
            [
                item({ exDate: '2026-12-02' }),
                item({ id: 'm', kind: 'assembly', eventDate: '2026-12-04', amountPerUnit: null, amountForAccountMinor: null })
            ],
            TODAY
        );

        expect(notices.map((notice) => [notice.type, notice.expiresOn, notice.data['amountForAccountMinor']])).toEqual([
            ['portfolio_ex_date_tomorrow', TODAY, '5000'],
            ['portfolio_assembly_soon', '2026-12-04', '']
        ]);
    });
});
