import { describe, expect, it, vi } from 'vitest';
import { makeCategory, makeFinancialAccount } from '../../../../test/support/spending-factories';
import { AppContext } from '../../../core/context/app-context.port';
import { JsonObject } from '../../../core/llm/llm.types';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { MemberDirectoryService } from '../../identity/services/member-directory.service';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import { TransactionDomain } from '../domain/transaction.domain';
import { Transaction } from '../domain/transactions.types';
import { ManualExpenseGateService } from './manual-expense-gate.service';
import { ManualExpenseWriterService } from './manual-expense-writer.service';
import { ManualExpenseProposal, ManualExpenseRecorded, ManualExpenseService } from './manual-expense.service';
import { TransactionCreateActionExecutor } from './manual-expense.tools';
import { TransactionIngestionService } from './transaction-ingestion.service';

const TODAY: string = '2026-11-28';
const GROCERIES: SpendingCategory = makeCategory({ id: '0199c3a0-0000-7c52-9d0e-3f6a1b2c4d01', systemKey: 'groceries', name: null });
const SALARY: SpendingCategory = makeCategory({
    id: '0199c3a0-0000-7c52-9d0e-3f6a1b2c4d02',
    systemKey: 'income',
    name: null,
    kind: 'income'
});

interface Setup {
    readonly canEdit?: boolean;
    readonly spending?: boolean;
    readonly suggested?: string | null;
}

interface Built {
    readonly service: ManualExpenseService;
    readonly ingest: ReturnType<typeof vi.fn>;
    readonly ensureCash: ReturnType<typeof vi.fn>;
    readonly canEdit: ReturnType<typeof vi.fn>;
    readonly findByExternalIds: ReturnType<typeof vi.fn>;
}

const RECORDED: Transaction = { id: '0199c3a0-0000-7c52-9d0e-3f6a1b2c4d99' } as Transaction;

function build(setup: Setup = {}): Built {
    const ingest: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue({ inserted: 1 });
    const ensureCash: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockResolvedValue(makeFinancialAccount({ id: 'cash', kind: 'cash', currency: 'BRL' }));
    const canEdit: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(setup.canEdit ?? true);
    const findByExternalIds: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([RECORDED]);
    const context: AppContext = {
        get: () => ({ requestId: 'r', userId: 'user-1', companyId: 'c', locale: 'pt-BR' })
    } as unknown as AppContext;
    const service: ManualExpenseService = new ManualExpenseService(
        new ManualExpenseWriterService(
            { ensureCash } as unknown as FinancialAccountDomain,
            { findByExternalIds } as unknown as TransactionDomain,
            { ingest } as unknown as TransactionIngestionService
        ),
        {
            listForCompany: vi.fn().mockResolvedValue([GROCERIES, SALARY]),
            requireById: vi.fn().mockImplementation((id: string) => Promise.resolve([GROCERIES, SALARY].find((c) => c.id === id)))
        } as unknown as CategoryReaderService,
        {
            categorize: vi.fn().mockResolvedValue({
                categoryId: setup.suggested === undefined ? GROCERIES.id : setup.suggested,
                source: 'dictionary',
                ruleId: null
            })
        } as unknown as TransactionCategorizerService,
        { normalize: (text: string): string => text.toUpperCase() },
        new ManualExpenseGateService(
            { canEdit } as unknown as MemberDirectoryService,
            {
                current: vi.fn().mockResolvedValue({ portfolio: true, spending: setup.spending ?? true })
            } as unknown as AccountModulesService,
            context
        ),
        { todayInCompany: vi.fn().mockResolvedValue(TODAY) } as unknown as CompanyTimezoneService,
        context
    );
    return { service, ingest, ensureCash, canEdit, findByExternalIds };
}

function payloadOf(proposal: ManualExpenseProposal): JsonObject {
    if (proposal.status !== 'proposed') {
        throw new Error('expected a proposal');
    }
    return proposal.payload;
}

