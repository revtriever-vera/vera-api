import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { SpendingInboxApplicationModule } from '../../application/spending-inbox-application.module';
import { InboxItemRemoverHandler } from './inbox-item-expiry.handler';
import { InboxItemReaderHandler } from './inbox-item-reader.handler';

@Module({
    imports: [SpendingInboxApplicationModule, QueueModule],
    providers: [InboxItemRemoverHandler, InboxItemReaderHandler]
})
export class SpendingInboxQueueModule {}
