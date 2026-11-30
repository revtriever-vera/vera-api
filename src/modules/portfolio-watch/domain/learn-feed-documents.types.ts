import type { HolderFilter } from '../../../shared/holder/holder-filter';
import type { DocumentSource, SummaryKind } from '../../market-documents/services/market-documents-reader.service';

export interface HeldDocumentsQuery {
    readonly holder: HolderFilter;
    readonly before: { readonly date: string; readonly id: string } | null;
    readonly search: string | null;
    readonly limit: number;
}

export interface HeldDocumentItem {
    readonly id: string;
    readonly date: string;
    readonly assetId: string;
    readonly symbol: string;
    readonly assetName: string;
    readonly logoUrl: string | null;
    readonly kind: SummaryKind | null;
    readonly category: string;
    readonly title: string;
    readonly summary: string;
    readonly summaryAvailable: boolean;
    readonly weightLine: string | null;
    readonly documentUrl: string;
    readonly source: DocumentSource;
}
