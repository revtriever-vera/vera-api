import { PortfolioAction } from '../domain/script/portfolio/portfolio.types';
import { ConversationActionBody } from '../validation/onboarding-conversation.schemas';

function pickOf(body: ConversationActionBody): PortfolioAction | null {
    switch (body.type) {
        case 'PICK_SOURCES':
            return { type: body.type, sources: body.sources ?? [] };
        case 'PICK_BROKER':
            return { type: body.type, broker: body.broker ?? 'other' };
        case 'PICK_EXCHANGE':
            return { type: body.type, exchange: body.exchange ?? 'other' };
        default:
            return null;
    }
}

export function portfolioActionOf(body: ConversationActionBody): PortfolioAction | null {
    switch (body.type) {
        case 'CONFIRM_POSITIONS':
            return { type: body.type, positions: body.positions ?? [] };
        case 'CONFIRM_IMPORT':
            return { type: body.type };
        case 'BANK_FIXED':
            return { type: body.type, issuer: body.issuer ?? '' };
        case 'TARGET':
            return { type: body.type, choice: body.choice ?? 'later' };
        default:
            return pickOf(body);
    }
}
