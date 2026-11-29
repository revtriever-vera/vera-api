import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { SpendingInboxApplicationModule } from '../../application/spending-inbox-application.module';
import { InboxItemRemoverHandler } from './inbox-item-expiry.handler';

@Module({
    imports: [SpendingInboxApplicationModule, QueueModule],
    providers: [InboxItemRemoverHandler]
})
export class SpendingInboxQueueModule {}
