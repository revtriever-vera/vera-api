import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { ASSISTANT_STEPS } from '../assistant/assistant.types';
import { addPending, emit, me, say, withState } from '../script-turn';
import { ScriptAction, ScriptChip, ScriptFlow, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { PORTFOLIO_FILE_STEPS } from './portfolio-file-steps';
import { withPortfolio } from './portfolio-turn';
import {
    BROKERS,
    BrokerId,
    EXCHANGES,
    ExchangeId,
    PORTFOLIO_PENDING,
    PORTFOLIO_SOURCES,
    PORTFOLIO_STEPS,
    PortfolioSource,
    PortfolioSourceId
} from './portfolio.types';

interface ChoiceOption<Id extends string> {
    readonly id: Id;
    readonly label: string;
}

const OTHER_LABEL: string = 'Outra';

function outOfStep(turn: ScriptTurn, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
}

function pickSources(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PICK_SOURCES') {
        throw outOfStep(turn, action);
    }
    const picked: ReadonlySet<PortfolioSourceId> = new Set(action.sources);
    const chosen: PortfolioSource[] = PORTFOLIO_SOURCES.filter((source: PortfolioSource): boolean => picked.has(source.id));
    const answered: ScriptTurn = me(turn, chosen.map((source: PortfolioSource): string => source.label).join(', ') || 'Nenhum desses');
    const later: readonly string[] = turn.state.plan;
    if (chosen.length === 0) {
        const noted: ScriptTurn = addPending(
            say(answered, 'Tudo bem. Você cadastra os ativos à mão depois, em Carteira › Adicionar.'),
            PORTFOLIO_PENDING.manual
        );
        return flow.advance(withState(noted, { plan: [PORTFOLIO_STEPS.target, ...later] }));
    }
    const steps: string[] = chosen.map((source: PortfolioSource): string => source.step);
    return flow.advance(withState(answered, { plan: [...steps, PORTFOLIO_STEPS.target, ...later] }));
}

function choiceChips<Id extends string>(
    prefix: string,
    options: readonly ChoiceOption<Id>[],
    toAction: (id: Id | 'other') => ScriptAction
): ScriptChip[] {
    const listed: ScriptChip[] = options.map((option: ChoiceOption<Id>): ScriptChip => ({
        id: `${prefix}.${option.id}`,
        label: option.label,
        action: toAction(option.id)
    }));
    return [...listed, { id: `${prefix}.other`, label: OTHER_LABEL, quiet: true, action: toAction('other') }];
}

function labelIn(options: readonly ChoiceOption<string>[], id: string): string {
    return options.find((option: ChoiceOption<string>): boolean => option.id === id)?.label ?? OTHER_LABEL;
}

function pickBroker(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PICK_BROKER') {
        throw outOfStep(turn, action);
    }
    const broker: BrokerId = action.broker;
    const answered: ScriptTurn = withPortfolio(me(turn, labelIn(BROKERS, broker)), { broker });
    if (broker !== 'c6') {
        return flow.enter(answered, PORTFOLIO_STEPS.extFile);
    }
    const said: ScriptTurn = say(addPending(answered, PORTFOLIO_PENDING.c6), [
        'No C6 Global Invest o dinheiro fica num fundo do próprio C6, então não existe o extrato mensal de corretora que eu leio.',
        'Anotei para você cadastrar esses ativos à mão na carteira. Seguindo.'
    ]);
    return flow.advance(said);
}

function pickExchange(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PICK_EXCHANGE') {
        throw outOfStep(turn, action);
    }
    const exchange: ExchangeId = action.exchange;
    const answered: ScriptTurn = withPortfolio(me(turn, labelIn(EXCHANGES, exchange)), { exchange });
    const byPrint: boolean = exchange === 'other' || exchange === 'selfcustody';
    return flow.enter(answered, byPrint ? PORTFOLIO_STEPS.cryptoPrint : PORTFOLIO_STEPS.cryptoFile);
}

function bankFixed(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'BANK_FIXED') {
        throw outOfStep(turn, action);
    }
    const issuer: string = action.issuer;
    const said: ScriptTurn = say(
        me(turn, `Título do ${issuer} cadastrado`),
        `Anotado. Como está no ${issuer}, eu acompanho a cobertura do FGC desse emissor para você.`
    );
    return flow.advance(said);
}

