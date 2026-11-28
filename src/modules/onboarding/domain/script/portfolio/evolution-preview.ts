import { moneyText, plural } from '../script-turn';
import { SCRIPT_ROLES, ScriptMessage, ScriptPayload } from '../script.types';
import { EVOLUTION_PREVIEW_HREF } from './portfolio.types';

const MONTH_ABBREVIATIONS: readonly string[] = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const BUILDING_TEXT: string = 'Estou montando a sua evolução mês a mês.';

export interface EvolutionPreviewFacts {
    readonly status: 'ready' | 'building' | 'empty';
    readonly currency: string;
    readonly firstMonth: string | null;
    readonly contributionMinor: number;
    readonly operationCount: number;
}

function monthText(month: string): string {
    const [year, number]: string[] = month.split('-');
    const abbreviation: string = MONTH_ABBREVIATIONS[Number(number) - 1] ?? month;
    return `${abbreviation}/${year ?? ''}`;
}

function factsText(facts: EvolutionPreviewFacts, firstMonth: string): string {
    const since: string = `Desde ${monthText(firstMonth)} você fez ${plural(facts.operationCount, 'operação', 'operações')}`;
    if (facts.contributionMinor <= 0) {
        return `${since}.`;
    }
    return `${since} e aportou ${moneyText(facts.contributionMinor, facts.currency)}.`;
}

function payloadOf(facts: EvolutionPreviewFacts, firstMonth: string, cardEnabled: boolean): ScriptPayload {
    if (!cardEnabled) {
        return {};
    }
    return {
        card: {
            type: 'evolutionPreview',
            firstMonth,
            operationCount: facts.operationCount,
            contributionMinor: facts.contributionMinor,
            currency: facts.currency,
            status: facts.status,
            href: EVOLUTION_PREVIEW_HREF
        }
    };
}

export function evolutionPreviewMessage(facts: EvolutionPreviewFacts, cardEnabled: boolean): ScriptMessage | null {
    if (facts.firstMonth === null) {
        return null;
    }
    return {
        role: SCRIPT_ROLES.vera,
        text: `${factsText(facts, facts.firstMonth)} ${BUILDING_TEXT}`,
        payload: payloadOf(facts, facts.firstMonth, cardEnabled)
    };
}
