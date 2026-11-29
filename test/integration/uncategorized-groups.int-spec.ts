import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { Account, AllocationHarness } from './support/allocation-harness';

interface CategoryBody {
    readonly id: string;
    readonly systemKey: string | null;
}

interface GroupBody {
    readonly scope: string;
    readonly key: string;
    readonly label: string;
    readonly direction: string;
    readonly currency: string;
    readonly count: number;
    readonly totalMinor: number;
    readonly examples: { id: string; description: string; categoryId: string | null }[];
}

interface GroupsBody {
    readonly month: string | null;
    readonly direction: string;
    readonly count: number;
    readonly groups: GroupBody[];
}

interface CategorizedBody {
    readonly rule: { id: string; matchType: string; label: string; appliesTo: string; categoryId: string };
    readonly recategorized: number;
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: { reason?: string };
}

const MARIA_DOCUMENT: string = '00000000191';
const MERCHANT: string = 'XPTOQWZ MOBILIDADE TRIP';

function item(
    externalId: string,
    date: string,
    amountMinor: number,
    description: string,
    extra: Partial<IncomingTransaction> = {}
): IncomingTransaction {
    return { externalId, date, amountMinor, currency: 'BRL', description, ...extra };
}

function pix(externalId: string, date: string, amountMinor: number): IncomingTransaction {
    return item(externalId, date, amountMinor, 'Pix enviado · Maria Souza', {
        counterpartyName: 'Maria Souza',
        counterpartyDocument: MARIA_DOCUMENT
    });
}