describe('ManualExpenseService.propose', () => {
    it('monta a proposta com a categoria das regras e do dicionário, sem gravar nada', async () => {
        const built: Built = build();

        const proposal: ManualExpenseProposal = await built.service.propose({ amount: 80, description: 'mercado' });

        expect(proposal).toMatchObject({ status: 'proposed', summary: 'Lançar R$ 80,00 em Mercado (Mercado), hoje, na conta Dinheiro?' });
        expect(payloadOf(proposal)).toMatchObject({
            amountMinor: 8000,
            description: 'Mercado',
            date: TODAY,
            today: TODAY,
            categoryId: null
        });
        expect(built.ingest).not.toHaveBeenCalled();
        expect(built.ensureCash).not.toHaveBeenCalled();
    });

    it('sem categoria das regras, a proposta sai sem categoria', async () => {
        const proposal: ManualExpenseProposal = await build({ suggested: null }).service.propose({
            amount: 32.5,
            description: 'uber',
            date: '2026-11-27'
        });

        expect(proposal).toMatchObject({ status: 'proposed', summary: 'Lançar R$ 32,50 em Uber, ontem, na conta Dinheiro?' });
    });

    it('a chave de categoria dada vira a escolha da pessoa', async () => {
        const proposal: ManualExpenseProposal = await build({ suggested: null }).service.propose({
            amount: 50,
            description: 'feira',
            categoryKey: 'groceries'
        });

        expect(payloadOf(proposal)).toMatchObject({ categoryId: GROCERIES.id, categoryLabel: 'Mercado' });
    });

    it('chave desconhecida ou de renda devolve unknown_category', async () => {
        const built: Built = build();

        expect(await built.service.propose({ amount: 50, description: 'x', categoryKey: 'nada' })).toEqual({ status: 'unknown_category' });
        expect(await built.service.propose({ amount: 50, description: 'x', categoryKey: 'income' })).toEqual({
            status: 'unknown_category'
        });
    });

    it('valor e data fora dos limites devolvem a recusa, sem proposta', async () => {
        const built: Built = build();

        expect(await built.service.propose({ amount: 0, description: 'x' })).toEqual({ status: 'invalid_amount', reason: 'not_positive' });
        expect(await built.service.propose({ amount: 2_000_000, description: 'x' })).toEqual({
            status: 'invalid_amount',
            reason: 'too_large'
        });
        expect(await built.service.propose({ amount: 5, description: 'x', date: '2026-12-01' })).toEqual({
            status: 'invalid_date',
            reason: 'future'
        });
    });

    it('o papel Leitura recebe o status reader com o texto a dizer', async () => {
        const proposal: ManualExpenseProposal = await build({ canEdit: false }).service.propose({ amount: 80, description: 'mercado' });

        expect(proposal).toEqual({ status: 'reader', say: 'Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.' });
    });

    it('com Gastos desligado devolve module_off com o caminho para ligar', async () => {
        const proposal: ManualExpenseProposal = await build({ spending: false }).service.propose({ amount: 80, description: 'mercado' });

        expect(proposal).toEqual({
            status: 'module_off',
            say: 'Os Gastos estão desligados nesta conta. Ligue em Configurações › Módulos.'
        });
    });
});

describe('ManualExpenseService.record', () => {
    it('grava uma saída manual na conta Dinheiro, com o externalId da proposta', async () => {
        const built: Built = build();
        const payload: JsonObject = payloadOf(
            await built.service.propose({ amount: 80, description: 'mercado', categoryKey: 'groceries' })
        );

        const recorded: ManualExpenseRecorded = await built.service.record(payload);

        expect(recorded).toEqual({ text: 'Lançado: R$ 80,00 em Mercado, hoje.', transactionId: RECORDED.id });
        expect(built.findByExternalIds).toHaveBeenCalledWith('cash', [`manual:${payload['proposalId'] as string}`]);
        expect(built.ensureCash).toHaveBeenCalledWith({ name: 'Dinheiro', currency: 'BRL' });
        expect(built.ingest).toHaveBeenCalledWith({
            accountId: 'cash',
            source: 'manual',
            items: [
                {
                    externalId: `manual:${payload['proposalId'] as string}`,
                    date: TODAY,
                    amountMinor: -8000,
                    currency: 'BRL',
                    description: 'Mercado',
                    categoryId: GROCERIES.id
                }
            ]
        });
    });

    it('confere o papel de novo e recusa quem virou Leitura depois da proposta', async () => {
        const built: Built = build();
        const payload: JsonObject = payloadOf(await built.service.propose({ amount: 80, description: 'mercado' }));
        built.canEdit.mockResolvedValue(false);

        const recorded: ManualExpenseRecorded = await built.service.record(payload);

        expect(recorded).toEqual({ text: 'Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.', transactionId: null });
        expect(built.ingest).not.toHaveBeenCalled();
        expect(built.ensureCash).not.toHaveBeenCalled();
    });

    it('describe repete a proposta a partir do payload guardado', async () => {
        const built: Built = build();
        const payload: JsonObject = payloadOf(await built.service.propose({ amount: 80, description: 'mercado' }));

        expect(built.service.describe(payload, 'en')).toBe('Log R$80.00 for Mercado (Mercado), today, in the Cash account?');
    });
});

