import type { StatementReading } from '../../../../statement-import/services/statement-file-intake.service';
import { moduleChips, NO_FILE_CHIP } from '../script-chips';
import { FileStep, replied, SCRIPT_FILE_FORMATS, ScriptFile, ScriptFileIntake, ScriptFileOutcome } from '../script-files';
import { switchOn } from '../script-modules';
import { isWelcomeStep, me, plural, say, sys, withState } from '../script-turn';
import { DONE_STEP, SCRIPT_MODULES, SCRIPT_STATUSES, ScriptCard, ScriptChip, ScriptFlow, ScriptState, ScriptTurn } from '../script.types';
import { narrateImport, periodText, withoutSpendingHolds, withSpending } from './spending-turn';
import { SPENDING_STEPS, SpendingConsent } from './spending.types';

const REVIEW_CHIPS: readonly ScriptChip[] = [
    { id: 'statement.confirm', label: 'Salvar nos gastos', action: { type: 'CONFIRM_STATEMENT' } },
    { id: 'statement.fix', label: 'Tem algo errado', quiet: true, action: { type: 'FIX_IMPORT' } }
];

const UNREADABLE: string = 'Não consegui ler esse arquivo, e nada foi salvo. Manda outro arquivo, ou o mesmo em outro formato.';

const UNREADABLE_TEXTS: Readonly<Record<string, string>> = {
    'imports.mapping_required':
        'Esse CSV não tem as colunas num formato que eu reconheço sozinha, e nada foi salvo. Manda o OFX, ou importa esse CSV em Gastos › Importar, onde dá para dizer qual coluna é o quê.',
    'imports.file_too_large': 'Esse extrato passa de 5 MB, o limite para extrato, e nada foi salvo. Tenta exportar um período menor.'
};

const NOT_A_STATEMENT: string =
    'Esse arquivo não parece um extrato de banco. Confere o passo a passo acima e manda o extrato em OFX ou CSV.';
const CONSENT_QUESTION: string = 'Permite o envio deste arquivo?';
const ENABLED_CONSENT_TEXT: string =
    'Esse arquivo eu leio com modelo de linguagem, por um serviço da Vercel. As descrições das transações vão junto, então podem aparecer nomes de lojas e de pessoas.';

const DIRECT_FORMATS: ReadonlySet<string> = new Set([SCRIPT_FILE_FORMATS.ofx, SCRIPT_FILE_FORMATS.bankCsv]);
const READ_FORMATS: ReadonlySet<string> = new Set([...DIRECT_FORMATS, SCRIPT_FILE_FORMATS.model]);
const MINOR_UNIT_BASE: number = 10;
const DEFAULT_FRACTION_DIGITS: number = 2;

function consentText(name: string): string {
    return `Esse arquivo (${name}) não é OFX nem CSV, que eu leio direto. Consigo ler mesmo assim com um modelo de linguagem, por um serviço da Vercel. As descrições das transações vão junto, então podem aparecer nomes de lojas e de pessoas. Te mostro o que eu vi e só salvo se você confirmar.`;
}

function moneyText(minor: number, currency: string): string {
    const format: Intl.NumberFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency });
    const digits: number = format.resolvedOptions().maximumFractionDigits ?? DEFAULT_FRACTION_DIGITS;
    return format.format(minor / MINOR_UNIT_BASE ** digits);
}

function consentHeld(state: ScriptState, file: ScriptFile): SpendingConsent | null {
    const held: SpendingConsent | null = state.spending.consent;
    const matches: boolean = file.modelConsent && held !== null && held.sha256 === file.sha256 && held.step === state.step;
    return matches ? held : null;
}

function askConsent(turn: ScriptTurn, file: ScriptFile, text: string): ScriptTurn {
    const held: ScriptTurn = withSpending(turn, { review: null, consent: { sha256: file.sha256, step: turn.state.step } });
    return say(held, [text, CONSENT_QUESTION], {
        card: { type: 'consent', fileName: file.name, resend: { modelConsent: true } },
        chips: [
            { id: 'consent.allow', label: 'Permitir este envio', action: { type: 'CONSENT', allow: true } },
            { id: 'consent.deny', label: 'Não enviar', quiet: true, action: { type: 'CONSENT', allow: false } }
        ]
    });
}

function remarksOf(reading: StatementReading): string[] {
    if (reading.pagesNotRead === 0) {
        return [];
    }
    return [
        `${plural(reading.pagesNotRead, 'página ficou', 'páginas ficaram')} sem leitura; se faltar alguma transação, manda essa parte de novo.`
    ];
}

function reviewCardOf(reading: StatementReading): ScriptCard {
    return {
        type: 'review',
        module: SCRIPT_MODULES.spending,
        previewId: reading.previewId,
        expiresAt: reading.expiresAt,
        transactions: reading.transactions,
        periodStart: reading.periodStart,
        periodEnd: reading.periodEnd,
        currency: reading.currency,
        outflowMinor: reading.outflowMinor,
        inflowMinor: reading.inflowMinor,
        pagesNotRead: reading.pagesNotRead,
        sample: reading.sample
    };
}

