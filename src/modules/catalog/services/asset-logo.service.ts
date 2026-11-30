import { Injectable } from '@nestjs/common';
import { AssetDomain } from '../domain/asset.domain';
import { AssetLogo } from '../domain/catalog.types';

export type { AssetLogo } from '../domain/catalog.types';

@Injectable()
export class AssetLogoService {
    public constructor(private readonly assets: AssetDomain) {}

    public async record(logos: readonly AssetLogo[]): Promise<number> {
        return this.assets.recordLogos(logos);
    }

    public async logosOf(assetIds: readonly string[]): Promise<Map<string, string>> {
        return this.assets.logosOf(assetIds);
    }
}
