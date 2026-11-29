import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AppLocale } from '../../../shared/i18n/locale';
import { WhatsAppAudioService } from '../../whatsapp/services/whatsapp-audio.service';
import { whatsappLinkConfig } from '../config/whatsapp-link.config';
import { welcomeTextOf } from '../domain/link-texts';

@Injectable()
export class LinkWelcomeService {
    public constructor(
        private readonly audio: WhatsAppAudioService,
        @Inject(whatsappLinkConfig.KEY) private readonly config: ConfigType<typeof whatsappLinkConfig>
    ) {}

    public async textFor(locale: AppLocale): Promise<string> {
        return welcomeTextOf(locale, this.config.WHATSAPP_LINK_NOTICES, await this.audio.invited());
    }
}