function showReview(turn: ScriptTurn, reading: StatementReading): ScriptTurn {
    const totals: string = `com ${moneyText(reading.outflowMinor, reading.currency)} de saídas e ${moneyText(reading.inflowMinor, reading.currency)} de entradas`;
    const intro: string = `Foi isso que eu vi no arquivo: ${plural(reading.transactions, 'transação', 'transações')}${periodText(reading.periodStart, reading.periodEnd)}, ${totals}. Confere antes de eu salvar nos gastos.`;
    const review: ScriptTurn = withSpending(turn, {
        consent: null,
        review: { previewId: reading.previewId, transactions: reading.transactions, suggestedAccountId: reading.suggestedAccountId }
    });
    return say(review, [intro, ...remarksOf(reading)], { card: reviewCardOf(reading), chips: REVIEW_CHIPS });
}

function unreadable(turn: ScriptTurn, reason: string): ScriptTurn {
    return say(withoutSpendingHolds(turn), UNREADABLE_TEXTS[reason] ?? UNREADABLE, { chips: [NO_FILE_CHIP] });
}

function settle(turn: ScriptTurn, outcome: ScriptFileOutcome, flow: ScriptFlow): ScriptTurn {
    if (outcome.module !== SCRIPT_MODULES.spending) {
        return unreadable(turn, 'module');
    }
    const result: Extract<ScriptFileOutcome, { module: 'spending' }>['result'] = outcome.result;
    if (result.kind === 'unreadable') {
        return unreadable(turn, result.reason);
    }
    if (result.kind === 'imported') {
        return narrateImport(turn, result.imported, flow);
    }
    return result.reading.transactions === 0 ? unreadable(turn, 'empty') : showReview(turn, result.reading);
}

function readThen(turn: ScriptTurn, outcome: ScriptFileOutcome | null, consent: boolean, flow: ScriptFlow): FileStep {
    if (outcome === null) {
        return { kind: 'read', module: SCRIPT_MODULES.spending, consent };
    }
    return replied(settle(turn, outcome, flow));
}

function atStep(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep {
    if (consentHeld(turn.state, file) !== null) {
        return readThen(withSpending(me(turn, 'Permitir este envio'), { consent: null }), outcome, true, flow);
    }
    if (DIRECT_FORMATS.has(file.format)) {
        return readThen(me(turn, file.name), outcome, false, flow);
    }
    if (file.format === SCRIPT_FILE_FORMATS.model) {
        return replied(askConsent(me(turn, file.name), file, consentText(file.name)));
    }
    return replied(say(withoutSpendingHolds(me(turn, file.name)), NOT_A_STATEMENT, { chips: [NO_FILE_CHIP] }));
}

function atWelcome(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep | null {
    if (!DIRECT_FORMATS.has(file.format)) {
        return null;
    }
    if (outcome === null) {
        return { kind: 'read', module: SCRIPT_MODULES.spending, consent: false };
    }
    const received: ScriptTurn = me(turn, file.name);
    if (outcome.module === SCRIPT_MODULES.spending && outcome.result.kind === 'unreadable') {
        return replied(say(received, UNREADABLE_TEXTS[outcome.result.reason] ?? UNREADABLE, { chips: moduleChips(true) }));
    }
    const enabled: ScriptTurn = withState(switchOn(received, SCRIPT_MODULES.spending), { plan: [], step: SPENDING_STEPS.statement });
    const noted: ScriptTurn = sys(enabled, 'Gastos ligado pelo arquivo. Investimentos fica desligado; dá para ligar depois.');
    return replied(settle(noted, outcome, flow));
}

function enabledAt(turn: ScriptTurn): ScriptTurn {
    const state: ScriptState = turn.state;
    const running: readonly string[] =
        state.status === SCRIPT_STATUSES.active && !isWelcomeStep(state.step) && state.step !== DONE_STEP ? [state.step] : [];
    const later: readonly string[] = state.plan.filter((planned: string): boolean => planned !== SPENDING_STEPS.goal);
    const on: ScriptTurn = switchOn(me(turn, 'Ligar Gastos e ler'), SCRIPT_MODULES.spending);
    return withState(on, { status: SCRIPT_STATUSES.active, step: SPENDING_STEPS.statement, plan: [...running, ...later] });
}

function enable(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, flow: ScriptFlow): FileStep {
    if (DIRECT_FORMATS.has(file.format)) {
        return readThen(enabledAt(turn), outcome, false, flow);
    }
    return replied(askConsent(enabledAt(turn), file, ENABLED_CONSENT_TEXT));
}

export const SPENDING_FILE_INTAKE: ScriptFileIntake = {
    module: SCRIPT_MODULES.spending,
    steps: new Set([SPENDING_STEPS.statement]),
    owns: (file: ScriptFile): boolean => DIRECT_FORMATS.has(file.format),
    reads: (file: ScriptFile): boolean => READ_FORMATS.has(file.format),
    atStep,
    atWelcome,
    enable
};
