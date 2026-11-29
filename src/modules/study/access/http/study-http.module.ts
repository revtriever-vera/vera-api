import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { StudyApplicationModule } from '../../application/study-application.module';
import { StudyController } from './study.controller';

@Module({
    imports: [StudyApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [StudyController]
})
export class StudyHttpModule {}
