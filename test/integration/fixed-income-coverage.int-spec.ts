import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import type { BalanceWrite } from '../../src/modules/investment-balances/services/investment-balances.service';
import type { UnifiedPortfolioResponse } from '../../src/modules/unified-portfolio/validation/unified-portfolio.schemas';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { POSITION_SEEDS } from '../support/portfolio-fixtures';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const TODAY: string = DateUtil.todayInBrazil();
process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';

interface CoverageBody {
    readonly currency: string;
    readonly scope: string;
    readonly peopleCount: number;
    readonly coveredMinor: number;
    readonly groups: {
        readonly groupId: string;
        readonly totalMinor: number;
        readonly overMinor: number;
        readonly titles: { readonly id: string }[];
    }[];
    readonly outside: { readonly id: string; readonly reason: string }[];
}

interface SimulationBody {
    readonly verdict: string;
    readonly groupId: string;
    readonly totalAfterMinor: number;
    readonly overMinor: number;
}

describe('fixed income coverage (FGC)', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('fixed_income_coverage', new CapturingPublisher());
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function createTitle(account: Account, overrides: Record<string, unknown>): Promise<string> {
        const response = await harness.call<{ id: string }>(account.token, 'POST', '/fixed-income/titles', {
            kind: 'cdb',
            name: 'CDB',
            indexer: 'prefixed',
            rateBps: 1200,
            appliedMinor: 10_000_000,
            appliedAt: addDays(TODAY, -30),
            maturityDate: addDays(TODAY, 300),
            ...overrides
        });
        expect(response.status).toBe(201);
        return response.body.id;
    }

    async function coverage(account: Account): Promise<CoverageBody> {
        const response = await harness.call<CoverageBody>(account.token, 'GET', '/portfolio/fgc');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function simulate(account: Account, body: Record<string, unknown>): Promise<SimulationBody> {
        const response = await harness.call<SimulationBody>(account.token, 'POST', '/portfolio/fgc/simulate', body);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function unified(account: Account): Promise<UnifiedPortfolioResponse> {
        const response = await harness.call<UnifiedPortfolioResponse>(account.token, 'GET', '/portfolio/unified');
        expect(response.status).toBe(200);
        return response.body;
    }

    async function balance(account: Account, fields: Record<string, unknown>): Promise<BalanceWrite> {
        const response = await harness.call<BalanceWrite>(account.token, 'POST', '/investment-balances', {
            group: 'fixed_income',
            ...fields
        });
        expect(response.status).toBe(201);
        return response.body;
    }

    it('uses only active unified items and keeps the original coverage screen unchanged across overrides and undo', async () => {
        const owner = await harness.signUp('fgc-active');
        const other = await harness.signUp('fgc-other');
        const title = await createTitle(owner, { issuerId: 'nu-financeira', appliedMinor: 2_800_000 });
        const original = await coverage(owner);
        const corrected = await balance(owner, { replaces: { kind: 'fixed_income', id: title }, valueMinor: 23_800_000 });
        await balance(other, { bank: 'Nubank', product: 'CDB', valueMinor: 30_000_000 });
        const near = await unified(owner);
        expect(near.fgc.groups).toMatchObject([
            {
                displayName: 'Nubank',
                institutionLogoUrl: '/spending/institution-logos/nu-financeira',
                state: 'near',
                totalMinor: 23_800_000,
                itemIds: [corrected.balance.id]
            }
        ]);
        const lci = await balance(owner, { bank: 'Nu Pagamentos S.A.', product: 'lci', valueMinor: 3_200_000 });
        const above = await unified(owner);
        expect(above.fgc.groups).toMatchObject([
            { state: 'above', totalMinor: 27_000_000, itemIds: [corrected.balance.id, lci.balance.id] }
        ]);
        const total = await harness.call<BalanceWrite>(owner.token, 'PUT', '/investment-balances/total', {
            group: 'fixed_income',
            valueMinor: 40_000_000
        });
        expect(total.status).toBe(200);
        expect((await unified(owner)).fgc.groups).toEqual([]);
        expect(await coverage(owner)).toEqual(original);
        const undone = await harness.call(owner.token, 'POST', '/investment-balances/undo', total.body.undo);
        expect(undone.status).toBe(200);
        expect((await unified(owner)).fgc).toEqual(above.fgc);
        const removed = await harness.call(owner.token, 'DELETE', `/investment-balances/${corrected.balance.id}`);
        expect(removed.status).toBe(200);
        expect((await unified(owner)).fgc.groups).toMatchObject([
            {
                totalMinor: original.groups[0]!.totalMinor + 3_200_000,
                state: 'none'
            }
        ]);
    });

    it('keeps the title kind and falls back to its issuer only when the corrected bank is unknown', async () => {
        const owner = await harness.signUp('fgc-issuer');
        const title = await createTitle(owner, { issuerId: 'nu-financeira' });
        const corrected = await balance(owner, {
            replaces: { kind: 'fixed_income', id: title },
            bank: 'Nubank da Ana',
            product: 'Reserva',
            valueMinor: 26_000_000
        });
        expect((await unified(owner)).fgc.groups).toMatchObject([
            { displayName: 'Nubank', state: 'above', totalMinor: 26_000_000, itemIds: [corrected.balance.id] }
        ]);

        const edited = await harness.call(owner.token, 'PATCH', `/investment-balances/${corrected.balance.id}`, {
            bank: 'Itaú',
            product: 'CDB 110% do CDI',
            valueMinor: 23_000_000
        });
        expect(edited.status).toBe(200);
        expect((await unified(owner)).fgc.groups).toMatchObject([{ displayName: 'Itaú', state: 'near', totalMinor: 23_000_000 }]);
    });

    it('keeps an uncovered title outside even when its correction names a covered product and bank', async () => {
        const owner = await harness.signUp('fgc-debenture');
        const title = await createTitle(owner, { issuerId: 'petrobras', kind: 'debenture', name: 'Debênture' });
        await balance(owner, { replaces: { kind: 'fixed_income', id: title }, bank: 'Nubank', product: 'CDB', valueMinor: 26_000_000 });
        expect((await unified(owner)).fgc.groups).toEqual([]);
    });

    it.each(['stock', 'uncertain'])('keeps unassigned balances separate when the second holder has only a %s holding', async (source) => {
        const owner = await harness.signUp(`fgc-${source}`);
        const other = await asRole(harness, owner, 'editor');
        await createTitle(owner, { issuerId: 'nu-financeira', holderUserId: owner.user.id, appliedMinor: 20_000_000, rateBps: 0 });
        if (source === 'stock') {
            const assetId = await seedAsset(
                harness,
                POSITION_SEEDS.find((seed) => seed.symbol === 'ITUB4')!,
                false
            );
            const position = await harness.call(owner.token, 'POST', '/positions', {
                assetId,
                quantity: '10',
                holderUserId: other.user.id
            });
            expect(position.status).toBe(201);
        }
        if (source === 'uncertain') {
            const id = await createTitle(owner, { issuerId: 'nu-financeira', holderUserId: other.user.id });
            await balance(owner, { replaces: { kind: 'fixed_income', id }, uncertain: true, valueMinor: 30_000_000 });
        }
        await balance(owner, { bank: 'Nubank', product: 'CDB 110% do CDI', valueMinor: 5_000_000 });
        expect((await unified(owner)).fgc.groups).toMatchObject([
            { holderUserId: owner.user.id, totalMinor: 20_000_000, state: 'none' },
            { holderUserId: null, totalMinor: 5_000_000, state: 'none' }
        ]);
    });

    it('groups titles and balances across banks under the only named holder', async () => {
        const owner = await harness.signUp('fgc-holders');
        const mine = await createTitle(owner, { issuerId: 'banco-pan', holderUserId: owner.user.id });
        const unassigned = await createTitle(owner, { issuerId: 'banco-pan', appliedMinor: 20_000_000 });
        const corrected = await balance(owner, { replaces: { kind: 'fixed_income', id: mine }, valueMinor: 22_499_999 });
        const lcd = await balance(owner, { bank: 'BTG', product: 'LCD', valueMinor: 5_000_000 });
        await balance(owner, { bank: 'Itaú', product: 'CDB', valueMinor: 30_000_000, uncertain: true });
        await balance(owner, { bank: 'Itaú', product: null, valueMinor: 30_000_000 });
        await balance(owner, { bank: null, product: 'LCI', valueMinor: 30_000_000 });
        await balance(owner, { bank: 'Itaú', product: 'Ações', group: 'stocks', valueMinor: 30_000_000 });
        const response = await unified(owner);
        expect(response.fgc.groups).toMatchObject([
            { holderUserId: owner.user.id, groupId: 'btg-pactual', displayName: 'BTG Pactual', state: 'above' }
        ]);
        expect(response.fgc.groups[0]?.itemIds.toSorted()).toEqual([corrected.balance.id, unassigned, lcd.balance.id].toSorted());
    });

    it('groups Pan and BTG Pactual, keeps the debenture outside and ignores the other company', async () => {
        const account: Account = await harness.signUp('fgc-a');
        const other: Account = await harness.signUp('fgc-b');
        await createTitle(account, { issuerId: 'banco-pan', appliedMinor: 20_000_000 });
        await createTitle(account, { issuerId: 'btg-pactual', appliedMinor: 10_000_000, kind: 'lci', name: 'LCI' });
        const free: string = await createTitle(account, { issuerId: 'outro', name: 'Livre', appliedMinor: 100 });
        const debenture: string = await createTitle(account, { issuerId: 'petrobras', kind: 'debenture', name: 'Deb', appliedMinor: 500 });
        await createTitle(other, { issuerId: 'banco-inter', appliedMinor: 77_000_000 });

        const body: CoverageBody = await coverage(account);

        expect(body).toMatchObject({ currency: 'BRL', scope: 'account', peopleCount: 1, byHolder: [] });
        expect(body.groups).toHaveLength(1);
        expect(body.groups[0]?.groupId).toBe('btg-pactual');
        expect(body.groups[0]?.totalMinor).toBeGreaterThanOrEqual(30_000_000);
        expect(body.groups[0]?.overMinor).toBeGreaterThanOrEqual(5_000_000);
        expect(body.outside).toEqual(
            expect.arrayContaining([
                { id: debenture, name: 'Deb', reason: 'not_covered_kind', valueMinor: expect.any(Number) },
                { id: free, name: 'Livre', reason: 'not_calculated', valueMinor: expect.any(Number) }
            ])
        );
    });

    it('shows the example securities like the real ones', async () => {
        const account: Account = await harness.signUp('fgc-sample');
        await harness.call(account.token, 'POST', '/onboarding/sample');

        const response = await harness.call<CoverageBody>(account.token, 'GET', '/portfolio/fgc');

        expect(response.status).toBe(200);
        expect(response.body.groups.length).toBeGreaterThanOrEqual(1);
    });

    it('answers the four verdicts and does not count the edited title twice', async () => {
        const account: Account = await harness.signUp('fgc-sim');
        const title: string = await createTitle(account, { issuerId: 'banco-pan', appliedMinor: 20_000_000 });

        expect(await simulate(account, { issuerId: 'banco-inter', kind: 'cdb', valueMinor: 1_000 })).toMatchObject({ verdict: 'covered' });
        expect(await simulate(account, { issuerId: 'btg-pactual', kind: 'cdb', valueMinor: 6_000_000 })).toMatchObject({
            verdict: 'over_limit'
        });
        expect(
            await simulate(account, { issuerId: 'btg-pactual', kind: 'cdb', valueMinor: 6_000_000, excludeTitleId: title })
        ).toMatchObject({
            verdict: 'covered',
            totalAfterMinor: 6_000_000
        });
        expect(await simulate(account, { issuerId: 'petrobras', kind: 'debenture', valueMinor: 1 })).toMatchObject({
            verdict: 'not_covered_kind'
        });
        expect(await simulate(account, { issuerId: 'outro', kind: 'cdb', valueMinor: 1 })).toMatchObject({ verdict: 'not_calculated' });
    });

    it('rejects an unknown issuer, a kind mismatch, extra fields and an invalid holder', async () => {
        const account: Account = await harness.signUp('fgc-errors');

        const unknown = await harness.call<{ type: string }>(account.token, 'POST', '/portfolio/fgc/simulate', {
            issuerId: 'nao-existe',
            kind: 'cdb',
            valueMinor: 1
        });
        const mismatch = await harness.call<{ type: string }>(account.token, 'POST', '/portfolio/fgc/simulate', {
            issuerId: 'petrobras',
            kind: 'cdb',
            valueMinor: 1
        });
        const extra = await harness.call<{ type: string }>(account.token, 'POST', '/portfolio/fgc/simulate', {
            issuerId: 'banco-pan',
            kind: 'cdb',
            valueMinor: 1,
            x: 1
        });
        const holder = await harness.call<{ type: string }>(account.token, 'GET', '/portfolio/fgc?holder=abc');
        const anonymous = await harness.call<{ type: string }>(null, 'GET', '/portfolio/fgc');

        expect([unknown.status, unknown.body.type]).toEqual([422, 'fixed_income.unknown_issuer']);
        expect([mismatch.status, mismatch.body.type]).toEqual([422, 'fixed_income.issuer_kind_mismatch']);
        expect(extra.status).toBe(400);
        expect([holder.status, holder.body.type]).toEqual([400, 'validation_failed']);
        expect(anonymous.status).toBe(401);
    });
});
