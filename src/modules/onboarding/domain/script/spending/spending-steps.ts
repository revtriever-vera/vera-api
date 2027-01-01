import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { addPending, dropPending, emit, me, say, sys, withState } from '../script-turn';
import { ScriptAction, ScriptCard, ScriptChip, ScriptFlow, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { STATEMENT_STEP } from './spending-file-steps';
import { bankLabelOf, toGoal, withSpending } from './spending-turn';
import {
    BankConnectCard,
    BankConnectedActionType,
    BANKS,
    BankId,
    GOAL_CHOICES_BPS,
    GoalBps,
    LEGACY_SPENDING_STEPS,
    OTHER_BANK,
    SPENDING_PENDING,
    SPENDING_STEPS,
    SpendingAction,
    SpendPath
} from './spending.types';

const BPS_PER_UNIT: number = 10_000;
const PERCENT: Intl.NumberFormat = new Intl.NumberFormat('pt-BR', { style: 'percent' });

const PATH_LABELS: Readonly<Record<SpendPath, string>> = {
    bank: 'Sincronização automática',
    pluggy: 'Sincronização automática',
    statement: 'Mandar o extrato',
    later: 'Depois'
};

const SPEND_PATH_TEXT_WITH_BANK: string =
    'Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.';

export const SPEND_PATH_TEXT_WITHOUT_BANK: string = 'Agora os gastos. Você pode mandar o extrato em OFX ou CSV, ou deixar para depois.';

const LATER_TEXT_WITH_BANK: string = 'Ok. Os gastos ficam ligados, vazios até você trazer o extrato ou ligar a sincronização automática.';

const LATER_TEXT_WITHOUT_BANK: string = 'Ok. Os gastos ficam ligados, vazios até você trazer o extrato.';

const BANK_SYNC_WORDS: RegExp = /sincroniz|open\s*finance|conex[ãa]o|conectar.*banco|ligar.*banco|pluggy/;

const PREFER_STATEMENT_CHIP: ScriptChip = {
    id: 'spendPath.statement',
    label: 'Prefiro mandar o extrato',
    quiet: true,
    action: { type: 'SPEND_PATH', path: 'statement' }
};

export const BANK_CONNECT_STEP_LABEL: string = 'Conectar o banco';

export const BANK_CONNECT_UNAVAILABLE_TEXT: string =
    'A sincronização automática está indisponível por enquanto. Vamos pelo extrato do banco.';

export const BANK_CONNECT_INTRO_PARAGRAPHS: readonly string[] = [
    'Escolha seu banco abaixo para trazer os gastos automaticamente pelo Open Finance. É só leitura: nada sai da sua conta.',
    'Na autorização no app do banco vai aparecer "Celcoin", que é a instituição que recebe a autorização. Quando terminar, volte para cá.'
];

export const BANK_CONNECT_INTRO_TEXT: string = BANK_CONNECT_INTRO_PARAGRAPHS.join('\n\n');

export const BANK_CONNECT_RETRY_TEXT: string =
    'Ainda não recebi a autorização do banco. Conclua no app do banco e volte aqui; se preferir, dá para mandar o extrato.';

export const BANK_CONNECTED_TEXT: string = 'Banco conectado. Os gastos aparecem aqui assim que chegarem.';

export const BANK_CONNECTED_SYSTEM_TEXT: string = 'Banco conectado pelo Open Finance.';

export const BANK_CONNECT_CARD: BankConnectCard = {
    type: 'bankConnect',
    institutions: 'GET /spending/connections/institutions',
    start: 'POST /spending/connections',
    check: 'POST /spending/connections/:id/check'
};

const BANK_CONNECT_STEPS: ReadonlySet<string> = new Set<string>([
    SPENDING_STEPS.bankConnect,
    LEGACY_SPENDING_STEPS.pluggySecret,
    LEGACY_SPENDING_STEPS.pluggyWidget,
    LEGACY_SPENDING_STEPS.pluggyRange
]);

type BankConnectedAction = Extract<SpendingAction, { type: BankConnectedActionType }>;

function outOfStep(turn: ScriptTurn, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
}

function percentOf(goalBps: GoalBps): string {
    return PERCENT.format(goalBps / BPS_PER_UNIT);
}

function isBankConnectedAction(action: ScriptAction): action is BankConnectedAction {
    return action.type === 'BANK_CONNECTED' || action.type === 'PLUGGY_CONNECTED' || action.type === 'CREDENTIALS_SAVED';
}

function isBankSpendPathChip(chip: ScriptChip): boolean {
    return chip.action.type === 'SPEND_PATH' && (chip.action.path === 'bank' || chip.action.path === 'pluggy');
}

function isBankConnectOnlyChip(chip: ScriptChip): boolean {
    return isBankSpendPathChip(chip) || chip.action.type === 'PLUGGY_RANGE' || isBankConnectedAction(chip.action);
}

function filterBankSpendPathChips(chips: readonly ScriptChip[], flow: ScriptFlow): readonly ScriptChip[] {
    if (flow.bankConnectionsEnabled) {
        return chips;
    }
    const filtered: ScriptChip[] = chips.filter((chip: ScriptChip): boolean => !isBankSpendPathChip(chip));
    return filtered.length > 0 ? filtered : spendPathChips(false);
}

function filterBankConnectChips(chips: readonly ScriptChip[], flow: ScriptFlow): readonly ScriptChip[] {
    if (flow.bankConnectionsEnabled) {
        return chips;
    }
    const filtered: ScriptChip[] = chips.filter((chip: ScriptChip): boolean => !isBankConnectOnlyChip(chip));
    return filtered.length > 0 ? filtered : [PREFER_STATEMENT_CHIP];
}

function spendPathChips(bankConnectionsEnabled: boolean): readonly ScriptChip[] {
    const base: ScriptChip[] = [
        { id: 'spendPath.statement', label: PATH_LABELS.statement, action: { type: 'SPEND_PATH', path: 'statement' } },
        { id: 'spendPath.later', label: PATH_LABELS.later, quiet: true, action: { type: 'SPEND_PATH', path: 'later' } }
    ];
    if (!bankConnectionsEnabled) {
        return base;
    }
    return [{ id: 'spendPath.bank', label: PATH_LABELS.bank, action: { type: 'SPEND_PATH', path: 'bank' } }, ...base];
}

function redirectToStatement(turn: ScriptTurn, flow: ScriptFlow): ScriptTurn {
    return flow.enter(say(turn, BANK_CONNECT_UNAVAILABLE_TEXT), SPENDING_STEPS.statementBank);
}

function spendPath(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'SPEND_PATH') {
        throw outOfStep(turn, action);
    }
    const preferred: boolean = action.path === 'statement' && BANK_CONNECT_STEPS.has(turn.state.step);
    const label: string = action.typed ?? (preferred ? PREFER_STATEMENT_CHIP.label : PATH_LABELS[action.path]);
    const answered: ScriptTurn = me(turn, label);
    if (action.path === 'later') {
        const noted: ScriptTurn = addPending(answered, SPENDING_PENDING.transactions);
        return toGoal(say(noted, flow.bankConnectionsEnabled ? LATER_TEXT_WITH_BANK : LATER_TEXT_WITHOUT_BANK), flow);
    }
    const next: string = action.path === 'statement' ? SPENDING_STEPS.statementBank : SPENDING_STEPS.bankConnect;
    return flow.enter(answered, next);
}

