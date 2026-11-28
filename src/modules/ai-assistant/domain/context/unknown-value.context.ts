import type { UnknownValueReason, UnknownValues } from '../../../portfolio/services/portfolio-snapshot.service';
import { AiUnknownValue, AiUnknownValueReason } from './ai-context.types';
import { ContextFacts } from './context-facts';

const REASON_OF: Readonly<Record<UnknownValueReason, AiUnknownValueReason>> = {
    missing_quote: 'sem_cotacao',
    missing_rate: 'sem_cambio'
};

export function aiUnknownValueOf(values: UnknownValues | null, facts: ContextFacts): AiUnknownValue | null {
    if (values === null) {
        return null;
    }
    return {
        ativos: facts.count(values.holdings),
        motivos: values.reasons.map((reason: UnknownValueReason): AiUnknownValueReason => REASON_OF[reason])
    };
}
