import { Injectable } from '@nestjs/common';
import { HolderFilter, matchesHolder } from '../../../shared/holder/holder-filter';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentOperationsReaderService, LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { PositionHistoryService } from '../../positions/services/position-history.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { isWithin, windowOf, yearRangeOf } from '../domain/report-window';
import { TaxReportYearOutOfRangeError } from '../domain/tax-report.errors';
import { HeldPosition, holdersOf } from '../domain/tax-report';
import {
    HOLDING_STATUSES,
    HoldingStatus,
    REPORTED_ASSET_KINDS,
    REPORTED_CURRENCY,
    REPORTED_MARKET,
    ReportedAsset,
    ReportedAssetKind,
    ReportWindow,
    TaxReport,
    TaxReportAsset,
    TaxReportHolder,
    YearRange
} from '../domain/tax-report.types';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';
import { TaxReportLogService } from '../services/tax-report-log.service';

const REPORTED_KINDS: ReadonlySet<string> = new Set<string>(Object.values(REPORTED_ASSET_KINDS));

function isReportedKind(kind: string): kind is ReportedAssetKind {
    return REPORTED_KINDS.has(kind);
}

function reportedAssetOf(asset: Asset): ReportedAsset | null {
    if (asset.market !== REPORTED_MARKET || asset.currency !== REPORTED_CURRENCY || !isReportedKind(asset.kind)) {
        return null;
    }
    return { id: asset.id, symbol: asset.symbol, name: asset.name, kind: asset.kind, currency: asset.currency };
}

function firstTradeDateOf(operations: readonly LedgerOperation[]): string | null {
    return operations.reduce<string | null>(
        (first: string | null, operation: LedgerOperation): string | null =>
            first === null || operation.tradeDate < first ? operation.tradeDate : first,
        null
    );
}

function heldOf(position: Position): HeldPosition {
    return {
        assetId: position.assetId,
        holderUserId: position.holderUserId,
        quantity: position.quantity,
        averagePrice: position.averagePrice
    };
}

function countOf(holders: readonly TaxReportHolder[], status: HoldingStatus): number {
    return holders
        .flatMap((holder: TaxReportHolder): readonly TaxReportAsset[] => holder.assets)
        .filter((asset: TaxReportAsset): boolean => asset.status === status).length;
}

@Injectable()
export class TaxReportApplication {
    public constructor(
        private readonly operations: InvestmentOperationsReaderService,
        private readonly positions: PositionReaderService,
        private readonly history: PositionHistoryService,
        private readonly catalog: AssetCatalogService,
        private readonly timezone: CompanyTimezoneService,
        private readonly clock: TaxReportClockPort,
        private readonly log: TaxReportLogService
    ) {}

    public async report(year: number, filter: HolderFilter): Promise<TaxReport> {
        const startedAt: number = Date.now();
        const today: string = await this.timezone.todayInCompany(this.clock.now());
        const ledger: LedgerOperation[] = await this.operations.ledger();
        const range: YearRange = yearRangeOf(firstTradeDateOf(ledger), today);
        if (!isWithin(range, year)) {
            throw new TaxReportYearOutOfRangeError(year, range);
        }
        const window: ReportWindow = windowOf(year, today);
        const operations: LedgerOperation[] = ledger.filter((operation: LedgerOperation): boolean =>
            matchesHolder(filter, operation.holderUserId)
        );
        const positions: HeldPosition[] = (await this.positions.listForCompany(filter))
            .filter((position: Position): boolean => !position.isSample)
            .map(heldOf);
        const assets: Map<string, ReportedAsset> = await this.reportedAssets([...operations, ...positions]);
        const holders: TaxReportHolder[] = holdersOf(this.history, { window, assets, operations, positions });
        this.logBuilt(window, holders, ledger.length, startedAt);
        return { year, partial: window.partial, holders };
    }

    private async reportedAssets(subjects: readonly { readonly assetId: string }[]): Promise<Map<string, ReportedAsset>> {
        const ids: string[] = [...new Set(subjects.map((subject: { readonly assetId: string }): string => subject.assetId))];
        const assets: Asset[] = ids.length === 0 ? [] : await this.catalog.findManyByIds(ids);
        return new Map(
            assets
                .map(reportedAssetOf)
                .filter((asset: ReportedAsset | null): asset is ReportedAsset => asset !== null)
                .map((asset: ReportedAsset): [string, ReportedAsset] => [asset.id, asset])
        );
    }

    private logBuilt(window: ReportWindow, holders: readonly TaxReportHolder[], operations: number, startedAt: number): void {
        this.log.built({
            year: window.year,
            partial: window.partial,
            holders: holders.length,
            assets: holders.reduce((total: number, holder: TaxReportHolder): number => total + holder.assets.length, 0),
            verified: countOf(holders, HOLDING_STATUSES.verified),
            incompleteHistory: countOf(holders, HOLDING_STATUSES.incompleteHistory),
            noHistory: countOf(holders, HOLDING_STATUSES.noHistory),
            operations,
            durationMs: Date.now() - startedAt
        });
    }
}
