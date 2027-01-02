import { AddressInfo, Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { IncomingTransaction } from '../../src/modules/transactions/domain/transactions.types';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness } from './support/allocation-harness';

interface OfxEntry {
    readonly date: string;
    readonly amount: string;
    readonly id: string;
    readonly memo: string;
}

interface TransactionBody {
    readonly id: string;
    readonly categoryId: string | null;
    readonly categorySource: string;
    readonly ruleId: string | null;
    readonly description: string;
}

interface RuleBody {
    readonly id: string;
    readonly matchType: string;
    readonly label: string;
    readonly appliesTo: string;
    readonly categoryId: string;
}

interface SavedBody {
    readonly transaction: TransactionBody;
    readonly rule: RuleBody | null;
    readonly recategorized: number;
    readonly correctionId: string;
}

interface RevertedBody {
    readonly transaction: TransactionBody;
    readonly rule: RuleBody | null;
    readonly ruleAction: 'none' | 'removed' | 'restored';
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: Record<string, unknown>;
}

interface StoredRow {
    readonly id: string;
    readonly externalId: string;
    readonly categoryId: string | null;
    readonly categorySource: string;
    readonly ruleId: string | null;
    readonly systemKey: string | null;
}

function cardOfx(entries: readonly OfxEntry[], last4: string = '4321'): Buffer {
    const transactions: string = entries
        .map(
            (entry: OfxEntry): string =>
                `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${entry.date}<TRNAMT>${entry.amount}<FITID>${entry.id}<MEMO>${entry.memo}</STMTTRN>`
        )
        .join('\n');
    return Buffer.from(
        `<OFX><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS S.A.<FID>260</FI></SONRS></SIGNONMSGSRSV1>` +
            `<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>BRL<CCACCTFROM><ACCTID>CARD-${last4}</CCACCTFROM>` +
            `<BANKTRANLIST>${transactions}</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`,
        'utf-8'
    );
}

