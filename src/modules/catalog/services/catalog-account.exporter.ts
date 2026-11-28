import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { AssetDomain } from '../domain/asset.domain';
import { Asset, OwnAssetExport } from '../domain/catalog.types';

@Injectable()
export class CatalogAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'own-assets';

    public constructor(private readonly assets: AssetDomain) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<OwnAssetExport[]> {
        const own: Asset[] = await this.assets.listOwn();
        return own.map((asset: Asset): OwnAssetExport => ({
            market: asset.market,
            symbol: asset.symbol,
            name: asset.name,
            kind: asset.kind,
            createdAt: asset.createdAt.toISOString()
        }));
    }
}
