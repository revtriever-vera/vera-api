import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { NO_FILE_CHIP } from '../script-chips';
import { addPending, dropPending, emit, me, plural, say, withState } from '../script-turn';
import { PendingItem, ScriptAction, ScriptFlow, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { uploadCard, UploadSpec, withoutHolds, withPortfolio } from './portfolio-turn';
import {
    ConsentOrigin,
    PORTFOLIO_PENDING,
    PORTFOLIO_STEPS,
    PortfolioReview,
    PortfolioScriptState,
    REVIEW_ORIGINS
} from './portfolio.types';

const READ_BY_MODEL: string = 'Eu leio com um modelo de linguagem, te mostro o que entendi e só salvo depois que você confirmar.';

const NO_FILE_PENDING: Readonly<Record<string, PendingItem>> = {
    [PORTFOLIO_STEPS.b3File]: PORTFOLIO_PENDING.b3Negotiation,
    [PORTFOLIO_STEPS.b3Movement]: PORTFOLIO_PENDING.b3Movement,
    [PORTFOLIO_STEPS.extFile]: PORTFOLIO_PENDING.foreignFile,
    [PORTFOLIO_STEPS.cryptoFile]: PORTFOLIO_PENDING.cryptoFile,
    [PORTFOLIO_STEPS.cryptoPrint]: PORTFOLIO_PENDING.cryptoPrint
};

const DENIED_PENDING: Readonly<Record<ConsentOrigin, PendingItem>> = {
    note: PORTFOLIO_PENDING.noteManual,
    foreign: PORTFOLIO_PENDING.foreignManual,
    cryptoPrint: PORTFOLIO_PENDING.cryptoManual
};

function outOfStep(turn: ScriptTurn, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
}

function askFor(turn: ScriptTurn, text: string | readonly string[], spec: UploadSpec): ScriptTurn {
    return say(withoutHolds(turn), text, { card: uploadCard(spec), chips: [NO_FILE_CHIP] });
}

function withEvolutionPreview(turn: ScriptTurn): ScriptTurn {
    if (turn.state.portfolio.evolutionPreviewed) {
        return turn;
    }
    return emit(withPortfolio(turn, { evolutionPreviewed: true }), { type: 'evolutionPreview', at: turn.messages.length });
}

function skipsMovementAfterNegotiation(turn: ScriptTurn): boolean {
    return turn.state.step === PORTFOLIO_STEPS.b3Movement && turn.state.portfolio.negotiation;
}

function noFile(turn: ScriptTurn, _action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const pending: PendingItem | undefined = NO_FILE_PENDING[turn.state.step];
    const answered: ScriptTurn = withoutHolds(me(turn, 'Não tenho agora'));
    const noted: ScriptTurn = pending === undefined ? answered : addPending(answered, pending);
    const said: ScriptTurn = say(noted, 'Sem problema, deixo anotado e te lembro no painel. Seguindo.');
    return flow.advance(skipsMovementAfterNegotiation(turn) ? withEvolutionPreview(said) : said);
}

function consent(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const held: PortfolioScriptState['consent'] = turn.state.portfolio.consent;
    if (action.type !== 'CONSENT' || action.allow || held?.step !== turn.state.step) {
        throw outOfStep(turn, action);
    }
    const noted: ScriptTurn = addPending(withoutHolds(me(turn, 'Não enviar')), DENIED_PENDING[held.origin]);
    return flow.advance(say(noted, 'Não enviei nada. Descartei o arquivo e anotei para você cadastrar à mão depois.'));
}

function withB3Reports(turn: ScriptTurn, negotiation: boolean, movement: boolean): ScriptTurn {
    const done: string[] = [];
    if (negotiation) {
        done.push(PORTFOLIO_PENDING.b3Negotiation.key);
    }
    if (movement) {
        done.push(PORTFOLIO_PENDING.b3Movement.key);
    }
    if (negotiation && movement) {
        done.push(PORTFOLIO_PENDING.b3Reports.key);
    }
    return done.reduce((acc: ScriptTurn, key: string): ScriptTurn => dropPending(acc, key), withPortfolio(turn, { negotiation, movement }));
}

function afterB3(turn: ScriptTurn, review: PortfolioReview, flow: ScriptFlow): ScriptTurn {
    const portfolio: PortfolioScriptState = turn.state.portfolio;
    const negotiation: boolean = portfolio.negotiation || review.negotiation;
    const movement: boolean = portfolio.movement || review.movement;
    const dropped: ScriptTurn = withB3Reports(turn, negotiation, movement);
    const atNegotiation: boolean = turn.state.step === PORTFOLIO_STEPS.b3File;
    if (atNegotiation && !negotiation) {
        return flow.enter(dropped, PORTFOLIO_STEPS.b3File);
    }
    if (atNegotiation && !movement) {
        const planned: boolean = dropped.state.plan.includes(PORTFOLIO_STEPS.b3Movement);
        return flow.advance(planned ? dropped : withState(dropped, { plan: [PORTFOLIO_STEPS.b3Movement, ...dropped.state.plan] }));
    }
    return flow.advance(withEvolutionPreview(dropped));
}

function afterOther(turn: ScriptTurn, review: PortfolioReview, flow: ScriptFlow): ScriptTurn {
    const portfolio: PortfolioScriptState = turn.state.portfolio;
    if (review.origin === REVIEW_ORIGINS.note) {
        const complete: boolean = portfolio.negotiation && portfolio.movement;
        return flow.advance(complete ? turn : addPending(turn, PORTFOLIO_PENDING.b3Reports));
    }
    if (review.origin === REVIEW_ORIGINS.foreign) {
        return flow.advance(dropPending(turn, PORTFOLIO_PENDING.foreignFile.key));
    }
    return flow.advance(dropPending(dropPending(turn, PORTFOLIO_PENDING.cryptoFile.key), PORTFOLIO_PENDING.cryptoPrint.key));
}

function expired(turn: ScriptTurn): ScriptTurn {
    return say(withoutHolds(turn), 'Essa leitura venceu: eu guardo o que li por 30 minutos. Manda o arquivo de novo que eu leio na hora.', {
        chips: [NO_FILE_CHIP]
    });
}

function confirmImport(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const review: PortfolioReview | null = turn.state.portfolio.review;
    if (action.type !== 'CONFIRM_IMPORT' || review === null) {
        throw outOfStep(turn, action);
    }
    if (action.stale === true) {
        return expired(turn);
    }
    const saved: ScriptTurn = emit(withoutHolds(me(turn, 'Adicionar à carteira')), {
        type: 'portfolioImport',
        previewId: review.previewId
    });
    const said: ScriptTurn = say(
        saved,
        `Salvei na carteira: ${plural(review.operations, 'operação', 'operações')} em ${plural(review.assets, 'ativo', 'ativos')}.`
    );
    return review.origin === REVIEW_ORIGINS.b3 ? afterB3(said, review, flow) : afterOther(said, review, flow);
}

function fixImport(turn: ScriptTurn, action: ScriptAction): ScriptTurn {
    if (turn.state.portfolio.review === null) {
        throw outOfStep(turn, action);
    }
    return say(
        withoutHolds(me(turn, 'Tem algo errado')),
        'Descartei essa leitura; nada foi salvo. Manda o arquivo certo, ou outro formato, que eu leio de novo.',
        { chips: [NO_FILE_CHIP] }
    );
}

const FILE_ACTIONS: ScriptStepDefinition['actions'] = {
    NO_FILE: noFile,
    CONSENT: consent,
    CONFIRM_IMPORT: confirmImport,
    FIX_IMPORT: fixImport
};

export const B3_FILE_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.b3File,
    label: 'Negociação da B3',
    enter: (turn: ScriptTurn): ScriptTurn =>
        askFor(
            turn,
            'Na B3 são dois arquivos em Excel: primeiro a Negociação, com suas compras e vendas. Eu leio direto, sem modelo de linguagem.',
            { guide: 'b3neg', accept: '', expect: 'a Negociação (Excel é o melhor)' }
        ),
    actions: FILE_ACTIONS
};

