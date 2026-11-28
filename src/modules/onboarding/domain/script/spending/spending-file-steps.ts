import { DownloadGuide, guideViewOf } from '../guides/download-guide';
import { BANK_GUIDES } from '../guides/bank-guides';
import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { NO_FILE_CHIP } from '../script-chips';
import { addPending, me, say } from '../script-turn';
import { ScriptAction, ScriptCard, ScriptFlow, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { narrateImport, reviewNowLabel, toGoal, uncategorizedPending, withoutSpendingHolds, withSpending } from './spending-turn';
import { OTHER_BANK, SPENDING_PENDING, SPENDING_STEPS, SpendingReview } from './spending.types';

function outOfStep(turn: ScriptTurn, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
}

export function statementUploadCard(turn: ScriptTurn): ScriptCard {
    const guide: DownloadGuide | undefined = BANK_GUIDES.get(turn.state.spending.bank ?? OTHER_BANK);
    return { type: 'upload', guide: guideViewOf(guide), accept: '', expect: 'o extrato (OFX ou CSV é o melhor)' };
}

function noFile(turn: ScriptTurn, _action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const noted: ScriptTurn = addPending(withoutSpendingHolds(me(turn, 'Não tenho agora')), SPENDING_PENDING.statement);
    return toGoal(say(noted, 'Sem problema, deixo anotado e te lembro no painel. Seguindo.'), flow);
}

function consent(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const held: ScriptTurn['state']['spending']['consent'] = turn.state.spending.consent;
    if (action.type !== 'CONSENT' || action.allow || held?.step !== turn.state.step) {
        throw outOfStep(turn, action);
    }
    const noted: ScriptTurn = addPending(withoutSpendingHolds(me(turn, 'Não enviar')), SPENDING_PENDING.statementFormat);
    return toGoal(say(noted, 'Não enviei nada. Descartei o arquivo e anotei para você mandar o extrato em OFX ou CSV depois.'), flow);
}

function expired(turn: ScriptTurn): ScriptTurn {
    return say(
        withoutSpendingHolds(turn),
        'Essa leitura venceu: eu guardo o que li por 30 minutos. Manda o arquivo de novo que eu leio na hora.',
        { chips: [NO_FILE_CHIP] }
    );
}

function confirmStatement(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const review: SpendingReview | null = turn.state.spending.review;
    if (action.type !== 'CONFIRM_STATEMENT' || review === null) {
        throw outOfStep(turn, action);
    }
    if (action.stale === true) {
        return expired(turn);
    }
    if (action.saved === undefined) {
        throw outOfStep(turn, action);
    }
    return narrateImport(me(turn, 'Salvar nos gastos'), action.saved, flow);
}

function fixStatement(turn: ScriptTurn, action: ScriptAction): ScriptTurn {
    if (turn.state.spending.review === null) {
        throw outOfStep(turn, action);
    }
    return say(
        withoutSpendingHolds(me(turn, 'Tem algo errado')),
        'Descartei essa leitura; nada foi salvo. Manda o arquivo certo, ou o extrato em OFX ou CSV, que eu leio de novo.',
        { chips: [NO_FILE_CHIP] }
    );
}

function reviewUncategorized(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const count: number = turn.state.spending.uncategorized;
    if (action.type !== 'REVIEW_UNCATEGORIZED' || count === 0) {
        throw outOfStep(turn, action);
    }
    const settled: ScriptTurn = withSpending(turn, { uncategorized: 0 });
    if (action.now) {
        const answered: ScriptTurn = me(settled, reviewNowLabel(count));
        return toGoal(say(answered, 'Abro a revisão das transações sem categoria quando você terminar aqui.'), flow);
    }
    const noted: ScriptTurn = addPending(me(settled, 'Revisar depois'), uncategorizedPending(count));
    return toGoal(say(noted, 'Ok, deixo anotado.'), flow);
}

const STATEMENT_ACTIONS: ScriptStepDefinition['actions'] = {
    NO_FILE: noFile,
    CONSENT: consent,
    CONFIRM_STATEMENT: confirmStatement,
    FIX_IMPORT: fixStatement,
    REVIEW_UNCATEGORIZED: reviewUncategorized
};

export const STATEMENT_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.statement,
    label: 'Extrato do banco',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            withoutSpendingHolds(turn),
            [
                'Manda o extrato. OFX ou CSV eu leio direto; se só tiver PDF ou print, manda também que eu leio de outro jeito.',
                'Pode mandar um de cada conta.'
            ],
            { card: statementUploadCard(turn), chips: [NO_FILE_CHIP] }
        ),
    actions: STATEMENT_ACTIONS
};
