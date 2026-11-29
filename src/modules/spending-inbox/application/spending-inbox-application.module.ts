import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ContextModule } from '../../../core/context/context.module';
import { CryptoModule } from '../../../core/crypto/crypto.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { SpendingInboxDomainModule } from '../domain/spending-inbox-domain.module';
import { InboundSignatureVerifier } from '../services/inbound-signature.service';
import { InboxAddressService } from '../services/inbox-address.service';
import { InboxAttachmentSealer } from '../services/inbox-attachment-sealer.service';
import { InboxAvailability } from '../services/inbox-availability.service';
import { InboxCodeVault } from '../services/inbox-code-vault.service';
import { InboxExpiryScheduler } from '../services/inbox-expiry-scheduler.service';
import { InboxItemRecorder } from '../services/inbox-item-recorder.service';
import { InboxMessageIntake } from '../services/inbox-message-intake.service';
import { InboxSenderClassifier } from '../services/inbox-sender-classifier.service';
import { InboxVerdictService } from '../services/inbox-verdict.service';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { MimeMessageReader } from '../services/mime-message-reader.service';
import { SpendingInboxAccountExporter } from '../services/spending-inbox-account.exporter';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { SpendingInboxMetricsService } from '../services/spending-inbox-metrics.service';
import { InboundEmailApplication } from './inbound-email.application';
import { InboxAddressApplication } from './inbox-address.application';
import { InboxItemsApplication } from './inbox-items.application';

@Module({
    imports: [
        ConfigModule.forFeature(spendingInboxConfig),
        SpendingInboxDomainModule,
        IdentityApplicationModule,
        CryptoModule,
        QueueModule,
        ContextModule,
        ObservabilityModule
    ],
    providers: [
        InboxAddressApplication,
        InboundEmailApplication,
        InboxItemsApplication,
        InboundSignatureVerifier,
        InboxAddressService,
        InboxAttachmentSealer,
        InboxAvailability,
        InboxCodeVault,
        InboxExpiryScheduler,
        InboxItemRecorder,
        InboxMessageIntake,
        InboxSenderClassifier,
        InboxVerdictService,
        InboxViewMapper,
        MimeMessageReader,
        SpendingInboxLogService,
        SpendingInboxMetricsService,
        SpendingInboxAccountExporter
    ],
    exports: [InboxAddressApplication, InboundEmailApplication, InboxItemsApplication]
})
export class SpendingInboxApplicationModule {}
