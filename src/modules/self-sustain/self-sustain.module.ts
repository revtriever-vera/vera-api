import { Module } from '@nestjs/common';
import { SelfSustainHttpModule } from './access/http/self-sustain-http.module';
import { SelfSustainQueueModule } from './access/queue/self-sustain-queue.module';

@Module({
    imports: [SelfSustainHttpModule, SelfSustainQueueModule]
})
export class SelfSustainModule {}
