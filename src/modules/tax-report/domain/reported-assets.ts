import { DecimalUtil } from '../../../shared/utils/decimal.util';
import type { Asset, CuratedEtf } from '../../catalog/services/asset-catalog.service';
import { HeldPosition } from './tax-report';
import {
    ETF_CLASSES,
    EtfClass,
    HeldElsewhere,
    PayerAsset,
    REPORTED_ASSET_KINDS,
    REPORTED_CURRENCY,
    REPORTED_MARKET,
    ReportedAsset,
    ReportedAssetKind,
    STATEMENT_REASONS,
    StatementReason
} from './tax-report.types';

export type CatalogAsset = Pick<Asset, 'id' | 'symbol' | 'name' | 'kind' | 'market' | 'currency'>;

export interface IssuerFacts {
    readonly cnpjs: ReadonlyMap<string, string>;
    readonly etfOf: (symbol: string) => CuratedEtf | null;
}

const REPORTED_KINDS: ReadonlySet<string> = new Set<string>(Object.values(REPORTED_ASSET_KINDS));
const FIXED_INCOME_ETF_CLASSES: ReadonlySet<string> = new Set<string>(['rf_pos', 'rf_pre', 'rf_ipca']);
const LINKED_KINDS: ReadonlySet<string> = new Set<string>([REPORTED_ASSET_KINDS.stock, REPORTED_ASSET_KINDS.fii]);

const REASON_BY_MARKET: Readonly<Record<string, StatementReason>> = {
    TESOURO: STATEMENT_REASONS.treasury,
    CVM: STATEMENT_REASONS.fund,
    CRYPTO: STATEMENT_REASONS.crypto,
    US: STATEMENT_REASONS.foreign
};

function isReportedKind(kind: string): kind is ReportedAssetKind {
    return REPORTED_KINDS.has(kind);
}

export function isReported(asset: CatalogAsset): boolean {
    return asset.market === REPORTED_MARKET && asset.currency === REPORTED_CURRENCY && isReportedKind(asset.kind);
}

export function linkedAssetIds(assets: readonly CatalogAsset[]): string[] {
    return assets
        .filter((asset: CatalogAsset): boolean => isReported(asset) && LINKED_KINDS.has(asset.kind))
        .map((asset: CatalogAsset): string => asset.id);
}

export function etfClassOf(etf: CuratedEtf | null): EtfClass | null {
    const classKey: string | null = etf?.classKey ?? null;
    if (classKey === null) {
        return null;
    }
    return FIXED_INCOME_ETF_CLASSES.has(classKey) ? ETF_CLASSES.fixedIncome : ETF_CLASSES.variableIncome;
}

function issuerOf(asset: CatalogAsset, kind: ReportedAssetKind, facts: IssuerFacts): Pick<ReportedAsset, 'issuerCnpj' | 'etfClass'> {
    if (kind === REPORTED_ASSET_KINDS.etf) {
        const etf: CuratedEtf | null = facts.etfOf(asset.symbol);
        return { issuerCnpj: etf?.cnpj ?? null, etfClass: etfClassOf(etf) };
    }
    return { issuerCnpj: LINKED_KINDS.has(kind) ? (facts.cnpjs.get(asset.id) ?? null) : null, etfClass: null };
}

export function reportedAssetOf(asset: CatalogAsset, facts: IssuerFacts): ReportedAsset | null {
    if (!isReported(asset) || !isReportedKind(asset.kind)) {
        return null;
    }
    return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        kind: asset.kind,
        currency: asset.currency,
        ...issuerOf(asset, asset.kind, facts)
    };
}

export function heldElsewhereOf(positions: readonly HeldPosition[], assets: ReadonlyMap<string, CatalogAsset>): HeldElsewhere[] {
    const held: HeldElsewhere[] = [];
    for (const position of positions) {
        const asset: CatalogAsset | undefined = assets.get(position.assetId);
        const reason: StatementReason | undefined = asset === undefined ? undefined : REASON_BY_MARKET[asset.market];
        if (asset !== undefined && reason !== undefined && !DecimalUtil.of(position.quantity).isZero()) {
            held.push({ holderUserId: position.holderUserId, label: asset.name, institution: null, reason });
        }
    }
    return held;
}

export function payersOf(
    catalog: ReadonlyMap<string, CatalogAsset>,
    reported: ReadonlyMap<string, ReportedAsset>
): Map<string, PayerAsset> {
    return new Map(
        [...catalog.values()].map((asset: CatalogAsset): [string, PayerAsset] => {
            const known: ReportedAsset | undefined = reported.get(asset.id);
            return [
                asset.id,
                {
                    id: asset.id,
                    symbol: asset.symbol,
                    name: asset.name,
                    kind: known?.kind ?? null,
                    issuerCnpj: known?.issuerCnpj ?? null
                }
            ];
        })
    );
}
