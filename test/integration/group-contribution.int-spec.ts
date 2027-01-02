import { Workbook } from 'exceljs';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GroupTargetsAccountExporter } from '../../src/modules/contribution/services/group-targets-account.exporter';
import {
    GroupContributionResponse,
    GroupTargetsReadResponse,
    GroupTargetsUndoResponse,
    GroupTargetsWriteResponse
} from '../../src/modules/contribution/validation/group-targets.schemas';
import { IndexSyncApplication } from '../../src/modules/fixed-income/application/index-sync.application';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { AccountEmptinessService } from '../../src/modules/identity/services/account-emptiness.service';
import { BalanceWrite } from '../../src/modules/investment-balances/services/investment-balances.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedAsset, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const TODAY: string = DateUtil.todayInBrazil();
const TARGETS_PATH: string = '/portfolio/group-targets';
const CONTRIBUTION_PATH: string = '/portfolio/contributions/groups';
const BALANCES_PATH: string = '/investment-balances';

const PROTOTYPE_SPLIT = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
] as const;

interface ClassListBody {
    readonly data: ReadonlyArray<{ readonly id: string; readonly systemKey: string | null; readonly targetBps: number }>;
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: { readonly sumBps?: number };
}

function expectStatus<S extends GroupContributionResponse['status']>(
    body: GroupContributionResponse,
    status: S
): Extract<GroupContributionResponse, { readonly status: S }> {
    expect(body.status).toBe(status);
    return body as Extract<GroupContributionResponse, { readonly status: S }>;
}