function bankConnected(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (!isBankConnectedAction(action)) {
        throw outOfStep(turn, action);
    }
    const connections: number = action.connections ?? 0;
    if (connections === 0 && !flow.bankConnectionsEnabled) {
        return redirectToStatement(turn, flow);
    }
    if (connections === 0) {
        return say(withState(turn, { step: SPENDING_STEPS.bankConnect }), BANK_CONNECT_RETRY_TEXT, {
            card: BANK_CONNECT_CARD,
            chips: [PREFER_STATEMENT_CHIP]
        });
    }
    const noted: ScriptTurn = sys(
        dropPending(withSpending(turn, { connections }), SPENDING_PENDING.transactions.key),
        BANK_CONNECTED_SYSTEM_TEXT
    );
    return toGoal(say(noted, BANK_CONNECTED_TEXT), flow);
}

function legacyPluggyRange(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PLUGGY_RANGE') {
        throw outOfStep(turn, action);
    }
    const connections: number = action.connections ?? 0;
    if (connections === 0) {
        return flow.enter(me(turn, 'Combinado'), SPENDING_STEPS.bankConnect);
    }
    const answered: ScriptTurn = dropPending(me(turn, 'Combinado'), SPENDING_PENDING.transactions.key);
    return toGoal(say(answered, BANK_CONNECTED_TEXT), flow);
}

function pickBank(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PICK_BANK') {
        throw outOfStep(turn, action);
    }
    const bank: BankId = action.bank;
    const answered: ScriptTurn = withSpending(me(turn, bankLabelOf(bank) ?? 'Outro banco'), { bank });
    return flow.enter(answered, SPENDING_STEPS.statement);
}

function goal(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'GOAL') {
        throw outOfStep(turn, action);
    }
    if (action.goalBps === null) {
        return flow.advance(say(me(turn, 'Sem meta por enquanto'), 'Ok, sem meta. Dá para definir depois em Gastos › Onde cortar.'));
    }
    const percent: string = percentOf(action.goalBps);
    const saved: ScriptTurn = emit(me(turn, `${percent} da renda`), { type: 'savingsGoal', goalBps: action.goalBps });
    return flow.advance(say(saved, `Meta de guardar ${percent} da renda por mês. Eu acompanho no resumo do mês.`));
}

