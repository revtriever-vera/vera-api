import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ContextModule } from '../../../../core/context/context.module';
import { ThrottleModule } from '../../../../core/throttle/throttle.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { SpendingInboxApplicationModule } from '../../application/spending-inbox-application.module';
import { spendingInboxConfig } from '../../config/spending-inbox.config';
import { InboundEmailController } from './inbound-email.controller';
import { InboxReviewController } from './inbox-review.controller';
import { InboxController } from './inbox.controller';

@Module({
    imports: [
        ConfigModule.forFeature(spendingInboxConfig),
        SpendingInboxApplicationModule,
        IdentityApplicationModule,
        ThrottleModule,
        ContextModule
    ],
    controllers: [InboxController, InboxReviewController, InboundEmailController]
})
export class SpendingInboxHttpModule {}
