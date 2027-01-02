import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../../../../test/support/statement-fixtures';
import { FinancialAccountService } from '../../transactions/services/financial-account.service';
import { TransactionImportService } from '../../transactions/services/transaction-import.service';
import { TransactionFingerprintService } from '../../transactions/services/transaction-fingerprint.service';
import { TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { StatementImportLogService } from './statement-import-log.service';
import { StatementImportMetricsService } from './statement-import-metrics.service';
import { StatementModelPreviewService } from './statement-model-preview.service';
import { StatementParserService } from './statement-parser.service';
import { StatementPreviewService } from './statement-preview.service';

function build(previous: { createdAt: string } | null = null) {
    const imports = { findCompletedByHash: vi.fn().mockResolvedValue(previous) };
    const accounts = {
        list: vi.fn().mockResolvedValue([{ id: 'acc-1', kind: 'checking', name: 'Itaú', institutionName: 'Itaú', numberLast4: '5678' }])
    };
    const logs = { record: vi.fn() };
    const metrics = { imported: vi.fn() };
    const models = { accepts: vi.fn().mockReturnValue(false), preview: vi.fn(), expire: vi.fn() };
    const ingestion = { countUncategorizedOutgoing: vi.fn().mockResolvedValue(1) };
    const consent = { fileCheck: vi.fn(() => () => Promise.resolve(false)) };
    const application = new StatementPreviewService(
        new StatementParserService(new TransactionFingerprintService()),
        imports as unknown as TransactionImportService,
        accounts as unknown as FinancialAccountService,
        models as unknown as StatementModelPreviewService,
        ingestion as unknown as TransactionIngestionService,
        logs as unknown as StatementImportLogService,
        metrics as unknown as StatementImportMetricsService,
        consent as never
    );
    return { application, imports, accounts, logs, metrics, models, ingestion, consent };
}

const upload = (name: string, originalname: string = name) => ({ buffer: fixture(name), originalname, size: fixture(name).length });

describe('StatementPreviewService', () => {
    it('devolve formato, período, amostra, dica e a conta sugerida', async () => {
        const { application } = build();

        const preview = await application.preview(upload('itau-conta-1.02.ofx', '/tmp/x/extrato.ofx'), {});

        expect(preview).toMatchObject({
            detectedFormat: 'ofx',
            format: 'ofx',
            fileName: 'extrato.ofx',
            rows: 4,
            rejected: 0,
            periodStart: '2026-09-05',
            periodEnd: '2026-09-12',
            currency: 'BRL',
            accountHint: { institution: 'Itaú', numberLast4: '5678' },
            suggestedAccountId: 'acc-1',
            alreadyImportedAt: null
        });
        expect(preview.sample).toHaveLength(4);
    });

    it('avisa quando o mesmo arquivo já foi importado', async () => {
        const { application, imports } = build({ createdAt: '2026-10-01T10:00:00.000Z' });

        const preview = await application.preview(upload('nubank-conta.csv'), {});

        expect(preview.alreadyImportedAt).toBe('2026-10-01T10:00:00.000Z');
        expect(imports.findCompletedByHash).toHaveBeenCalledWith(expect.stringMatching(/^[0-9a-f]{64}$/));
    });

    it('não consulta contas quando o arquivo não diz nada sobre a conta', async () => {
        const { application, accounts } = build();

        const preview = await application.preview(upload('generico-ponto-virgula.csv'), {});

        expect(preview.suggestedAccountId).toBeNull();
        expect(accounts.list).not.toHaveBeenCalled();
    });

    it('CSVs reconhecidos do Nubank informam a instituição e sugerem só a conta Nubank do mesmo tipo', async () => {
        const { application, accounts } = build();
        accounts.list.mockResolvedValue([
            { id: 'itau-1', kind: 'checking', name: 'Itaú', institutionName: 'Itaú', numberLast4: '5678' },
            { id: 'nu-conta', kind: 'checking', name: 'Nubank Conta', institutionName: 'Nubank', numberLast4: null },
            { id: 'nu-cartao', kind: 'credit_card', name: 'Nubank Cartão', institutionName: 'Nubank', numberLast4: '4321' }
        ]);

        const conta = await application.preview(upload('nubank-conta.csv'), {});
        const cartao = await application.preview(upload('nubank-cartao.csv'), {});

        expect(conta).toMatchObject({ accountHint: { institution: 'Nubank', numberLast4: null }, suggestedAccountId: 'nu-conta' });
        expect(cartao).toMatchObject({ accountHint: { institution: 'Nubank', numberLast4: null }, suggestedAccountId: 'nu-cartao' });
    });

    it('sugestão em lote aplica o tipo do extrato como a prévia individual e não mistura corrente, poupança e cartão', async () => {
        const { application, accounts } = build();
        accounts.list.mockResolvedValue([
            { id: 'nu-cc', kind: 'checking', name: 'Nubank Conta', institutionName: 'Nubank', numberLast4: '4321' },
            { id: 'nu-poup', kind: 'savings', name: 'Nubank Poupança', institutionName: 'Nubank', numberLast4: '4321' },
            { id: 'nu-card', kind: 'credit_card', name: 'Nubank Cartão', institutionName: 'Nubank', numberLast4: '4321' }
        ]);

        const suggested = await application.suggestAccounts([
            { hint: { institution: 'Nubank', numberLast4: '4321' }, kind: 'credit_card' },
            { hint: { institution: 'Nubank', numberLast4: '4321' }, kind: 'checking' },
            { hint: { institution: 'Nubank', numberLast4: '4321' }, kind: 'savings' },
            { hint: { institution: 'Nubank', numberLast4: null }, kind: 'credit_card' },
            { hint: { institution: 'Nubank', numberLast4: null }, kind: null }
        ]);

        expect(suggested).toEqual(['nu-card', 'nu-cc', 'nu-poup', 'nu-card', null]);
        expect(accounts.list).toHaveBeenCalledTimes(1);

        accounts.list.mockResolvedValueOnce([
            { id: 'nu-cc', kind: 'checking', name: 'Nubank Conta', institutionName: 'Nubank', numberLast4: null },
            { id: 'nu-card', kind: 'credit_card', name: 'Nubank Cartão', institutionName: 'Nubank', numberLast4: '4321' }
        ]);
        const mixedWithoutKind = await application.suggestAccounts([
            { hint: { institution: 'Nubank', numberLast4: null }, kind: null },
            { hint: { institution: 'Nubank', numberLast4: null }, kind: 'credit_card' }
        ]);
        expect(mixedWithoutKind).toEqual([null, 'nu-card']);
    });

    it('previewForReview devolve o tipo de conta detectado no extrato para a caixa de entrada', async () => {
        const { application } = build();

        const card = await application.previewForReview(upload('nubank-cartao.csv'));
        const checking = await application.previewForReview(upload('nubank-conta.csv'));

        expect(card.accountKind).toBe('credit_card');
        expect(checking.accountKind).toBe('checking');
    });

    it('CSV genérico sem mapping devolve as colunas', async () => {
        const { application } = build();

        const preview = await application.preview(upload('generico-ponto-virgula.csv'), {});

        expect(preview).toMatchObject({ format: 'csv_generic', columns: ['Data', 'Histórico', 'Valor'], rows: 4, sample: [] });
    });

    it('registra log e métrica sem conteúdo do arquivo', async () => {
        const { application, logs, metrics } = build();

        await application.preview(upload('nubank-cartao.csv'), {});

        expect(JSON.stringify(logs.record.mock.calls)).not.toContain('nubank-cartao');
        expect(logs.record.mock.calls[0]?.[0]).toBe('previewed');
        expect(metrics.imported).toHaveBeenCalledWith('csv_nubank_card', 'previewed');
    });

    it('a leitura de PDF consulta a política da conta com a confirmação recebida no pedido', async () => {
        const { application, models, imports, consent } = build();
        models.accepts.mockReturnValue(true);
        models.preview.mockResolvedValue({ format: 'model' });
        const pdf = { buffer: Buffer.from('%PDF-1.4'), originalname: 'extrato.pdf', size: 8 };

        const preview = await application.preview(pdf, { modelConsent: true });
        await application.preview(pdf, { modelConsent: false });
        await application.preview(pdf, {});

        expect(preview).toEqual({ format: 'model' });
        expect(consent.fileCheck.mock.calls).toEqual([[true], [false], [undefined]]);
        expect(models.preview).toHaveBeenCalledWith(pdf, expect.any(Function), null);
        expect(imports.findCompletedByHash).not.toHaveBeenCalled();
    });

    it('expire repassa o id da prévia', async () => {
        const { application, models } = build();

        await application.expire('p-1');

        expect(models.expire).toHaveBeenCalledWith('p-1');
    });
});
