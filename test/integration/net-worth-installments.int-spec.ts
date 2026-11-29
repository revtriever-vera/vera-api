import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecurringDetectionApplication } from '../../src/modules/recurring/application/recurring-detection.application';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { CapturingPublisher } from './support/queue';

const TODAY: string = DateUtil.todayInBrazil();
const DAY_MS: number = 86_400_000;
const CHARGE_AGES: readonly number[] = [130, 100, 70, 40, 10];
const BALANCE_AGE: number = 85;
const INSTALLMENT: number = 185_000;

interface SuggestedBody {
    readonly id: string;
    readonly name: string;
    readonly status: string;
}

interface ItemBody {
    readonly id: string;
    readonly kind: string;
    readonly valueMinor: number;
    readonly informedMinor: number;
    readonly estimatedMinor: number | null;
    readonly estimated: boolean;
    readonly paidInstallmentsSince: number;
    readonly installmentsLeft: number | null;
    readonly installmentsLeftNow: number | null;
    readonly installmentMinor: number | null;
    readonly recurringSeriesId: string | null;
    readonly linkBroken: boolean;
    readonly suggestedSeries: SuggestedBody[];
    readonly values?: { valueDate: string; valueMinor: number; installmentsLeft: number | null }[];
    readonly type?: string;
    readonly meta?: Record<string, unknown>;
}

interface OverviewBody {
    readonly debtsMinor: number;
    readonly items: ItemBody[];
}

interface HistoryBody {
    readonly points: { month: string; debtsMinor: number }[];
    readonly current: { debtsMinor: number };
}

interface Seeded {
    readonly owner: Account;
    readonly seriesId: string;
}

function daysAgo(days: number): string {
    return new Date(new Date(`${TODAY}T00:00:00Z`).getTime() - days * DAY_MS).toISOString().slice(0, 10);
}

function chargesOf(prefix: string, description: string, amountMinor: number): IncomingTransaction[] {
    return CHARGE_AGES.map((age: number, index: number) => ({
        externalId: `${prefix}-${String(index)}`,
        date: daysAgo(age),
        amountMinor,
        currency: 'BRL',
        description
    }));
}

