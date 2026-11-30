import { AppLocale } from '../../../shared/i18n/locale';
import type { PublicDocumentView } from '../../market-documents/services/market-documents-reader.service';
import type { PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { heaviestOf, unavailableSummaryOf, weightLineOf } from './portfolio-changes';
import { HeldAsset } from './portfolio-changes.types';
import { HeldDocumentItem } from './learn-feed-documents.types';

export function foldedText(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .trim();
}

export function assetNamesOf(snapshot: PortfolioSnapshot): Map<string, string> {
    const names: Map<string, string> = new Map<string, string>();
    for (const holding of snapshot.holdings) {
        if (holding.assetId !== null && !names.has(holding.assetId)) {
            names.set(holding.assetId, holding.name);
        }
    }
    return names;
}

export function assetsMatching(held: ReadonlyMap<string, HeldAsset>, names: ReadonlyMap<string, string>, search: string): string[] {
    const wanted: string = foldedText(search);
    return [...held.values()]
        .filter((asset: HeldAsset): boolean => `${foldedText(asset.symbol)} ${foldedText(names.get(asset.assetId) ?? '')}`.includes(wanted))
        .map((asset: HeldAsset): string => asset.assetId);
}

export interface DocumentContext {
    readonly held: ReadonlyMap<string, HeldAsset>;
    readonly names: ReadonlyMap<string, string>;
    readonly logos: ReadonlyMap<string, string>;
    readonly locale: AppLocale;
}

export function heldDocumentOf(document: PublicDocumentView, context: DocumentContext): HeldDocumentItem | null {
    const asset: HeldAsset | null = heaviestOf(document, context.held);
    if (asset === null) {
        return null;
    }
    return {
        id: document.id,
        date: document.publishedAt.toISOString(),
        assetId: asset.assetId,
        symbol: asset.symbol,
        assetName: context.names.get(asset.assetId) ?? asset.symbol,
        logoUrl: context.logos.get(asset.assetId) ?? null,
        kind: document.summary?.kind ?? null,
        category: document.category,
        title: document.title,
        summary: document.summary?.text ?? unavailableSummaryOf(context.locale),
        summaryAvailable: document.summary !== null,
        weightLine: weightLineOf(asset.symbol, asset.weightBps, context.locale),
        documentUrl: document.url,
        source: document.source
    };
}
