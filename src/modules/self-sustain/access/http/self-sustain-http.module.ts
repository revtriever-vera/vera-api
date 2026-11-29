import { Module } from '@nestjs/common';
import { ContextModule } from '../../../../core/context/context.module';
import { IdentityApplicationModule } from '../../../identity/application/identity-application.module';
import { SelfSustainApplicationModule } from '../../application/self-sustain-application.module';
import { SustainSettingsController } from './sustain-settings.controller';
import { SustainController } from './sustain.controller';

@Module({
    imports: [SelfSustainApplicationModule, IdentityApplicationModule, ContextModule],
    controllers: [SustainController, SustainSettingsController]
})
export class SelfSustainHttpModule {}
