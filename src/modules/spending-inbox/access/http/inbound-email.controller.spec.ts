import { Readable } from 'node:stream';
import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { InboundEmailApplication } from '../../application/inbound-email.application';
import { parseSpendingInboxConfig } from '../../config/spending-inbox.config';
import { InboxReceivingUnavailableError } from '../../domain/spending-inbox.errors';
import { InboundEmailController } from './inbound-email.controller';

describe('InboundEmailController', () => {
    it('answers 503 before reading the body when receiving is not configured', async () => {
        const read = vi.fn((): void => undefined);
        const stream: Readable = new Readable({ read });
        const request = Object.assign(stream, { headers: {} }) as unknown as RawBodyRequest<Request>;
        const receive = vi.fn();
        const application = {
            assertAvailable: (): void => {
                throw new InboxReceivingUnavailableError();
            },
            receive
        } as unknown as InboundEmailApplication;
        const controller: InboundEmailController = new InboundEmailController(application, parseSpendingInboxConfig({ IS_LOCAL: 'false' }));

        await expect(controller.receive(request)).rejects.toBeInstanceOf(InboxReceivingUnavailableError);
        expect(read).not.toHaveBeenCalled();
        expect(receive).not.toHaveBeenCalled();
    });
});
