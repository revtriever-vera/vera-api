import { moduleChips, NO_FILE_CHIP } from '../script-chips';
import { FileStep, replied, SCRIPT_FILE_FORMATS, ScriptFile, ScriptFileIntake, ScriptFileOutcome } from '../script-files';
import { switchOn } from '../script-modules';
import { isRunningStep, me, say, sys, withState } from '../script-turn';
import { SCRIPT_MODULES, SCRIPT_STATUSES, ScriptChip, ScriptState, ScriptTurn } from '../script.types';
import { ReviewSource, showReview } from './portfolio-review';
import { withoutHolds, withPortfolio } from './portfolio-turn';
import { ConsentOrigin, PORTFOLIO_STEPS, PortfolioConsent, REVIEW_ORIGINS } from './portfolio.types';

type FileRule = (turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null) => FileStep;

const STEP_CHIPS: readonly ScriptChip[] = [NO_FILE_CHIP];
const POSITION_ONLY: string =
    'Esse é o relatório de Posição. Ele serve para conferir, mas não monta a carteira: preciso da Negociação e da Movimentação.';
const UNREADABLE: string = 'Não consegui ler esse arquivo, e nada foi salvo. Manda outro arquivo, ou o mesmo em outro formato.';
const NOTHING_NEW: string =
    'Li o arquivo, mas não achei nada novo para salvar: as operações já estão na carteira ou não casam com um ativo que eu conheço.';
const NOT_RECOGNIZED: string = 'Não reconheci esse arquivo. Confere o passo a passo acima e manda de novo.';
const CONSENT_QUESTION: string = 'Permite o envio deste arquivo?';

const CONSENT_TEXTS: Readonly<Record<ConsentOrigin, (name: string) => string>> = {
    note: (name: string): string =>
        `Esse arquivo (${name}) não é o Excel da B3, que eu leio direto. Consigo ler mesmo assim com um modelo de linguagem, por um serviço da Vercel: te mostro as operações que eu encontrar e só salvo se você confirmar. Para a carteira completa, o Excel continua sendo o melhor caminho.`,
    foreign: (): string =>
        'Para ler esse extrato, eu envio o arquivo a um modelo de linguagem, por um serviço da Vercel. Nome do titular, documento e número da conta vão mascarados quando o arquivo tem texto; numa imagem, podem aparecer.',
    cryptoPrint: (): string =>
        'Para ler esse arquivo, eu envio ele a um modelo de linguagem, por um serviço da Vercel. Endereços de carteira que aparecerem vão junto; seed e chave privada nunca devem estar no arquivo.'
};

const ENABLED_CONSENT_TEXT: string =
    'Esse arquivo eu leio com modelo de linguagem, por um serviço da Vercel. Dados de identificação vão mascarados no texto.';

function consentHeld(state: ScriptState, file: ScriptFile): PortfolioConsent | null {
    const held: PortfolioConsent | null = state.portfolio.consent;
    const matches: boolean = file.modelConsent && held !== null && held.sha256 === file.sha256 && held.step === state.step;
    return matches ? held : null;
}

function askConsent(turn: ScriptTurn, file: ScriptFile, origin: ConsentOrigin, text: string): ScriptTurn {
    const held: ScriptTurn = withPortfolio(turn, { review: null, consent: { sha256: file.sha256, step: turn.state.step, origin } });
    return say(held, [text, CONSENT_QUESTION], {
        card: { type: 'consent', fileName: file.name, resend: { modelConsent: true } },
        chips: [
            { id: 'consent.allow', label: 'Permitir este envio', action: { type: 'CONSENT', allow: true } },
            { id: 'consent.deny', label: 'Não enviar', quiet: true, action: { type: 'CONSENT', allow: false } }
        ]
    });
}

function onlyPosition(source: ReviewSource): boolean {
    return (
        source.origin === REVIEW_ORIGINS.b3 &&
        source.b3Reports.length > 0 &&
        source.b3Reports.every((kind: string): boolean => kind === 'position')
    );
}

function settle(turn: ScriptTurn, outcome: ScriptFileOutcome, source: ReviewSource): ScriptTurn {
    if (outcome.module !== SCRIPT_MODULES.portfolio) {
        return say(withoutHolds(turn), UNREADABLE, { chips: STEP_CHIPS });
    }
    const result: Extract<ScriptFileOutcome, { module: 'portfolio' }>['result'] = outcome.result;
    if (result.kind === 'unreadable') {
        return say(withoutHolds(turn), UNREADABLE, { chips: STEP_CHIPS });
    }
    if (onlyPosition(source)) {
        return say(withoutHolds(turn), POSITION_ONLY, { chips: STEP_CHIPS });
    }
    const usable: number = result.reading.operations - result.reading.blocked - result.reading.duplicates;
    if (usable <= 0) {
        return say(withoutHolds(turn), NOTHING_NEW, { chips: STEP_CHIPS });
    }
    return showReview(turn, result.reading, source);
}

function readThen(turn: ScriptTurn, outcome: ScriptFileOutcome | null, consent: boolean, source: ReviewSource): FileStep {
    if (outcome === null) {
        return { kind: 'read', module: SCRIPT_MODULES.portfolio, consent };
    }
    return replied(settle(turn, outcome, source));
}

function direct(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null, origin: ReviewSource['origin']): FileStep {
    return readThen(me(turn, file.name), outcome, false, { origin, b3Reports: file.b3Reports });
}

function notFit(turn: ScriptTurn, file: ScriptFile, text: string = NOT_RECOGNIZED): FileStep {
    return replied(say(withoutHolds(me(turn, file.name)), text, { chips: STEP_CHIPS }));
}

