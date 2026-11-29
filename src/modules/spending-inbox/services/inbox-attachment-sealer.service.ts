import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { SecretSealerPort } from '../../../core/crypto/secret-sealer.port';
import { ATTACHMENT_SEAL_PURPOSE, ReceivedAttachment, SealedAttachment } from '../domain/spending-inbox.types';

@Injectable()
export class InboxAttachmentSealer {
    public constructor(
        private readonly sealer: SecretSealerPort,
        private readonly context: AppContext
    ) {}

    public async sealAll(attachments: readonly ReceivedAttachment[]): Promise<SealedAttachment[]> {
        const companyId: string | undefined = this.context.get().companyId;
        if (companyId === undefined) {
            throw new Error('sealing an inbox attachment needs a company in context');
        }
        return Promise.all(
            attachments.map(async (attachment: ReceivedAttachment): Promise<SealedAttachment> => ({
                fileName: attachment.fileName,
                contentType: attachment.contentType,
                kind: attachment.kind,
                sizeBytes: attachment.bytes.length,
                sha256: createHash('sha256').update(attachment.bytes).digest('hex'),
                sealed: await this.sealer.seal(attachment.bytes.toString('base64'), { companyId, purpose: ATTACHMENT_SEAL_PURPOSE })
            }))
        );
    }
}
