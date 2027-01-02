import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitApplication } from '../../src/modules/statement-import/application/import-commit.application';
import { ImportCommitView } from '../../src/modules/statement-import/domain/statement-import.types';
import { ConfirmationResult } from '../../src/modules/spending-summary/domain/month-coverage.types';
import { MonthlySurplus } from '../../src/modules/spending-summary/domain/monthly-surplus.types';
import { MonthlySummary } from '../../src/modules/spending-summary/domain/spending-summary.types';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { TransactionImportService } from '../../src/modules/transactions/services/transaction-import.service';
import { TransactionIngestionService } from '../../src/modules/transactions/services/transaction-ingestion.service';
import { DECEMBER_STATEMENT, decemberStatementCsv } from '../support/december-statement';
import { Account, AllocationHarness } from './support/allocation-harness';

const MONTH = '2025-12';
const COVERAGE = '/spending/summary/coverage';
const SUMMARY = '/spending/summary?month=';
const BANK = [
    '<OFX><CURDEF>BRL<BANKACCTFROM><BANKID>260<ACCTID>00001234<ACCTTYPE>CHECKING</BANKACCTFROM>',
    '<BANKTRANLIST><DTSTART>20251201000000[-3:BRT]<DTEND>20251231235959[-3:BRT]',
    '<STMTTRN><DTPOSTED>20251206<TRNAMT>5000.00<FITID>income<NAME>SALARIO</STMTTRN>',
    '<STMTTRN><DTPOSTED>20251210<TRNAMT>-2500.00<FITID>payment<NAME>PAGAMENTO FATURA NUBANK</STMTTRN>',
    '<STMTTRN><DTPOSTED>20251220<TRNAMT>-3750.00<FITID>rent<NAME>ALUGUEL</STMTTRN>',
    '</BANKTRANLIST><LEDGERBAL><BALAMT>-1250.00<DTASOF>20251231</LEDGERBAL></OFX>'
].join('\n');
const CARD = ['date,title,amount', '2025-11-18,Loja A,1800.00', '2025-12-02,Loja B,700.00', '2025-12-10,Pagamento recebido,-2500.00'].join(
    '\n'
);
const CSV = ['Data,Valor,Identificador,Descricao', '15/12/2025,5000.00,s1,SALARIO', '16/12/2025,-300.00,s2,ALUGUEL'].join('\n');

