import { Module } from '@nestjs/common';
import { NetWorthHttpModule } from './access/http/net-worth-http.module';

@Module({
    imports: [NetWorthHttpModule]
})
export class NetWorthModule {}
