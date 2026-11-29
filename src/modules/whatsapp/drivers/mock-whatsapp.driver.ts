import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    InteractiveChoices,
    MediaDownload,
    PhoneHealth,
    RemoteTemplate,
    SentMessage,
    TemplateDefinition,
    TemplateSend,
    WhatsAppChannel
} from '../domain/whatsapp.types';
import { WhatsAppCloudPort, WhatsAppGraphError } from '../ports/whatsapp-cloud.port';
import { MockMedia, MockMediaStore } from '../services/mock-media.service';
import { MockOutbox } from '../services/mock-outbox.service';

export const MOCK_DISPLAY_NUMBER: string = '+55 11 4000-0000';
const REFUSED_WORDS: RegExp = /desconto|promo|oferta/i;
const HTTP_NOT_FOUND: number = 404;

@Injectable()
export class MockWhatsAppDriver extends WhatsAppCloudPort {
    private readonly templates: Map<string, RemoteTemplate[]> = new Map<string, RemoteTemplate[]>();

    public constructor(
        private readonly outbox: MockOutbox,
        private readonly media: MockMediaStore
    ) {
        super();
    }

    public sendText(_channel: WhatsAppChannel, to: string, body: string): Promise<SentMessage> {
        return Promise.resolve(this.sent(to, 'text', body));
    }

    public sendTemplate(_channel: WhatsAppChannel, to: string, template: TemplateSend): Promise<SentMessage> {
        return Promise.resolve(this.sent(to, 'template', `${template.name}:${template.variables.join('|')}`));
    }

    public sendInteractive(_channel: WhatsAppChannel, to: string, interactive: InteractiveChoices): Promise<SentMessage> {
        return Promise.resolve(this.sent(to, 'interactive', interactive.body));
    }

    public listTemplates(channel: WhatsAppChannel): Promise<readonly RemoteTemplate[]> {
        return Promise.resolve([...(this.templates.get(channel.phoneNumberId) ?? [])]);
    }

    public submitTemplate(channel: WhatsAppChannel, template: TemplateDefinition): Promise<{ readonly remoteId: string }> {
        const remoteId: string = `mock-template-${IdUtil.newId()}`;
        const refused: boolean = REFUSED_WORDS.test(template.body);
        const entry: RemoteTemplate = {
            name: template.name,
            language: template.language,
            status: refused ? 'REJECTED' : 'APPROVED',
            remoteId,
            rejectedReason: refused ? 'INVALID_FORMAT' : null,
            category: template.category
        };
        this.templates.set(channel.phoneNumberId, [...(this.templates.get(channel.phoneNumberId) ?? []), entry]);
        return Promise.resolve({ remoteId });
    }

    public phoneHealth(): Promise<PhoneHealth> {
        return Promise.resolve({ qualityRating: 'GREEN', messagingLimitTier: 'TIER_1K', status: 'CONNECTED' });
    }

    public displayNumber(): Promise<string | null> {
        return Promise.resolve(MOCK_DISPLAY_NUMBER);
    }

    public markRead(): Promise<void> {
        return Promise.resolve();
    }

    public downloadMedia(_channel: WhatsAppChannel, mediaId: string, maxBytes: number): Promise<MediaDownload> {
        const media: MockMedia | null = this.media.get(mediaId);
        if (media === null) {
            return Promise.reject(new WhatsAppGraphError('rejected', 'media_not_found', HTTP_NOT_FOUND));
        }
        if (media.bytes.length > maxBytes) {
            return Promise.resolve({ state: 'too_large' });
        }
        return Promise.resolve({ state: 'downloaded', bytes: media.bytes, mimeType: media.mimeType });
    }

    private sent(to: string, kind: 'text' | 'template' | 'interactive', body: string): SentMessage {
        const wamid: string = `wamid.mock.${IdUtil.newId()}`;
        this.outbox.record({ to, kind, wamid, body });
        return { wamid };
    }
}
