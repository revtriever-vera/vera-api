import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { NoticesApplicationModule } from '../../application/notices-application.module';
import { NoticeDeliveryHandler } from './notice-delivery.handler';

@Module({
    imports: [NoticesApplicationModule, QueueModule],
    providers: [NoticeDeliveryHandler]
})
export class NoticesQueueModule {}