describe('sem categoria agrupado por estabelecimento', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('uncategorized_groups');
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function seed(owner: Account, source: 'pluggy' | 'sample', items: IncomingTransaction[]): Promise<void> {
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const ingestion: TransactionIngestionService = harness.app.get(TransactionIngestionService, { strict: false });
        const account = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'pluggy',
                externalId: 'ext-conta',
                kind: 'checking',
                name: 'Conta',
                currency: 'BRL'
            })
        );
        await harness.inCompany(owner.company.id, async () => ingestion.ingest({ accountId: account.id, source, items }));
    }

    async function monthOf(owner: Account): Promise<void> {
        await seed(owner, 'pluggy', [
            item('pluggy:x1', '2026-09-03', -1200, MERCHANT),
            item('pluggy:x2', '2026-09-10', -1800, MERCHANT),
            item('pluggy:x3', '2026-09-20', -2100, MERCHANT),
            item('pluggy:x0', '2026-08-15', -900, MERCHANT),
            pix('pluggy:p1', '2026-09-05', -35000),
            pix('pluggy:p2', '2026-09-25', -45000),
            item('pluggy:c1', '2026-09-12', -5990, 'CARTAO LOJA KWYZZ PARC'),
            item('pluggy:in1', '2026-09-14', 2500, 'ESTORNO KWYZZ QQ')
        ]);
        await seed(owner, 'sample', [item('sample:x9', '2026-09-11', -700, MERCHANT)]);
    }

    async function groups(owner: Account, query: string): Promise<{ status: number; body: GroupsBody }> {
        return harness.call<GroupsBody>(owner.token, 'GET', `/spending/transactions/uncategorized-groups${query}`);
    }

    async function counted(owner: Account, query: string): Promise<number> {
        return (await harness.call<{ count: number }>(owner.token, 'GET', `/spending/transactions/uncategorized-count${query}`)).body.count;
    }

    async function category(owner: Account, systemKey: string): Promise<CategoryBody> {
        const body = (await harness.call<{ categories: CategoryBody[] }>(owner.token, 'GET', '/spending/categories')).body;
        return body.categories.find((candidate: CategoryBody) => candidate.systemKey === systemKey) as CategoryBody;
    }

    async function idOf(owner: Account, externalId: string): Promise<string> {
        const result = await harness.pg.query<{ id: string }>(
            'SELECT "id" FROM "Transactions" WHERE "companyId" = $1 AND "externalId" = $2',
            [owner.company.id, externalId]
        );
        return result.rows[0]?.id as string;
    }

    it('exige sessão nas rotas novas', async () => {
        const statuses: number[] = await Promise.all([
            harness.call(null, 'GET', '/spending/transactions/uncategorized-groups').then((response) => response.status),
            harness.call(null, 'POST', '/spending/transactions/uncategorized-groups/categorize', {}).then((response) => response.status)
        ]);

        expect(statuses).toEqual([401, 401]);
    });

    it('agrupa Pix para pessoa, cartão e estabelecimento repetido, do maior para o menor, e a soma bate com o contador', async () => {
        const owner: Account = await harness.signUp('groups');
        await monthOf(owner);

        const september = await groups(owner, '?month=2026-09');
        const allTime = await groups(owner, '');
        const incoming = await groups(owner, '?month=2026-09&direction=in');
        const invalid = await groups(owner, '?month=2026-13&direction=both');

        expect(september.status).toBe(200);
        expect(september.body).toMatchObject({ month: '2026-09', direction: 'out', count: 6 });
        expect(september.body.count).toBe(await counted(owner, '?month=2026-09'));
        expect(september.body.groups.map((group: GroupBody) => [group.scope, group.label, group.count, group.totalMinor])).toEqual([
            ['description', MERCHANT, 3, -5100],
            ['counterparty', 'Maria Souza', 2, -80000],
            ['description', 'CARTAO LOJA KWYZZ PARC', 1, -5990]
        ]);
        const merchant: GroupBody | undefined = september.body.groups[0];
        expect(merchant?.examples.map((example) => example.description)).toEqual([MERCHANT, MERCHANT, MERCHANT]);
        expect(merchant?.examples.every((example) => example.categoryId === null)).toBe(true);
        expect(september.body.groups[1]?.key).not.toContain(MARIA_DOCUMENT);
        expect(allTime.body.count).toBe(await counted(owner, ''));
        expect(allTime.body.groups[0]).toMatchObject({ label: MERCHANT, count: 4 });
        expect(allTime.body.groups[0]?.examples).toHaveLength(3);
        expect(incoming.body.groups.map((group: GroupBody) => [group.direction, group.count, group.totalMinor])).toEqual([['in', 1, 2500]]);
        expect(invalid.status).toBe(400);
    });

    it('categorizar um grupo cria a regra, zera o grupo, baixa o contador e respeita a correção manual', async () => {
        const owner: Account = await harness.signUp('categorize');
        await monthOf(owner);
        const transport: CategoryBody = await category(owner, 'transport');
        const eatingOut: CategoryBody = await category(owner, 'eating_out');
        const corrected: string = await idOf(owner, 'pluggy:x3');
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${corrected}`, { categoryId: eatingOut.id });
        const before: number = await counted(owner, '');
        const merchant: GroupBody | undefined = (await groups(owner, '')).body.groups.find((group: GroupBody) => group.label === MERCHANT);

        const categorized = await harness.call<CategorizedBody>(
            owner.token,
            'POST',
            '/spending/transactions/uncategorized-groups/categorize',
            {
                scope: merchant?.scope,
                key: merchant?.key,
                direction: merchant?.direction,
                categoryId: transport.id
            }
        );

        expect(merchant?.count).toBe(3);
        expect(categorized.status).toBe(200);
        expect(categorized.body.recategorized).toBe(4);
        expect(categorized.body.rule).toMatchObject({ matchType: 'description', appliesTo: 'out', categoryId: transport.id });
        expect(await counted(owner, '')).toBe(before - 3);
        expect((await groups(owner, '')).body.groups.map((group: GroupBody) => group.label)).not.toContain(MERCHANT);
        const rows = await harness.pg.query<{ externalId: string; categoryId: string; categorySource: string }>(
            `SELECT "externalId", "categoryId", "categorySource" FROM "Transactions"
             WHERE "companyId" = $1 AND "externalId" IN ('pluggy:x1', 'pluggy:x3', 'sample:x9') ORDER BY "externalId"`,
            [owner.company.id]
        );
        expect(rows.rows).toEqual([
            { externalId: 'pluggy:x1', categoryId: transport.id, categorySource: 'rule' },
            { externalId: 'pluggy:x3', categoryId: eatingOut.id, categorySource: 'user' },
            { externalId: 'sample:x9', categoryId: transport.id, categorySource: 'rule' }
        ]);
        await seed(owner, 'pluggy', [item('pluggy:x4', '2026-10-03', -1300, MERCHANT)]);
        const next = await harness.pg.query<{ categoryId: string; categorySource: string }>(
            `SELECT "categoryId", "categorySource" FROM "Transactions" WHERE "companyId" = $1 AND "externalId" = 'pluggy:x4'`,
            [owner.company.id]
        );
        expect(next.rows[0]).toEqual({ categoryId: transport.id, categorySource: 'rule' });
    });

    it('categorizar o Pix para pessoa usa a regra de favorecido', async () => {
        const owner: Account = await harness.signUp('categorize-pix');
        await monthOf(owner);
        const housing: CategoryBody = await category(owner, 'housing');
        const maria: GroupBody | undefined = (await groups(owner, '?month=2026-09')).body.groups.find(
            (group: GroupBody) => group.scope === 'counterparty'
        );

        const categorized = await harness.call<CategorizedBody>(
            owner.token,
            'POST',
            '/spending/transactions/uncategorized-groups/categorize',
            {
                scope: 'counterparty',
                key: maria?.key,
                direction: 'out',
                categoryId: housing.id
            }
        );

        expect(categorized.body).toMatchObject({ recategorized: 2, rule: { matchType: 'counterparty', label: 'Maria Souza' } });
    });

    it('recusa chave vazia, grupo vazio, categoria de renda em saída e corpo inválido; a company B não alcança o grupo da A', async () => {
        const owner: Account = await harness.signUp('categorize-errors');
        const stranger: Account = await harness.signUp('categorize-stranger');
        await monthOf(owner);
        const income: CategoryBody = await category(owner, 'income');
        const transport: CategoryBody = await category(owner, 'transport');
        const strangerTransport: CategoryBody = await category(stranger, 'transport');
        const merchant: GroupBody | undefined = (await groups(owner, '')).body.groups[0];
        const post = async (account: Account, body: unknown): Promise<{ status: number; body: ProblemBody }> =>
            harness.call<ProblemBody>(account.token, 'POST', '/spending/transactions/uncategorized-groups/categorize', body);

        const empty = await post(owner, { scope: 'description', key: ' ', direction: 'out', categoryId: transport.id });
        const missing = await post(owner, { scope: 'description', key: 'NADA AQUI', direction: 'out', categoryId: transport.id });
        const mismatch = await post(owner, { scope: merchant?.scope, key: merchant?.key, direction: 'out', categoryId: income.id });
        const malformed = await post(owner, { scope: 'contains', key: 'X', direction: 'out', categoryId: transport.id });
        const foreign = await post(stranger, {
            scope: merchant?.scope,
            key: merchant?.key,
            direction: 'out',
            categoryId: strangerTransport.id
        });
        const strangerGroups = await groups(stranger, '');

        expect(empty).toMatchObject({ status: 422, body: { type: 'categories.invalid_rule', meta: { reason: 'key_empty' } } });
        expect(missing).toMatchObject({ status: 422, body: { type: 'categories.invalid_rule', meta: { reason: 'group_empty' } } });
        expect(mismatch).toMatchObject({ status: 422, body: { type: 'transactions.category_kind_mismatch' } });
        expect(malformed.status).toBe(400);
        expect(foreign).toMatchObject({ status: 422, body: { type: 'categories.invalid_rule' } });
        expect(strangerGroups.body).toMatchObject({ count: 0, groups: [] });
        expect((await groups(owner, '')).body.groups[0]).toMatchObject({ label: MERCHANT, count: 4 });
    });
});