function target(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'TARGET') {
        throw outOfStep(turn, action);
    }
    if (action.choice === 'now') {
        const chosen: ScriptTurn = addPending(withPortfolio(me(turn, 'Definir agora'), { targetNow: true }), PORTFOLIO_PENDING.target);
        return flow.advance(
            say(
                chosen,
                'Quando terminarmos aqui, abro a carteira-alvo já preenchida com uma sugestão moderada: você ajusta o que quiser ou só salva. Seguindo.'
            )
        );
    }
    return flow.advance(say(addPending(me(turn, 'Depois'), PORTFOLIO_PENDING.target), 'Ok, fica para depois.'));
}

function confirmPositions(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'CONFIRM_POSITIONS' || !turn.state.modules.portfolio || action.positions.length === 0) {
        throw outOfStep(turn, action);
    }
    const confirmed: ScriptTurn = emit(me(turn, 'Confirmar saldos'), { type: 'declaredPositions', positions: action.positions });
    const saved: ScriptTurn = addPending(
        say(confirmed, 'Salvei os saldos na carteira. Eles ficam com o valor informado até você completar os dados.'),
        PORTFOLIO_PENDING.positionDetails
    );
    return flow.enter(saved, PORTFOLIO_STEPS.target);
}

function consentAtSources(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'AI_CONSENT' || !turn.state.askAiConsent || !turn.state.aiAvailable) {
        throw outOfStep(turn, action);
    }
    const plan: string[] = turn.state.plan.filter((step: string): boolean => step !== ASSISTANT_STEPS.aiConsent);
    const answered: ScriptTurn = withState(me(turn, action.allow ? 'Permitir IA' : 'Usar formulário'), {
        plan,
        askAiConsent: false,
        aiAvailable: action.allow
    });
    return flow.enter(action.allow ? emit(answered, { type: 'aiConsent' }) : answered, PORTFOLIO_STEPS.sources);
}

function positionInput(turn: ScriptTurn): 'unavailable' | 'consent' | 'ready' {
    if (!turn.state.aiAvailable) return 'unavailable';
    return turn.state.askAiConsent ? 'consent' : 'ready';
}

const SOURCES_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.sources,
    label: 'Onde estão os investimentos',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(turn, 'Onde estão seus investimentos hoje? Pode marcar mais de um.', {
            card: {
                type: 'sources',
                positionInput: positionInput(turn),
                options: PORTFOLIO_SOURCES.map((source: PortfolioSource) => ({ id: source.id, label: source.label, hint: source.hint }))
            }
        }),
    actions: { PICK_SOURCES: pickSources, CONFIRM_POSITIONS: confirmPositions, AI_CONSENT: consentAtSources }
};

const EXT_BROKER_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.extBroker,
    label: 'Corretora no exterior',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(turn, 'Em qual corretora no exterior?', {
            chips: choiceChips('brokers', BROKERS, (broker: BrokerId): ScriptAction => ({ type: 'PICK_BROKER', broker }))
        }),
    actions: { PICK_BROKER: pickBroker }
};

const CRYPTO_EXCHANGE_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.cryptoExchange,
    label: 'Onde está a cripto',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(turn, 'Onde está sua cripto? Se estiver em mais de um lugar, começa pelo maior.', {
            chips: choiceChips('exchanges', EXCHANGES, (exchange: ExchangeId): ScriptAction => ({ type: 'PICK_EXCHANGE', exchange }))
        }),
    actions: { PICK_EXCHANGE: pickExchange }
};

const BANK_FIXED_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.bankFixed,
    label: 'Renda fixa no banco',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(turn, 'Me conta o título que está no banco. Se tiver mais de um, você adiciona os outros depois na carteira.', {
            card: { type: 'fixedIncome', submit: 'POST /fixed-income/titles' }
        }),
    actions: { BANK_FIXED: bankFixed }
};

const TARGET_STEP: ScriptStepDefinition = {
    key: PORTFOLIO_STEPS.target,
    label: 'Carteira-alvo',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            [
                'Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.',
                'Com ela, eu comparo com a carteira atual e mostro para onde vai o próximo aporte. Não recomendo ativo.'
            ],
            {
                chips: [
                    { id: 'target.now', label: 'Definir agora', action: { type: 'TARGET', choice: 'now' } },
                    { id: 'target.later', label: 'Depois', quiet: true, action: { type: 'TARGET', choice: 'later' } }
                ]
            }
        ),
    actions: { TARGET: target }
};

export const PORTFOLIO_STEP_DEFINITIONS: readonly ScriptStepDefinition[] = [
    SOURCES_STEP,
    ...PORTFOLIO_FILE_STEPS,
    EXT_BROKER_STEP,
    CRYPTO_EXCHANGE_STEP,
    BANK_FIXED_STEP,
    TARGET_STEP
];
