import { Module } from '@nestjs/common';
import { QueueModule } from '../../../../core/queue/queue.module';
import { SelfSustainApplicationModule } from '../../application/self-sustain-application.module';
import { SustainCoverageRecorderHandler } from './sustain-coverage-recorder.handler';

@Module({
    imports: [SelfSustainApplicationModule, QueueModule],
    providers: [SustainCoverageRecorderHandler]
})
export class SelfSustainQueueModule {}
