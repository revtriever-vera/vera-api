import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataEraserPort } from '../../identity/services/account-data-eraser.port';
import { AssetDomain } from '../domain/asset.domain';
import { CatalogLogService } from './catalog-log.service';

export const CATALOG_ERASE_AREA: string = 'catalog';

@Injectable()
export class CatalogAccountEraser extends AccountDataEraserPort {
    public readonly area: string = CATALOG_ERASE_AREA;

    public constructor(
        private readonly assets: AssetDomain,
        private readonly logs: CatalogLogService
    ) {
        super();
    }

    @AsCompany()
    public async eraseAll(_companyId: string): Promise<number> {
        const erased: number = await this.assets.eraseOwnReferences();
        this.logs.ownAssetsErased(erased);
        return erased;
    }
}
