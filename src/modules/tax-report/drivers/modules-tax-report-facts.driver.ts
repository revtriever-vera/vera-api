import { Injectable } from '@nestjs/common';
import { HolderFilter } from '../../../shared/holder/holder-filter';
import { FixedIncomeTitle, FixedIncomeTitleReaderService } from '../../fixed-income/services/fixed-income-title-reader.service';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { IssuerLink, IssuerLinkReaderService } from '../../portfolio-events/services/issuer-link-reader.service';
import { HeldElsewhere, STATEMENT_REASONS } from '../domain/tax-report.types';
import { TaxReportFactsPort } from '../ports/tax-report-facts.port';

@Injectable()
export class ModulesTaxReportFactsDriver extends TaxReportFactsPort {
    public constructor(
        private readonly links: IssuerLinkReaderService,
        private readonly titles: FixedIncomeTitleReaderService,
        private readonly issuers: IssuerDirectoryService
    ) {
        super();
    }

    public async issuerCnpjs(assetIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
        if (assetIds.length === 0) {
            return new Map();
        }
        const links: IssuerLink[] = await this.links.forAssets(assetIds);
        return new Map(links.map((link: IssuerLink): [string, string] => [link.assetId, link.cnpj]));
    }

    public async fixedIncomeTitles(filter: HolderFilter): Promise<HeldElsewhere[]> {
        const titles: FixedIncomeTitle[] = await this.titles.listRealByHolder(filter);
        return titles.map((title: FixedIncomeTitle): HeldElsewhere => ({
            holderUserId: title.holderUserId,
            label: title.name,
            institution: this.institutionOf(title.issuerId),
            reason: STATEMENT_REASONS.fixedIncome
        }));
    }

    private institutionOf(issuerId: string | null): string | null {
        return issuerId === null ? null : (this.issuers.resolve(issuerId)?.name ?? null);
    }
}
