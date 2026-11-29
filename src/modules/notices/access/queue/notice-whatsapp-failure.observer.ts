import { Injectable } from '@nestjs/common';
import { OutboundFailure, OutboundFailurePort } from '../../../whatsapp/services/outbound-failure.port';
import { NoticeDeliveryApplication } from '../../application/notice-delivery.application';

@Injectable()
export class NoticeWhatsAppFailureObserver extends OutboundFailurePort {
    public constructor(private readonly delivery: NoticeDeliveryApplication) {
        super();
    }

    public async onOutboundFailed(failure: OutboundFailure): Promise<void> {
        await this.delivery.onWhatsAppFailed(failure.companyId, failure.messageId);
    }
}