describe('ManualExpenseService.create', () => {
    it('grava o gasto do formulário na conta Dinheiro e devolve a transação', async () => {
        const built: Built = build();

        const created: Transaction = await built.service.create({ amountMinor: 4500, description: '  ifood ', date: '2026-11-27' });

        expect(created).toBe(RECORDED);
        expect(built.ingest).toHaveBeenCalledWith({
            accountId: 'cash',
            source: 'manual',
            items: [expect.objectContaining({ date: '2026-11-27', amountMinor: -4500, description: 'Ifood', categoryId: null })]
        });
    });

    it('sem data usa hoje, e a categoria dada vai como escolha da pessoa', async () => {
        const built: Built = build();

        await built.service.create({ amountMinor: 4500, description: 'mercado', categoryId: GROCERIES.id });

        expect(built.ingest).toHaveBeenCalledWith(
            expect.objectContaining({ items: [expect.objectContaining({ date: TODAY, categoryId: GROCERIES.id })] })
        );
    });

    it('recusa valor e data fora dos limites com o motivo', async () => {
        const built: Built = build();

        await expect(built.service.create({ amountMinor: 0, description: 'x' })).rejects.toMatchObject({
            code: 'transactions.invalid_manual_expense',
            meta: { reason: 'not_positive' }
        });
        await expect(built.service.create({ amountMinor: 100_000_001, description: 'x' })).rejects.toMatchObject({
            meta: { reason: 'too_large' }
        });
        await expect(built.service.create({ amountMinor: 100, description: 'x', date: '2026-11-29' })).rejects.toMatchObject({
            meta: { reason: 'future' }
        });
        await expect(built.service.create({ amountMinor: 100, description: 'x', date: '2026-02-30' })).rejects.toMatchObject({
            meta: { reason: 'malformed' }
        });
        expect(built.ingest).not.toHaveBeenCalled();
    });

    it('recusa categoria de renda e Gastos desligado', async () => {
        await expect(build().service.create({ amountMinor: 100, description: 'x', categoryId: SALARY.id })).rejects.toMatchObject({
            code: 'transactions.category_kind_mismatch'
        });
        await expect(build({ spending: false }).service.create({ amountMinor: 100, description: 'x' })).rejects.toMatchObject({
            code: 'transactions.spending_off'
        });
    });
});

describe('TransactionCreateActionExecutor', () => {
    it('o lançamento confirmado no app devolve o id da transação como referência para desfazer', async () => {
        const built: Built = build();
        const executor: TransactionCreateActionExecutor = new TransactionCreateActionExecutor(built.service);
        const payload: JsonObject = payloadOf(await built.service.propose({ amount: 45, description: 'ifood' }));

        expect(await executor.execute(payload)).toEqual({ text: 'Lançado: R$ 45,00 em Ifood, hoje.', reference: RECORDED.id });
    });

    it('o estado muda quando o papel vira Leitura ou Gastos é desligado, e a confirmação fica velha', async () => {
        const built: Built = build();
        const executor: TransactionCreateActionExecutor = new TransactionCreateActionExecutor(built.service);

        expect(await executor.stateOf()).toBe('open');
        built.canEdit.mockResolvedValue(false);
        expect(await executor.stateOf()).toBe('reader');
        expect(await new TransactionCreateActionExecutor(build({ spending: false }).service).stateOf()).toBe('module_off');
    });
});
