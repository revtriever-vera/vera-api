import { Module } from '@nestjs/common';
import { NoticesHttpModule } from './access/http/notices-http.module';
import { NoticesQueueModule } from './access/queue/notices-queue.module';

@Module({
    imports: [NoticesHttpModule, NoticesQueueModule]
})
export class NoticesModule {}
