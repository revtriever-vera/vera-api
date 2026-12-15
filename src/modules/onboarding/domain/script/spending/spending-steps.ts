import { guideViewOf } from '../guides/download-guide';
import { PLUGGY_GUIDE } from '../guides/bank-guides';
import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { addPending, dropPending, emit, me, moneyText, plural, say, sys } from '../script-turn';
import { ScriptAction, ScriptCard, ScriptChip, ScriptFlow, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { STATEMENT_STEP } from './spending-file-steps';
import { bankLabelOf, toGoal, withSpending } from './spending-turn';
import { BANKS, BankId, GOAL_CHOICES_BPS, GoalBps, OTHER_BANK, SPENDING_PENDING, SPENDING_STEPS, SpendPath } from './spending.types';

const BPS_PER_UNIT: number = 10_000;
const INCOME_CURRENCY: string = 'BRL';
const PERCENT: Intl.NumberFormat = new Intl.NumberFormat('pt-BR', { style: 'percent' });

const PATH_LABELS: Readonly<Record<SpendPath, string>> = {
    pluggy: 'Sincronização automática',
    statement: 'Mandar o extrato',
    later: 'Depois'
};

const PREFER_STATEMENT_CHIP: ScriptChip = {
    id: 'spendPath.statement',
    label: 'Prefiro mandar o extrato',
    quiet: true,
    action: { type: 'SPEND_PATH', path: 'statement' }
};

const CREDENTIALS_CARD: ScriptCard = {
    type: 'credentials',
    provider: 'pluggy',
    guide: guideViewOf(PLUGGY_GUIDE),
    submit: 'PUT /spending/connections/credentials'
};

const PLUGGY_CONNECT_CARD: ScriptCard = {
    type: 'pluggyConnect',
    connector: 'MeuPluggy',
    token: 'POST /spending/connections/connect-token',
    result: 'POST /spending/connections/connect-result'
};

function outOfStep(turn: ScriptTurn, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
}

function percentOf(goalBps: GoalBps): string {
    return PERCENT.format(goalBps / BPS_PER_UNIT);
}

function spendPath(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'SPEND_PATH') {
        throw outOfStep(turn, action);
    }
    const preferred: boolean = action.path === 'statement' && turn.state.step === SPENDING_STEPS.pluggySecret;
    const answered: ScriptTurn = me(turn, preferred ? PREFER_STATEMENT_CHIP.label : PATH_LABELS[action.path]);
    if (action.path === 'later') {
        const noted: ScriptTurn = addPending(answered, SPENDING_PENDING.transactions);
        return toGoal(
            say(
                noted,
                'Ok. Os gastos ficam ligados: dá para lançar um gasto à mão ou pelo copiloto, importar um extrato ou ligar a sincronização automática quando quiser.'
            ),
            flow
        );
    }
    return flow.enter(answered, action.path === 'pluggy' ? SPENDING_STEPS.pluggySecret : SPENDING_STEPS.statementBank);
}

function credentialsSaved(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'CREDENTIALS_SAVED') {
        throw outOfStep(turn, action);
    }
    if (action.saved !== true) {
        return say(
            turn,
            [
                'Ainda não encontrei chaves válidas para a sincronização automática.',
                'Cola o Client ID e o Client Secret no cartão abaixo. Confere se copiou o Client Secret inteiro. Ele só aparece uma vez no painel. Se perdeu, gera outro.'
            ],
            { card: { ...CREDENTIALS_CARD, retry: true }, chips: [PREFER_STATEMENT_CHIP] }
        );
    }
    return flow.enter(me(turn, 'Chaves da sincronização automática salvas'), SPENDING_STEPS.pluggyWidget);
}

function pluggyConnected(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PLUGGY_CONNECTED') {
        throw outOfStep(turn, action);
    }
    const connections: number = action.connections ?? 0;
    if (connections === 0) {
        return say(
            turn,
            'Ainda não encontrei nenhum banco conectado. Abre a janela de novo e entra com a conta que você usou para conectar os bancos. Se preferir, manda o extrato.',
            { card: PLUGGY_CONNECT_CARD, chips: [{ ...PREFER_STATEMENT_CHIP, label: PATH_LABELS.statement }] }
        );
    }
    const noted: ScriptTurn = sys(
        withSpending(turn, { connections }),
        `A Vera recebeu ${plural(connections, 'conexão', 'conexões')} pelo Open Finance.`
    );
    return flow.enter(noted, SPENDING_STEPS.pluggyRange);
}

function pluggyRange(turn: ScriptTurn, _action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    const answered: ScriptTurn = dropPending(me(turn, 'Combinado'), SPENDING_PENDING.transactions.key);
    return toGoal(say(answered, 'As transações aparecem aqui conforme o banco responde, em alguns minutos.'), flow);
}

function pickBank(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'PICK_BANK') {
        throw outOfStep(turn, action);
    }
    const bank: BankId = action.bank;
    const answered: ScriptTurn = withSpending(me(turn, bankLabelOf(bank) ?? 'Outro banco'), { bank });
    return flow.enter(answered, SPENDING_STEPS.statement);
}

