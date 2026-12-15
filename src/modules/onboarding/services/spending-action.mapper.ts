import { SpendingAction } from '../domain/script/spending/spending.types';
import { ConversationActionBody } from '../validation/onboarding-conversation.schemas';

function signalOf(body: ConversationActionBody): SpendingAction | null {
    switch (body.type) {
        case 'CREDENTIALS_SAVED':
            return { type: body.type };
        case 'PLUGGY_CONNECTED':
            return { type: body.type };
        case 'CONFIRM_STATEMENT':
            return { type: body.type };
        default:
            return null;
    }
}

export function spendingActionOf(body: ConversationActionBody): SpendingAction | null {
    switch (body.type) {
        case 'SPEND_PATH':
            return { type: body.type, path: body.path ?? 'later' };
        case 'PICK_BANK':
            return { type: body.type, bank: body.bank ?? 'otherbank' };
        case 'REVIEW_UNCATEGORIZED':
            return { type: body.type, now: body.now === true };
        case 'GOAL':
            return { type: body.type, goalBps: body.goalBps ?? null, incomeMinor: body.incomeMinor ?? null };
        default:
            return signalOf(body);
    }
}
