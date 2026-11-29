import { Module } from '@nestjs/common';
import { SpendingInboxHttpModule } from './access/http/spending-inbox-http.module';
import { SpendingInboxQueueModule } from './access/queue/spending-inbox-queue.module';

@Module({
    imports: [SpendingInboxHttpModule, SpendingInboxQueueModule]
})
export class SpendingInboxModule {}
