import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { LlmAvailabilityService } from '../../../core/llm/services/llm-availability.service';
import { ThrottleService } from '../../../core/throttle/throttle.service';
import { AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { DeclaredPositionsService } from '../../positions/services/declared-positions.service';
import { ConfirmedBalance, confirmedBalancesSchema, PositionPreview, positionPreviewSchema } from '../validation/position-balances.schemas';
import { InvestmentImportLogService } from './investment-import-log.service';
import { ModelReaderService } from './model-reader.service';
import { NoteAssetResolverService } from './note-asset-resolver.service';
import { PositionIntakeService } from './position-intake.service';

type Mock = ReturnType<typeof vi.fn>;

const CDB: ConfirmedBalance = { product: 'CDB', institution: 'Nubank', amountCents: 2000000, currency: 'BRL', status: 'ready' };
const PETR: ConfirmedBalance = { ...CDB, product: 'PETR4', institution: null, amountCents: 500000 };
const TESOURO: ConfirmedBalance = { ...PETR, product: 'Tesouro IPCA', amountCents: 1000000 };
const MESSAGE: string = '20 mil em CDB no Nubank, 5 mil em PETR4, 10 mil no Tesouro IPCA';

function setup(positions: readonly unknown[]): { service: PositionIntakeService; save: Mock; generate: Mock; catalog: Mock } {
    const generate: Mock = vi.fn().mockResolvedValue({ text: JSON.stringify({ positions }), costMicros: 1 });
    const model: ModelReaderService = new ModelReaderService(
        { generate },
        { enabled: vi.fn().mockResolvedValue(true) } as unknown as LlmAvailabilityService,
        { assertAllowed: vi.fn() } as unknown as ThrottleService,
        { get: () => ({ companyId: 'co' }) } as unknown as AppContext,
        {} as InvestmentImportLogService,
        {} as NoteAssetResolverService
    );
    const catalog: Mock = vi.fn().mockResolvedValue([
        { symbol: 'PETR4', id: 'stock', kind: 'stock', typeGroup: 'acoes_br' },
        { symbol: 'HGLG11', id: 'fund', kind: 'fii', typeGroup: 'fii' }
    ]);
    const assets: AssetCatalogService = { findBestByMarketAndSymbols: catalog } as unknown as AssetCatalogService;
    const save: Mock = vi.fn();
    const declarations: DeclaredPositionsService = { save } as unknown as DeclaredPositionsService;
    return { service: new PositionIntakeService(model, assets, declarations), save, generate, catalog };
}

describe('confirmação dos saldos', () => {
    it('não escreve na prévia e grava as três linhas uma vez com a correção e as classes conhecidas', async () => {
        const kit: ReturnType<typeof setup> = setup([CDB, PETR, TESOURO]);
        const preview: PositionPreview = positionPreviewSchema.parse(await kit.service.preview(MESSAGE, true));
        expect(preview.positions).toEqual([
            { ...CDB, classKey: null },
            { ...PETR, classKey: 'acoes_br' },
            { ...TESOURO, classKey: 'rf_ipca' }
        ]);
        expect(kit.save).not.toHaveBeenCalled();
        expect(kit.catalog).toHaveBeenCalledExactlyOnceWith('B3', ['PETR4']);
        const rows: ConfirmedBalance[] = confirmedBalancesSchema.parse([
            preview.positions[0],
            { ...preview.positions[1], amountCents: 500001 },
            preview.positions[2]
        ]);
        await kit.service.confirm(rows);
        expect(kit.generate).toHaveBeenCalledTimes(1);
        expect(kit.save).toHaveBeenCalledExactlyOnceWith([
            {
                classKey: null,
                data: {
                    product: 'CDB',
                    institution: 'Nubank',
                    amountCents: 2000000,
                    currency: 'BRL',
                    typeGroup: 'fixed_income',
                    assetId: null
                }
            },
            {
                classKey: 'acoes_br',
                data: { product: 'PETR4', institution: null, amountCents: 500001, currency: 'BRL', typeGroup: 'acoes_br', assetId: 'stock' }
            },
            {
                classKey: 'rf_ipca',
                data: {
                    product: 'Tesouro IPCA',
                    institution: null,
                    amountCents: 1000000,
                    currency: 'BRL',
                    typeGroup: 'fixed_income',
                    assetId: null
                }
            }
        ]);
    });

    it('resolve FII pelo catálogo e impede salvar uma linha desconhecida ou ambígua junto com as corretas', async () => {
        const unknown: ConfirmedBalance = { ...PETR, product: 'XXXX11' };
        const kit: ReturnType<typeof setup> = setup([
            { ...PETR, product: 'HGLG11' },
            unknown,
            { ...CDB, status: 'ambiguous' },
            { ...CDB, amountCents: null }
        ]);
        const preview: PositionPreview = await kit.service.preview('HGLG11, XXXX11 e dois CDBs', true);
        expect(preview.positions).toMatchObject([
            { classKey: 'fii' },
            { classKey: null, status: 'unrecognized' },
            { status: 'ambiguous' },
            { status: 'ambiguous' }
        ]);
        expect(confirmedBalancesSchema.safeParse(preview.positions).success).toBe(false);
        await expect(kit.service.confirm([CDB, unknown])).rejects.toMatchObject({ code: 'import.unresolved_position', meta: { index: 1 } });
        expect(kit.save).not.toHaveBeenCalled();
    });
});

it('preserva o saldo na frase com conta e classifica a ação americana pelo catálogo', async () => {
    const row: ConfirmedBalance = { ...PETR, product: 'AAPL', currency: 'USD' };
    const kit: ReturnType<typeof setup> = setup([row]);
    kit.catalog.mockResolvedValue([{ symbol: 'AAPL', id: 'apple', kind: 'stock', market: 'US', typeGroup: 'acoes_eua' }]);
    const preview: PositionPreview = await kit.service.preview('Na minha conta tenho 5 mil em AAPL\nConta: 12345678', true);
    const sent: string = JSON.stringify(kit.generate.mock.calls);
    expect(sent).toContain('5 mil em AAPL');
    expect(sent).not.toContain('12345678');
    expect(kit.catalog).toHaveBeenCalledWith('US', ['AAPL']);
    expect(preview.positions).toMatchObject([{ classKey: 'acoes_eua', status: 'ready' }]);
    await kit.service.confirm([row]);
    expect(kit.save).toHaveBeenCalledWith([{ classKey: 'acoes_eua', data: expect.objectContaining({ assetId: 'apple' }) }]);
});
