import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { UnifiedPortfolioApplicationModule } from '../../application/unified-portfolio-application.module';
import { UnifiedPortfolioController } from './unified-portfolio.controller';

@Module({
    imports: [UnifiedPortfolioApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [UnifiedPortfolioController]
})
export class UnifiedPortfolioHttpModule {}
