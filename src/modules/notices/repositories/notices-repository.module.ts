import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { NoticeMessagesRepository } from './notice-messages.repository';
import { NoticePausesRepository } from './notice-pauses.repository';
import { NoticePreferencesRepository } from './notice-preferences.repository';
import { NoticeSendsRepository } from './notice-sends.repository';
import { NoticesRepository } from './notices.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [NoticePreferencesRepository, NoticeSendsRepository, NoticesRepository, NoticeMessagesRepository, NoticePausesRepository],
    exports: [NoticePreferencesRepository, NoticeSendsRepository, NoticesRepository, NoticeMessagesRepository, NoticePausesRepository]
})
export class NoticesRepositoryModule {}
