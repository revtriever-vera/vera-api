import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { NetWorthItemValuesRepository } from './net-worth-item-values.repository';
import { NetWorthItemsRepository } from './net-worth-items.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [NetWorthItemsRepository, NetWorthItemValuesRepository],
    exports: [NetWorthItemsRepository, NetWorthItemValuesRepository]
})
export class NetWorthRepositoryModule {}