describe('group targets and group contribution', () => {
    let harness: AllocationHarness;
    let bovaId: string;
    let hglgId: string;
    let noQuoteId: string;
    let vooId: string;

    beforeAll(async () => {
        harness = await AllocationHarness.start('group_contribution', new CapturingPublisher(), [], {
            FIXED_INCOME_INDEX_DRIVER: 'mock'
        });
        const sync: IndexSyncApplication = harness.app.get(IndexSyncApplication, { strict: false });
        const from: string = addDays(TODAY, -400);
        await sync.syncWindow({ series: 'cdi_daily', from, to: TODAY });
        await sync.syncWindow({ series: 'ipca_monthly', from, to: TODAY });
        await seedUsdRate(harness, '5.42');

        bovaId = await seedAsset(
            harness,
            {
                symbol: 'BOVA11',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '100',
                price: '90',
                provider: 'brapi'
            },
            false
        );
        hglgId = await seedAsset(
            harness,
            {
                symbol: 'HGLG11',
                classKey: 'fii',
                market: 'B3',
                typeGroup: 'fii',
                currency: 'BRL',
                quantity: '100',
                price: '110',
                provider: 'brapi'
            },
            false
        );
        noQuoteId = await seedAsset(
            harness,
            {
                symbol: 'NOQU3',
                classKey: 'acoes_br',
                market: 'B3',
                typeGroup: 'acoes_br',
                currency: 'BRL',
                quantity: '10',
                price: '25',
                provider: 'brapi'
            },
            true
        );
        vooId = await seedAsset(
            harness,
            {
                symbol: 'VOO',
                classKey: 'acoes_eua',
                market: 'US',
                typeGroup: 'acoes_eua',
                currency: 'USD',
                quantity: '10',
                price: '500',
                dollarExposure: true,
                provider: 'finnhub'
            },
            false
        );
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function addBalance(account: Account, payload: Record<string, unknown>): Promise<BalanceWrite> {
        const result = await harness.call<BalanceWrite>(account.token, 'POST', BALANCES_PATH, payload);
        expect(result.status).toBe(201);
        return result.body;
    }

    async function saveSplit(
        account: Account,
        targets: readonly { readonly group: string; readonly targetBps: number }[] = PROTOTYPE_SPLIT
    ): Promise<GroupTargetsWriteResponse> {
        const result = await harness.call<GroupTargetsWriteResponse>(account.token, 'PUT', TARGETS_PATH, { targets });
        expect(result.status).toBe(200);
        return result.body;
    }

    async function readSplit(account: Account): Promise<GroupTargetsReadResponse> {
        const result = await harness.call<GroupTargetsReadResponse>(account.token, 'GET', TARGETS_PATH);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function undoSplit(account: Account, changeId: string): Promise<GroupTargetsUndoResponse> {
        const result = await harness.call<GroupTargetsUndoResponse>(account.token, 'POST', `${TARGETS_PATH}/undo`, { changeId });
        expect(result.status).toBe(200);
        return result.body;
    }

    async function plan(account: Account, amountMinor?: number): Promise<GroupContributionResponse> {
        const query: string = amountMinor === undefined ? '' : `?amountMinor=${String(amountMinor)}`;
        const result = await harness.call<GroupContributionResponse>(account.token, 'GET', `${CONTRIBUTION_PATH}${query}`);
        expect(result.status).toBe(200);
        return result.body;
    }

    async function seedPrototypeBalances(account: Account): Promise<void> {
        await addBalance(account, {
            group: 'fixed_income',
            name: 'CDB com liquidez diária',
            bank: 'Banco Exemplo',
            product: 'CDB',
            valueMinor: 2_800_000
        });
        await addBalance(account, {
            group: 'fixed_income',
            name: 'Tesouro IPCA+ 2035',
            product: 'Tesouro Direto',
            valueMinor: 1_440_000
        });
        await addBalance(account, {
            group: 'stocks',
            name: 'ETF de ações brasileiras',
            valueMinor: 900_000
        });
        await addBalance(account, {
            group: 'real_estate_funds',
            name: 'Fundos imobiliários',
            valueMinor: 1_100_000
        });
    }

    it('carteira do protótipo: R$ 1.200, R$ 9.000, sem valor só o grupo e sem nome de ativo', async () => {
        const owner = await harness.signUp('proto-groups');
        await seedPrototypeBalances(owner);
        await saveSplit(owner);

        const small = expectStatus(await plan(owner, 120_000), 'ready');
        expect(small.currency).toBe('BRL');
        expect(small.totalBeforeMinor).toBe(6_240_000);
        expect(small.totalAfterMinor).toBe(6_360_000);
        expect(small.priorityGroup).toBe('stocks');
        expect('allocations' in small).toBe(false);
        expect('blockedItems' in small).toBe(false);
        expect('suggestedTargets' in small).toBe(false);
        expect(small.groups.filter((item) => item.amountMinor > 0)).toEqual([
            {
                group: 'stocks',
                amountMinor: 120_000,
                valueBeforeMinor: 900_000,
                valueAfterMinor: 1_020_000,
                shareBeforeBps: 1442,
                shareAfterBps: 1604,
                targetBps: 2500
            }
        ]);
        expect(small.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(120_000);
        expect(small.groups.reduce((sum, item) => sum + item.shareBeforeBps, 0)).toBe(10_000);
        expect(small.groups.reduce((sum, item) => sum + item.shareAfterBps, 0)).toBe(10_000);

        const large = expectStatus(await plan(owner, 900_000), 'ready');
        expect(large.totalBeforeMinor).toBe(6_240_000);
        expect(large.totalAfterMinor).toBe(7_140_000);
        expect(large.priorityGroup).toBe('stocks');
        expect(large.groups.filter((item) => item.amountMinor > 0)).toEqual([
            {
                group: 'fixed_income',
                amountMinor: 42_626,
                valueBeforeMinor: 4_240_000,
                valueAfterMinor: 4_282_626,
                shareBeforeBps: 6795,
                shareAfterBps: 5998,
                targetBps: 6000
            },
            {
                group: 'stocks',
                amountMinor: 857_374,
                valueBeforeMinor: 900_000,
                valueAfterMinor: 1_757_374,
                shareBeforeBps: 1442,
                shareAfterBps: 2461,
                targetBps: 2500
            }
        ]);
        expect(large.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(900_000);
        expect(large.groups.reduce((sum, item) => sum + item.shareAfterBps, 0)).toBe(10_000);

        const noAmount = expectStatus(await plan(owner), 'ready');
        expect(noAmount.amountMinor).toBeNull();
        expect(noAmount.priorityGroup).toBe('stocks');
        expect(noAmount.groups.every((item) => item.amountMinor === 0)).toBe(true);
        expect(noAmount.totalBeforeMinor).toBe(6_240_000);
        expect(noAmount.totalAfterMinor).toBe(6_240_000);

        const serialized: string = [small, large, noAmount].map((item) => JSON.stringify(item)).join('|');
        for (const forbidden of ['CDB', 'Tesouro', 'IPCA', 'ETF', 'Fundos imobiliários', 'Banco Exemplo']) {
            expect(serialized).not.toContain(forbidden);
        }
    });

    it('lê a carteira unificada com posições, títulos e substituição sem contar duas vezes e sem expor nenhum ativo', async () => {
        const owner = await harness.signUp('unified-no-assets');
        const bovaPos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: bovaId, quantity: '50' });
        const hglgPos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: hglgId, quantity: '100' });
        expect(bovaPos.status).toBe(201);
        expect(hglgPos.status).toBe(201);
        await addBalance(owner, { group: 'fixed_income', name: 'CDB Principal', valueMinor: 4_240_000 });
        await addBalance(owner, {
            valueMinor: 900_000,
            replaces: { kind: 'position', id: bovaPos.body.id }
        });
        await saveSplit(owner);

        const result = expectStatus(await plan(owner, 900_000), 'ready');

        expect(result.totalBeforeMinor).toBe(6_240_000);
        expect(result.groups.filter((item) => item.amountMinor > 0).map((item) => [item.group, item.amountMinor])).toEqual([
            ['fixed_income', 42_626],
            ['stocks', 857_374]
        ]);
        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain('BOVA11');
        expect(serialized).not.toContain('HGLG11');
        expect(serialized).not.toContain('CDB Principal');
        expect(serialized).not.toContain(bovaPos.body.id);
        expect(serialized).not.toContain(hglgPos.body.id);
    });

    it('nunca usa divisão de fábrica, sugere metas legadas editadas sem ativar sozinha e gravar não altera AssetClasses', async () => {
        const owner = await harness.signUp('legacy-suggestion');
        await seedPrototypeBalances(owner);

        expect(await readSplit(owner)).toEqual({ chosen: false, targets: null, suggestedTargets: null, updatedAt: null });
        expect(await plan(owner, 120_000)).toEqual({
            status: 'missing_split',
            currency: 'BRL',
            amountMinor: 120_000,
            suggestedTargets: null
        });

        const classes = await harness.call<ClassListBody>(owner.token, 'GET', '/allocation/classes');
        expect(classes.status).toBe(200);
        expect(await readSplit(owner)).toEqual({ chosen: false, targets: null, suggestedTargets: null, updatedAt: null });
        expect(await plan(owner, 120_000)).toEqual({
            status: 'missing_split',
            currency: 'BRL',
            amountMinor: 120_000,
            suggestedTargets: null
        });

        const targetByKey: Readonly<Record<string, number>> = {
            rf_pos: 3000,
            rf_pre: 1000,
            rf_ipca: 2000,
            acoes_br: 2500,
            fii: 1500,
            acoes_eua: 0,
            reits: 0,
            cripto: 0
        };
        const editLegacy = await harness.call<ClassListBody>(owner.token, 'PUT', '/allocation/targets/classes', {
            targets: classes.body.data.map((item) => ({ classId: item.id, targetBps: targetByKey[item.systemKey ?? ''] ?? 0 }))
        });
        expect(editLegacy.status).toBe(200);

        expect(await readSplit(owner)).toEqual({
            chosen: false,
            targets: null,
            suggestedTargets: [...PROTOTYPE_SPLIT],
            updatedAt: null
        });
        expect(await plan(owner, 120_000)).toEqual({
            status: 'missing_split',
            currency: 'BRL',
            amountMinor: 120_000,
            suggestedTargets: [...PROTOTYPE_SPLIT]
        });

        const customSplit = [
            { group: 'fixed_income', targetBps: 5000 },
            { group: 'stocks', targetBps: 3000 },
            { group: 'real_estate_funds', targetBps: 2000 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 0 }
        ];
        await saveSplit(owner, customSplit);

        const afterSave = await readSplit(owner);
        expect(afterSave.chosen).toBe(true);
        expect(afterSave.targets).toEqual(customSplit);
        expect(afterSave.suggestedTargets).toBeNull();

        const legacyAfter = await harness.call<ClassListBody>(owner.token, 'GET', '/allocation/classes');
        expect(legacyAfter.body.data.map((item) => [item.systemKey, item.targetBps])).toEqual(
            editLegacy.body.data.map((item) => [item.systemKey, item.targetBps])
        );
    });

    it('bloqueia quando há saldo em dúvida, posição sem cotação ou câmbio ausente e destrava ao confirmar ou substituir', async () => {
        const owner = await harness.signUp('blocked-items');
        await saveSplit(owner);
        const uncertain = await addBalance(owner, {
            group: 'fixed_income',
            name: 'CDB a confirmar',
            bank: 'Banco X',
            valueMinor: 1_000_000,
            uncertain: true
        });
        const noQuotePos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: noQuoteId, quantity: '10' });
        expect(noQuotePos.status).toBe(201);

        const blocked = expectStatus(await plan(owner, 100_000), 'uncertain_balances');
        expect('groups' in blocked).toBe(false);
        expect('priorityGroup' in blocked).toBe(false);
        expect('totalAfterMinor' in blocked).toBe(false);
        expect(blocked.blockedItems).toEqual([
            expect.objectContaining({
                kind: 'balance',
                id: uncertain.balance.id,
                group: 'fixed_income',
                name: 'CDB a confirmar',
                bank: 'Banco X',
                reason: 'uncertain_balance'
            }),
            expect.objectContaining({
                kind: 'position',
                id: noQuotePos.body.id,
                group: 'stocks',
                symbol: 'NOQU3',
                reason: 'missing_quote'
            })
        ]);

        const confirmed = await harness.call(owner.token, 'PATCH', `${BALANCES_PATH}/${uncertain.balance.id}`, {
            valueMinor: 1_000_000,
            uncertain: false
        });
        expect(confirmed.status).toBe(200);
        await addBalance(owner, {
            valueMinor: 250_000,
            replaces: { kind: 'position', id: noQuotePos.body.id }
        });

        const unblocked = expectStatus(await plan(owner, 100_000), 'ready');
        expect(unblocked.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(100_000);

        const usdPos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: vooId, quantity: '2' });
        expect(usdPos.status).toBe(201);
        await harness.pg.query(`DELETE FROM "ExchangeRates" WHERE currency = 'USD'`);
        try {
            const missingRate = expectStatus(await plan(owner, 100_000), 'uncertain_balances');
            expect(missingRate.blockedItems).toEqual([
                expect.objectContaining({
                    kind: 'position',
                    id: usdPos.body.id,
                    group: 'international',
                    symbol: 'VOO',
                    reason: 'missing_rate'
                })
            ]);
        } finally {
            await seedUsdRate(harness, '5.42');
        }
    });

    it('objetivos atrasados não mudam o cálculo do aporte por grupo', async () => {
        const owner = await harness.signUp('goals-ignored');
        await addBalance(owner, { group: 'fixed_income', name: 'RF', valueMinor: 4_240_000 });
        await addBalance(owner, { group: 'real_estate_funds', name: 'FII', valueMinor: 1_100_000 });
        const bovaPos = await harness.call<{ id: string }>(owner.token, 'POST', '/positions', { assetId: bovaId, quantity: '100' });
        expect(bovaPos.status).toBe(201);
        const targetDate: string = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const goal = await harness.call<{ id: string }>(owner.token, 'POST', '/goals', {
            kind: 'travel',
            name: 'Viagem',
            targetMinor: 2_000_000,
            targetDate,
            holdings: [{ kind: 'position', holdingId: bovaPos.body.id, shareBps: 10_000 }]
        });
        expect(goal.status).toBe(201);
        await harness.pg.query(
            `UPDATE "Goals"
             SET "planStartMonth" = date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo') - interval '6 months'),
                 "planStartMinor" = 0,
                 "planMonths" = 12
             WHERE id = $1`,
            [goal.body.id]
        );
        await saveSplit(owner);

        const result = expectStatus(await plan(owner, 900_000), 'ready');

        expect(result.groups.filter((item) => item.amountMinor > 0).map((item) => [item.group, item.amountMinor])).toEqual([
            ['fixed_income', 42_626],
            ['stocks', 857_374]
        ]);
    });

    it('serializa primeira gravação e dois toques ao mesmo tempo em uma só divisão e suporta desfazer seguro', async () => {
        const doubleTapOwner = await harness.signUp('concurrent-same');
        const [firstSame, secondSame] = await Promise.all([saveSplit(doubleTapOwner), saveSplit(doubleTapOwner)]);
        expect(secondSame.undo).toEqual(firstSame.undo);
        const sameRows = await harness.pg.query('SELECT id FROM "PortfolioGroupTargets" WHERE "companyId" = $1', [
            doubleTapOwner.company.id
        ]);
        expect(sameRows.rows).toHaveLength(1);

        expect(await undoSplit(doubleTapOwner, firstSame.undo.changeId)).toEqual({ reverted: true, skipped: false, targets: null });
        expect(await undoSplit(doubleTapOwner, firstSame.undo.changeId)).toEqual({ reverted: false, skipped: false, targets: null });
        expect((await readSplit(doubleTapOwner)).chosen).toBe(false);
        expect((await plan(doubleTapOwner, 100_000)).status).toBe('missing_split');

        const raceOwner = await harness.signUp('concurrent-diff');
        const splitA = [...PROTOTYPE_SPLIT];
        const splitB = [
            { group: 'fixed_income', targetBps: 5000 },
            { group: 'stocks', targetBps: 3000 },
            { group: 'real_estate_funds', targetBps: 2000 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 0 }
        ];
        const writes = await Promise.all([saveSplit(raceOwner, splitA), saveSplit(raceOwner, splitB)]);
        const raceRows = await harness.pg.query('SELECT id FROM "PortfolioGroupTargets" WHERE "companyId" = $1', [raceOwner.company.id]);
        expect(raceRows.rows).toHaveLength(1);
        const active = await readSplit(raceOwner);
        const winner = writes.find((entry) => JSON.stringify(entry.targets) === JSON.stringify(active.targets))!;
        const earlier = writes.find((entry) => entry.undo.changeId !== winner.undo.changeId)!;

        expect(await undoSplit(raceOwner, earlier.undo.changeId)).toEqual({
            reverted: false,
            skipped: true,
            targets: winner.targets
        });
        expect(await undoSplit(raceOwner, winner.undo.changeId)).toEqual({
            reverted: true,
            skipped: false,
            targets: earlier.targets
        });
        expect((await readSplit(raceOwner)).targets).toEqual(earlier.targets);
    });

    it('exige sessão, restringe escrita a editor, valida entradas e isola por empresa', async () => {
        const owner = await harness.signUp('roles-owner');
        const viewer = await asRole(harness, owner, 'viewer');
        const editor = await asRole(harness, owner, 'editor');
        const other = await harness.signUp('roles-other');

        expect((await harness.call(null, 'GET', TARGETS_PATH)).status).toBe(401);
        expect((await harness.call(null, 'PUT', TARGETS_PATH, { targets: PROTOTYPE_SPLIT })).status).toBe(401);
        expect((await harness.call(null, 'POST', `${TARGETS_PATH}/undo`, { changeId: crypto.randomUUID() })).status).toBe(401);
        expect((await harness.call(null, 'GET', CONTRIBUTION_PATH)).status).toBe(401);

        expect((await harness.call(viewer.token, 'PUT', TARGETS_PATH, { targets: PROTOTYPE_SPLIT })).status).toBe(403);
        expect((await harness.call(viewer.token, 'POST', `${TARGETS_PATH}/undo`, { changeId: crypto.randomUUID() })).status).toBe(403);
        const saved = await saveSplit(editor);
        expect((await readSplit(viewer)).targets).toEqual([...PROTOTYPE_SPLIT]);
        expect((await plan(viewer)).status).toBe('ready');

        const badSum = await harness.call<ProblemBody>(owner.token, 'PUT', TARGETS_PATH, {
            targets: [
                { group: 'fixed_income', targetBps: 6000 },
                { group: 'stocks', targetBps: 3900 }
            ]
        });
        expect(badSum.status).toBe(422);
        expect(badSum.body.type).toBe('contribution.group_targets_must_sum_100');
        expect(badSum.body.meta?.sumBps).toBe(9900);

        for (const invalidQuery of ['?amountMinor=0', '?amountMinor=-5', '?amountMinor=1.5', '?amountMinor=abc']) {
            expect((await harness.call(owner.token, 'GET', `${CONTRIBUTION_PATH}${invalidQuery}`)).status).toBe(400);
        }
        expect((await harness.call(owner.token, 'PUT', TARGETS_PATH, { targets: [] })).status).toBe(400);

        expect((await readSplit(other)).chosen).toBe(false);
        expect(await undoSplit(other, saved.undo.changeId)).toEqual({ reverted: false, skipped: true, targets: null });
        expect((await readSplit(owner)).targets).toEqual([...PROTOTYPE_SPLIT]);
    });

    it('inclui a divisão na presença de dados, exportação JSON/planilha e exclusão em cascata da conta', async () => {
        const owner = await harness.signUp('export-split-a');
        const other = await harness.signUp('export-split-b');
        const saved = await saveSplit(owner);
        await saveSplit(other, [{ group: 'crypto', targetBps: 10_000 }]);

        const emptiness = harness.app.get(AccountEmptinessService, { strict: false });
        expect(await harness.inCompany(owner.company.id, async () => emptiness.isEmpty(owner.company.id))).toBe(false);

        const exporter = harness.app.get(GroupTargetsAccountExporter, { strict: false });
        const crossExport = await harness.inCompany(other.company.id, async () => exporter.exportAll(owner.company.id));
        expect(crossExport.targets).toEqual([...PROTOTYPE_SPLIT]);

        const json = await harness.call<{ sections: Record<string, unknown> }>(owner.token, 'GET', '/account/export');
        expect(json.status).toBe(200);
        expect(json.body.sections['portfolio-group-targets']).toEqual({
            targets: [...PROTOTYPE_SPLIT],
            updatedAt: saved.updatedAt,
            pendingChange: { changeId: saved.undo.changeId, kind: 'empty' }
        });

        const raw = await harness.callRaw(owner.token, '/account/export/spreadsheets');
        expect(raw.status).toBe(200);
        const zip = await JSZip.loadAsync(raw.bytes);
        const workbook = new Workbook();
        const bytes = await zip.file('metas.xlsx')!.async('nodebuffer');
        await workbook.xlsx.load(bytes as unknown as Parameters<Workbook['xlsx']['load']>[0]);
        const sheet = workbook.getWorksheet('Divisão por grupo');
        expect(sheet).toBeDefined();
        expect(sheet?.rowCount).toBe(6);
        expect(sheet?.getCell('A2').value).toBe('Renda fixa');
        expect(sheet?.getCell('B2').value).toBe(0.6);

        const deleted = await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email });
        expect(deleted.status).toBe(204);
        const remaining = await harness.pg.query('SELECT id FROM "PortfolioGroupTargets" WHERE "companyId" = $1', [owner.company.id]);
        expect(remaining.rows).toEqual([]);
        expect((await readSplit(other)).targets).toEqual([
            { group: 'fixed_income', targetBps: 0 },
            { group: 'stocks', targetBps: 0 },
            { group: 'real_estate_funds', targetBps: 0 },
            { group: 'international', targetBps: 0 },
            { group: 'crypto', targetBps: 10_000 }
        ]);
    });
});
