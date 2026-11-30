import { Module } from '@nestjs/common';
import { LearnFeedHttpModule } from './access/http/learn-feed-http.module';

@Module({
    imports: [LearnFeedHttpModule]
})
export class LearnFeedModule {}