function incomeText(incomeMinor: number): string {
    return moneyText(incomeMinor, INCOME_CURRENCY);
}

function goalAnswerOf(goalBps: GoalBps | null, incomeMinor: number | null): string {
    const income: string = incomeMinor === null ? '' : ` · renda de ${incomeText(incomeMinor)}`;
    return goalBps === null ? `Sem meta por enquanto${income}` : `${percentOf(goalBps)} da renda${income}`;
}

function goalReplyOf(goalBps: GoalBps | null, incomeMinor: number | null): string {
    if (goalBps === null && incomeMinor === null) {
        return 'Ok, sem meta. Dá para definir depois em Gastos › Onde cortar.';
    }
    if (goalBps === null) {
        return `Ok, sem meta. Anotei a renda de ${incomeText(incomeMinor ?? 0)} por mês; a meta dá para definir depois em Gastos › Onde cortar.`;
    }
    const percent: string = percentOf(goalBps);
    if (incomeMinor === null) {
        return `Meta de guardar ${percent} da renda por mês. Eu acompanho no resumo do mês.`;
    }
    const goalMinor: number = Math.round((incomeMinor * goalBps) / BPS_PER_UNIT);
    return `Meta de guardar ${percent} da renda por mês: ${incomeText(goalMinor)} dos ${incomeText(incomeMinor)}. Eu acompanho no resumo do mês.`;
}

function goal(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'GOAL') {
        throw outOfStep(turn, action);
    }
    const { goalBps, incomeMinor } = action;
    const answered: ScriptTurn = me(turn, goalAnswerOf(goalBps, incomeMinor));
    const saved: ScriptTurn =
        goalBps === null && incomeMinor === null ? answered : emit(answered, { type: 'savingsGoal', goalBps, incomeMinor });
    return flow.advance(say(saved, goalReplyOf(goalBps, incomeMinor)));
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
        action: { type: 'GOAL', goalBps, incomeMinor: null }
    }));
    return [
        ...choices,
        { id: 'goal.none', label: 'Sem meta por enquanto', quiet: true, action: { type: 'GOAL', goalBps: null, incomeMinor: null } }
    ];
}

const SPEND_PATH_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.spendPath,
    label: 'Como trazer os gastos',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            'Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.',
            {
                chips: [
                    { id: 'spendPath.pluggy', label: PATH_LABELS.pluggy, action: { type: 'SPEND_PATH', path: 'pluggy' } },
                    { id: 'spendPath.statement', label: PATH_LABELS.statement, action: { type: 'SPEND_PATH', path: 'statement' } },
                    { id: 'spendPath.later', label: PATH_LABELS.later, quiet: true, action: { type: 'SPEND_PATH', path: 'later' } }
                ]
            }
        ),
    actions: { SPEND_PATH: spendPath }
};

const PLUGGY_SECRET_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.pluggySecret,
    label: 'Chaves da sincronização automática',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            'Com a sincronização automática pelo Open Finance, eu só leio os dados. Não posso movimentar seu dinheiro. Segue o passo a passo e cola as chaves no cartão abaixo.',
            { card: CREDENTIALS_CARD, chips: [PREFER_STATEMENT_CHIP] }
        ),
    actions: { CREDENTIALS_SAVED: credentialsSaved, SPEND_PATH: spendPath }
};

const PLUGGY_WIDGET_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.pluggyWidget,
    label: 'Conectar bancos pelo Open Finance',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            [
                'Testei as chaves e guardei as duas cifradas. Está tudo certo.',
                'Agora abre a janela aqui mesmo e entra com a conta que você usou para conectar os bancos. Eu busco as conexões sem você precisar copiar nada.'
            ],
            { card: PLUGGY_CONNECT_CARD, chips: [{ ...PREFER_STATEMENT_CHIP, label: PATH_LABELS.statement }] }
        ),
    actions: { PLUGGY_CONNECTED: pluggyConnected, SPEND_PATH: spendPath }
};

const PLUGGY_RANGE_STEP: ScriptStepDefinition = {
    key: SPENDING_STEPS.pluggyRange,
    label: 'Período dos gastos',
    enter: (turn: ScriptTurn): ScriptTurn =>
        say(
            turn,
            [
                `Recebi ${plural(turn.state.spending.connections, 'conexão', 'conexões')}.`,
                'Na primeira sincronização eu trago o histórico que o banco liberar; depois, atualizo sozinha.'
            ],
            { chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }] }
        ),
    actions: { PLUGGY_RANGE: pluggyRange }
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
                'A meta é a parte da renda que você quer guardar. Se disser quanto ganha por mês, eu já mostro a meta em reais, mesmo antes do extrato.'
            ],
            { card: { type: 'income', currency: INCOME_CURRENCY }, chips: goalChips() }
        ),
    actions: { GOAL: goal }
};

export const SPENDING_STEP_DEFINITIONS: readonly ScriptStepDefinition[] = [
    SPEND_PATH_STEP,
    PLUGGY_SECRET_STEP,
    PLUGGY_WIDGET_STEP,
    PLUGGY_RANGE_STEP,
    STATEMENT_BANK_STEP,
    STATEMENT_STEP,
    GOAL_STEP
];
