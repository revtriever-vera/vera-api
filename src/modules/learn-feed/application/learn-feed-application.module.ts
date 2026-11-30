import { Module } from '@nestjs/common';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { PortfolioWatchApplicationModule } from '../../portfolio-watch/application/portfolio-watch-application.module';
import { SelfSustainApplicationModule } from '../../self-sustain/application/self-sustain-application.module';
import { StudyApplicationModule } from '../../study/application/study-application.module';
import { LearnFeedLogService } from '../services/learn-feed-log.service';
import { LearnFeedApplication } from './learn-feed.application';

@Module({
    imports: [
        StudyApplicationModule,
        PortfolioWatchApplicationModule,
        SelfSustainApplicationModule,
        IdentityApplicationModule,
        ObservabilityModule
    ],
    providers: [LearnFeedApplication, LearnFeedLogService],
    exports: [LearnFeedApplication]
})
export class LearnFeedApplicationModule {}
