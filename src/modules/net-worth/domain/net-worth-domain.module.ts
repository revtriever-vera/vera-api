import { Module } from '@nestjs/common';
import { NetWorthRepositoryModule } from '../repositories/net-worth-repository.module';
import { NetWorthItemDomain } from './net-worth-item.domain';

@Module({
    imports: [NetWorthRepositoryModule],
    providers: [NetWorthItemDomain],
    exports: [NetWorthItemDomain]
})
export class NetWorthDomainModule {}
