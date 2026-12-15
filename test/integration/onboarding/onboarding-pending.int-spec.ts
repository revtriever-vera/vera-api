import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Account, AllocationHarness } from '../support/allocation-harness';

interface PendingBody {
    readonly key: string;
    readonly label: string;
    readonly automatic: boolean;
}

interface StateBody {
    readonly script: { readonly status: string; readonly pending: readonly PendingBody[] } | null;
}

interface ClassBody {
    readonly id: string;
    readonly targetBps: number;
}

interface CategoryBody {
    readonly id: string;
    readonly kind: string;
}

interface ProblemBody {
    readonly type: string;
}

interface SeedItem {
    readonly key: string;
    readonly label: string;
}

const C6: SeedItem = { key: 'portfolio.c6', label: 'Investimentos: cadastrar o C6 Global Invest à mão' };

describe('onboarding pending items read from the account data', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('onboarding_pending');
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function accountWithPending(label: string, pending: readonly SeedItem[]): Promise<Account> {
        const account: Account = await harness.signUp(label);
        const opened = await harness.call(account.token, 'GET', '/onboarding/conversation');
        expect(opened.status).toBe(200);
        await harness.pg.query(
            `UPDATE "OnboardingStates" SET "script" = jsonb_set(jsonb_set("script", '{pending}', $2::jsonb), '{status}', '"done"')
             WHERE "companyId" = $1`,
            [account.company.id, JSON.stringify(pending)]
        );
        return account;
    }

    async function pendingOf(account: Account): Promise<readonly PendingBody[]> {
        const response = await harness.call<StateBody>(account.token, 'GET', '/onboarding');
        expect(response.status).toBe(200);
        return response.body.script?.pending ?? [];
    }

    async function keysOf(account: Account): Promise<readonly string[]> {
        return (await pendingOf(account)).map((item: PendingBody): string => item.key);
    }

    async function insertAccount(account: Account): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "currency") VALUES ($1, $2, 'checking', 'Conta', 'BRL')`,
            [id, account.company.id]
        );
        return id;
    }

    async function insertTransaction(account: Account, accountId: string, amountMinor: number): Promise<string> {
        const id: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Transactions" ("id", "companyId", "accountId", "source", "externalId", "date", "amountMinor", "currency",
                                         "description", "normalizedDescription", "categorySource")
             VALUES ($1, $2, $3, 'ofx', $4, now(), $5, 'BRL', 'COMPRA', 'COMPRA', 'none')`,
            [id, account.company.id, accountId, `ofx:${id}`, String(amountMinor)]
        );
        return id;
    }

    it('só a carteira-alvo salva pela pessoa tira as duas pendências de carteira-alvo; voltar à meta sugerida não tira', async () => {
        const account: Account = await accountWithPending('target', [
            { key: 'portfolio.target', label: 'Investimentos: definir a carteira-alvo' },
            { key: 'setup.target', label: 'Configuração: Carteira-alvo' },
            C6
        ]);

        expect(await pendingOf(account)).toEqual([
            { key: 'portfolio.target', label: 'Investimentos: definir a carteira-alvo', automatic: true },
            { key: 'setup.target', label: 'Investimentos: definir a carteira-alvo', automatic: true },
            { ...C6, automatic: false }
        ]);

        const classes = await harness.call<{ data: ClassBody[] }>(account.token, 'GET', '/allocation/classes');
        const definedOf = async (): Promise<boolean> =>
            (await harness.call<{ targetsDefined: boolean }>(account.token, 'GET', '/allocation/settings')).body.targetsDefined;
        const reset = await harness.call(account.token, 'POST', '/allocation/targets/reset');
        expect(reset.status).toBe(200);

        expect(await keysOf(account)).toEqual(['portfolio.target', 'setup.target', C6.key]);
        expect(await definedOf()).toBe(false);

        const saved = await harness.call(account.token, 'PUT', '/allocation/targets/classes', {
            targets: classes.body.data.map((item: ClassBody) => ({ classId: item.id, targetBps: item.targetBps }))
        });
        expect(saved.status).toBe(200);

        expect(await keysOf(account)).toEqual([C6.key]);
        expect(await definedOf()).toBe(true);
    });

    it('as transações sem categoria usam a contagem atual, baixam ao revisar e somem no zero', async () => {
        const account: Account = await accountWithPending('uncategorized', [
            { key: 'spending.uncategorized', label: 'Gastos: revisar 12 transações sem categoria' }
        ]);
        const accountId: string = await insertAccount(account);
        const first: string = await insertTransaction(account, accountId, -5000);
        const second: string = await insertTransaction(account, accountId, -7000);
        await insertTransaction(account, accountId, 90000);

        expect(await pendingOf(account)).toEqual([
            { key: 'spending.uncategorized', label: 'Gastos: revisar 2 transações sem categoria', automatic: true }
        ]);

        const categories = await harness.call<{ categories: CategoryBody[] }>(account.token, 'GET', '/spending/categories');
        const expense: CategoryBody | undefined = categories.body.categories.find((item: CategoryBody) => item.kind === 'expense');
        expect(expense).toBeDefined();
        const reviewed = await harness.call(account.token, 'PATCH', `/spending/transactions/${first}`, { categoryId: expense?.id });
        expect(reviewed.status).toBe(200);

        expect(await pendingOf(account)).toEqual([
            { key: 'spending.uncategorized', label: 'Gastos: revisar 1 transação sem categoria', automatic: true }
        ]);

        await harness.call(account.token, 'PATCH', `/spending/transactions/${second}`, { categoryId: expense?.id });

        expect(await pendingOf(account)).toEqual([]);
    });

    it('o extrato do banco e o trazer transações somem quando há transações na conta', async () => {
        const account: Account = await accountWithPending('statement', [
            { key: 'setup.statement', label: 'Configuração: Extrato do banco' },
            { key: 'spending.statementFormat', label: 'Gastos: mandar o extrato em OFX ou CSV' },
            { key: 'spending.transactions', label: 'Gastos: trazer as transações' }
        ]);

        expect(await pendingOf(account)).toEqual([
            { key: 'setup.statement', label: 'Gastos: mandar o extrato do banco', automatic: true },
            { key: 'spending.statementFormat', label: 'Gastos: mandar o extrato em OFX ou CSV', automatic: true },
            { key: 'spending.transactions', label: 'Gastos: trazer as transações', automatic: true }
        ]);

        await insertTransaction(account, await insertAccount(account), -1000);

        expect(await keysOf(account)).toEqual([]);
    });

    it('cadastrar os ativos à mão some quando a carteira tem um ativo real', async () => {
        const account: Account = await accountWithPending('assets', [
            { key: 'portfolio.manual', label: 'Investimentos: cadastrar os ativos à mão' }
        ]);
        expect(await keysOf(account)).toEqual(['portfolio.manual']);

        const assetId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Assets" ("id", "market", "externalId", "symbol", "name", "kind", "typeGroup", "suggestedClassKey", "currency",
                                   "quotesProvider", "quantityDecimals")
             VALUES ($1, 'B3', $2, $2, $2, 'stock', 'acoes_br', 'acoes_br', 'BRL', 'brapi', 0)`,
            [assetId, `PEND${assetId.slice(0, 4).toUpperCase()}`]
        );
        await harness.pg.query(`INSERT INTO "Positions" ("id", "companyId", "assetId", "quantity") VALUES ($1, $2, $3, 10)`, [
            crypto.randomUUID(),
            account.company.id,
            assetId
        ]);

        expect(await keysOf(account)).toEqual([]);
    });

    it('"Já resolvi" grava na conta: some em qualquer leitura, repetir não muda nada e não toca na outra conta', async () => {
        const account: Account = await accountWithPending('resolve', [
            C6,
            { key: 'portfolio.foreignFile', label: 'Investimentos: mandar o extrato do exterior' }
        ]);
        const other: Account = await accountWithPending('resolve-other', [C6]);

        const resolved = await harness.call<StateBody>(account.token, 'POST', '/onboarding/pending/resolve', { key: C6.key });
        expect(resolved.status).toBe(200);
        expect(resolved.body.script?.pending.map((item: PendingBody) => item.key)).toEqual(['portfolio.foreignFile']);

        expect(await keysOf(account)).toEqual(['portfolio.foreignFile']);

        const again = await harness.call<StateBody>(account.token, 'POST', '/onboarding/pending/resolve', { key: C6.key });
        expect(again.status).toBe(200);
        expect(again.body.script?.pending.map((item: PendingBody) => item.key)).toEqual(['portfolio.foreignFile']);

        const conversation = await harness.call<{ pending: readonly SeedItem[] }>(account.token, 'GET', '/onboarding/conversation');
        expect(conversation.body.pending.map((item: SeedItem) => item.key)).toEqual(['portfolio.foreignFile']);

        expect(await keysOf(other)).toEqual([C6.key]);
    });

    it('"Já resolvi" recusa uma chave fora do formato', async () => {
        const account: Account = await accountWithPending('resolve-invalid', [C6]);
        const invalid = await harness.call<ProblemBody>(account.token, 'POST', '/onboarding/pending/resolve', { key: 'não é chave' });
        expect(invalid.status).toBe(400);
        expect(await keysOf(account)).toEqual([C6.key]);
    });
});