function byModel(
    turn: ScriptTurn,
    file: ScriptFile,
    outcome: ScriptFileOutcome | null,
    origin: ConsentOrigin,
    text: string = CONSENT_TEXTS[origin](file.name)
): FileStep {
    if (file.useAccountConsent) {
        return readThen(turn, outcome, false, { origin, b3Reports: [] });
    }
    return replied(askConsent(turn, file, origin, text));
}

const B3_RULE: FileRule = (turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep => {
    if (file.format === SCRIPT_FILE_FORMATS.b3) {
        return direct(turn, file, outcome, REVIEW_ORIGINS.b3);
    }
    return file.format === SCRIPT_FILE_FORMATS.model
        ? byModel(me(turn, file.name), file, outcome, REVIEW_ORIGINS.note)
        : notFit(turn, file);
};

const STEP_RULES: Readonly<Record<string, FileRule>> = {
    [PORTFOLIO_STEPS.b3File]: B3_RULE,
    [PORTFOLIO_STEPS.b3Movement]: B3_RULE,
    [PORTFOLIO_STEPS.extFile]: (turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep =>
        file.format === SCRIPT_FILE_FORMATS.model
            ? byModel(me(turn, file.name), file, outcome, REVIEW_ORIGINS.foreign)
            : notFit(turn, file),
    [PORTFOLIO_STEPS.cryptoFile]: (turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep =>
        file.format === SCRIPT_FILE_FORMATS.cryptoCsv
            ? direct(turn, file, outcome, REVIEW_ORIGINS.crypto)
            : notFit(turn, file, 'Para cripto, preciso do CSV exportado da exchange.'),
    [PORTFOLIO_STEPS.cryptoPrint]: (turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep => {
        if (file.format === SCRIPT_FILE_FORMATS.cryptoCsv) {
            return direct(turn, file, outcome, REVIEW_ORIGINS.crypto);
        }
        return file.format === SCRIPT_FILE_FORMATS.model
            ? byModel(me(turn, file.name), file, outcome, REVIEW_ORIGINS.cryptoPrint)
            : notFit(turn, file);
    }
};

function atStep(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep {
    const held: PortfolioConsent | null = consentHeld(turn.state, file);
    if (held !== null) {
        const answered: ScriptTurn = withPortfolio(me(turn, 'Permitir este envio'), { consent: null });
        return readThen(answered, outcome, true, { origin: held.origin, b3Reports: [] });
    }
    const rule: FileRule | undefined = STEP_RULES[turn.state.step];
    return rule === undefined ? notFit(turn, file) : rule(turn, file, outcome);
}

function atWelcome(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep | null {
    if (file.format !== SCRIPT_FILE_FORMATS.b3) {
        return null;
    }
    if (outcome === null) {
        return { kind: 'read', module: SCRIPT_MODULES.portfolio, consent: false };
    }
    const received: ScriptTurn = me(turn, file.name);
    if (outcome.result.kind === 'unreadable') {
        return replied(say(received, UNREADABLE, { chips: moduleChips(true) }));
    }
    const enabled: ScriptTurn = withState(switchOn(received, SCRIPT_MODULES.portfolio), {
        plan: [PORTFOLIO_STEPS.target],
        step: PORTFOLIO_STEPS.b3File
    });
    const noted: ScriptTurn = sys(enabled, 'Investimentos ligado pelo arquivo. Gastos fica desligado; dá para ligar depois.');
    return replied(settle(noted, outcome, { origin: REVIEW_ORIGINS.b3, b3Reports: file.b3Reports }));
}

function enabledAt(turn: ScriptTurn, step: string): ScriptTurn {
    const state: ScriptState = turn.state;
    const running: readonly string[] = isRunningStep(state) ? [state.step] : [];
    const later: readonly string[] = state.plan.filter((planned: string): boolean => planned !== PORTFOLIO_STEPS.target);
    const on: ScriptTurn = switchOn(me(turn, 'Ligar Investimentos e ler'), SCRIPT_MODULES.portfolio);
    return withState(on, { status: SCRIPT_STATUSES.active, step, plan: [PORTFOLIO_STEPS.target, ...running, ...later] });
}

function enable(turn: ScriptTurn, file: ScriptFile, outcome: ScriptFileOutcome | null): FileStep {
    if (file.format === SCRIPT_FILE_FORMATS.b3) {
        return readThen(enabledAt(turn, PORTFOLIO_STEPS.b3File), outcome, false, { origin: REVIEW_ORIGINS.b3, b3Reports: file.b3Reports });
    }
    if (file.format === SCRIPT_FILE_FORMATS.cryptoCsv) {
        return readThen(enabledAt(turn, PORTFOLIO_STEPS.cryptoFile), outcome, false, { origin: REVIEW_ORIGINS.crypto, b3Reports: [] });
    }
    return byModel(enabledAt(turn, PORTFOLIO_STEPS.extFile), file, outcome, REVIEW_ORIGINS.foreign, ENABLED_CONSENT_TEXT);
}

const OWNED_FORMATS: ReadonlySet<string> = new Set([SCRIPT_FILE_FORMATS.b3, SCRIPT_FILE_FORMATS.cryptoCsv, SCRIPT_FILE_FORMATS.model]);

export const PORTFOLIO_FILE_INTAKE: ScriptFileIntake = {
    module: SCRIPT_MODULES.portfolio,
    steps: new Set(Object.keys(STEP_RULES)),
    owns: (file: ScriptFile): boolean => OWNED_FORMATS.has(file.format),
    reads: (file: ScriptFile): boolean => OWNED_FORMATS.has(file.format),
    atStep,
    atWelcome,
    enable
};
