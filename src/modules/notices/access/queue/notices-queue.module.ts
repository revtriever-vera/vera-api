import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { NoticesApplicationModule } from '../../application/notices-application.module';
import { NoticeDeliveryHandler } from './notice-delivery.handler';
import { NoticeWhatsAppFailureObserver } from './notice-whatsapp-failure.observer';

@Module({
    imports: [NoticesApplicationModule, QueueModule],
    providers: [NoticeDeliveryHandler, NoticeWhatsAppFailureObserver]
})
export class NoticesQueueModule {}
