import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ContextModule } from '../../../core/context/context.module';
import { CryptoModule } from '../../../core/crypto/crypto.module';
import { MailModule } from '../../../core/mail/mail.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { UsageModule } from '../../../core/usage/usage.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PlansApplicationModule } from '../../plans/application/plans-application.module';
import { WhatsAppApplicationModule } from '../../whatsapp/application/whatsapp-application.module';
import { WhatsAppLinkApplicationModule } from '../../whatsapp-link/application/whatsapp-link-application.module';
import { noticesConfig } from '../config/notices.config';
import { NoticesDomainModule } from '../domain/notices-domain.module';
import { DevNoticeRegistrar } from '../services/dev-notice.registrar';
import { NoticeAudienceService } from '../services/notice-audience.service';
import { NoticeButtonsService } from '../services/notice-buttons.service';
import { NoticeChannelService } from '../services/notice-channel.service';
import { NoticeCenterService } from '../services/notice-center.service';
import { NoticeClock } from '../services/notice-clock.service';
import { NoticeDeliveryPublisher } from '../services/notice-delivery-publisher.service';
import { NoticeDispatcher } from '../services/notice-dispatcher.service';
import { NoticeScheduleService } from '../services/notice-schedule.service';
import { NoticeService } from '../services/notice.service';
import { NoticeTypeRegistry } from '../services/notice-type.registry';
import { NoticeUnsubscribeService } from '../services/notice-unsubscribe.service';
import { NoticeWhatsAppSender } from '../services/notice-whatsapp.sender';
import { NoticesAccountEraser } from '../services/notices-account.eraser';
import { NoticesAccountExporter } from '../services/notices-account.exporter';
import { NoticesLogService } from '../services/notices-log.service';
import { NoticesMemberLifecycle } from '../services/notices-member.lifecycle';
import { UnsubscribeLinkService } from '../services/unsubscribe-link.service';
import { NoticesDailyTemplates } from '../templates/notices-daily.templates';
import { NoticeDeliveryApplication } from './notice-delivery.application';
import { NoticeFeedApplication } from './notice-feed.application';
import { NoticePreferencesApplication } from './notice-preferences.application';

@Module({
    imports: [
        ConfigModule.forFeature(noticesConfig),
        NoticesDomainModule,
        IdentityApplicationModule,
        PlansApplicationModule,
        WhatsAppApplicationModule,
        WhatsAppLinkApplicationModule,
        UsageModule,
        CryptoModule,
        MailModule,
        QueueModule,
        ContextModule,
        ObservabilityModule
    ],
    providers: [
        NoticePreferencesApplication,
        NoticeFeedApplication,
        NoticeDeliveryApplication,
        NoticeService,
        NoticeCenterService,
        NoticeAudienceService,
        NoticeTypeRegistry,
        NoticeUnsubscribeService,
        UnsubscribeLinkService,
        NoticesLogService,
        NoticesAccountExporter,
        NoticesAccountEraser,
        NoticesMemberLifecycle,
        NoticeClock,
        NoticeDeliveryPublisher,
        NoticeScheduleService,
        NoticeDispatcher,
        NoticeChannelService,
        NoticeWhatsAppSender,
        NoticeButtonsService,
        NoticesDailyTemplates,
        DevNoticeRegistrar
    ],
    exports: [
        NoticePreferencesApplication,
        NoticeFeedApplication,
        NoticeDeliveryApplication,
        NoticeService,
        NoticeCenterService,
        NoticeTypeRegistry
    ]
})
export class NoticesApplicationModule {}
