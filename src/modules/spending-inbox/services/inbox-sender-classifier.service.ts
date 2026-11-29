import { Injectable } from '@nestjs/common';
import { MemberRecipient, MemberRecipientsService } from '../../identity/services/member-recipients.service';
import { normalizeEmail } from '../domain/inbox-code';
import { InboxSenderDomain } from '../domain/inbox-sender.domain';
import { SENDER_STATUSES, SenderStatus } from '../domain/spending-inbox.types';

@Injectable()
export class InboxSenderClassifier {
    public constructor(
        private readonly members: MemberRecipientsService,
        private readonly senders: InboxSenderDomain
    ) {}

    public async statusOf(fromEmail: string): Promise<SenderStatus> {
        const memberEmails: Set<string> = new Set(
            (await this.members.list()).map((member: MemberRecipient): string => normalizeEmail(member.email))
        );
        if (memberEmails.has(fromEmail) || (await this.senders.isAccepted(fromEmail))) {
            return SENDER_STATUSES.known;
        }
        return SENDER_STATUSES.new;
    }
}
