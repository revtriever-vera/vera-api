import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { DeclaredPositionsRepository } from './declared-positions.repository';
import { InvestmentImportsRepository } from './investment-imports.repository';
import { InvestmentOperationsRepository } from './investment-operations.repository';
import { ManualPricesRepository } from './manual-prices.repository';
import { PositionsRepository } from './positions.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [
        DeclaredPositionsRepository,
        PositionsRepository,
        InvestmentImportsRepository,
        InvestmentOperationsRepository,
        ManualPricesRepository
    ],
    exports: [
        DeclaredPositionsRepository,
        PositionsRepository,
        InvestmentImportsRepository,
        InvestmentOperationsRepository,
        ManualPricesRepository
    ]
})
export class PositionsRepositoryModule {}
