import { balanceClassKeySchema } from '../validation/position-balances.schemas';
import type { Asset, ClassKey } from '../../catalog/services/asset-catalog.service';

export interface Classification {
    readonly classKey: ClassKey | null;
    readonly typeGroup: string;
    readonly assetId: string | null;
}

const GROUPS: ReadonlyMap<string, ClassKey> = new Map<string, ClassKey>([
    ['acoes', 'acoes_br'],
    ['acoes br', 'acoes_br'],
    ['acao', 'acoes_br'],
    ['fii', 'fii'],
    ['fiis', 'fii'],
    ['fundos imobiliarios', 'fii'],
    ['cripto', 'cripto'],
    ['criptomoedas', 'cripto'],
    ['acoes eua', 'acoes_eua'],
    ['reits', 'reits']
]);
const FIXED: RegExp = /^(?:cdb|lci|lca|lc|rdb|cri|cra|debentures?|tesouro(?: direto)?|renda fixa|poupanca)$/;
const INDEX: RegExp = /^(?:(.+) )?(ipca\+?|cdi|selic|pre[ -]?fixad[oa]|pos[ -]?fixad[oa])(?: \d{4})?$/;

function fixedKey(index: string): ClassKey {
    if (index.startsWith('ipca')) return 'rf_ipca';
    return index.startsWith('pre') ? 'rf_pre' : 'rf_pos';
}

function catalogClass(asset: Asset): ClassKey | null {
    if (asset.kind === 'stock') return asset.market === 'US' ? 'acoes_eua' : 'acoes_br';
    if (asset.kind === 'fii') return 'fii';
    return balanceClassKeySchema.safeParse(asset.suggestedClassKey).data ?? null;
}

export function classificationOf(product: string, assets: ReadonlyMap<string, Asset>): Classification | null {
    const asset: Asset | undefined = assets.get(product.toUpperCase());
    if (asset !== undefined) {
        const key: ClassKey | null = catalogClass(asset);
        return key === null ? null : { classKey: key, typeGroup: asset.typeGroup, assetId: asset.id };
    }
    const name: string = product.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
    const group: ClassKey | undefined = GROUPS.get(name);
    if (group !== undefined) {
        return { classKey: group, typeGroup: group, assetId: null };
    }
    if (FIXED.test(name)) {
        return { classKey: null, typeGroup: 'fixed_income', assetId: null };
    }
    const match: RegExpExecArray | null = INDEX.exec(name);
    if (!match?.[2] || (match[1] !== undefined && !FIXED.test(match[1]))) {
        return null;
    }
    return { classKey: fixedKey(match[2]), typeGroup: 'fixed_income', assetId: null };
}
