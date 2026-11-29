import { Module } from '@nestjs/common';
import { StudyHttpModule } from './access/http/study-http.module';

@Module({
    imports: [StudyHttpModule]
})
export class StudyModule {}
