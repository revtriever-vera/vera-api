import { Module } from '@nestjs/common';
import { SelfSustainHttpModule } from './access/http/self-sustain-http.module';

@Module({
    imports: [SelfSustainHttpModule]
})
export class SelfSustainModule {}
