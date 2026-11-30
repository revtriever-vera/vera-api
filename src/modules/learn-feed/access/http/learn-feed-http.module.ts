import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { LearnFeedApplicationModule } from '../../application/learn-feed-application.module';
import { LearnFeedController } from './learn-feed.controller';

@Module({
    imports: [LearnFeedApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [LearnFeedController]
})
export class LearnFeedHttpModule {}
