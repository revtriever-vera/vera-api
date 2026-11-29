import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { NoticesApplicationModule } from '../../application/notices-application.module';
import { NoticeDeliveryHandler } from './notice-delivery.handler';
import { NoticeSummaryBackfillHandler, NoticeSummaryHandler } from './notice-summary.handlers';
import { NoticeWhatsAppFailureObserver } from './notice-whatsapp-failure.observer';

@Module({
    imports: [NoticesApplicationModule, QueueModule],
    providers: [NoticeDeliveryHandler, NoticeSummaryHandler, NoticeSummaryBackfillHandler, NoticeWhatsAppFailureObserver]
})
export class NoticesQueueModule {}
