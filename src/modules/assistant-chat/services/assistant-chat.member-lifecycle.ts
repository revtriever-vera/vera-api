import { Injectable } from '@nestjs/common';
import { MemberDeparturePort } from '../../identity/services/member-departure.port';
import { AssistantConversation } from '../domain/assistant-chat.types';
import { AssistantConversationDomain } from '../domain/assistant-conversation.domain';
import { AssistantMessageDomain } from '../domain/assistant-message.domain';

@Injectable()
export class AssistantChatMemberLifecycle extends MemberDeparturePort {
    public readonly area: string = 'assistant_chat';

    public constructor(
        private readonly conversations: AssistantConversationDomain,
        private readonly messages: AssistantMessageDomain
    ) {
        super();
    }

    public async onMemberRemoved(userId: string): Promise<void> {
        await this.conversations.eraseOfUser(userId);
        const onboarding: AssistantConversation | null = await this.conversations.findOnboarding();
        if (onboarding?.userId !== userId) {
            return;
        }
        await this.messages.eraseUnscriptedOf(onboarding.id);
    }
}
