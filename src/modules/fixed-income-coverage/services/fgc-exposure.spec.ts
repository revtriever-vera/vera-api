import { describe, expect, it } from 'vitest';
import { makeIssuerDirectory } from '../../../../test/support/issuer-directory';
import { IdUtil } from '../../../shared/utils/id.util';
import { ExposureItem, fgcExposureOf } from './fgc-exposure';

const issuers = makeIssuerDirectory();

function item(valueMinor: number, bank: string | null = 'Nubank', product: string | null = 'CDB'): ExposureItem {
    return {
        id: IdUtil.newId(),
        holderUserId: null,
        currency: 'BRL',
        matured: false,
        bank: issuers.bankNamed(bank),
        product,
        valueMinor
    };
}

describe('unified FGC exposure', () => {
    it.each([
        [22_499_999, 'none'],
        [22_500_000, 'near'],
        [23_800_000, 'near'],
        [24_999_999, 'near'],
        [25_000_000, 'above'],
        [27_000_000, 'above']
    ] as const)('classifies %i cents as %s without rounding', (valueMinor, state) => {
        const balance = item(valueMinor, '  nUbAnK ');
        expect(fgcExposureOf([balance])).toMatchObject({
            limitPerGroupMinor: 25_000_000,
            nearFromMinor: 22_500_000,
            groups: [
                {
                    state,
                    displayName: 'Nubank',
                    institutionLogoUrl: '/spending/institution-logos/nu-financeira',
                    itemIds: [balance.id],
                    totalMinor: valueMinor
                }
            ]
        });
    });

    it('counts the C6 account, savings and eligible securities together at exactly the near threshold', () => {
        const items = [
            item(7_000_000, 'C6 Bank', 'conta'),
            item(4_000_000, 'C6', 'Poupança'),
            item(2_000_000, 'C6', 'cdb'),
            item(3_500_000, 'C6 Bank', 'RDB'),
            item(1_000_000, 'C6', 'LCI'),
            item(2_000_000, 'C6', 'LCA'),
            item(3_000_000, 'C6', 'LCD')
        ];
        expect(fgcExposureOf(items).groups).toMatchObject([{ displayName: 'C6 Bank', totalMinor: 22_500_000, state: 'near' }]);
        expect(fgcExposureOf([...items, item(2_500_000, 'Banco C6', 'LC')]).groups).toMatchObject([
            { totalMinor: 25_000_000, state: 'above' }
        ]);
    });

    it('orders multiple warnings by total and keeps unrelated banks apart', () => {
        const result = fgcExposureOf([item(23_000_000, 'Banco do Brasil', 'LCA'), item(25_000_000, 'Itau')]);
        expect(result.groups).toMatchObject([
            { displayName: 'Itaú', state: 'above' },
            { displayName: 'Banco do Brasil', state: 'near' }
        ]);
        expect(fgcExposureOf([item(20_000_000, 'Inter'), item(5_000_000, 'Santander')]).groups).toMatchObject([
            { state: 'none' },
            { state: 'none' }
        ]);
        expect(fgcExposureOf([item(24_000_000), item(2_000_000, 'Itaú', 'LCI')]).groups).toMatchObject([
            { displayName: 'Nubank', state: 'near' },
            { state: 'none' }
        ]);
    });

    it('combines different banks by group only within each holder', () => {
        const holderUserId = IdUtil.newId();
        const pan = item(20_000_000, 'Pan');
        const btg = item(5_000_000, 'BTG', 'LCI');
        const other = { ...item(1_000_000, 'Inter'), holderUserId: IdUtil.newId() };
        expect(fgcExposureOf([pan, btg, { ...item(9_000_000, 'Banco Pan'), holderUserId }, other]).groups).toMatchObject([
            {
                holderUserId: null,
                groupId: 'btg-pactual',
                displayName: 'BTG Pactual',
                institutionLogoUrl: null,
                totalMinor: 25_000_000,
                state: 'above'
            },
            { holderUserId, displayName: 'Banco Pan', totalMinor: 9_000_000, state: 'none' },
            { holderUserId: other.holderUserId, displayName: 'Inter', totalMinor: 1_000_000, state: 'none' }
        ]);
    });

    it('does not infer a sole portfolio holder from eligible items alone', () => {
        const holderUserId = IdUtil.newId();
        const first = { ...item(12_000_000), holderUserId };
        const second = { ...item(3_000_000), holderUserId };
        expect(fgcExposureOf([item(10_000_000), first, second]).groups).toMatchObject([
            { holderUserId, totalMinor: 15_000_000, state: 'none' },
            { holderUserId: null, totalMinor: 10_000_000, state: 'none' }
        ]);
    });

    it.each([
        'CDB 110% do CDI',
        'CDBs',
        'Reserva em cDb pós-fixado',
        'conta-corrente',
        'Contas remuneradas',
        'Conta-poupança',
        'POUPANÇAS',
        'LCIs',
        'LCA/LCI',
        'RDBs',
        'LCDs',
        'checking_account',
        'savings_account'
    ])('recognizes covered words in %s', (product) => {
        expect(fgcExposureOf([item(26_000_000, 'Nubank', product)]).groups).toMatchObject([{ totalMinor: 26_000_000, state: 'above' }]);
    });

    it.each(['CDBXYZ', 'descontado', 'CDB e Tesouro', 'Debêntures e CDB', 'LCI CRIs', 'CRA / conta', 'fundos de CDB'])(
        'rejects partial matches and excluded products in %s',
        (product) => {
            expect(fgcExposureOf([item(26_000_000, 'Nubank', product)]).groups).toEqual([]);
        }
    );

    it('does not infer a bank or product and excludes foreign, matured and ineligible holdings', () => {
        const excluded = [null, 'Tesouro Selic', 'Debênture', 'CRI', 'CRA', 'fundo imobiliário', 'ações', 'cripto', 'fundo de CDB'];
        const bank = issuers.bankNamed('Itaú')!;
        const result = fgcExposureOf([
            ...excluded.map((product) => item(30_000_000, 'Itaú', product)),
            item(30_000_000, 'Banco'),
            item(30_000_000, null, 'LCI'),
            item(30_000_000, 'Petrobras'),
            { ...item(30_000_000), currency: 'USD' },
            { ...item(30_000_000), matured: true },
            { ...item(30_000_000), bank: { ...bank, fgcAssociated: false } },
            item(22_499_999, 'Itau')
        ]);
        expect(result.groups).toMatchObject([{ displayName: 'Itaú', totalMinor: 22_499_999, state: 'none' }]);
    });
});
