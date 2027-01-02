import { describe, expect, it, vi } from 'vitest';
import { fixture } from '../../../../test/support/statement-fixtures';
import { FinancialAccountService, Last4Reservation } from '../../transactions/services/financial-account.service';
import { TransactionImportService } from '../../transactions/services/transaction-import.service';
import { TransactionIngestionService } from '../../transactions/services/transaction-ingestion.service';
import { TransactionFingerprintService } from '../../transactions/services/transaction-fingerprint.service';
import { AccountSelectionRequiredError, CurrencyMismatchError, MappingRequiredError } from '../domain/statement-import.errors';
import { StatementImportLogService } from './statement-import-log.service';
import { StatementImportMetricsService } from './statement-import-metrics.service';
import { StatementImportPreviewDomain } from '../domain/statement-import-preview.domain';
import { StatementParserService } from './statement-parser.service';
import { StatementCommitService } from './statement-commit.service';
import { makeIngestionResult } from '../../../../test/support/spending-factories';

const ACCOUNT = {
    id: 'acc-1',
    name: 'Nubank Cartão',
    kind: 'credit_card',
    institutionName: 'Nubank',
    numberLast4: '4321',
    currency: 'BRL',
    isSample: false
};

interface MockReservedLast4 {
    readonly account: typeof ACCOUNT;
    readonly reservation: Last4Reservation | null;
}

function view(overrides: Record<string, unknown> = {}) {
    return {
        id: 'imp-1',
        accountId: 'acc-1',
        format: 'ofx',
        fileName: 'nubank-cartao-1.02.ofx',
        rows: 4,
        inserted: 0,
        duplicates: 0,
        rejected: 0,
        periodStart: '2026-09-08',
        periodEnd: '2026-09-20',
        status: 'processing',
        isSample: false,
        createdAt: '2026-10-12T10:00:00.000Z',
        ...overrides
    };
}

function build(ingest: () => Promise<unknown> = () => Promise.resolve(makeIngestionResult({ inserted: 3, duplicates: 1 }))) {
    const imports = {
        undoForReplacement: vi.fn().mockResolvedValue({ removed: 4, restored: 0, skipped: [] }),
        record: vi.fn().mockResolvedValue(view()),
        finish: vi.fn((_id: string, counts: Record<string, unknown>) => view({ ...counts, status: counts['status'] ?? 'completed' })),
        undo: vi.fn().mockResolvedValue({ removed: 3, restored: 0, skipped: [] })
    };
    const ingestion = { ingest: vi.fn(ingest) };
    const accounts = {
        list: vi.fn().mockResolvedValue([]),
        requireById: vi.fn().mockResolvedValue(ACCOUNT),
        createFileAccount: vi.fn().mockResolvedValue({ ...ACCOUNT, id: 'acc-new', name: 'Nova' }),
        reserveNumberLast4: vi.fn((id: string, numberLast4: string): Promise<MockReservedLast4> =>
            Promise.resolve({ account: { ...ACCOUNT, id, numberLast4 }, reservation: { numberLast4, priorImportIds: [] } })
        ),
        releaseNumberLast4: vi.fn().mockResolvedValue(true),
        withAccountLock: vi.fn(<T>(operation: () => Promise<T>): Promise<T> => operation()),
        removeFileAccountIfUnused: vi.fn().mockResolvedValue(true)
    };
    const logs = { record: vi.fn(), rollbackFailed: vi.fn() };
    const metrics = { imported: vi.fn(), rows: vi.fn() };
    const previews = {
        requireOpen: vi.fn().mockResolvedValue(OPEN_PREVIEW),
        consume: vi.fn().mockResolvedValue(undefined)
    };
    const application = new StatementCommitService(
        new StatementParserService(new TransactionFingerprintService()),
        imports as unknown as TransactionImportService,
        ingestion as unknown as TransactionIngestionService,
        accounts as unknown as FinancialAccountService,
        previews as unknown as StatementImportPreviewDomain,
        logs as unknown as StatementImportLogService,
        metrics as unknown as StatementImportMetricsService
    );
    return { application, imports, ingestion, accounts, logs, metrics, previews };
}

