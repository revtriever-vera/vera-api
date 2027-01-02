import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ImportCommitApplication } from '../../src/modules/statement-import/application/import-commit.application';
import { ImportCommitView } from '../../src/modules/statement-import/domain/statement-import.types';
import type { CommitInput } from '../../src/modules/statement-import/services/statement-commit.service';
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

    async function commit(owner: Account, text: string, input: CommitInput = {}): Promise<ImportCommitView> {
        const imports = harness.app.get(ImportCommitApplication, { strict: false });
        const buffer = Buffer.from(text);
        const originalname = text.startsWith('<OFX>') ? 'statement.ofx' : 'statement.csv';
        return harness.inCompany(owner.company.id, () => imports.commit({ buffer, originalname, size: buffer.length }, input));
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

    async function confirm(
        owner: Account,
        confirmed: boolean,
        expectedRevision: string | null,
        month: string = MONTH
    ): Promise<ConfirmationResult> {
        const response = await harness.call<ConfirmationResult>(owner.token, 'PUT', COVERAGE, {
            month,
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
        for (const { date, description, amountMinor } of DECEMBER_STATEMENT) {
            expect(result.entries).toContainEqual(expect.objectContaining({ date, description, amountMinor, countedMinor: amountMinor }));
        }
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
            status: 'partial',
            reasons: ['incomplete_month'],
            coverage: { complete: false, incompleteAccountIds: [invoice.accountId] }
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

    it('exporta o saldo e a alteração do OFX e restaura o valor e a cobertura ao desfazer a correção', async () => {
        const owner = await harness.signUp('corrected-ofx');
        await commit(owner, BANK.replace('20251201000000', '20251203000000'));
        const before = await surplus(owner);
        expect(before).toMatchObject({ expensesMinor: 625_000, coverage: { complete: false } });

        const correction = await commit(owner, BANK.replace('-3750.00', '-3850.00').replace('-1250.00', '-1350.00'));
        expect(await surplus(owner)).toMatchObject({ expensesMinor: 635_000, coverage: { complete: true } });
        const exported = await harness.call<{ sections: { transactions: { imports: unknown[]; importChanges: unknown[] } } }>(
            owner.token,
            'GET',
            '/account/export'
        );
        expect(exported.status).toBe(200);
        const { imports, importChanges } = exported.body.sections.transactions;
        expect(imports).toContainEqual(
            expect.objectContaining({
                fileName: 'statement.ofx',
                currency: 'BRL',
                declaredPeriodStart: '2025-12-01',
                declaredPeriodEnd: '2025-12-31',
                ledgerBalanceMinor: -135_000,
                ledgerBalanceDate: '2025-12-31'
            })
        );
        expect(importChanges).toContainEqual(
            expect.objectContaining({
                importFileName: 'statement.ofx',
                kind: 'updated',
                beforeState: expect.objectContaining({ amountMinor: -375_000 }),
                afterState: expect.objectContaining({ amountMinor: -385_000 })
            })
        );

        await undo(owner, correction.id);
        expect(await surplus(owner)).toEqual(before);
    });

    it('aceita os extremos do mês mesmo quando o arquivo declara um período parcial', async () => {
        const owner = await harness.signUp('declared');
        const partial = BANK.replace('20251201000000', '20251203000000').replace('20251206', '20251203').replace('20251220', '20251229');
        await commit(owner, partial);
        expect(await surplus(owner)).toMatchObject({
            coverage: { complete: true, incompleteAccountIds: [] },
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

    it('invalida a confirmação ao desfazer lançamentos do mês e permite confirmar novamente com a revisão lida', async () => {
        const owner = await harness.signUp('undo-confirmed');
        await commit(owner, CSV);
        const extra = await commit(owner, 'date,title,amount\n2025-12-18,Loja A,1700.00');
        const first = await confirm(owner, true, null);
        await confirm(owner, true, null, '2025-11');
        expect(await surplus(owner)).toMatchObject({ status: 'certain', expensesMinor: 200_000, coverage: { confirmed: true } });

        await undo(owner, extra.id);
        const after = await surplus(owner);
        expect(after).toMatchObject({
            status: 'partial',
            expensesMinor: 30_000,
            reasons: ['incomplete_month'],
            coverage: { confirmed: false, complete: false, revision: first.revision }
        });
        const exported = await harness.call<{ sections: { spending_month_confirmations: string[] } }>(
            owner.token,
            'GET',
            '/account/export'
        );
        expect(exported.body.sections.spending_month_confirmations).toEqual(['2025-11']);
        expect(await confirm(owner, true, null)).toMatchObject({ outcome: 'conflict', confirmed: false, revision: first.revision });
        const renewed = await confirm(owner, true, after.coverage.revision);
        expect(renewed).toMatchObject({ outcome: 'changed', confirmed: true, previousConfirmed: false });
        expect(renewed.revision).not.toBe(first.revision);
        expect(await surplus(owner)).toMatchObject({
            status: 'certain',
            expensesMinor: 30_000,
            coverage: { confirmed: true, complete: true, revision: renewed.revision }
        });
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

    describe('conciliação e cobertura dos extratos', () => {
        type Line = [date: string, amount: string, text: string];
        const statement = (bank: string, from: string, to: string, ...lines: Line[]): string =>
            [
                `<OFX><CURDEF>BRL<BANKACCTFROM><BANKID>${bank}<ACCTID>00001234<ACCTTYPE>CHECKING</BANKACCTFROM>`,
                `<BANKTRANLIST><DTSTART>${from}<DTEND>${to}`,
                ...lines.map(([d, v, t], i) => `<STMTTRN><DTPOSTED>${d}<TRNAMT>${v}<FITID>${bank}${d}${String(i)}<NAME>${t}</STMTTRN>`),
                '</BANKTRANLIST></OFX>'
            ].join('\n');
        const december = (...lines: Line[]): string =>
            statement('341', '20251201', '20251231', ['20251206', '5000.00', 'SALARIO'], ['20251220', '-3750.00', 'ALUGUEL'], ...lines);
        const paid = (text: string, amount: string = '-2500.00'): string => december(['20251210', amount, text]);
        const invoice = (...lines: string[]): string => ['date,title,amount', ...lines].join('\n');
        const NUBANK = 'PAGAMENTO FATURA NUBANK';
        const A = '2025-11-18,Loja A,1800.00';
        const B = '2025-12-02,Loja B,700.00';
        const INTER =
            '<OFX><FI><ORG>Banco Inter</FI><CCSTMTRS><CURDEF>BRL<CCACCTFROM><ACCTID>7777</CCACCTFROM><BANKTRANLIST>\n<STMTTRN><DTPOSTED>20251120<TRNAMT>-3000.00<FITID>i1<MEMO>Loja C</STMTTRN>\n</BANKTRANLIST></CCSTMTRS></OFX>';

        it('recupera a cobertura ao reenviar o extrato inteiro depois de desfazer, sem revalidar a confirmação', async () => {
            const owner = await harness.signUp('resend-full');
            const original = await commit(owner, december());
            const first = await confirm(owner, true, null);
            await undo(owner, original.id);
            await commit(owner, december());
            expect(await surplus(owner)).toMatchObject({
                status: 'certain',
                coverage: { confirmed: false, complete: true, revision: first.revision }
            });
        });

        it('mantém a cobertura ao trocar a conta do extrato completo na mesma operação', async () => {
            const owner = await harness.signUp('replace-full');
            const original = await commit(owner, december());
            const first = await confirm(owner, true, null);
            const replacement = await commit(owner, december(), {
                replacesImportId: original.id,
                newAccountName: 'Destino',
                newAccountKind: 'checking'
            });
            expect(replacement.accountId).not.toBe(original.accountId);
            expect(await surplus(owner)).toMatchObject({
                status: 'certain',
                coverage: { confirmed: false, complete: true, revision: first.revision }
            });
        });

        it('mantém o mês parcial quando só a primeira metade é reenviada', async () => {
            const owner = await harness.signUp('resend-half');
            const original = await commit(owner, december());
            const first = await confirm(owner, true, null);
            await undo(owner, original.id);
            const half = await commit(owner, statement('341', '20251201', '20251215', ['20251206', '5000.00', 'SALARIO']));
            expect(await surplus(owner)).toMatchObject({
                status: 'partial',
                coverage: { confirmed: false, complete: false, revision: first.revision, incompleteAccountIds: [half.accountId] }
            });
        });

        it('mantém o mês parcial ao desfazer mesmo que outro extrato da conta já cubra o mês', async () => {
            const owner = await harness.signUp('undo-with-coverage');
            const original = await commit(owner, statement('341', '20251201', '20251231', ['20251214', '-80.00', 'MERCADO']));
            await commit(owner, december(), { accountId: original.accountId });
            const first = await confirm(owner, true, null);
            await undo(owner, original.id);
            expect(await surplus(owner)).toMatchObject({
                status: 'partial',
                coverage: { confirmed: false, complete: false, revision: first.revision, incompleteAccountIds: [] }
            });
            await commit(owner, CSV, { accountId: original.accountId });
            expect(await surplus(owner)).toMatchObject({
                status: 'certain',
                coverage: { confirmed: false, complete: true, revision: first.revision }
            });
        });

        it('derruba a confirmação quando só o período declarado do extrato desfeito alcança o mês', async () => {
            const owner = await harness.signUp('undo-declared');
            await commit(owner, december());
            const previous = await commit(owner, statement('77', '20251101', '20251201', ['20251130', '-500.00', 'ESCOLA']));
            await confirm(owner, true, null);
            expect((await surplus(owner)).status).toBe('certain');
            await undo(owner, previous.id);
            expect(await surplus(owner)).toMatchObject({
                status: 'partial',
                reasons: ['incomplete_month'],
                coverage: { confirmed: false, complete: false }
            });
            await commit(owner, statement('77', '20251101', '20251130', ['20251130', '-500.00', 'ESCOLA']));
            expect((await surplus(owner)).coverage).toMatchObject({ confirmed: false, complete: false });
            await commit(owner, statement('77', '20251101', '20251231', ['20251130', '-500.00', 'ESCOLA']));
            expect((await surplus(owner)).coverage).toMatchObject({ confirmed: false, complete: true });
        });

        it('mantém a confirmação ao enviar outro extrato ou desfazer um extrato de outro mês ou de outra empresa', async () => {
            const owner = await harness.signUp('keep-confirmed');
            const other = await harness.signUp('foreign-undo');
            await commit(owner, CSV);
            const previous = await commit(owner, statement('77', '20251101', '20251130', ['20251130', '-500.00', 'ESCOLA']));
            const foreign = await commit(other, CSV);
            const first = await confirm(owner, true, null);
            await commit(owner, invoice('2025-12-18,Loja A,1700.00'));
            await undo(owner, previous.id);
            await undo(other, foreign.id);
            expect(await surplus(owner)).toMatchObject({
                status: 'certain',
                expensesMinor: 200_000,
                coverage: { confirmed: true, complete: true, revision: first.revision }
            });
        });

        it('conta só a compra de abril quando a fatura anterior foi paga em duas partes antes do início do banco', async () => {
            const owner = await harness.signUp('split-before-bank');
            await commit(
                owner,
                invoice(
                    '2026-02-10,Loja A,1500.00',
                    '2026-02-20,Loja B,1900.00',
                    '2026-03-08,Loja C,900.00',
                    '2026-03-13,Pagamento recebido,-2700.00',
                    '2026-03-16,Pagamento recebido,-700.00',
                    '2026-03-25,Loja D,300.00',
                    '2026-04-10,Loja E,400.00'
                )
            );
            await commit(
                owner,
                statement(
                    '341',
                    '20260401',
                    '20260531',
                    ['20260401', '5000.00', 'SALARIO'],
                    ['20260415', '-1200.00', NUBANK],
                    ['20260515', '-400.00', NUBANK]
                )
            );
            await confirm(owner, true, null, '2026-04');
            expect(await surplus(owner, '2026-04')).toMatchObject({
                expensesMinor: 40_000,
                savedMinor: 460_000,
                undetailedCardMinor: 0,
                status: 'certain',
                reasons: []
            });
        });

        it('retira o aviso de dezembro quando fevereiro quita o saldo após o mínimo de janeiro', async () => {
            const owner = await harness.signUp('minimum');
            await commit(owner, december());
            await commit(owner, invoice('2025-12-20,Loja A,2000.00'));
            await commit(owner, statement('341', '20260101', '20260131', ['20260110', '-300.00', NUBANK]));
            await confirm(owner, true, null);
            expect(await surplus(owner)).toMatchObject({
                status: 'partial',
                expensesMinor: 575_000,
                undetailedCardMinor: 0,
                reasons: ['card_total_mismatch']
            });
            await commit(owner, statement('341', '20260201', '20260228', ['20260210', '-1700.00', NUBANK]));
            expect(await surplus(owner)).toMatchObject({ status: 'certain', expensesMinor: 575_000, reasons: [] });
        });

        it('informa a ambiguidade com o mês confirmado e desconta o pagamento apenas uma vez', async () => {
            const owner = await harness.signUp('ambiguous');
            await commit(owner, december(['20251210', '-2750.00', 'PAGAMENTO FATURA'], ['20251215', '-2500.00', NUBANK]));
            await commit(owner, invoice(A, B));
            await commit(owner, INTER);
            await confirm(owner, true, null);
            const result = await surplus(owner);
            expect(result).toMatchObject({
                coverage: { complete: true },
                status: 'partial',
                reasons: ['ambiguous_card_payment'],
                expensesMinor: 445_000,
                savedMinor: 55_000,
                undetailedCardMinor: 0
            });
            expect(result.entries.filter((item) => item.kind === 'card_payment')).toMatchObject([
                { amountMinor: -275_000, countedMinor: 0, cardIssue: 'ambiguous_card_payment' },
                { amountMinor: -250_000, countedMinor: 0, cardIssue: null }
            ]);
        });

        it('conta o adiantamento no mês do débito e pareia o crédito do mês seguinte', async () => {
            const owner = await harness.signUp('advance');
            await commit(owner, statement('341', '20251101', '20251130', ['20251130', '-500.00', NUBANK]));
            await commit(owner, december(['20251215', '-1000.00', 'PAG BOLETO NU PAGAMENTOS SA']));
            await commit(
                owner,
                invoice('2025-12-01,Pagamento recebido,-500.00', '2025-12-03,Loja A,1500.00', '2025-12-19,Pagamento recebido,-1000.00')
            );
            expect(await surplus(owner, '2025-11')).toMatchObject({ expensesMinor: 50_000, undetailedCardMinor: 50_000 });
            expect(await surplus(owner)).toMatchObject({ expensesMinor: 525_000, undetailedCardMinor: 0 });
        });

        it('volta a ser certa três meses depois, com todas as faturas do período', async () => {
            const owner = await harness.signUp('recupera');
            const month = (ym: string, last: string, ...lines: Line[]): string =>
                statement('341', ym + '01', ym + last, [ym + '06', '5000.00', 'SALARIO'], ...lines);
            await commit(owner, month('202512', '31', ['20251210', '-2500.00', NUBANK]));
            await commit(owner, month('202601', '31', ['20260110', '-900.00', NUBANK]));
            await commit(owner, month('202602', '28', ['20260210', '-820.00', NUBANK]));
            await commit(owner, month('202603', '31', ['20260310', '-680.00', NUBANK]));
            const bill = (previous: string, a: string, b: string, paidAt: string, total: string): string =>
                invoice(`${previous}-05,Mercado,${a}`, `${previous}-10,Pagamento recebido,-${total}`, `${previous}-27,Loja,${b}`, paidAt);
            await commit(owner, bill('2025-11', '1000.00', '1400.00', '2025-12-02,Padaria,100.00', '1900.00'));
            await commit(owner, bill('2025-12', '300.00', '550.00', '2026-01-02,Padaria,50.00', '2500.00'));
            await commit(owner, bill('2026-01', '320.00', '450.00', '2026-02-02,Padaria,50.00', '900.00'));
            await commit(owner, bill('2026-02', '280.00', '350.00', '2026-03-02,Padaria,50.00', '820.00'));
            await commit(owner, bill('2026-03', '310.00', '250.00', '2026-04-02,Padaria,50.00', '680.00'));
            expect(await surplus(owner, '2026-02')).toMatchObject({ status: 'certain', expensesMinor: 68_000 });
        });

        it.each<[string, string[]]>([
            [
                'falta a fatura do meio, que começa em novembro e é paga em janeiro',
                [
                    statement('341', '20251101', '20251130', ['20251102', '-1000.00', NUBANK], ['20251106', '5000.00', 'SALARIO']),
                    statement('341', '20251201', '20251231', ['20251202', '-1500.00', NUBANK], ['20251206', '5000.00', 'SALARIO']),
                    statement('341', '20260101', '20260131', ['20260102', '-2000.00', NUBANK], ['20260106', '5000.00', 'SALARIO']),
                    invoice('2025-09-28,Loja A,400.00', '2025-10-20,Loja B,600.00'),
                    invoice('2025-10-28,Loja C,700.00', '2025-11-20,Loja D,800.00'),
                    invoice('2025-12-28,Loja E,300.00', '2026-01-20,Loja F,200.00')
                ]
            ],
            [
                'falta a última fatura, que começa em novembro e já foi paga em janeiro',
                [
                    statement('341', '20251101', '20251130', ['20251105', '-1000.00', NUBANK], ['20251106', '5000.00', 'SALARIO']),
                    statement('341', '20251201', '20251231', ['20251205', '-1500.00', NUBANK], ['20251206', '5000.00', 'SALARIO']),
                    statement('341', '20260101', '20260131', ['20260105', '-2000.00', NUBANK], ['20260106', '5000.00', 'SALARIO']),
                    invoice('2025-09-29,Loja A,400.00', '2025-10-20,Loja B,600.00'),
                    invoice('2025-11-02,Loja C,700.00', '2025-11-27,Loja D,800.00')
                ]
            ]
        ])('mantém novembro parcial quando %s', async (_name, files) => {
            const owner = await harness.signUp('fechamento');
            for (const file of files) {
                await commit(owner, file);
            }
            expect(await surplus(owner, '2025-11')).toMatchObject({ status: 'partial', coverage: { complete: true } });
        });

        it.each<[string, string, string[]]>([
            ['20260114', 'partial', ['missing_card_statement']],
            ['20260115', 'certain', []]
        ])('limita o aviso de novembro a 45 dias mesmo sem cartão importado, com débito em %s', async (date, status, reasons) => {
            const owner = await harness.signUp('janela');
            await commit(owner, statement('341', '20251101', '20251130', ['20251106', '5000.00', 'SALARIO']));
            await commit(owner, statement('341', '20260101', '20260131', [date, '-2000.00', NUBANK]));
            expect(await surplus(owner, '2025-11')).toMatchObject({ status, reasons, expensesMinor: 0 });
        });

        it.each<[string, string[], object]>([
            [
                'mantém parcial o pagamento sem banco de outro cartão nunca importado',
                [
                    december(['20251210', '-600.00', 'PAGAMENTO DE FATURA']),
                    invoice('2025-11-28,Loja A,900.00', '2025-12-04,Loja B,100.00', '2025-12-28,Loja C,50.00')
                ],
                { status: 'partial', expensesMinor: 390_000, undetailedCardMinor: 0 }
            ],
            [
                'avisa que falta a fatura paga mesmo com outubro em aberto',
                [paid(NUBANK), invoice('2025-10-20,Loja A,2600.00'), invoice('2025-12-04,Loja B,100.00', '2025-12-28,Loja C,50.00')],
                { status: 'partial', expensesMinor: 630_000, undetailedCardMinor: 240_000 }
            ],
            [
                'reconhece o cartão sem instituição quando o pagamento cita o banco',
                [paid('PAGAMENTO FATURA ITAU'), INTER.replace('<FI><ORG>Banco Inter</FI>', '').replace('-3000.00', '-2500.00')],
                { expensesMinor: 375_000 }
            ],
            [
                'prioriza o valor exato da segunda compra para o estorno',
                [
                    statement('341', '20251101', '20251130', ['20251128', '-800.00', 'LOJA SUL']),
                    december(['20251202', '-450.00', 'LOJA SUL'], ['20251203', '450.00', 'ESTORNO LOJA SUL'])
                ],
                { expensesMinor: 375_000 }
            ],
            [
                'desconta dois estornos parciais da mesma compra',
                [
                    december(
                        ['20251202', '-1000.00', 'LOJA SUL'],
                        ['20251203', '300.00', 'ESTORNO LOJA SUL'],
                        ['20251204', '200.00', 'ESTORNO LOJA SUL']
                    )
                ],
                { expensesMinor: 425_000 }
            ],
            [
                'reúne as compras da fatura aberta e do reenvio da fechada',
                [paid(NUBANK), invoice(A), invoice(A, B)],
                { expensesMinor: 445_000 }
            ],
            [
                'liga o débito sem categoria ao pagamento recebido no cartão',
                [paid('PAG BOLETO NU PAGAMENTOS SA'), CARD],
                { expensesMinor: 445_000 }
            ],
            [
                'ignora o ano de uma data ao procurar o final do cartão',
                [paid('PAGAMENTO FATURA 12/2025'), invoice(A, B)],
                { expensesMinor: 445_000 }
            ],
            ['mantém o pagamento do Nubank sem detalhe quando só há cartão do Inter', [paid(NUBANK), INTER], { expensesMinor: 625_000 }],
            [
                'preserva o Pix a terceiro quando há um resgate e um Pix entre contas próprias',
                [
                    december(['20251222', '2000.00', 'RESGATE CDB'], ['20251222', '-2000.00', 'PIX ENVIADO MARCOS LIMA']),
                    statement(
                        '77',
                        '20251201',
                        '20251231',
                        ['20251222', '2000.00', 'PIX RECEBIDO MARCOS LIMA'],
                        ['20251222', '-2000.00', 'PIX ENVIADO JOSE PEREIRA']
                    )
                ],
                { expensesMinor: 575_000 }
            ],
            [
                'carrega o saldo após o pagamento mínimo até a fatura seguinte',
                [
                    statement('341', '20251101', '20251130', ['20251110', '-300.00', NUBANK]),
                    paid(NUBANK, '-2900.00'),
                    invoice('2025-10-28,Loja A,2000.00'),
                    invoice('2025-11-15,Loja C,1000.00', '2025-12-01,Juros,200.00')
                ],
                { expensesMinor: 395_000 }
            ],
            [
                'exclui da dívida a parcela anterior ao início do histórico bancário em mais de 45 dias',
                [paid(NUBANK), invoice('2025-09-15,Loja Sul - Parcela 3/6,120.00', '2025-11-18,Loja A,1680.00', B)],
                { expensesMinor: 457_000, undetailedCardMinor: 12_000, status: 'partial' }
            ],
            [
                'ignora a parcela de junho ao conciliar o débito de dezembro',
                [paid(NUBANK), invoice('2025-06-15,Curso 06/12,500.00', '2025-11-18,Loja A,1300.00', B, '2025-12-29,Loja C,600.00')],
                { status: 'partial', expensesMinor: 555_000, undetailedCardMinor: 50_000 }
            ],
            [
                'desconta o estorno parcial da compra na mesma loja',
                [december(['20251211', '-1000.00', 'LOJA SUL'], ['20251215', '300.00', 'ESTORNO LOJA SUL'])],
                { expensesMinor: 445_000 }
            ],
            [
                'avisa que falta dezembro no banco com movimento só em novembro',
                [december(), statement('77', '20251101', '20251130', ['20251105', '-900.00', 'ESCOLA'])],
                { status: 'partial' }
            ],
            ['avisa que falta o restante do mês após o fechamento do cartão', [paid(NUBANK), invoice(A, B)], { status: 'partial' }],
            [
                'aceita o CSV do mês inteiro junto com o OFX parcial',
                [
                    statement('260', '20251201', '20251215', ['20251206', '5000.00', 'SALARIO']),
                    'Data,Valor,Identificador,Descricao\n02/12/2025,-50.00,c1,PADARIA\n06/12/2025,5000.00,c2,SALARIO\n30/12/2025,-100.00,c3,FARMACIA'
                ],
                { status: 'certain' }
            ],
            [
                'a primeira fatura traz o pagamento da anterior',
                [
                    paid(NUBANK),
                    invoice(
                        '2025-11-05,Loja A,1000.00',
                        '2025-11-10,Pagamento recebido,-1900.00',
                        '2025-11-18,Loja B,800.00',
                        '2025-12-02,Loja C,700.00'
                    ),
                    invoice('2025-12-05,Mercado,100.00', '2025-12-10,Pagamento recebido,-2500.00', '2025-12-28,Farmacia,50.00')
                ],
                { status: 'certain', expensesMinor: 460_000 }
            ],
            [
                'final na descrição e cartão sem final conhecido',
                [paid('PAGAMENTO FATURA CARTAO FINAL 1234'), invoice(A, B)],
                { expensesMinor: 445_000 }
            ]
        ])('%s', async (_name, files, expected) => {
            const owner = await harness.signUp('review');
            for (const file of files) {
                await commit(owner, file);
            }
            expect(await surplus(owner)).toMatchObject(expected);
        });
    });
});
