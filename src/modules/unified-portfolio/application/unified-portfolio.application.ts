import { Injectable } from '@nestjs/common';
import { IssuerDirectoryService } from '../../issuers/services/issuer-directory.service';
import { unifiedResponseOf } from '../services/unified-portfolio-response.mapper';
import { UnifiedPortfolioService } from '../services/unified-portfolio.service';
import type { UnifiedPortfolioResponse } from '../validation/unified-portfolio.schemas';

@Injectable()
export class UnifiedPortfolioApplication {
    public constructor(
        private readonly portfolio: UnifiedPortfolioService,
        private readonly issuers: IssuerDirectoryService
    ) {}

    public async read(): Promise<UnifiedPortfolioResponse> {
        return unifiedResponseOf(await this.portfolio.readWithTitles(), this.issuers);
    }
}
