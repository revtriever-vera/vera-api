import { DecimalUtil, divDecimal } from '../../../shared/utils/decimal.util';
import { DatedHolding, REPORTED_ASSET_KINDS, ReportedAsset, ReportedAssetKind } from './tax-report.types';

interface Noun {
    readonly one: string;
    readonly many: string;
}

const NOUNS: Readonly<Record<ReportedAssetKind, Noun>> = {
    [REPORTED_ASSET_KINDS.stock]: { one: 'ação', many: 'ações' },
    [REPORTED_ASSET_KINDS.fii]: { one: 'cota', many: 'cotas' },
    [REPORTED_ASSET_KINDS.etf]: { one: 'cota', many: 'cotas' },
    [REPORTED_ASSET_KINDS.bdr]: { one: 'BDR', many: 'BDRs' }
};

const THOUSANDS_DIGITS: number = 3;
const CENTS_DIGITS: number = 2;
const CENTS_PER_REAL: number = 100;

function groupedNumber(value: string): string {
    const [integer = '0', fraction]: string[] = value.split('.');
    const groups: string[] = [];
    for (let end: number = integer.length; end > 0; end -= THOUSANDS_DIGITS) {
        groups.unshift(integer.slice(Math.max(0, end - THOUSANDS_DIGITS), end));
    }
    const grouped: string = groups.join('.');
    return fraction === undefined ? grouped : `${grouped},${fraction}`;
}

export function formatCnpj(cnpj: string): string {
    return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

function unitCostOf(holding: DatedHolding): string | null {
    if (holding.costMinor === null) {
        return null;
    }
    const cents: string = divDecimal(String(holding.costMinor), holding.quantity, 0);
    const perUnit: string = DecimalUtil.of(cents).div(CENTS_PER_REAL).toFixed(CENTS_DIGITS);
    return `custo médio de R$ ${groupedNumber(perUnit)} por unidade`;
}

function quantityOf(asset: ReportedAsset, quantity: string): string {
    const noun: Noun = NOUNS[asset.kind];
    const label: string = DecimalUtil.of(quantity).equals(1) ? noun.one : noun.many;
    return `${groupedNumber(DecimalUtil.of(quantity).toFixed())} ${label}`;
}

function subjectOf(asset: ReportedAsset): string {
    return asset.name === asset.symbol ? asset.symbol : `${asset.name} (${asset.symbol})`;
}

function closedInYear(previous: DatedHolding | null, year: number): string | null {
    if (previous === null || DecimalUtil.of(previous.quantity).isZero()) {
        return null;
    }
    return `Posição encerrada em ${String(year)}.`;
}

export function descriptionOf(
    asset: ReportedAsset,
    previous: DatedHolding | null,
    current: DatedHolding | null,
    year: number
): string | null {
    if (current === null) {
        return null;
    }
    if (DecimalUtil.of(current.quantity).isZero()) {
        return closedInYear(previous, year);
    }
    const parts: string[] = [`${quantityOf(asset, current.quantity)} de ${subjectOf(asset)}`];
    if (asset.issuerCnpj !== null) {
        parts.push(`CNPJ ${formatCnpj(asset.issuerCnpj)}`);
    }
    const unitCost: string | null = unitCostOf(current);
    if (unitCost !== null) {
        parts.push(unitCost);
    }
    return `${parts.join(', ')}.`;
}