describe('transaction category forward-only rules and revert', () => {
    let harness: AllocationHarness;
    let origin: string;
    let ingestion: TransactionIngestionService;
    let accounts: FinancialAccountService;

    beforeAll(async () => {
        harness = await AllocationHarness.start('tx_category_revert');
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        accounts = harness.app.get(FinancialAccountService, { strict: false });
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function uploadOfx(
        token: string,
        entries: readonly OfxEntry[],
        fields: Record<string, string> = {},
        name: string = 'extrato.ofx'
    ): Promise<{ status: number; body: Record<string, unknown> }> {
        const form: FormData = new FormData();
        for (const [key, value] of Object.entries(fields)) {
            form.append(key, value);
        }
        form.append('file', new Blob([new Uint8Array(cardOfx(entries))]), name);
        const response: Response = await fetch(`${origin}/spending/imports`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${token}` }
        });
        return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    }

    async function categoryId(owner: Account, systemKey: string): Promise<string> {
        const response = await harness.call<{ categories: { id: string; systemKey: string | null }[] }>(
            owner.token,
            'GET',
            '/spending/categories'
        );
        return response.body.categories.find((category) => category.systemKey === systemKey)?.id ?? '';
    }

    async function rowsOf(owner: Account): Promise<StoredRow[]> {
        const result = await harness.pg.query<StoredRow>(
            `SELECT t."id", t."externalId", t."categoryId", t."categorySource", t."ruleId", c."systemKey"
               FROM "Transactions" t
               LEFT JOIN "SpendingCategories" c ON c."id" = t."categoryId"
              WHERE t."companyId" = $1 AND t."deletedAt" IS NULL
              ORDER BY t."date" ASC, t."externalId" ASC`,
            [owner.company.id]
        );
        return result.rows;
    }

    async function rulesOf(owner: Account): Promise<RuleBody[]> {
        const response = await harness.call<{ rules: RuleBody[] }>(owner.token, 'GET', '/spending/rules');
        return response.body.rules;
    }

    async function seedProvider(owner: Account, items: IncomingTransaction[]): Promise<void> {
        const account = await harness.inCompany(owner.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'pluggy',
                externalId: `ext-${owner.company.id}`,
                kind: 'checking',
                name: 'Conta Principal',
                currency: 'BRL'
            })
        );
        await harness.inCompany(owner.company.id, async () => ingestion.ingest({ accountId: account.id, source: 'pluggy', items }));
    }

    it('applyToPast false preserva o passado, aplica em extrato novo e não recategoriza reenvio ou sobreposição', async () => {
        const owner: Account = await harness.signUp('forward-only');
        const leisure: string = await categoryId(owner, 'leisure');
        const first = await uploadOfx(owner.token, [
            { date: '20261205', amount: '-86.00', id: 'F1', memo: 'CINE BISTRO CENTRO' },
            { date: '20261212', amount: '-86.00', id: 'F2', memo: 'CINE BISTRO CENTRO' }
        ]);
        expect(first.status).toBe(201);
        const accountId: string = first.body['accountId'] as string;
        const initial: StoredRow[] = await rowsOf(owner);
        const older: StoredRow = initial[0]!;
        const edited: StoredRow = initial[1]!;

        const saved = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${edited.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });

        expect(saved.status).toBe(200);
        expect(saved.body.recategorized).toBe(0);
        expect(saved.body.rule).toMatchObject({ matchType: 'description', categoryId: leisure, appliesTo: 'out' });
        expect(saved.body.correctionId).toEqual(expect.any(String));

        const afterEdit: StoredRow[] = await rowsOf(owner);
        expect(afterEdit[0]).toMatchObject({ id: older.id, categoryId: null, categorySource: 'none', ruleId: null });
        expect(afterEdit[1]).toMatchObject({ id: edited.id, categoryId: leisure, categorySource: 'user', ruleId: null });

        const resent = await uploadOfx(
            owner.token,
            [
                { date: '20261205', amount: '-86.00', id: 'F1', memo: 'CINE BISTRO CENTRO' },
                { date: '20261212', amount: '-86.00', id: 'F2', memo: 'CINE BISTRO CENTRO' }
            ],
            { accountId }
        );
        expect(resent.status).toBe(201);

        const overlapping = await uploadOfx(
            owner.token,
            [
                { date: '20261205', amount: '-86.00', id: 'OVER-1', memo: 'CINE BISTRO CENTRO' },
                { date: '20270110', amount: '-92.00', id: 'JAN-1', memo: 'CINE BISTRO CENTRO' }
            ],
            { accountId }
        );
        expect(overlapping.status).toBe(201);

        const finalRows: StoredRow[] = await rowsOf(owner);
        expect(finalRows).toHaveLength(3);
        expect(finalRows[0]).toMatchObject({ id: older.id, categoryId: null, categorySource: 'none', ruleId: null });
        expect(finalRows[1]).toMatchObject({ id: edited.id, categoryId: leisure, categorySource: 'user', ruleId: null });
        expect(finalRows[2]).toMatchObject({ categoryId: leisure, categorySource: 'rule', ruleId: saved.body.rule?.id });
    });

    it('sem applyToPast no pedido a regra continua recategorizando o passado como na tela atual', async () => {
        const owner: Account = await harness.signUp('legacy-past');
        const leisure: string = await categoryId(owner, 'leisure');
        await seedProvider(owner, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -5000, currency: 'BRL', description: 'CINE BISTRO CENTRO' },
            { externalId: 'p:2', date: '2026-12-10', amountMinor: -5000, currency: 'BRL', description: 'CINE BISTRO CENTRO' }
        ]);
        const initial: StoredRow[] = await rowsOf(owner);

        const saved = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${initial[1]!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description' }
        });

        expect(saved.status).toBe(200);
        expect(saved.body.recategorized).toBe(1);
        const after: StoredRow[] = await rowsOf(owner);
        expect(after[0]).toMatchObject({ categoryId: leisure, categorySource: 'rule', ruleId: saved.body.rule?.id });
        expect(after[1]).toMatchObject({ categoryId: leisure, categorySource: 'user', ruleId: null });
    });

    it('reverter só este lançamento devolve categoria e origem anteriores e bloqueia segunda reversão com 409', async () => {
        const owner: Account = await harness.signUp('revert-single');
        const leisure: string = await categoryId(owner, 'leisure');
        const groceries: string = await categoryId(owner, 'groceries');
        await seedProvider(owner, [
            {
                externalId: 'p:1',
                date: '2026-12-05',
                amountMinor: -8600,
                currency: 'BRL',
                description: 'SUPERMERCADO X',
                providerCategoryId: '10000000'
            }
        ]);
        const target: StoredRow = (await rowsOf(owner))[0]!;
        expect(target).toMatchObject({ categoryId: groceries, categorySource: 'provider' });

        const saved = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${target.id}`, {
            categoryId: leisure
        });
        expect(saved.status).toBe(200);

        const reverted = await harness.call<RevertedBody>(owner.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });

        expect(reverted.status).toBe(200);
        expect(reverted.body.rule).toBeNull();
        expect(reverted.body.ruleAction).toBe('none');
        expect(reverted.body.transaction).toMatchObject({
            id: target.id,
            categoryId: groceries,
            categorySource: 'provider',
            ruleId: null
        });

        const second = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });
        expect(second).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'correction_superseded' } }
        });
    });

    it('reverter regra criada apaga a regra, devolve o lançamento ao estado anterior e extrato novo não usa mais a regra', async () => {
        const owner: Account = await harness.signUp('revert-created-rule');
        const leisure: string = await categoryId(owner, 'leisure');
        const first = await uploadOfx(owner.token, [{ date: '20261212', amount: '-86.00', id: 'F1', memo: 'CINE BISTRO CENTRO' }]);
        const accountId: string = first.body['accountId'] as string;
        const target: StoredRow = (await rowsOf(owner))[0]!;

        const saved = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${target.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        expect(saved.status).toBe(200);
        expect(await rulesOf(owner)).toHaveLength(1);

        const reverted = await harness.call<RevertedBody>(owner.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });

        expect(reverted.status).toBe(200);
        expect(reverted.body.ruleAction).toBe('removed');
        expect(reverted.body.rule).toBeNull();
        expect(reverted.body.transaction).toMatchObject({ id: target.id, categoryId: null, categorySource: 'none', ruleId: null });
        expect(await rulesOf(owner)).toEqual([]);

        const nextEntries: OfxEntry[] = [{ date: '20270112', amount: '-86.00', id: 'F2', memo: 'CINE BISTRO CENTRO' }];
        const next = await uploadOfx(owner.token, nextEntries, { accountId });
        expect(next.status).toBe(201);
        const rows: StoredRow[] = await rowsOf(owner);
        expect(rows[1]).toMatchObject({ categoryId: null, categorySource: 'none', ruleId: null });
    });

    it('reverter regra trocada restaura a regra anterior e devolve categoria e origem do lançamento sem mexer no passado', async () => {
        const owner: Account = await harness.signUp('revert-updated-rule');
        const eatingOut: string = await categoryId(owner, 'eating_out');
        const leisure: string = await categoryId(owner, 'leisure');
        const createdRule = await harness.call<{ rule: RuleBody }>(owner.token, 'POST', '/spending/rules', {
            matchType: 'description',
            pattern: 'CINE BISTRO CENTRO',
            appliesTo: 'out',
            categoryId: eatingOut,
            applyToPast: false
        });
        expect(createdRule.status).toBe(201);
        await seedProvider(owner, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -8600, currency: 'BRL', description: 'CINE BISTRO CENTRO' }
        ]);
        const target: StoredRow = (await rowsOf(owner))[0]!;
        expect(target).toMatchObject({ categoryId: eatingOut, categorySource: 'rule', ruleId: createdRule.body.rule.id });

        const saved = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${target.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        expect(saved.status).toBe(200);
        expect(saved.body.rule?.id).toBe(createdRule.body.rule.id);

        const reverted = await harness.call<RevertedBody>(owner.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });

        expect(reverted.status).toBe(200);
        expect(reverted.body.ruleAction).toBe('restored');
        expect(reverted.body.rule).toMatchObject({ id: createdRule.body.rule.id, categoryId: eatingOut });
        expect(reverted.body.transaction).toMatchObject({
            id: target.id,
            categoryId: eatingOut,
            categorySource: 'rule',
            ruleId: createdRule.body.rule.id
        });
        expect(await rulesOf(owner)).toMatchObject([{ id: createdRule.body.rule.id, categoryId: eatingOut }]);
    });

    it('reverter depois de mudança mais nova no lançamento ou na regra devolve 409 sem apagar a mudança mais nova', async () => {
        const owner: Account = await harness.signUp('revert-conflicts');
        const leisure: string = await categoryId(owner, 'leisure');
        const shopping: string = await categoryId(owner, 'shopping');
        const eatingOut: string = await categoryId(owner, 'eating_out');
        await seedProvider(owner, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -5000, currency: 'BRL', description: 'LOJA ALFA' },
            { externalId: 'p:2', date: '2026-12-02', amountMinor: -5000, currency: 'BRL', description: 'LOJA BETA' },
            { externalId: 'p:3', date: '2026-12-03', amountMinor: -5000, currency: 'BRL', description: 'LOJA GAMA' },
            { externalId: 'p:4', date: '2026-12-04', amountMinor: -5000, currency: 'BRL', description: 'LOJA GAMA' }
        ]);
        const [tx1, tx2, tx3, tx4] = await rowsOf(owner);

        const firstEdit = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx1!.id}`, {
            categoryId: leisure
        });
        await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx1!.id}`, {
            categoryId: shopping
        });
        const superseded = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${tx1!.id}/revert`, {
            correctionId: firstEdit.body.correctionId
        });
        expect(superseded).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'correction_superseded' } }
        });

        const betaEdit = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx2!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        await harness.call(owner.token, 'PATCH', `/spending/rules/${betaEdit.body.rule!.id}`, { categoryId: eatingOut });
        const ruleEdited = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${tx2!.id}/revert`, {
            correctionId: betaEdit.body.correctionId
        });
        expect(ruleEdited).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'rule_changed' } }
        });

        const gamaEdit = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx3!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        await harness.call(owner.token, 'PATCH', `/spending/transactions/${tx4!.id}`, {
            categoryId: shopping,
            rule: { scope: 'description', applyToPast: false }
        });
        const ruleChangedBySibling = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${tx3!.id}/revert`, {
            correctionId: gamaEdit.body.correctionId
        });
        expect(ruleChangedBySibling).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'rule_changed' } }
        });

        const rules: RuleBody[] = await rulesOf(owner);
        expect(rules.find((rule) => rule.id === betaEdit.body.rule!.id)?.categoryId).toBe(eatingOut);
        expect(rules.find((rule) => rule.id === gamaEdit.body.rule!.id)?.categoryId).toBe(shopping);
        expect((await rowsOf(owner)).find((row) => row.id === tx1!.id)?.categoryId).toBe(shopping);
    });

    it('reverter depois de excluir a regra ou mover a categoria do lançamento devolve 409', async () => {
        const owner: Account = await harness.signUp('revert-deleted-rule-or-category');
        const leisure: string = await categoryId(owner, 'leisure');
        const custom = await harness.call<{ id: string }>(owner.token, 'POST', '/spending/categories', {
            name: 'Clubes',
            kind: 'expense',
            flexibility: 'flexible',
            icon: 'Gift'
        });
        await seedProvider(owner, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -5000, currency: 'BRL', description: 'LOJA DELTA' },
            { externalId: 'p:2', date: '2026-12-02', amountMinor: -5000, currency: 'BRL', description: 'LOJA EPSILON' }
        ]);
        const [tx1, tx2] = await rowsOf(owner);

        const withRule = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx1!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        await harness.call(owner.token, 'DELETE', `/spending/rules/${withRule.body.rule!.id}`);
        const deletedRuleConflict = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${tx1!.id}/revert`, {
            correctionId: withRule.body.correctionId
        });
        expect(deletedRuleConflict).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'rule_changed' } }
        });

        const withCustom = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx2!.id}`, {
            categoryId: custom.body.id
        });
        await harness.call(owner.token, 'DELETE', `/spending/categories/${custom.body.id}?moveTo=${leisure}`);
        const movedCategoryConflict = await harness.call<ProblemBody>(owner.token, 'POST', `/spending/transactions/${tx2!.id}/revert`, {
            correctionId: withCustom.body.correctionId
        });
        expect(movedCategoryConflict).toMatchObject({
            status: 409,
            body: { type: 'transactions.category_revert_conflict', meta: { reason: 'transaction_changed' } }
        });
    });

    it('duas correções concorrentes na mesma empresa com regra não entram em impasse nem devolvem 500', async () => {
        const owner: Account = await harness.signUp('concurrent-corrections');
        const leisure: string = await categoryId(owner, 'leisure');
        const shopping: string = await categoryId(owner, 'shopping');
        await seedProvider(owner, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -5000, currency: 'BRL', description: 'LOJA CONCORRENTE' },
            { externalId: 'p:2', date: '2026-12-02', amountMinor: -5000, currency: 'BRL', description: 'LOJA CONCORRENTE' },
            { externalId: 'p:3', date: '2026-12-03', amountMinor: -5000, currency: 'BRL', description: 'LOJA CONCORRENTE' },
            { externalId: 'p:4', date: '2026-12-04', amountMinor: -5000, currency: 'BRL', description: 'LOJA CONCORRENTE' }
        ]);
        const [tx1, tx2, tx3, tx4] = await rowsOf(owner);

        const responses = await Promise.all([
            harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx1!.id}`, {
                categoryId: leisure,
                rule: { scope: 'description', applyToPast: true }
            }),
            harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx2!.id}`, {
                categoryId: shopping,
                rule: { scope: 'description', applyToPast: true }
            }),
            harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx3!.id}`, {
                categoryId: leisure,
                rule: { scope: 'description', applyToPast: false }
            }),
            harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${tx4!.id}`, {
                categoryId: shopping,
                rule: { scope: 'description', applyToPast: false }
            })
        ]);

        expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
        expect(await rulesOf(owner)).toHaveLength(1);
    });

    it('convive com o desfazer de extrato nas duas direções sem quebrar a reversão nem a restauração', async () => {
        const owner: Account = await harness.signUp('import-undo-interop');
        const leisure: string = await categoryId(owner, 'leisure');
        const subscriptions: string = await categoryId(owner, 'subscriptions');
        const imp1 = await uploadOfx(owner.token, [
            { date: '20261205', amount: '-86.00', id: 'F1', memo: 'CINE BISTRO CENTRO' },
            { date: '20261212', amount: '-86.00', id: 'F2', memo: 'CINE BISTRO CENTRO' }
        ]);
        const accountId: string = imp1.body['accountId'] as string;
        const [firstRow, secondRow] = await rowsOf(owner);

        const savedSecond = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${secondRow!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        expect(savedSecond.status).toBe(200);

        const imp2 = await uploadOfx(
            owner.token,
            [
                { date: '20261205', amount: '-86.00', id: 'F1', memo: 'NETFLIX.COM' },
                { date: '20261212', amount: '-86.00', id: 'F2', memo: 'CINE BISTRO CENTRO' },
                { date: '20270108', amount: '-90.00', id: 'F3', memo: 'CINE BISTRO CENTRO' }
            ],
            { accountId }
        );
        expect(imp2.status).toBe(201);
        const imp2Id: string = imp2.body['id'] as string;
        const afterImp2: StoredRow[] = await rowsOf(owner);
        expect(afterImp2[0]).toMatchObject({ id: firstRow!.id, categoryId: subscriptions, categorySource: 'dictionary' });
        expect(afterImp2[2]).toMatchObject({ categoryId: leisure, categorySource: 'rule', ruleId: savedSecond.body.rule?.id });

        const savedFirst = await harness.call<SavedBody>(owner.token, 'PATCH', `/spending/transactions/${firstRow!.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });
        expect(savedFirst.status).toBe(200);

        const revertedFirst = await harness.call<RevertedBody>(owner.token, 'POST', `/spending/transactions/${firstRow!.id}/revert`, {
            correctionId: savedFirst.body.correctionId
        });
        expect(revertedFirst.status).toBe(200);
        expect(revertedFirst.body.ruleAction).toBe('removed');
        expect(revertedFirst.body.transaction).toMatchObject({
            id: firstRow!.id,
            categoryId: subscriptions,
            categorySource: 'dictionary',
            ruleId: null
        });

        const undone = await harness.call<{ removed: number; restored: number; skipped: string[] }>(
            owner.token,
            'DELETE',
            `/spending/imports/${imp2Id}`
        );
        expect(undone.status).toBe(200);
        expect(undone.body).toEqual({ removed: 1, restored: 1, skipped: [] });

        const afterImportUndo: StoredRow[] = await rowsOf(owner);
        expect(afterImportUndo).toHaveLength(2);
        expect(afterImportUndo[0]).toMatchObject({ id: firstRow!.id, categoryId: null, categorySource: 'none' });
        expect(afterImportUndo[1]).toMatchObject({ id: secondRow!.id, categoryId: leisure, categorySource: 'user' });

        const revertedSecond = await harness.call<RevertedBody>(owner.token, 'POST', `/spending/transactions/${secondRow!.id}/revert`, {
            correctionId: savedSecond.body.correctionId
        });
        expect(revertedSecond.status).toBe(200);
        expect(revertedSecond.body.ruleAction).toBe('removed');
        expect(revertedSecond.body.transaction).toMatchObject({
            id: secondRow!.id,
            categoryId: null,
            categorySource: 'none',
            ruleId: null
        });
        expect(await rulesOf(owner)).toEqual([]);
    });

    it('isolamento e papéis: outra empresa recebe 404, sem sessão recebe 401 e leitura recebe 403', async () => {
        const first: Account = await harness.signUp('iso-a');
        const second: Account = await harness.signUp('iso-b');
        const viewer: Account = await asRole(harness, first, 'viewer');
        const leisure: string = await categoryId(first, 'leisure');
        await seedProvider(first, [
            { externalId: 'p:1', date: '2026-12-01', amountMinor: -5000, currency: 'BRL', description: 'SEGREDO A' }
        ]);
        const target: StoredRow = (await rowsOf(first))[0]!;
        const saved = await harness.call<SavedBody>(first.token, 'PATCH', `/spending/transactions/${target.id}`, {
            categoryId: leisure,
            rule: { scope: 'description', applyToPast: false }
        });

        const unauth = await harness.call(null, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });
        const forbidden = await harness.call<ProblemBody>(viewer.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });
        const stranger = await harness.call<ProblemBody>(second.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: saved.body.correctionId
        });
        const badBody = await harness.call(first.token, 'POST', `/spending/transactions/${target.id}/revert`, {
            correctionId: 'not-a-uuid'
        });

        expect(unauth.status).toBe(401);
        expect(forbidden).toMatchObject({ status: 403, body: { type: 'members.forbidden_role' } });
        expect(stranger).toMatchObject({ status: 404, body: { type: 'transactions.transaction_not_found' } });
        expect(badBody.status).toBe(400);
        expect((await rowsOf(first))[0]).toMatchObject({ id: target.id, categoryId: leisure, categorySource: 'user' });
        expect(await rulesOf(first)).toHaveLength(1);
    });
});