function bankChips(): readonly ScriptChip[] {
    return BANKS.map((bank: { readonly id: BankId; readonly label: string }): ScriptChip => ({
        id: `banks.${bank.id}`,
        label: bank.label,
        ...(bank.id === OTHER_BANK ? { quiet: true } : {}),
        action: { type: 'PICK_BANK', bank: bank.id }
    }));
}

function goalChips(): readonly ScriptChip[] {
    const choices: ScriptChip[] = GOAL_CHOICES_BPS.map((goalBps: GoalBps): ScriptChip => ({
        id: `goal.${String(goalBps)}`,
        label: `${percentOf(goalBps)} da renda`,
        action: { type: 'GOAL', goalBps }
    }));
    return [...choices, { id: 'goal.none', label: 'Sem meta por enquanto', quiet: true, action: { type: 'GOAL', goalBps: null } }];
}

const SPEND_PATH_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.spendPath,
    label: 'Como trazer os gastos',
    enter: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn =>
        say(turn, flow.bankConnectionsEnabled ? SPEND_PATH_TEXT_WITH_BANK : SPEND_PATH_TEXT_WITHOUT_BANK, {
            chips: spendPathChips(flow.bankConnectionsEnabled)
        }),
    filterOffered: filterBankSpendPathChips,
    disabledText: SPEND_PATH_TEXT_WITHOUT_BANK,
    textIntent: (text: string, flow: ScriptFlow): ScriptAction | null =>
        !flow.bankConnectionsEnabled && BANK_SYNC_WORDS.test(text.toLowerCase()) ? { type: 'SPEND_PATH', path: 'bank', typed: text } : null,
    actions: { SPEND_PATH: spendPath }
};

const BANK_CONNECT_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.bankConnect,
    label: BANK_CONNECT_STEP_LABEL,
    offScriptCard: (flow: ScriptFlow): ScriptCard | undefined => (flow.bankConnectionsEnabled ? BANK_CONNECT_CARD : undefined),
    onOffScript: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn | null =>
        flow.bankConnectionsEnabled ? null : redirectToStatement(turn, flow),
    filterOffered: filterBankConnectChips,
    disabledText: BANK_CONNECT_UNAVAILABLE_TEXT,
    enter: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn =>
        flow.bankConnectionsEnabled
            ? say(turn, BANK_CONNECT_INTRO_PARAGRAPHS, { card: BANK_CONNECT_CARD, chips: [PREFER_STATEMENT_CHIP] })
            : redirectToStatement(turn, flow),
    actions: {
        BANK_CONNECTED: bankConnected,
        PLUGGY_CONNECTED: bankConnected,
        CREDENTIALS_SAVED: bankConnected,
        SPEND_PATH: spendPath
    }
};

const STATEMENT_BANK_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.statementBank,
    label: 'Banco do extrato',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(turn, 'De qual banco é o extrato? Se tiver mais de um, começa pelo principal.', { chips: bankChips() }),
    actions: { PICK_BANK: pickBank }
};

const GOAL_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.goal,
    label: 'Meta de economia',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            [
                'Última coisa dos gastos: quer uma meta de economia por mês?',
                'A meta é a parte da renda que você quer guardar. Eu mostro quanto falta e onde dá para cortar.'
            ],
            { chips: goalChips() }
        ),
    actions: { GOAL: goal }
};

function legacyBankConnectStep(key: string): ScriptStepDefinition {
    return {
        key,
        aliasOf: SPENDING_STEPS.bankConnect,
        label: BANK_CONNECT_STEP.label,
        enter: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn => flow.enter(turn, SPENDING_STEPS.bankConnect),
        actions: BANK_CONNECT_STEP.actions
    };
}

const LEGACY_PLUGGY_RANGE_STEP: ScriptStepDefinition = {
    key: LEGACY_SPENDING_STEPS.pluggyRange,
    label: BANK_CONNECT_STEP.label,
    onOffScript: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn | null =>
        flow.bankConnectionsEnabled ? null : redirectToStatement(turn, flow),
    filterOffered: filterBankConnectChips,
    disabledText: BANK_CONNECT_UNAVAILABLE_TEXT,
    enter: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn => flow.enter(turn, SPENDING_STEPS.bankConnect),
    resolveResume: (authorizedConnections: number): string =>
        authorizedConnections > 0 ? SPENDING_STEPS.goal : SPENDING_STEPS.bankConnect,
    actions: { PLUGGY_RANGE: legacyPluggyRange, SPEND_PATH: spendPath }
};

export const SPENDING_STEP_DEFINITIONS: readonly ScriptStepDefinition[] = [
    SPEND_PATH_STEP,
    BANK_CONNECT_STEP,
    STATEMENT_BANK_STEP,
    STATEMENT_STEP,
    GOAL_STEP,
    legacyBankConnectStep(LEGACY_SPENDING_STEPS.pluggySecret),
    legacyBankConnectStep(LEGACY_SPENDING_STEPS.pluggyWidget),
    LEGACY_PLUGGY_RANGE_STEP
];
