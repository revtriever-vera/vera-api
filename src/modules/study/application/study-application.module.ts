import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { StudyMaterialsApplication } from './study-materials.application';

@Module({
    imports: [IdentityApplicationModule, ContextModule],
    providers: [StudyMaterialsApplication],
    exports: [StudyMaterialsApplication]
})
export class StudyApplicationModule {}
