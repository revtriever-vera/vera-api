import { describe, expect, it, vi } from 'vitest';
import { AssetDomain } from '../domain/asset.domain';
import { AssetNotFoundError, OwnAssetInCatalogError } from '../domain/catalog.errors';
import { Asset, OwnAssetInput } from '../domain/catalog.types';
import { CatalogLogService } from '../services/catalog-log.service';
import { OwnAssetApplication, OwnAssetRegistration } from './own-asset.application';

const INPUT: OwnAssetInput = { market: 'US', symbol: 'ZZZT', name: 'Teste Corp', kind: 'stock' };

function assetOf(id: string, companyId: string | null): Asset {
    return {
        id,
        companyId,
        market: 'US',
        externalId: companyId === null ? 'ZZZT' : `${companyId}:ZZZT`,
        symbol: 'ZZZT',
        name: 'Teste Corp',
        kind: 'stock',
        typeGroup: 'acoes_eua',
        suggestedClassKey: 'acoes_eua',
        dollarExposure: true,
        currency: 'USD',
        quotesProvider: 'us_equities',
        quantityDecimals: 6,
        maturityDate: null,
        popularRank: null,
        rank: null,
        status: 'active',
        sourceHash: null,
        seenAt: new Date(0),
        createdAt: new Date(0),
        updatedAt: new Date(0)
    };
}

interface Rig {
    readonly application: OwnAssetApplication;
    readonly createOwn: ReturnType<typeof vi.fn>;
    readonly registered: ReturnType<typeof vi.fn>;
}

function rig(global: Asset | null, created: Asset | null, own: Asset[]): Rig {
    const createOwn: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(created);
    const registered: ReturnType<typeof vi.fn> = vi.fn();
    const domain: Partial<AssetDomain> = {
        findGlobalActiveByMarketAndSymbol: vi.fn().mockResolvedValue(global),
        createOwn,
        findOwnByMarketAndSymbols: vi.fn().mockResolvedValue(own)
    };
    const logs: Partial<CatalogLogService> = { ownAssetRegistered: registered };
    return {
        application: new OwnAssetApplication(domain as AssetDomain, logs as CatalogLogService),
        createOwn,
        registered
    };
}

describe('OwnAssetApplication.register', () => {
    it('cria o ativo da conta quando o catálogo não tem o ticker', async () => {
        const { application, registered } = rig(null, assetOf('own-1', 'company-a'), []);

        const result: OwnAssetRegistration = await application.register(INPUT);

        expect(result).toMatchObject({ created: true, asset: { id: 'own-1', symbol: 'ZZZT', ownedByCompany: true } });
        expect(registered).toHaveBeenCalledWith('created', 'own-1', 'US', 'stock');
    });

    it('recusa com o id do ativo do catálogo quando ele já existe, sem criar', async () => {
        const { application, createOwn, registered } = rig(assetOf('global-1', null), null, []);

        const failure: unknown = await application.register(INPUT).catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(OwnAssetInCatalogError);
        expect((failure as OwnAssetInCatalogError).meta).toEqual({ assetId: 'global-1' });
        expect((failure as OwnAssetInCatalogError).status).toBe(409);
        expect(createOwn).not.toHaveBeenCalled();
        expect(registered).toHaveBeenCalledWith('in_catalog', 'global-1', 'US', 'stock');
    });

    it('devolve o ativo que a conta já cadastrou, sem duplicar', async () => {
        const { application, registered } = rig(null, null, [assetOf('own-1', 'company-a')]);

        const result: OwnAssetRegistration = await application.register(INPUT);

        expect(result).toMatchObject({ created: false, asset: { id: 'own-1' } });
        expect(registered).toHaveBeenCalledWith('existing', 'own-1', 'US', 'stock');
    });

    it('falha alto quando o insert colidiu e o ativo da conta não aparece', async () => {
        const { application } = rig(null, null, []);

        await expect(application.register(INPUT)).rejects.toBeInstanceOf(AssetNotFoundError);
    });
});
