import { Injectable } from '@nestjs/common';
import { InboxSendersRepository } from '../repositories/inbox-senders.repository';
import { InboxSender } from './spending-inbox.types';

@Injectable()
export class InboxSenderDomain {
    public constructor(private readonly senders: InboxSendersRepository) {}

    public async isAccepted(email: string): Promise<boolean> {
        return (await this.senders.findByEmail(email)) !== null;
    }

    public async listAll(offset: number, limit: number): Promise<InboxSender[]> {
        return this.senders.listAll(offset, limit);
    }
}