describe('net worth installments', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('net_worth_installments', new CapturingPublisher());
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function seriesIdOf(owner: Account, name: string): Promise<string> {
        const result = await harness.pg.query<{ id: string }>(
            `SELECT "id" FROM "RecurringSeries" WHERE "companyId" = $1 AND "name" = $2 AND "deletedAt" IS NULL`,
            [owner.company.id, name]
        );
        const id: string | undefined = result.rows[0]?.id;
        if (id === undefined) {
            throw new Error(`series ${name} not detected`);
        }
        return id;
    }

    async function statusOf(seriesId: string): Promise<string | undefined> {
        return (await harness.pg.query<{ status: string }>(`SELECT "status" FROM "RecurringSeries" WHERE "id" = $1`, [seriesId])).rows[0]
            ?.status;
    }

    async function seeded(label: string): Promise<Seeded> {
        const owner: Account = await harness.signUp(label);
        await harness.inCompany(owner.company.id, async () => {
            const account = await harness.app.get(FinancialAccountService, { strict: false }).upsertProviderAccount({
                provider: 'pluggy',
                externalId: `checking-${owner.company.id}`,
                kind: 'credit_card',
                name: 'Conta',
                currency: 'BRL'
            });
            await harness.app.get(TransactionIngestionService, { strict: false }).ingest({
                accountId: account.id,
                source: 'pluggy',
                items: [
                    ...chargesOf('fin', 'FINANCIAMENTO HABITACIONAL CAIXA', -INSTALLMENT),
                    ...chargesOf('gym', 'ACADEMIA BOA FORMA', -9_000)
                ]
            });
            await harness.app.get(RecurringDetectionApplication, { strict: false }).detect(owner.company.id);
        });
        return { owner, seriesId: await seriesIdOf(owner, 'Financiamento Habitacional Caixa') };
    }

    async function createDebt(owner: Account, body: Record<string, unknown>): Promise<ItemBody> {
        const response: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', '/net-worth/items', {
            kind: 'mortgage',
            valueMinor: 10_000_000,
            valueDate: daysAgo(BALANCE_AGE),
            installmentMinor: INSTALLMENT,
            installmentsLeft: 100,
            ...body
        });
        expect(response.status).toBe(201);
        return response.body;
    }

    async function patch(owner: Account, id: string, body: Record<string, unknown>): Promise<ApiResponse<ItemBody>> {
        return harness.call<ItemBody>(owner.token, 'PATCH', `/net-worth/items/${id}`, body);
    }

    async function overview(owner: Account): Promise<OverviewBody> {
        return (await harness.call<OverviewBody>(owner.token, 'GET', '/net-worth')).body;
    }

    it('sugere a conta de R$ 1.850 para a parcela de R$ 1.850 e não para a de R$ 900; ligar confirma a conta e estima R$ 97.000', async () => {
        const { owner, seriesId } = await seeded('estimate');
        const debt: ItemBody = await createDebt(owner, {});
        const cheap: ItemBody = await createDebt(owner, { kind: 'personal_loan', installmentMinor: 90_000, installmentsLeft: null });

        const before: OverviewBody = await overview(owner);
        const linked: ApiResponse<ItemBody> = await patch(owner, debt.id, { recurringSeriesId: seriesId });
        const after: OverviewBody = await overview(owner);

        expect(before.items.find((item: ItemBody) => item.id === debt.id)?.suggestedSeries).toEqual([
            expect.objectContaining({ id: seriesId, status: 'suggested' })
        ]);
        expect(before.items.find((item: ItemBody) => item.id === cheap.id)?.suggestedSeries).toEqual([]);
        expect(linked.status).toBe(200);
        expect(linked.body).toMatchObject({
            recurringSeriesId: seriesId,
            estimated: true,
            valueMinor: 9_700_000,
            estimatedMinor: 9_700_000,
            informedMinor: 10_000_000,
            paidInstallmentsSince: 3,
            installmentsLeft: 100,
            installmentsLeftNow: 97,
            linkBroken: false,
            suggestedSeries: []
        });
        expect(await statusOf(seriesId)).toBe('confirmed');
        expect(after.debtsMinor).toBe(9_700_000 + 10_000_000);
    });

    it('a evolução usa a estimativa com as cobranças até o dia 1º de cada mês', async () => {
        const { owner, seriesId } = await seeded('history');
        const debt: ItemBody = await createDebt(owner, {});
        await patch(owner, debt.id, { recurringSeriesId: seriesId });
        const balanceDate: string = daysAgo(BALANCE_AGE);
        const chargeDates: string[] = CHARGE_AGES.map(daysAgo);

        const history: HistoryBody = (await harness.call<HistoryBody>(owner.token, 'GET', '/net-worth/history')).body;

        expect(history.points.length).toBeGreaterThan(0);
        for (const point of history.points) {
            const firstDay: string = `${point.month}-01`;
            const paid: number = chargeDates.filter((date: string) => date > balanceDate && date <= firstDay).length;
            expect(point.debtsMinor).toBe(firstDay < balanceDate ? 0 : 100_000 * (100 - paid));
        }
        expect(history.current.debtsMinor).toBe(9_700_000);
    });

    it('informar um valor novo com installmentsLeft zera a contagem; encerrar a conta volta ao informado com linkBroken', async () => {
        const { owner, seriesId } = await seeded('confirm');
        const debt: ItemBody = await createDebt(owner, {});
        await patch(owner, debt.id, { recurringSeriesId: seriesId });

        const confirmed: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', `/net-worth/items/${debt.id}/values`, {
            valueMinor: 9_740_000,
            installmentsLeft: 97
        });
        const stopped = await harness.call(owner.token, 'POST', `/spending/recurring/${seriesId}/stop`);
        const broken: ItemBody = (await harness.call<ItemBody>(owner.token, 'GET', `/net-worth/items/${debt.id}`)).body;

        expect(confirmed.status).toBe(201);
        expect(confirmed.body).toMatchObject({
            estimated: false,
            estimatedMinor: null,
            paidInstallmentsSince: 0,
            valueMinor: 9_740_000,
            installmentsLeft: 97,
            installmentsLeftNow: 97
        });
        expect(confirmed.body.values?.at(-1)).toMatchObject({ valueMinor: 9_740_000, installmentsLeft: 97 });
        expect(stopped.status).toBe(200);
        expect(broken).toMatchObject({ linkBroken: true, estimated: false, valueMinor: 9_740_000 });
        expect((await overview(owner)).debtsMinor).toBe(9_740_000);
    });

    it('com o saldo informado há 366 dias não estima, mesmo com conta ligada e cobranças', async () => {
        const { owner, seriesId } = await seeded('old');
        const debt: ItemBody = await createDebt(owner, { valueDate: daysAgo(366) });

        const linked: ApiResponse<ItemBody> = await patch(owner, debt.id, { recurringSeriesId: seriesId });

        expect(linked.body).toMatchObject({ estimated: false, estimatedMinor: null, valueMinor: 10_000_000, paidInstallmentsSince: 0 });
    });

    it('recusa campos de parcela em bem, série em cartão parcelado, série de outra conta, dispensada ou já ligada', async () => {
        const { owner, seriesId } = await seeded('refuse');
        const other: Seeded = await seeded('refuse-other');
        const home: ApiResponse<ItemBody> = await harness.call<ItemBody>(owner.token, 'POST', '/net-worth/items', {
            kind: 'real_estate',
            valueMinor: 40_000_000
        });
        const card: ItemBody = await createDebt(owner, { kind: 'card_installments' });
        const debt: ItemBody = await createDebt(owner, {});
        const second: ItemBody = await createDebt(owner, {});
        const gymId: string = await seriesIdOf(owner, 'Academia Boa Forma');
        await harness.call(owner.token, 'POST', `/spending/recurring/${gymId}/dismiss`);

        const onAsset = await patch(owner, home.body.id, { installmentMinor: 100 });
        const assetCreate = await harness.call<ItemBody>(owner.token, 'POST', '/net-worth/items', {
            kind: 'fgts',
            valueMinor: 1,
            installmentsLeft: 3
        });
        const onCard = await patch(owner, card.id, { recurringSeriesId: seriesId });
        const foreign = await patch(owner, debt.id, { recurringSeriesId: other.seriesId });
        const dismissed = await patch(owner, debt.id, { recurringSeriesId: gymId });
        const first = await patch(owner, debt.id, { recurringSeriesId: seriesId });
        const twice = await patch(owner, second.id, { recurringSeriesId: seriesId });

        expect([onAsset.status, onAsset.body.type, onAsset.body.meta?.['field']]).toEqual([
            422,
            'net_worth.installments_not_allowed',
            'installmentMinor'
        ]);
        expect([assetCreate.status, assetCreate.body.type]).toEqual([422, 'net_worth.installments_not_allowed']);
        expect([onCard.status, onCard.body.type]).toEqual([422, 'net_worth.installments_not_allowed']);
        expect([foreign.status, foreign.body.type, foreign.body.meta?.['reason']]).toEqual([
            422,
            'net_worth.series_not_linkable',
            'not_found'
        ]);
        expect([dismissed.status, dismissed.body.meta?.['reason']]).toEqual([422, 'dismissed']);
        expect(first.status).toBe(200);
        expect([twice.status, twice.body.meta?.['reason']]).toEqual([422, 'already_linked']);
        expect(await statusOf(other.seriesId)).toBe('suggested');
    });

    it('com Gastos desligado não há sugestão de conta', async () => {
        const { owner } = await seeded('spending-off');
        const debt: ItemBody = await createDebt(owner, {});

        await harness.call(owner.token, 'PATCH', '/account/modules', { spending: false });
        const detail: ItemBody = (await harness.call<ItemBody>(owner.token, 'GET', `/net-worth/items/${debt.id}`)).body;
        const listed: ItemBody | undefined = (await overview(owner)).items.find((item: ItemBody) => item.id === debt.id);

        expect(detail.suggestedSeries).toEqual([]);
        expect(listed?.suggestedSeries).toEqual([]);
    });
});