describe('monthly surplus', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('monthly_surplus');
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function commit(owner: Account, text: string): Promise<ImportCommitView> {
        const imports = harness.app.get(ImportCommitApplication, { strict: false });
        const buffer = Buffer.from(text);
        const originalname = text.startsWith('<OFX>') ? 'statement.ofx' : 'statement.csv';
        return harness.inCompany(owner.company.id, () => imports.commit({ buffer, originalname, size: buffer.length }, {}));
    }

    async function undo(owner: Account, id: string): Promise<void> {
        const imports = harness.app.get(TransactionImportService, { strict: false });
        await harness.inCompany(owner.company.id, () => imports.undo(id));
    }

    async function surplus(owner: Account, month: string = MONTH): Promise<MonthlySurplus> {
        const response = await harness.call<MonthlySummary & { surplus: MonthlySurplus }>(
            owner.token,
            'GET',
            SUMMARY + month + '&includeSurplus=true'
        );
        expect(response.status).toBe(200);
        return response.body.surplus;
    }

    async function confirm(owner: Account, confirmed: boolean, expectedRevision: string | null): Promise<ConfirmationResult> {
        const response = await harness.call<ConfirmationResult>(owner.token, 'PUT', COVERAGE, {
            month: MONTH,
            confirmed,
            expectedRevision
        });
        expect(response.status).toBe(200);
        return response.body;
    }

    it('returns the 550 surplus and all 74 entries from the imported December prototype statement', async () => {
        const owner = await harness.signUp('prototype');
        const statement = await commit(owner, decemberStatementCsv());
        expect(statement).toMatchObject({ inserted: 74, duplicates: 0, rejected: 0 });

        const result = await surplus(owner, '2026-12');
        expect(result).toMatchObject({
            incomeMinor: 780_000,
            expensesMinor: 725_000,
            savedMinor: 55_000,
            status: 'certain',
            reasons: [],
            coverage: { complete: true, confirmed: false }
        });
        expect(result.entries).toHaveLength(74);
        expect(result.entries).toEqual(
            expect.arrayContaining(
                DECEMBER_STATEMENT.map(({ date, description, amountMinor }) =>
                    expect.objectContaining({ date, description, amountMinor, countedMinor: amountMinor })
                )
            )
        );
    });

    it('preserves the original response and observed period, persists the declared OFX fields, and recomputes both months on import and undo', async () => {
        const owner = await harness.signUp('ofx-surplus');
        const statement = await commit(owner, BANK);
        expect(statement).toMatchObject({ periodStart: '2025-12-06', periodEnd: '2025-12-20', inserted: 3 });
        const legacy = await harness.call<MonthlySummary>(owner.token, 'GET', SUMMARY + MONTH);
        const enriched = await harness.call<MonthlySummary>(owner.token, 'GET', SUMMARY + MONTH + '&includeSurplus=true');
        expect(legacy.body).not.toHaveProperty('surplus');
        expect(legacy.body).toMatchObject({ expensesMinor: 375_000, savedMinor: 125_000, transfersOutMinor: 250_000 });
        const { surplus: before, ...unchanged } = enriched.body;
        expect(unchanged).toEqual(legacy.body);
        expect(before).toMatchObject({
            incomeMinor: 500_000,
            expensesMinor: 625_000,
            undetailedCardMinor: 250_000,
            savedMinor: -125_000,
            status: 'partial',
            coverage: { complete: true, confirmed: false },
            reasons: ['missing_card_statement']
        });
        expect((await surplus(owner, '2025-11')).expensesMinor).toBe(0);

        const invoice = await commit(owner, CARD);
        expect(invoice.inserted).toBe(3);
        expect(await surplus(owner, '2025-11')).toMatchObject({ expensesMinor: 180_000, status: 'no_income', savedMinor: null });
        expect(await surplus(owner)).toMatchObject({
            incomeMinor: 500_000,
            expensesMinor: 445_000,
            savedMinor: 55_000,
            undetailedCardMinor: 0,
            unverifiedInflowMinor: 0,
            status: 'certain',
            reasons: []
        });
        const exported = await harness.call<{ sections: { transactions: { imports: unknown[] } } }>(owner.token, 'GET', '/account/export');
        expect(exported.body.sections.transactions.imports).toContainEqual(
            expect.objectContaining({
                declaredPeriodStart: '2025-12-01',
                declaredPeriodEnd: '2025-12-31',
                ledgerBalanceMinor: -125_000,
                ledgerBalanceDate: '2025-12-31',
                currency: 'BRL'
            })
        );
        await undo(owner, invoice.id);
        expect((await surplus(owner, '2025-11')).expensesMinor).toBe(0);
        expect(await surplus(owner)).toEqual(before);
        await undo(owner, statement.id);
        expect(await surplus(owner)).toMatchObject({ coverage: { complete: false }, expensesMinor: 0, status: 'no_income' });
    });

    it('treats the declared period as authoritative and uses calendar edges only for files without a period', async () => {
        const owner = await harness.signUp('declared');
        const partial = BANK.replace('20251201000000', '20251203000000').replace('20251206', '20251203').replace('20251220', '20251229');
        const statement = await commit(owner, partial);
        expect(await surplus(owner)).toMatchObject({
            coverage: { complete: false, incompleteAccountIds: [statement.accountId] },
            expensesMinor: 625_000,
            savedMinor: -125_000
        });
        const csvOwner = await harness.signUp('edges');
        await commit(csvOwner, CSV.replace('15/12', '05/12').replace('16/12', '27/12'));
        expect(await surplus(csvOwner)).toMatchObject({
            status: 'certain',
            expensesMinor: 30_000,
            savedMinor: 470_000,
            coverage: { complete: true }
        });
    });

    it('uses activity outside the reconciliation window on the same account without adding it to the month', async () => {
        const owner = await harness.signUp('surround');
        await commit(owner, [CSV, '01/03/2025,-100.00,s3,Before', '02/06/2026,-100.00,s4,After'].join('\n'));
        expect(await surplus(owner)).toMatchObject({ status: 'certain', incomeMinor: 500_000, expensesMinor: 30_000, savedMinor: 470_000 });
    });

    it('confirms only the requested month, exports it and supports idempotent undo without clobbering a later change', async () => {
        const owner = await harness.signUp('confirm');
        const other = await harness.signUp('unconfirmed');
        await commit(owner, CSV);
        await commit(other, CSV);
        const before = await surplus(owner);
        expect(before).toMatchObject({
            status: 'partial',
            reasons: ['incomplete_month'],
            savedMinor: 470_000,
            coverage: { revision: null }
        });
        const changed = await confirm(owner, true, null);
        expect(changed).toMatchObject({
            month: MONTH,
            confirmed: true,
            previousConfirmed: false,
            outcome: 'changed',
            revision: expect.any(String)
        });
        expect(await confirm(owner, true, null)).toMatchObject({ outcome: 'unchanged', revision: changed.revision });
        expect(await surplus(owner)).toMatchObject({
            status: 'certain',
            savedMinor: 470_000,
            coverage: { confirmed: true, revision: changed.revision }
        });
        expect((await surplus(owner, '2025-11')).coverage.confirmed).toBe(false);
        expect((await surplus(other)).coverage.confirmed).toBe(false);
        const exported = await harness.call<{ sections: { spending_month_confirmations: string[] } }>(
            owner.token,
            'GET',
            '/account/export'
        );
        expect(exported.body.sections.spending_month_confirmations).toEqual([MONTH]);
        const restored = await confirm(owner, changed.previousConfirmed, changed.revision);
        expect(restored).toMatchObject({ outcome: 'changed', confirmed: false, previousConfirmed: true });
        expect(await confirm(owner, false, changed.revision)).toMatchObject({ outcome: 'unchanged', revision: restored.revision });
        expect((await surplus(owner)).status).toBe('partial');
        const later = await confirm(owner, true, restored.revision);
        expect(await confirm(owner, false, changed.revision)).toMatchObject({
            month: MONTH,
            outcome: 'conflict',
            confirmed: true,
            revision: later.revision
        });
        expect((await surplus(owner)).status).toBe('certain');
    });

    it('keeps only the real BRL rows as soon as real data exists, even outside the requested month', async () => {
        const owner = await harness.signUp('samples');
        const ingestion = harness.app.get(TransactionIngestionService, { strict: false });
        const accounts = harness.app.get(FinancialAccountService, { strict: false });
        await harness.inCompany(owner.company.id, async () => {
            const sample = await accounts.createFileAccount({ kind: 'checking', name: 'Sample', currency: 'BRL', isSample: true });
            await ingestion.ingest({
                accountId: sample.id,
                source: 'sample',
                items: [
                    { externalId: 'sample:1', date: '2025-12-03', amountMinor: 100_000, currency: 'BRL', description: 'SALARIO' },
                    { externalId: 'sample:2', date: '2025-12-29', amountMinor: -8_000, currency: 'BRL', description: 'ALUGUEL' }
                ]
            });
        });
        expect(await surplus(owner)).toMatchObject({ incomeMinor: 100_000, expensesMinor: 8_000, savedMinor: 92_000 });
        await commit(owner, CSV.replaceAll('/12/2025', '/01/2025'));
        expect(await surplus(owner)).toMatchObject({ incomeMinor: 0, expensesMinor: 0, savedMinor: null, entries: [] });
        await commit(owner, CSV.replace('s1', 'd1').replace('s2', 'd2'));
        await harness.inCompany(owner.company.id, async () => {
            const usd = await accounts.createFileAccount({ kind: 'checking', name: 'Foreign', currency: 'USD' });
            await ingestion.ingest({
                accountId: usd.id,
                source: 'csv',
                items: [{ externalId: 'csv:usd', date: '2025-12-15', amountMinor: -1_000, currency: 'USD', description: 'Hotel' }]
            });
        });
        expect(await surplus(owner)).toMatchObject({ incomeMinor: 500_000, expensesMinor: 30_000, savedMinor: 470_000, status: 'partial' });
    });

    it('recomputes after categorization and keeps the legacy declared income out of statement savings', async () => {
        const owner = await harness.signUp('review-inflow');
        await commit(owner, CSV.replace('SALARIO', 'CREDITO AVULSO'));
        const settings = await harness.call(owner.token, 'PUT', '/spending/settings', {
            incomeMode: 'declared',
            declaredIncomeMinor: 800_000
        });
        expect(settings.status).toBe(200);
        await confirm(owner, true, null);
        const before = await surplus(owner);
        expect(before).toMatchObject({
            status: 'no_income',
            incomeMinor: 0,
            unverifiedInflowMinor: 500_000,
            expensesMinor: 30_000,
            savedMinor: null,
            reasons: ['unverified_inflows']
        });
        const credit = before.entries.find((entry) => entry.kind === 'unverified_inflow');
        const categories = await harness.call<{ categories: { id: string; systemKey: string | null }[] }>(
            owner.token,
            'GET',
            '/spending/categories'
        );
        const income = categories.body.categories.find((category) => category.systemKey === 'income');
        const updated = await harness.call(owner.token, 'PATCH', '/spending/transactions/' + (credit?.transactionId ?? ''), {
            categoryId: income?.id
        });
        expect(updated.status).toBe(200);
        expect(await surplus(owner)).toMatchObject({
            status: 'certain',
            incomeMinor: 500_000,
            unverifiedInflowMinor: 0,
            expensesMinor: 30_000,
            savedMinor: 470_000
        });
        const legacy = await harness.call<MonthlySummary>(owner.token, 'GET', SUMMARY + MONTH);
        expect(legacy.body.savedMinor).toBe(770_000);
    });

    it('requires authentication, a valid revision and a supported month', async () => {
        const owner = await harness.signUp('coverage-input');
        const input = { month: MONTH, confirmed: true, expectedRevision: null };
        expect((await harness.call(null, 'PUT', COVERAGE, input)).status).toBe(401);
        expect((await harness.call(owner.token, 'PUT', COVERAGE, { ...input, expectedRevision: 'invalid' })).status).toBe(400);
        expect((await harness.call(owner.token, 'PUT', COVERAGE, { ...input, month: '2999-01' })).status).toBe(422);
        expect((await harness.call(owner.token, 'GET', SUMMARY + MONTH + '&includeSurplus=no')).status).toBe(400);
    });
});
