import { Injectable } from '@nestjs/common';
import { UnifiedPortfolio } from '../domain/unified-portfolio.types';
import { UnifiedPortfolioService } from '../services/unified-portfolio.service';

@Injectable()
export class UnifiedPortfolioApplication {
    public constructor(private readonly portfolio: UnifiedPortfolioService) {}

    public async read(): Promise<UnifiedPortfolio> {
        return this.portfolio.read();
    }
}