const OPEN_PREVIEW = {
    preview: { id: 'p-1', fileName: 'extrato-outubro.pdf', fileSha256: 'a'.repeat(64) },
    reading: {
        rows: [
            { line: 1, date: '2026-10-01', amountMinor: 500000, description: 'Salário', externalId: null },
            { line: 2, date: '2026-10-02', amountMinor: -3250, description: 'Uber', externalId: null }
        ],
        rejections: [{ line: 3, reason: 'invalid_date' }],
        currency: 'BRL',
        accountHint: { institution: 'Banco Exemplo', numberLast4: '4321' },
        pagesNotRead: []
    }
};

const upload = (name: string) => ({ buffer: fixture(name), originalname: name, size: fixture(name).length });

describe('StatementCommitService', () => {
    it('inclui linhas repetidas na contagem por mês e descarta as inválidas', async () => {
        const { application } = build(() => Promise.resolve(makeIngestionResult({ duplicates: 3 })));
        const buffer = Buffer.from(
            'date,title,amount\n2027-01-01,Loja,2.00\n2026-12-31,Taxi,3.00\n2026-12-30,Cafe,4.00\n2027-02-01,Erro,x'
        );
        const result = await application.commit(
            { buffer, originalname: 'cartao.csv', size: buffer.length },
            { accountId: 'acc-1' },
            'upload'
        );
        expect(result).toMatchObject({ inserted: 0, duplicates: 3, rejected: 1 });
        expect(result.monthCounts).toEqual({ '2026-12': 2, '2027-01': 1 });
    });

    it('mantém a trava até fechar a substituição e só registra sucesso depois da transação', async () => {
        const { application, accounts, imports, ingestion, logs } = build();
        const order: string[] = [];
        accounts.withAccountLock.mockImplementation(async <T>(operation: () => Promise<T>): Promise<T> => {
            order.push('lock');
            const result = await operation();
            order.push('commit');
            return result;
        });
        imports.undoForReplacement.mockImplementation(() => {
            order.push('undo');
            return Promise.resolve({ removed: 4, restored: 0, skipped: [] });
        });
        ingestion.ingest.mockImplementation(() => {
            order.push('ingest');
            return Promise.resolve(makeIngestionResult({ inserted: 4 }));
        });
        logs.record.mockImplementation((event: string) => order.push(event));
        await application.commit(upload('nubank-cartao-1.02.ofx'), { accountId: 'acc-1', replacesImportId: 'old' }, 'upload');
        expect(order).toEqual(['lock', 'undo', 'ingest', 'commit', 'committed']);
        expect(imports.undoForReplacement).toHaveBeenCalledWith(
            'old',
            expect.objectContaining({ fileSha256: expect.stringMatching(/^[a-f0-9]{64}$/) })
        );
        expect(imports.finish.mock.invocationCallOrder[0]).toBeLessThan(logs.record.mock.invocationCallOrder[0]!);
    });

    it('propaga a falha da troca para a transação sem iniciar outro desfazer', async () => {
        const { application, imports, accounts, logs } = build(() => Promise.reject(new Error('boom')));
        await expect(
            application.commit(
                upload('nubank-cartao-1.02.ofx'),
                { newAccountName: 'Nova', newAccountKind: 'checking', replacesImportId: 'old' },
                'upload'
            )
        ).rejects.toThrow('boom');
        expect(imports.undo).not.toHaveBeenCalled();
        expect(accounts.removeFileAccountIfUnused).not.toHaveBeenCalled();
        expect(logs.record).toHaveBeenCalledWith('failed', expect.anything());
    });

    it('grava na conta existente pelo ciclo record, ingest e finish, e conta duplicadas pelo que não entrou', async () => {
        const { application, imports, ingestion } = build();

        const result = await application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload');

        expect(imports.record).toHaveBeenCalledWith(
            expect.objectContaining({
                accountId: 'acc-1',
                format: 'ofx',
                rows: 4,
                periodStart: '2026-09-08',
                periodEnd: '2026-09-20',
                createdAccount: false,
                filledNumberLast4: null
            })
        );
        expect(ingestion.ingest).toHaveBeenCalledWith(
            expect.objectContaining({ accountId: 'acc-1', source: 'ofx', importId: 'imp-1' }),
            null
        );
        expect(result).toMatchObject({
            id: 'imp-1',
            accountName: 'Nubank Cartão',
            inserted: 3,
            updated: 0,
            duplicates: 1,
            rejected: 0,
            status: 'completed',
            rejections: [],
            similar: []
        });
    });

    it('inclui nas duplicadas as correções e expõe só as mudanças visíveis no envio', async () => {
        const { application, imports } = build(() =>
            Promise.resolve(makeIngestionResult({ updated: 2, visibleImportUpdates: 1, duplicates: 2 }))
        );

        const result = await application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload');

        expect(result).toMatchObject({ inserted: 0, updated: 1, duplicates: 4 });
        expect(imports.finish).toHaveBeenCalledWith('imp-1', { inserted: 0, duplicates: 4, rejected: 0 });
    });

    it('caminho com accountId explícito valida a conta e registra o lote dentro da trava de conta', async () => {
        const { application, accounts, imports, ingestion } = build();
        const order: string[] = [];
        accounts.withAccountLock.mockImplementation(async <T>(operation: () => Promise<T>): Promise<T> => {
            order.push('lock-enter');
            const out: T = await operation();
            order.push('lock-exit');
            return out;
        });
        accounts.requireById.mockImplementation(() => {
            order.push('require');
            return Promise.resolve(ACCOUNT);
        });
        imports.record.mockImplementation(() => {
            order.push('record');
            return Promise.resolve(view());
        });
        ingestion.ingest.mockImplementation(() => {
            order.push('ingest');
            return Promise.resolve(makeIngestionResult({ inserted: 3, duplicates: 1 }));
        });

        await application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload');

        expect(order).toEqual(['lock-enter', 'require', 'record', 'lock-exit', 'ingest']);
        expect(accounts.requireById).toHaveBeenCalledWith('acc-1');
    });

    it('CSV entra com a fonte csv e linhas rejeitadas voltam com a razão e a linha', async () => {
        const { application, ingestion } = build();
        const bytes = Buffer.from('date,title,amount\n2026-09-01,ok,1.00\n2026-09-02,ruim,abc');

        const result = await application.commit(
            { buffer: bytes, originalname: 'x.csv', size: bytes.length },
            { format: 'csv_nubank_card', accountId: 'acc-1' },
            'upload'
        );

        expect(ingestion.ingest).toHaveBeenCalledWith(expect.objectContaining({ source: 'csv' }), null);
        expect(result.rejected).toBe(1);
        expect(result.rejections).toEqual([{ line: 3, reason: 'invalid_amount' }]);
    });

    it('cria a conta nova com o que o arquivo diz sobre ela', async () => {
        const { application, accounts } = build();

        await application.commit(
            upload('nubank-cartao-1.02.ofx'),
            {
                format: 'ofx',
                newAccountName: 'Nova',
                newAccountKind: 'credit_card'
            },
            'upload'
        );

        expect(accounts.createFileAccount).toHaveBeenCalledWith({
            kind: 'credit_card',
            name: 'Nova',
            institutionName: 'Nubank',
            numberLast4: '4321',
            currency: 'BRL'
        });
        expect(accounts.requireById).not.toHaveBeenCalled();
    });

    it('a instituição informada vence a do arquivo', async () => {
        const { application, accounts } = build();

        await application.commit(
            upload('nubank-cartao-1.02.ofx'),
            {
                format: 'ofx',
                newAccountName: 'Nova',
                newAccountKind: 'checking',
                newAccountInstitution: 'Outra'
            },
            'upload'
        );

        expect(accounts.createFileAccount).toHaveBeenCalledWith(expect.objectContaining({ institutionName: 'Outra' }));
    });

    it('CSV genérico sem mapping vira mapping_required antes de gravar qualquer coisa', async () => {
        const { application, imports, accounts } = build();

        await expect(
            application.commit(
                upload('generico-ponto-virgula.csv'),
                {
                    format: 'csv_generic',
                    newAccountName: 'N',
                    newAccountKind: 'other'
                },
                'upload'
            )
        ).rejects.toThrow(MappingRequiredError);
        expect(imports.record).not.toHaveBeenCalled();
        expect(accounts.createFileAccount).not.toHaveBeenCalled();
    });

    it('moeda do arquivo diferente da conta vira currency_mismatch', async () => {
        const { application, imports, accounts } = build();
        accounts.requireById.mockResolvedValue({ ...ACCOUNT, currency: 'USD' });

        await expect(application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload')).rejects.toThrow(
            CurrencyMismatchError
        );
        expect(imports.record).not.toHaveBeenCalled();
    });

    it('erro no meio desfaz o lote, marca failed e apaga a conta que acabou de criar', async () => {
        const { application, imports, accounts, logs, metrics } = build(() => Promise.reject(new Error('boom')));

        await expect(
            application.commit(
                upload('nubank-cartao-1.02.ofx'),
                { format: 'ofx', newAccountName: 'Nova', newAccountKind: 'other' },
                'upload'
            )
        ).rejects.toThrow('boom');

        expect(imports.undo).toHaveBeenCalledWith('imp-1');
        expect(imports.finish).toHaveBeenCalledWith('imp-1', { inserted: 0, duplicates: 0, rejected: 0, status: 'failed' });
        expect(accounts.removeFileAccountIfUnused).toHaveBeenCalledWith('acc-new', 'imp-1');
        expect(logs.record).toHaveBeenCalledWith('failed', expect.objectContaining({ format: 'ofx' }));
        expect(metrics.imported).toHaveBeenCalledWith('ofx', 'failed');
    });

    it('erro com conta existente não apaga a conta', async () => {
        const { application, accounts } = build(() => Promise.reject(new Error('boom')));

        await expect(application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload')).rejects.toThrow(
            'boom'
        );
        expect(accounts.removeFileAccountIfUnused).not.toHaveBeenCalled();
    });

    it('falha no rollback é registrada sem esconder o erro original', async () => {
        const { application, imports, accounts, logs } = build(() => Promise.reject(new Error('boom')));
        imports.undo.mockRejectedValue(new TypeError('x'));
        accounts.removeFileAccountIfUnused.mockRejectedValue(new RangeError('y'));

        await expect(
            application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', newAccountName: 'N', newAccountKind: 'other' }, 'upload')
        ).rejects.toThrow('boom');
        expect(logs.rollbackFailed).toHaveBeenCalledWith('imp-1', 'TypeError');
        expect(logs.rollbackFailed).toHaveBeenCalledWith('acc-new', 'RangeError');
    });

    it('registra log e métricas do que foi gravado', async () => {
        const { application, logs, metrics } = build();

        await application.commit(upload('nubank-cartao-1.02.ofx'), { format: 'ofx', accountId: 'acc-1' }, 'upload');

        expect(logs.record).toHaveBeenCalledWith('committed', expect.objectContaining({ importId: 'imp-1', inserted: 3, duplicates: 1 }));
        expect(metrics.rows).toHaveBeenCalledWith('ofx', { inserted: 3, duplicate: 1, rejected: 0 });
    });

    it('sem escolher conta nem formato, usa a conta identificada pelo arquivo e repassa parecidos', async () => {
        const similar = [
            {
                transactionId: 'tx-new',
                existingTransactionId: 'tx-old',
                date: '2026-09-09',
                amountMinor: -3250,
                description: 'Outro',
                existingDate: '2026-09-09',
                existingDescription: 'Uber *Trip'
            }
        ];
        const { application, accounts, imports } = build(() =>
            Promise.resolve(makeIngestionResult({ inserted: 1, duplicates: 3, similar }))
        );
        accounts.list.mockResolvedValue([ACCOUNT]);

        const result = await application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload');

        expect(accounts.createFileAccount).not.toHaveBeenCalled();
        expect(imports.record).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-1', format: 'ofx' }));
        expect(result.similar).toEqual(similar);
    });

    it('sem escolher conta, cria conta nova com o tipo inferido quando nenhuma existente casa com o arquivo', async () => {
        const { application, accounts } = build();
        accounts.list.mockResolvedValue([]);

        await application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload');

        expect(accounts.createFileAccount).toHaveBeenCalledWith({
            kind: 'credit_card',
            name: 'Nubank',
            institutionName: 'Nubank',
            numberLast4: '4321',
            currency: 'BRL'
        });
    });

    it('sem identificação de conta no arquivo e com mais de uma conta possível, pede escolha em vez de adivinhar', async () => {
        const { application, accounts, imports } = build();
        const other = { ...ACCOUNT, id: 'acc-2', name: 'Itaú', institutionName: 'Itaú', numberLast4: '5678' };
        accounts.list.mockResolvedValue([ACCOUNT, other]);
        const mapping = {
            delimiter: ';' as const,
            hasHeader: true,
            dateColumn: 0,
            descriptionColumn: 1,
            amountColumn: 2,
            dateFormat: 'dd/MM/yyyy' as const,
            decimalSeparator: ',' as const,
            invertSign: false
        };

        await expect(application.commit(upload('generico-ponto-virgula.csv'), { mapping }, 'upload')).rejects.toSatisfy(
            (error: unknown) =>
                error instanceof AccountSelectionRequiredError &&
                error.code === 'imports.account_selection_required' &&
                Array.isArray(error.meta?.['candidates']) &&
                error.meta['candidates'].length === 2
        );
        expect(imports.record).not.toHaveBeenCalled();
        expect(accounts.createFileAccount).not.toHaveBeenCalled();
    });

    it('devolve todos os parecidos sem cortar em 50', async () => {
        const similar = Array.from({ length: 60 }, (_, index: number) => ({
            transactionId: `tx-new-${String(index)}`,
            existingTransactionId: `tx-old-${String(index)}`,
            date: '2026-09-09',
            amountMinor: -3250,
            description: `Nova ${String(index)}`,
            existingDate: '2026-09-09',
            existingDescription: `Antiga ${String(index)}`
        }));
        const { application, accounts } = build(() => Promise.resolve(makeIngestionResult({ inserted: 60, similar })));
        accounts.list.mockResolvedValue([ACCOUNT]);

        const result = await application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload');

        expect(result.similar).toHaveLength(60);
        expect(result.similar).toEqual(similar);
    });

    it('reserva o final e registra o lote dentro da trava antes da ingestão, sem gravar na conta depois do extrato salvo', async () => {
        const { application, accounts, imports, ingestion } = build();
        const withoutLast4 = { ...ACCOUNT, id: 'acc-nu-csv', numberLast4: null };
        const order: string[] = [];
        accounts.withAccountLock.mockImplementation(async <T>(operation: () => Promise<T>): Promise<T> => {
            order.push('lock-enter');
            const out: T = await operation();
            order.push('lock-exit');
            return out;
        });
        accounts.list.mockImplementation(() => {
            order.push('list');
            return Promise.resolve([withoutLast4]);
        });
        accounts.reserveNumberLast4.mockImplementation((id: string, numberLast4: string) => {
            order.push('reserve');
            return Promise.resolve({
                account: { ...withoutLast4, id, numberLast4 },
                reservation: { numberLast4, priorImportIds: ['imp-csv'] }
            });
        });
        imports.record.mockImplementation(() => {
            order.push('record');
            return Promise.resolve(view({ accountId: 'acc-nu-csv' }));
        });
        ingestion.ingest.mockImplementation(() => {
            order.push('ingest');
            return Promise.resolve(makeIngestionResult({ inserted: 3, duplicates: 1 }));
        });
        imports.finish.mockImplementation((_id: string, counts: Record<string, unknown>) => {
            order.push('finish');
            return view({ ...counts, status: counts['status'] ?? 'completed' });
        });

        await application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload');

        expect(order).toEqual(['lock-enter', 'list', 'reserve', 'record', 'lock-exit', 'ingest', 'finish']);
        expect(accounts.reserveNumberLast4).toHaveBeenCalledWith('acc-nu-csv', '4321');
        expect(accounts.releaseNumberLast4).not.toHaveBeenCalled();
        expect(accounts.createFileAccount).not.toHaveBeenCalled();
        expect(imports.record).toHaveBeenCalledWith(
            expect.objectContaining({
                accountId: 'acc-nu-csv',
                createdAccount: false,
                filledNumberLast4: '4321',
                declaredPeriodStart: '2026-09-01',
                declaredPeriodEnd: '2026-09-30',
                ledgerBalanceMinor: null,
                ledgerBalanceDate: null
            })
        );
    });

    it('quando a ingestão falha, libera a reserva do final e não mascara o erro original se a liberação falhar', async () => {
        const reservation = { numberLast4: '4321', priorImportIds: ['imp-csv'] };
        const { application, accounts, logs } = build(() => Promise.reject(new Error('boom')));
        accounts.list.mockResolvedValue([{ ...ACCOUNT, id: 'acc-nu-csv', numberLast4: null }]);
        accounts.reserveNumberLast4.mockResolvedValue({
            account: { ...ACCOUNT, id: 'acc-nu-csv', numberLast4: '4321' },
            reservation
        });

        await expect(application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload')).rejects.toThrow('boom');

        expect(accounts.releaseNumberLast4).toHaveBeenCalledWith('acc-nu-csv', reservation, 'imp-1');
        expect(accounts.removeFileAccountIfUnused).not.toHaveBeenCalled();

        accounts.releaseNumberLast4.mockRejectedValueOnce(new RangeError('release-fail'));
        await expect(application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload')).rejects.toThrow('boom');
        expect(logs.rollbackFailed).toHaveBeenCalledWith('acc-nu-csv', 'RangeError');
    });

    it('falha ao reservar o final interrompe antes de registrar ou salvar qualquer lançamento', async () => {
        const { application, accounts, imports, ingestion } = build();
        accounts.list.mockResolvedValue([{ ...ACCOUNT, id: 'acc-nu-csv', numberLast4: null }]);
        accounts.reserveNumberLast4.mockRejectedValueOnce(new Error('db-fail'));

        await expect(application.commit(upload('nubank-cartao-1.02.ofx'), {}, 'upload')).rejects.toThrow('db-fail');

        expect(imports.record).not.toHaveBeenCalled();
        expect(ingestion.ingest).not.toHaveBeenCalled();
        expect(accounts.releaseNumberLast4).not.toHaveBeenCalled();
    });

    it('CSV da conta Nubank não cai na única conta do Itaú e cria conta Nubank sob trava', async () => {
        const { application, accounts } = build();
        const itau = { ...ACCOUNT, id: 'acc-itau', kind: 'checking', name: 'Itaú', institutionName: 'Itaú', numberLast4: '5678' };
        accounts.list.mockResolvedValue([itau]);

        await application.commit(upload('nubank-conta.csv'), {}, 'upload');

        expect(accounts.withAccountLock).toHaveBeenCalledTimes(1);
        expect(accounts.createFileAccount).toHaveBeenCalledWith({
            kind: 'checking',
            name: 'Nubank',
            institutionName: 'Nubank',
            numberLast4: null,
            currency: 'BRL'
        });
    });
});

describe('StatementCommitService.commitPreview', () => {
    it('grava a leitura do modelo com formato e origem model, consome a prévia e não lê arquivo', async () => {
        const { application, imports, ingestion, previews } = build(() => Promise.resolve(makeIngestionResult({ inserted: 2 })));
        imports.record.mockResolvedValue(view({ format: 'model', fileName: 'extrato-outubro.pdf' }));

        const result = await application.commitPreview({ previewId: 'p-1', accountId: 'acc-1' }, 'upload');

        expect(previews.requireOpen).toHaveBeenCalledWith('p-1');
        expect(previews.consume).toHaveBeenCalledWith('p-1');
        expect(imports.record).toHaveBeenCalledWith(
            expect.objectContaining({ format: 'model', fileName: 'extrato-outubro.pdf', fileSha256: 'a'.repeat(64), rows: 2 })
        );
        const batch = (ingestion.ingest.mock.calls as unknown[][])[0]?.[0] as {
            source: string;
            items: { externalId: string; description: string }[];
        };
        expect(batch.source).toBe('model');
        expect(batch.items.map((item) => item.description)).toEqual(['Salário', 'Uber']);
        expect(batch.items.every((item) => item.externalId.startsWith('csv:'))).toBe(true);
        expect(result).toMatchObject({
            inserted: 2,
            rejected: 1,
            monthCounts: { '2026-10': 2 },
            rejections: [{ line: 3, reason: 'invalid_date' }]
        });
    });

    it('commitPreview com accountId explícito valida a conta, consome a prévia e registra o lote dentro da trava', async () => {
        const { application, accounts, previews, imports, ingestion } = build();
        const order: string[] = [];
        accounts.withAccountLock.mockImplementation(async <T>(operation: () => Promise<T>): Promise<T> => {
            order.push('lock-enter');
            const out: T = await operation();
            order.push('lock-exit');
            return out;
        });
        accounts.requireById.mockImplementation(() => {
            order.push('require');
            return Promise.resolve(ACCOUNT);
        });
        previews.consume.mockImplementation(() => {
            order.push('consume');
            return Promise.resolve(undefined);
        });
        imports.record.mockImplementation(() => {
            order.push('record');
            return Promise.resolve(view({ format: 'model', fileName: 'extrato-outubro.pdf' }));
        });
        ingestion.ingest.mockImplementation(() => {
            order.push('ingest');
            return Promise.resolve(makeIngestionResult({ inserted: 2 }));
        });

        await application.commitPreview({ previewId: 'p-1', accountId: 'acc-1' }, 'upload');

        expect(order).toEqual(['lock-enter', 'require', 'consume', 'record', 'lock-exit', 'ingest']);
        expect(accounts.requireById).toHaveBeenCalledWith('acc-1');
    });

    it('conta nova herda instituição e final do número que o modelo leu', async () => {
        const { application, accounts } = build();

        await application.commitPreview({ previewId: 'p-1', newAccountName: 'Conta', newAccountKind: 'checking' }, 'upload');

        expect(accounts.createFileAccount).toHaveBeenCalledWith(
            expect.objectContaining({ institutionName: 'Banco Exemplo', numberLast4: '4321', currency: 'BRL' })
        );
    });

    it('moeda diferente da conta recusa antes de consumir a prévia', async () => {
        const { application, accounts, previews } = build();
        accounts.requireById.mockResolvedValue({ ...ACCOUNT, currency: 'USD' });

        await expect(application.commitPreview({ previewId: 'p-1', accountId: 'acc-1' }, 'upload')).rejects.toBeInstanceOf(
            CurrencyMismatchError
        );
        expect(previews.consume).not.toHaveBeenCalled();
    });

    it('leitura do modelo sem conta escolhida usa conta identificada ou pede escolha sem consumir a prévia', async () => {
        const matched = {
            id: 'acc-bank',
            name: 'Banco Exemplo',
            kind: 'checking',
            institutionName: 'Banco Exemplo',
            numberLast4: '4321',
            currency: 'BRL',
            isSample: false
        };
        const first = build();
        first.accounts.list.mockResolvedValue([matched]);

        await first.application.commitPreview({ previewId: 'p-1' }, 'upload');

        expect(first.imports.record).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'acc-bank', format: 'model' }));
        expect(first.accounts.createFileAccount).not.toHaveBeenCalled();
        expect(first.previews.consume).toHaveBeenCalledWith('p-1');

        const ambiguous = build();
        const noHintReading = { ...OPEN_PREVIEW.reading, accountHint: null };
        ambiguous.previews.requireOpen.mockResolvedValue({ ...OPEN_PREVIEW, reading: noHintReading });
        ambiguous.accounts.list.mockResolvedValue([ACCOUNT, matched]);

        await expect(ambiguous.application.commitPreview({ previewId: 'p-1' }, 'upload')).rejects.toBeInstanceOf(
            AccountSelectionRequiredError
        );
        expect(ambiguous.previews.consume).not.toHaveBeenCalled();
    });
});
