import type { ScriptedMessage } from '../../assistant-chat/services/scripted-conversation.service';
import { ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { canonicalPendingLabelOf } from '../domain/script/script-pending';
import { SCRIPT_ROLES, ScriptCapabilities, ScriptModules, ScriptRole, ScriptView } from '../domain/script/script.types';
import { NormalizedScriptMessage, normalizeStoredScriptMessage } from '../domain/script/spending/legacy-message';
import {
    ConversationMessageView,
    ConvertedPayload,
    convertedPayloadSchema,
    OnboardingConversationView
} from '../validation/onboarding-conversation.schemas';

export interface ConversationParts {
    readonly conversationId: string;
    readonly script: ScriptView;
    readonly modules: ScriptModules;
    readonly messages: readonly ScriptedMessage[];
    readonly capabilities: ScriptCapabilities;
}

function roleOf(role: string): ScriptRole {
    if (role === SCRIPT_ROLES.vera || role === SCRIPT_ROLES.system) {
        return role;
    }
    return SCRIPT_ROLES.person;
}

function payloadOf(
    raw: Record<string, unknown> | null,
    last: boolean,
    script: ScriptView,
    capabilities: ScriptCapabilities
): ConversationMessageView['payload'] {
    if (raw === null) {
        return undefined;
    }
    const parsed: ConvertedPayload = convertedPayloadSchema.parse(raw);
    const displayed: ConvertedPayload = last
        ? convertedPayloadSchema.parse(ONBOARDING_SCRIPT.displayPayload(script, parsed, capabilities))
        : parsed;
    return { ...displayed, open: last && (displayed.chips !== undefined || displayed.card !== undefined) };
}

function messageViewOf(
    message: ScriptedMessage,
    last: boolean,
    script: ScriptView,
    capabilities: ScriptCapabilities
): ConversationMessageView {
    const role: ScriptRole = roleOf(message.role);
    const normalized: NormalizedScriptMessage = normalizeStoredScriptMessage(role, message.text, message.payload);
    return {
        id: message.id,
        role,
        text: normalized.text,
        createdAt: message.createdAt.toISOString(),
        payload: payloadOf(normalized.payload, last, script, capabilities)
    };
}

export function conversationViewOf(parts: ConversationParts): OnboardingConversationView {
    const lastIndex: number = parts.messages.length - 1;
    return {
        conversationId: parts.conversationId,
        status: parts.script.status,
        step: parts.script.step,
        remainingSteps: parts.script.remainingSteps,
        modules: { portfolio: parts.modules.portfolio, spending: parts.modules.spending },
        pending: parts.script.pending.map((item: ScriptView['pending'][number]) => ({
            key: item.key,
            label: canonicalPendingLabelOf(item)
        })),
        messages: parts.messages.map((message: ScriptedMessage, index: number): ConversationMessageView =>
            messageViewOf(message, index === lastIndex, parts.script, parts.capabilities)
        )
    };
}
