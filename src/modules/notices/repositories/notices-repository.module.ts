import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { NoticeChannelChoicesRepository } from './notice-channel-choices.repository';
import { NoticeMessagesRepository } from './notice-messages.repository';
import { NoticePausesRepository } from './notice-pauses.repository';
import { NoticePreferencesRepository } from './notice-preferences.repository';
import { NoticeSendsRepository } from './notice-sends.repository';
import { NoticeSummaryChainsRepository } from './notice-summary-chains.repository';
import { NoticesRepository } from './notices.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [
        NoticePreferencesRepository,
        NoticeSendsRepository,
        NoticesRepository,
        NoticeMessagesRepository,
        NoticePausesRepository,
        NoticeChannelChoicesRepository,
        NoticeSummaryChainsRepository
    ],
    exports: [
        NoticePreferencesRepository,
        NoticeSendsRepository,
        NoticesRepository,
        NoticeMessagesRepository,
        NoticePausesRepository,
        NoticeChannelChoicesRepository,
        NoticeSummaryChainsRepository
    ]
})
export class NoticesRepositoryModule {}
