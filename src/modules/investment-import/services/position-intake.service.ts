import { Injectable } from '@nestjs/common';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { Declaration, DeclaredPositionsService } from '../../positions/services/declared-positions.service';
import { UnresolvedPositionError } from '../domain/investment-import.errors';
import { Classification, classificationOf } from '../domain/position-classification';
import { ConfirmedBalance, ExtractedBalance, PositionPreview, confirmedBalanceSchema } from '../validation/position-balances.schemas';
import { ModelReaderService } from './model-reader.service';

export { confirmedBalancesSchema, positionPreviewSchema } from '../validation/position-balances.schemas';
export type { ConfirmedBalance, PositionPreview };

type PreviewRow = PositionPreview['positions'][number];

function previewOf(row: ExtractedBalance, assets: ReadonlyMap<string, Asset>): PreviewRow {
    if (row.status !== 'ready') return { ...row, classKey: null };
    const valid: ReturnType<typeof confirmedBalanceSchema.safeParse> = confirmedBalanceSchema.safeParse(row);
    if (!valid.success) return { ...row, status: 'ambiguous', classKey: null };
    const resolved: Classification | null = classificationOf(valid.data.product, assets);
    if (resolved === null) return { ...row, status: 'unrecognized', classKey: null };
    return { ...row, classKey: resolved.classKey };
}

function declarationOf(row: ConfirmedBalance, index: number, assets: ReadonlyMap<string, Asset>): Declaration {
    const resolved: Classification | null = classificationOf(row.product, assets);
    if (resolved === null) throw new UnresolvedPositionError(index);
    const { product, institution, amountCents, currency }: ConfirmedBalance = row;
    const { classKey, typeGroup, assetId }: Classification = resolved;
    return { classKey, data: { product, institution, amountCents, currency, typeGroup, assetId } };
}

@Injectable()
export class PositionIntakeService {
    public constructor(
        private readonly model: ModelReaderService,
        private readonly catalog: AssetCatalogService,
        private readonly declarations: DeclaredPositionsService
    ) {}

    public async preview(input: string | Uint8Array, consent: boolean): Promise<PositionPreview> {
        const rows: ExtractedBalance[] = await this.model.readBalances(input, consent);
        const assets: ReadonlyMap<string, Asset> = await this.assetsFor(rows);
        return { positions: rows.map((row: ExtractedBalance): PreviewRow => previewOf(row, assets)) };
    }

    public async confirm(positions: readonly ConfirmedBalance[]): Promise<void> {
        const assets: ReadonlyMap<string, Asset> = await this.assetsFor(positions);
        await this.declarations.save(
            positions.map((row: ConfirmedBalance, index: number): Declaration => declarationOf(row, index, assets))
        );
    }

    private async assetsFor(rows: readonly ExtractedBalance[]): Promise<ReadonlyMap<string, Asset>> {
        const symbols: Set<string> = new Set();
        for (const row of rows) {
            const symbol: string = row.product?.toUpperCase() ?? '';
            if (classificationOf(symbol, new Map()) === null) symbols.add(symbol);
        }
        const domestic: string[] = [...symbols].filter((symbol: string): boolean => /^[A-Z][A-Z0-9]{3}\d{1,2}F?$/.test(symbol));
        const foreign: string[] = [...symbols].filter((symbol: string): boolean => /^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(symbol));
        const assets: Asset[] = domestic.length === 0 ? [] : await this.catalog.findBestByMarketAndSymbols('B3', domestic);
        if (foreign.length > 0) assets.push(...(await this.catalog.findBestByMarketAndSymbols('US', foreign)));
        return new Map(assets.map((asset: Asset): [string, Asset] => [asset.symbol, asset]));
    }
}
