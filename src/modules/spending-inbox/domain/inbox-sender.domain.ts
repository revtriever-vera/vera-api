import { Injectable } from '@nestjs/common';
import { InboxSendersRepository } from '../repositories/inbox-senders.repository';
import { InboxSender } from './spending-inbox.types';

@Injectable()
export class InboxSenderDomain {
    public constructor(private readonly senders: InboxSendersRepository) {}

    public async isAccepted(email: string): Promise<boolean> {
        return (await this.senders.findByEmail(email)) !== null;
    }

    public async accept(email: string): Promise<InboxSender> {
        const created: InboxSender | null = await this.senders.createIfNew(email);
        if (created !== null) {
            return created;
        }
        const existing: InboxSender | null = await this.senders.findByEmail(email);
        if (existing === null) {
            throw new Error('inbox sender conflicted on e-mail but could not be read');
        }
        return existing;
    }

    public async remove(id: string): Promise<boolean> {
        return (await this.senders.softRemove(id)) !== null;
    }

    public async listAll(offset: number, limit: number): Promise<InboxSender[]> {
        return this.senders.listAll(offset, limit);
    }
}
