import { Module } from '@nestjs/common';
import { UnifiedPortfolioHttpModule } from './access/http/unified-portfolio-http.module';

@Module({
    imports: [UnifiedPortfolioHttpModule]
})
export class UnifiedPortfolioModule {}
