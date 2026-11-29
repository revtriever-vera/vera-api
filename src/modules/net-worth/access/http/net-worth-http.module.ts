import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { NetWorthApplicationModule } from '../../application/net-worth-application.module';
import { NetWorthController } from './net-worth.controller';

@Module({
    imports: [NetWorthApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [NetWorthController]
})
export class NetWorthHttpModule {}
