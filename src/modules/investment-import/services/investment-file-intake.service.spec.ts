import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { InvestmentImportPreviewDomain } from '../domain/investment-import-preview.domain';
import { FormatNotRecognizedError, ModelConfirmationRequiredError } from '../domain/investment-import.errors';
import { PreviewView, UploadedReport } from '../domain/investment-import.types';
import { InvestmentFileIntakeService, InvestmentFileOutcome } from './investment-file-intake.service';
import { InvestmentImportCommitService } from './investment-import-commit.service';
import { InvestmentImportPreviewService } from './investment-import-preview.service';

const FIXTURES: string = join(__dirname, '..', '..', '..', '..', 'test', 'fixtures', 'investment-import', 'generated');

function upload(path: string): UploadedReport {
    const buffer: Buffer = readFileSync(join(FIXTURES, path));
    return { buffer, originalname: `pasta/${path.split('/').pop() ?? ''}`, size: buffer.byteLength };
}

function previewOf(operations: PreviewView['operations']): PreviewView {
    return {
        previewId: 'p1',
        source: 'b3',
        documentType: 'b3_report',
        notes: [],
        operations,
        effect: [
            {
                assetId: 'a1',
                ticker: 'PETR4',
                name: 'PETR4',
                existingPosition: false,
                before: null,
                after: { quantity: '10', averagePrice: '1' }
            }
        ],
        fixedIncome: [],
        warnings: [],
        alreadyImportedAt: null,
        expiresAt: '2026-11-28T12:30:00.000Z'
    };
}

function line(lineId: string, status: string, reason: string | null): PreviewView['operations'][number] {
    return {
        lineId,
        status: status as PreviewView['operations'][number]['status'],
        reason,
        kind: 'buy',
        incomeKind: null,
        direction: 'credit',
        tradeDate: '2025-01-02',
        ticker: 'PETR4',
        assetId: 'a1',
        quantity: '10',
        unitPrice: '1',
        grossMinor: 1000,
        feesMinor: 0,
        currency: 'BRL',
        positionMode: null
    };
}

function serviceWith(
    preview: Partial<InvestmentImportPreviewService>,
    commit: Partial<InvestmentImportCommitService> = {}
): InvestmentFileIntakeService {
    return new InvestmentFileIntakeService(
        preview as InvestmentImportPreviewService,
        commit as InvestmentImportCommitService,
        { findOpen: vi.fn().mockResolvedValue(null) } as unknown as InvestmentImportPreviewDomain,
        { policy: vi.fn().mockResolvedValue({ unified: false }) } as never
    );
}

describe('InvestmentFileIntakeService', () => {
    const intake: InvestmentFileIntakeService = serviceWith({});

    it.each([
        ['b3/b3-negociacao.xlsx', 'b3', ['negotiation']],
        ['b3/b3-movimentacao.xlsx', 'b3', ['movement']],
        ['b3/b3-posicao.xlsx', 'b3', ['position']],
        ['crypto/binance-trades.csv', 'crypto_csv', []],
        ['avenue/avenue-2026-07.pdf', 'model', []],
        ['prints/tela-nitida.png', 'model', []]
    ])('reconhece %s sem ler pelo modelo', async (path: string, format: string, reports: string[]) => {
        const facts = await intake.describe(upload(path));

        expect(facts).toMatchObject({ format, b3Reports: reports });
        expect(facts.name).toBe(path.split('/').pop());
        expect(facts.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it('um arquivo que não é de investimentos fica como desconhecido', async () => {
        const facts = await intake.describe({ buffer: Buffer.from('OFXHEADER:100\nDATA:OFXSGML'), originalname: 'extrato.ofx', size: 26 });

        expect(facts.format).toBe('unknown');
    });

    it('sem arquivo responde file.required', () => {
        expect(() => intake.present(undefined)).toThrow('file.required');
    });

    it('um arquivo ilegível vira resposta, e os outros erros sobem', async () => {
        const unreadable: InvestmentFileIntakeService = serviceWith({
            preview: vi.fn().mockRejectedValue(new FormatNotRecognizedError(null))
        });
        const refused: InvestmentFileIntakeService = serviceWith({
            preview: vi.fn().mockRejectedValue(new ModelConfirmationRequiredError())
        });

        const outcome: InvestmentFileOutcome = await unreadable.read(upload('b3/b3-negociacao.xlsx'), false);

        expect(outcome).toEqual({ kind: 'unreadable', reason: 'format.not_recognized' });
        await expect(refused.read(upload('b3/b3-negociacao.xlsx'), false)).rejects.toBeInstanceOf(ModelConfirmationRequiredError);
    });

    it('a leitura resume as linhas para o cartão de conferência', async () => {
        const preview: PreviewView = previewOf([
            line('1', 'ok', null),
            line('2', 'blocked', 'asset_not_found'),
            line('3', 'check', 'position_mode_required'),
            line('4', 'duplicate', 'duplicate'),
            line('5', 'check', 'assumed_cost'),
            line('6', 'ignored', 'settlement')
        ]);
        const reader: InvestmentFileIntakeService = serviceWith({ preview: vi.fn().mockResolvedValue(preview) });

        const outcome: InvestmentFileOutcome = await reader.read(upload('b3/b3-negociacao.xlsx'), false);

        expect(outcome).toEqual({
            kind: 'read',
            reading: {
                previewId: 'p1',
                expiresAt: '2026-11-28T12:30:00.000Z',
                source: 'b3',
                documentType: 'b3_report',
                operations: 5,
                assets: 1,
                blocked: 1,
                duplicates: 1,
                addsToPosition: 1,
                assumedCost: 1,
                positions: [{ ticker: 'PETR4', name: 'PETR4', quantity: '10', averagePrice: '1' }]
            }
        });
    });

    it('confirmar tira as linhas bloqueadas e soma à posição as que pedem a escolha', async () => {
        const commit = vi.fn().mockResolvedValue({ importId: 'i1', applied: 1, skipped: 1, positions: [], fixedIncome: [] });
        const rebuild = vi
            .fn()
            .mockResolvedValue(
                previewOf([line('1', 'ok', null), line('2', 'blocked', 'asset_not_found'), line('3', 'check', 'position_mode_required')])
            );
        const committer: InvestmentFileIntakeService = serviceWith({ rebuild }, { commit });

        await committer.commit('p1');

        expect(commit).toHaveBeenCalledWith({
            previewId: 'p1',
            edits: [
                { lineId: '2', skip: true },
                { lineId: '3', positionMode: 'add' }
            ],
            fixedIncome: []
        });
        expect(await committer.isOpen('p1')).toBe(false);
    });
});
