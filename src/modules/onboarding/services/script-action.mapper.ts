import { OnboardingActionOutOfStepError } from '../domain/onboarding.errors';
import { SCRIPT_MODULES, SIMPLE_ACTION_TYPES, ScriptAction, ScriptModule, SimpleActionType } from '../domain/script/script.types';
import { ConversationActionBody } from '../validation/onboarding-conversation.schemas';
import { portfolioActionOf } from './portfolio-action.mapper';
import { spendingActionOf } from './spending-action.mapper';

function isSimple(type: string): type is SimpleActionType {
    return (SIMPLE_ACTION_TYPES as readonly string[]).includes(type);
}

function moduleOf(body: ConversationActionBody): ScriptModule {
    return body.module ?? SCRIPT_MODULES.portfolio;
}

function fieldedActionOf(body: ConversationActionBody): ScriptAction | null {
    switch (body.type) {
        case 'CHOOSE_MODULES':
            return { type: body.type, portfolio: body.portfolio === true, spending: body.spending === true };
        case 'TEXT':
            return { type: body.type, text: body.text ?? '' };
        case 'CONSENT':
            return { type: body.type, allow: body.allow === true };
        case 'AI_CONSENT':
            return { type: body.type, allow: body.allow === true };
        case 'ENABLE_MODULE':
            return { type: body.type, module: moduleOf(body), fromFile: body.fromFile === true };
        case 'CONFIGURE_MODULE':
            return { type: body.type, module: moduleOf(body), now: body.now === true };
        default:
            return portfolioActionOf(body) ?? spendingActionOf(body);
    }
}

export function scriptActionOf(body: ConversationActionBody): ScriptAction {
    const fielded: ScriptAction | null = fieldedActionOf(body);
    if (fielded !== null) {
        return fielded;
    }
    const type: string = body.type;
    if (!isSimple(type)) {
        throw new OnboardingActionOutOfStepError(type, 'unknown', 'unknown');
    }
    return { type };
}