export const B3_MOVEMENT_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.b3Movement,
    label: 'Movimentação da B3',
    enter: (turn: ScriptTurn): ScriptTurn =>
        askFor(
            turn,
            'Agora a Movimentação: é ela que traz proventos, desdobramentos e transferências entre corretoras. Sem ela, a quantidade de alguns ativos fica errada.',
            { guide: 'b3mov', accept: '', expect: 'a Movimentação (Excel é o melhor)' }
        ),
    actions: FILE_ACTIONS
};

export const EXT_FILE_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.extFile,
    label: 'Extrato do exterior',
    enter: (turn: ScriptTurn): ScriptTurn =>
        askFor(turn, ['Manda o extrato mensal, de preferência o PDF. Se só tiver print ou outro formato, manda também.', READ_BY_MODEL], {
            guide: turn.state.portfolio.broker,
            accept: '',
            expect: 'o extrato (PDF, print ou o que tiver)'
        }),
    actions: FILE_ACTIONS
};

export const CRYPTO_FILE_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.cryptoFile,
    label: 'CSV da exchange',
    enter: (turn: ScriptTurn): ScriptTurn =>
        askFor(turn, 'Exporta o histórico em CSV e manda aqui. Esse eu leio direto.', {
            guide: turn.state.portfolio.exchange,
            accept: '.csv',
            expect: 'o CSV da exchange'
        }),
    actions: FILE_ACTIONS
};

function cryptoPrintIntro(turn: ScriptTurn): string {
    return turn.state.portfolio.exchange === 'selfcustody'
        ? 'Na carteira própria não tem extrato para exportar. Me manda um print dos saldos ou qualquer arquivo que mostre as moedas e as quantidades.'
        : 'Me manda um print da tela de saldos ou o que a exchange exportar, no formato que for.';
}

export const CRYPTO_PRINT_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.cryptoPrint,
    label: 'Print da carteira de cripto',
    enter: (turn: ScriptTurn): ScriptTurn =>
        askFor(turn, [cryptoPrintIntro(turn), READ_BY_MODEL], {
            guide: 'selfcustody',
            accept: '',
            expect: 'o print ou arquivo com os saldos'
        }),
    actions: FILE_ACTIONS
};

export const PORTFOLIO_FILE_STEPS: readonly ScriptStepDefinition[] = [
    B3_FILE_STEP,
    B3_MOVEMENT_STEP,
    EXT_FILE_STEP,
    CRYPTO_FILE_STEP,
    CRYPTO_PRINT_STEP
];
