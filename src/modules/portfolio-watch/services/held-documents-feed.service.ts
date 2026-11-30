import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { AssetLogoService } from '../../catalog/services/asset-logo.service';
import { MarketDocumentsReaderService, PublicDocumentView } from '../../market-documents/services/market-documents-reader.service';
import { PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { assetNamesOf, assetsMatching, heldDocumentOf } from '../domain/learn-feed-documents';
import { HeldDocumentItem, HeldDocumentsQuery } from '../domain/learn-feed-documents.types';
import { HeldAsset } from '../domain/portfolio-changes.types';
import { heldAssetsOf } from './portfolio-changes-held-assets';

export type { HeldDocumentItem, HeldDocumentsQuery };

@Injectable()
export class HeldDocumentsFeedService {
    public constructor(
        private readonly portfolio: PortfolioSnapshotService,
        private readonly documents: MarketDocumentsReaderService,
        private readonly logos: AssetLogoService,
        private readonly context: AppContext
    ) {}

    public notice(): string {
        return this.documents.noticeOf(this.context.get().locale);
    }

    public async read(query: HeldDocumentsQuery): Promise<HeldDocumentItem[]> {
        const locale: AppLocale = this.context.get().locale;
        const snapshot: PortfolioSnapshot = await this.portfolio.build(query.holder);
        const held: Map<string, HeldAsset> = heldAssetsOf(snapshot, null);
        if (held.size === 0 || query.limit <= 0) {
            return [];
        }
        const names: Map<string, string> = assetNamesOf(snapshot);
        const views: PublicDocumentView[] = await this.documents.listPage({
            assetIds: [...held.keys()],
            before: query.before === null ? null : { publishedAt: new Date(query.before.date), id: query.before.id },
            search: query.search === null ? null : { text: query.search, assetIds: assetsMatching(held, names, query.search) },
            limit: query.limit,
            locale
        });
        const logos: Map<string, string> = await this.logos.logosOf([...held.keys()]);
        return views.flatMap((view: PublicDocumentView): HeldDocumentItem[] => {
            const item: HeldDocumentItem | null = heldDocumentOf(view, { held, names, logos, locale });
            return item === null ? [] : [item];
        });
    }
}
