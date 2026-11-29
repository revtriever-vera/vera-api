import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ContextModule } from '../../../core/context/context.module';
import { CryptoModule } from '../../../core/crypto/crypto.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { AiAssistantApplicationModule } from '../../ai-assistant/application/ai-assistant-application.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { StatementImportApplicationModule } from '../../statement-import/application/statement-import-application.module';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { SpendingInboxDomainModule } from '../domain/spending-inbox-domain.module';
import { InboundSignatureVerifier } from '../services/inbound-signature.service';
import { InboxAddressService } from '../services/inbox-address.service';
import { InboxAccountSuggestions } from '../services/inbox-account-suggestions.service';
import { InboxAttachmentSealer } from '../services/inbox-attachment-sealer.service';
import { InboxAvailability } from '../services/inbox-availability.service';
import { InboxCodeVault } from '../services/inbox-code-vault.service';
import { InboxFileReader } from '../services/inbox-file-reader.service';
import { InboxItemReading } from '../services/inbox-item-reading.service';
import { InboxItemJobs } from '../services/inbox-item-jobs.service';
import { InboxItemRecorder } from '../services/inbox-item-recorder.service';
import { InboxModelGate } from '../services/inbox-model-gate.service';
import { InboxModelReader } from '../services/inbox-model-reader.service';
import { InboxMessageIntake } from '../services/inbox-message-intake.service';
import { InboxReview } from '../services/inbox-review.service';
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
        StatementImportApplicationModule,
        AiAssistantApplicationModule,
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
        InboxAccountSuggestions,
        InboxAddressService,
        InboxAttachmentSealer,
        InboxAvailability,
        InboxCodeVault,
        InboxFileReader,
        InboxItemJobs,
        InboxItemReading,
        InboxItemRecorder,
        InboxModelGate,
        InboxModelReader,
        InboxMessageIntake,
        InboxReview,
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
