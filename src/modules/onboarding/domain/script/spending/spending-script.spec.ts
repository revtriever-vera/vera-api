import { describe, expect, it } from 'vitest';
import type { StatementImported, StatementReading } from '../../../../statement-import/services/statement-file-intake.service';
import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { ONBOARDING_FILES, ONBOARDING_SCRIPT } from '../onboarding-steps';
import { FileStep, ScriptFile, ScriptFileOutcome } from '../script-files';
import { ScriptAction, ScriptCapabilities, ScriptCard, ScriptEffect, ScriptMessage, ScriptState, ScriptTurn } from '../script.types';
import { BANK_CONNECT_CARD, BANK_CONNECT_UNAVAILABLE_TEXT } from './spending-steps';
import { BANK_IDS, LEGACY_SPENDING_STEPS, SPENDING_STEPS } from './spending.types';

type Move =
    | { readonly action: ScriptAction }
    | { readonly file: ScriptFile; readonly outcome?: ScriptFileOutcome; readonly expectRead?: { readonly consent: boolean } };

interface Run {
    readonly state: ScriptState;
    readonly log: ScriptMessage[];
    readonly effects: ScriptEffect[];
    readonly reads: { readonly module: string; readonly consent: boolean }[];
}

const OFX: ScriptFile = file('extrato-nubank-set-nov.ofx', 'ofx');
const BANK_CSV: ScriptFile = file('extrato-generico.csv', 'bank_csv');
const STATEMENT_PDF: ScriptFile = file('extrato-itau-out.pdf', 'model');
const NEGOTIATION: ScriptFile = { ...file('negociacao-b3-2019-11-a-2026-11.xlsx', 'b3'), b3Reports: ['negotiation'] };
const POSITION: ScriptFile = { ...file('posicao-b3-2026-11-28.xlsx', 'b3'), b3Reports: ['position'] };

const ONLY_SPENDING: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: false, spending: true };
const ONLY_PORTFOLIO: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: true, spending: false };
const BOTH: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: true, spending: true };
const BY_STATEMENT: ScriptAction = { type: 'SPEND_PATH', path: 'statement' };
const REVIEW_LATER: ScriptAction = { type: 'REVIEW_UNCATEGORIZED', now: false };
const NO_GOAL: ScriptAction = { type: 'GOAL', goalBps: null };

function file(name: string, format: ScriptFile['format']): ScriptFile {
    return { name, sha256: `sha-${name}`, format, b3Reports: [], modelConsent: false, enableModule: null };
}

function importedOf(overrides: Partial<StatementImported> = {}): StatementImported {
    return {
        importId: '0190c0de-0000-7000-8000-0000000000a1',
        accountId: '0190c0de-0000-7000-8000-0000000000a3',
        accountName: 'Nubank',
        inserted: 84,
        duplicates: 0,
        uncategorized: 12,
        periodStart: '2026-09-01',
        periodEnd: '2026-11-27',
        ...overrides
    };
}

function imported(overrides: Partial<StatementImported> = {}): ScriptFileOutcome {
    return { module: 'spending', result: { kind: 'imported', imported: importedOf(overrides) } };
}

function readingOf(overrides: Partial<StatementReading> = {}): ScriptFileOutcome {
    return {
        module: 'spending',
        result: {
            kind: 'read',
            reading: {
                previewId: '0190c0de-0000-7000-8000-0000000000b2',
                expiresAt: '2026-11-28T15:30:00.000Z',
                transactions: 84,
                periodStart: '2026-09-01',
                periodEnd: '2026-11-27',
                currency: 'BRL',
                uncategorized: null,
                inflowMinor: 1250000,
                outflowMinor: 941237,
                pagesNotRead: 0,
                suggestedAccountId: null,
                institution: null,
                numberLast4: null,
                alreadyImportedAt: null,
                sample: [],
                ...overrides
            }
        }
    };
}

function play(moves: readonly Move[], capabilities: ScriptCapabilities = { bankConnectionsEnabled: true }): Run {
    const first: ScriptTurn = ONBOARDING_SCRIPT.initial('Marina');
    const run: { state: ScriptState; log: ScriptMessage[]; effects: ScriptEffect[]; reads: { module: string; consent: boolean }[] } = {
        state: first.state,
        log: [...first.messages],
        effects: [],
        reads: []
    };
    for (const move of moves) {
        const turn: ScriptTurn =
            'action' in move ? ONBOARDING_SCRIPT.reduce(run.state, move.action, capabilities) : received(run, move, capabilities);
        run.state = turn.state;
        run.log.push(...turn.messages);
        run.effects.push(...turn.effects);
    }
    return run;
}

function received(
    run: Pick<Run, 'state' | 'reads'>,
    move: Extract<Move, { file: ScriptFile }>,
    capabilities: ScriptCapabilities = { bankConnectionsEnabled: true }
): ScriptTurn {
    const first: FileStep = ONBOARDING_FILES.receive(run.state, move.file, null, capabilities);
    if (first.kind === 'turn') {
        expect(move.expectRead).toBeUndefined();
        return first.turn;
    }
    expect({ consent: first.consent }).toEqual(move.expectRead);
    run.reads.push({ module: first.module, consent: first.consent });
    const second: FileStep = ONBOARDING_FILES.receive(run.state, move.file, move.outcome ?? imported(), capabilities);
    if (second.kind === 'read') {
        throw new Error('the script asked to read twice');
    }
    return second.turn;
}

function texts(messages: readonly ScriptMessage[]): string[] {
    return messages.map((message: ScriptMessage): string => `${message.role}: ${message.text.split('\n\n')[0] ?? ''}`);
}

function chipIds(message: ScriptMessage | undefined): string[] {
    return (message?.payload.chips ?? []).map((chip: { id: string }): string => chip.id);
}

function pendingKeys(state: ScriptState): string[] {
    return state.pending.map((item: { key: string }): string => item.key);
}

function cardOf(message: ScriptMessage | undefined): ScriptCard | undefined {
    return message?.payload.card;
}

describe('roteiro de gastos (roteiros guiados do protótipo)', () => {
    it('Só gastos: extrato do Nubank em OFX, lido direto, com as transações sem categoria para revisar depois', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } },
            { file: OFX, expectRead: { consent: false } },
            { action: REVIEW_LATER },
            { action: { type: 'GOAL', goalBps: 2000 } },
            { action: { type: 'GO_DASHBOARD' } }
        ]);

        expect(texts(run.log.slice(1))).toEqual([
            'person: Meus gastos',
            'vera: Fechado. Investimentos fica desligado por enquanto; dá para ligar em Configurações › Módulos, ou é só me pedir aqui.',
            'vera: Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.',
            'person: Mandar o extrato',
            'vera: De qual banco é o extrato? Se tiver mais de um, começa pelo principal.',
            'person: Nubank',
            'vera: Manda o extrato. OFX ou CSV eu leio direto; se só tiver PDF ou print, manda também que eu leio de outro jeito.',
            'person: extrato-nubank-set-nov.ofx',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Nubank.',
            'person: Revisar depois',
            'vera: Ok, deixo anotado.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?',
            'person: 20% da renda',
            'vera: Meta de guardar 20% da renda por mês. Eu acompanho no resumo do mês.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:',
            'person: Ir para o painel',
            'system: A pessoa vai para a Visão geral. O que ficou pendente aparece num cartão "Continuar configuração".'
        ]);
        expect(run.log[9]?.text.split('\n\n')[1]).toBe(
            'Separei por categoria; 12 ficaram sem categoria porque a descrição não diz o que é.'
        );
        expect(chipIds(run.log[9])).toEqual(['uncategorized.now', 'uncategorized.later']);
        expect(run.log[9]?.payload.chips?.[0]?.label).toBe('Revisar as 12 agora');
        expect(run.reads).toEqual([{ module: 'spending', consent: false }]);
        expect(run.effects).toEqual([
            { type: 'modules', modules: { portfolio: false, spending: true } },
            { type: 'savingsGoal', goalBps: 2000 }
        ]);
        expect(run.state.pending).toEqual([{ key: 'spending.uncategorized', label: 'Gastos: revisar 12 transações sem categoria' }]);
        expect(run.state.status).toBe('done');
    });

    it('o nome na tela é "Sincronização automática", e os três caminhos vêm em botões', () => {
        const run: Run = play([{ action: ONLY_SPENDING }]);

        expect(run.log.at(-1)?.payload.chips?.map((chip: { label: string }): string => chip.label)).toEqual([
            'Sincronização automática',
            'Mandar o extrato',
            'Depois'
        ]);
        expect(JSON.stringify(run.log)).not.toContain('Conectar o banco');
    });

    it('o guia do banco vem no cartão de envio, no formato dos guias de investimentos', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { action: BY_STATEMENT }, { action: { type: 'PICK_BANK', bank: 'itau' } }]);

        expect(cardOf(run.log.at(-1))).toEqual({
            type: 'upload',
            accept: '',
            expect: 'o extrato (OFX ou CSV é o melhor)',
            guide: {
                key: 'itau',
                title: 'Extrato do Itaú',
                where: 'No internet banking, no computador. O app só gera PDF.',
                checked: false,
                steps: [
                    'Vá em "Conta Corrente" › "Extrato".',
                    'Escolha o período (até 60 dias por vez).',
                    'Clique em "Salvar em outros formatos" e escolha "OFX/Money 2000".'
                ],
                links: [],
                notes: ['A fatura do cartão só sai em PDF. Pode mandar que eu leio, ou use a sincronização automática.'],
                reviewedOn: '2026-11-28'
            }
        });
    });

    it.each(BANK_IDS)('o banco %s tem botão e guia próprio no cartão de envio', (bank: (typeof BANK_IDS)[number]) => {
        const asked: Run = play([{ action: ONLY_SPENDING }, { action: BY_STATEMENT }]);
        expect(chipIds(asked.log.at(-1))).toContain(`banks.${bank}`);

        const run: Run = play([{ action: ONLY_SPENDING }, { action: BY_STATEMENT }, { action: { type: 'PICK_BANK', bank } }]);

        expect(cardOf(run.log.at(-1))).toMatchObject({ type: 'upload', guide: { key: bank, reviewedOn: '2026-11-28' } });
    });

    it('Os dois, permissão negada (parte de gastos): extrato do Nubank, revisar depois e sem meta, que não grava nada', () => {
        const run: Run = play([
            { action: BOTH },
            { action: { type: 'PICK_SOURCES', sources: [] } },
            { action: { type: 'TARGET', choice: 'later' } },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } },
            { file: OFX, expectRead: { consent: false } },
            { action: REVIEW_LATER },
            { action: NO_GOAL }
        ]);

        expect(texts(run.log).slice(-13)).toEqual([
            'vera: Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.',
            'person: Mandar o extrato',
            'vera: De qual banco é o extrato? Se tiver mais de um, começa pelo principal.',
            'person: Nubank',
            'vera: Manda o extrato. OFX ou CSV eu leio direto; se só tiver PDF ou print, manda também que eu leio de outro jeito.',
            'person: extrato-nubank-set-nov.ofx',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Nubank.',
            'person: Revisar depois',
            'vera: Ok, deixo anotado.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?',
            'person: Sem meta por enquanto',
            'vera: Ok, sem meta. Dá para definir depois em Gastos › Onde cortar.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:'
        ]);
        expect(run.effects.some((effect: ScriptEffect): boolean => effect.type === 'savingsGoal')).toBe(false);
        expect(pendingKeys(run.state)).toEqual(['portfolio.manual', 'portfolio.target', 'spending.uncategorized']);
        expect(run.state.status).toBe('done');
    });

    it('Os dois, permissão negada (o extrato em PDF): "Não enviar" não lê nada e deixa a pendência do OFX ou CSV', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'itau' } },
            { file: STATEMENT_PDF },
            { action: { type: 'CONSENT', allow: false } }
        ]);

        expect(texts(run.log).slice(-5)).toEqual([
            'person: extrato-itau-out.pdf',
            'vera: Esse arquivo (extrato-itau-out.pdf) não é OFX nem CSV, que eu leio direto. Consigo ler mesmo assim com um modelo de linguagem, por um serviço da Vercel. As descrições das transações vão junto, então podem aparecer nomes de lojas e de pessoas. Te mostro o que eu vi e só salvo se você confirmar.',
            'person: Não enviar',
            'vera: Não enviei nada. Descartei o arquivo e anotei para você mandar o extrato em OFX ou CSV depois.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?'
        ]);
        expect(run.log.at(-4)?.payload.card).toEqual({ type: 'consent', fileName: 'extrato-itau-out.pdf', resend: { modelConsent: true } });
        expect(run.reads).toEqual([]);
        expect(pendingKeys(run.state)).toEqual(['spending.statementFormat']);
        expect(run.state.spending.consent).toBeNull();
    });

    it('Liga Gastos depois: com a carteira pronta, liga Gastos, configura agora e só retoma o que falta', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: [] } },
            { action: { type: 'TARGET', choice: 'later' } },
            { action: { type: 'ENABLE_MODULE', module: 'spending' } },
            { action: { type: 'CONFIGURE_MODULE', module: 'spending', now: true } },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'itau' } },
            { file: OFX, expectRead: { consent: false }, outcome: imported({ accountName: 'Itaú' }) },
            { action: { type: 'REVIEW_UNCATEGORIZED', now: true } },
            { action: { type: 'GOAL', goalBps: 1000 } }
        ]);

        expect(texts(run.log).slice(-17)).toEqual([
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:',
            'person: Ligar Gastos',
            'vera: Gastos ligado. Quer configurar agora? Leva uns dois minutos.',
            'person: Configurar agora',
            'vera: Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.',
            'person: Mandar o extrato',
            'vera: De qual banco é o extrato? Se tiver mais de um, começa pelo principal.',
            'person: Itaú',
            'vera: Manda o extrato. OFX ou CSV eu leio direto; se só tiver PDF ou print, manda também que eu leio de outro jeito.',
            'person: extrato-nubank-set-nov.ofx',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Itaú.',
            'person: Revisar as 12 agora',
            'vera: Abro a revisão das transações sem categoria quando você terminar aqui.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?',
            'person: 10% da renda',
            'vera: Meta de guardar 10% da renda por mês. Eu acompanho no resumo do mês.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:'
        ]);
        expect(run.effects).toEqual([
            { type: 'modules', modules: { portfolio: true, spending: false } },
            { type: 'modules', modules: { portfolio: true, spending: true } },
            { type: 'savingsGoal', goalBps: 1000 }
        ]);
        expect(pendingKeys(run.state)).toEqual(['portfolio.manual', 'portfolio.target']);
    });

    it('Fora do roteiro (parte de gastos): o OFX com Gastos desligado oferece "Ligar Gastos e ler", e o reenvio liga e lê', () => {
        const run: Run = play([
            { action: { type: 'TEXT', text: 'quanto rendeu minha carteira?' } },
            { file: NEGOTIATION, expectRead: { consent: false }, outcome: portfolioReading() },
            { action: { type: 'CONFIRM_IMPORT' } },
            { file: POSITION, expectRead: { consent: false }, outcome: portfolioReading() },
            { action: { type: 'SKIP' } },
            { file: OFX }
        ]);

        expect(texts(run.log.slice(-2))).toEqual([
            'person: extrato-nubank-set-nov.ofx',
            'vera: Esse parece um arquivo de gastos, e você deixou Gastos desligado.'
        ]);
        expect(run.log.at(-1)?.payload.chips).toEqual([
            { id: 'enable.spending', label: 'Ligar Gastos e ler', action: { type: 'ENABLE_MODULE', module: 'spending', fromFile: true } },
            {
                id: 'enable.spending.skip',
                label: 'Agora não',
                quiet: true,
                action: { type: 'CONFIGURE_MODULE', module: 'spending', now: false }
            }
        ]);
        expect(run.reads).toEqual([
            { module: 'portfolio', consent: false },
            { module: 'portfolio', consent: false }
        ]);

        const resumed: Run = play([
            { action: { type: 'TEXT', text: 'quanto rendeu minha carteira?' } },
            { file: NEGOTIATION, expectRead: { consent: false }, outcome: portfolioReading() },
            { action: { type: 'CONFIRM_IMPORT' } },
            { file: POSITION, expectRead: { consent: false }, outcome: portfolioReading() },
            { action: { type: 'SKIP' } },
            { file: OFX },
            { action: { type: 'RESUME' } },
            { action: { type: 'TEXT', text: 'quero ligar gastos também' } }
        ]);
        expect(texts(resumed.log.slice(-2))).toEqual([
            'person: quero ligar gastos também',
            'vera: Gastos ligado. Quer configurar agora? Leva uns dois minutos.'
        ]);

        const enabled: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: OFX },
            { file: { ...OFX, enableModule: 'spending' }, expectRead: { consent: false } }
        ]);
        expect(texts(enabled.log.slice(-2))).toEqual([
            'person: Ligar Gastos e ler',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Nubank.'
        ]);
        expect(enabled.effects.at(-1)).toEqual({ type: 'modules', modules: { portfolio: true, spending: true } });
        expect(enabled.state).toMatchObject({ status: 'active', step: 'statement', plan: ['b3File', 'target'], moduleOffer: null });

        const declined: Run = play([
            { action: ONLY_PORTFOLIO },
            { file: OFX },
            { action: { type: 'CONFIGURE_MODULE', module: 'spending', now: false } }
        ]);
        expect(texts(declined.log.slice(-2))).toEqual(['person: Agora não', 'vera: Descartei o arquivo. Seguimos de onde paramos.']);
        expect(declined.state.modules).toEqual({ portfolio: true, spending: false });
    });

    it('o OFX antes de escolher os módulos liga Gastos pelo arquivo e já mostra o que foi lido', () => {
        const run: Run = play([{ file: OFX, expectRead: { consent: false }, outcome: imported({ uncategorized: 0 }) }]);

        expect(texts(run.log.slice(1))).toEqual([
            'person: extrato-nubank-set-nov.ofx',
            'system: Gastos ligado pelo arquivo. Investimentos fica desligado; dá para ligar depois.',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Nubank.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?'
        ]);
        expect(run.log.at(-2)?.text.split('\n\n')[1]).toBe('Separei todas por categoria.');
        expect(run.effects).toEqual([{ type: 'modules', modules: { portfolio: false, spending: true } }]);
        expect(run.state).toMatchObject({ chosen: true, step: 'goal', modules: { portfolio: false, spending: true } });
    });
});

function portfolioReading(): ScriptFileOutcome {
    return {
        module: 'portfolio',
        result: {
            kind: 'read',
            reading: {
                previewId: '0190c0de-0000-7000-8000-000000000001',
                expiresAt: '2026-11-28T15:30:00.000Z',
                source: 'b3',
                documentType: 'b3_report',
                operations: 12,
                assets: 4,
                blocked: 0,
                duplicates: 0,
                addsToPosition: 0,
                assumedCost: 0,
                positions: []
            }
        }
    };
}

describe('extrato lido pelo modelo', () => {
    const ASKED: readonly Move[] = [
        { action: ONLY_SPENDING },
        { action: BY_STATEMENT },
        { action: { type: 'PICK_BANK', bank: 'itau' } },
        { file: STATEMENT_PDF }
    ];

    it('pede a permissão, lê com ela, mostra total, saídas e entradas, e só grava com CONFIRM_STATEMENT', () => {
        const review: Run = play([
            ...ASKED,
            { file: { ...STATEMENT_PDF, modelConsent: true }, expectRead: { consent: true }, outcome: readingOf() }
        ]);

        expect(review.reads).toEqual([{ module: 'spending', consent: true }]);
        expect(texts(review.log.slice(-2))).toEqual([
            'person: Permitir este envio',
            'vera: Foi isso que eu vi no arquivo: 84 transações de 01/09/2026 a 27/11/2026, com R$ 9.412,37 de saídas e R$ 12.500,00 de entradas. Confere antes de eu salvar nos gastos.'
        ]);
        expect(cardOf(review.log.at(-1))).toMatchObject({
            type: 'review',
            module: 'spending',
            previewId: '0190c0de-0000-7000-8000-0000000000b2',
            transactions: 84,
            outflowMinor: 941237,
            inflowMinor: 1250000,
            currency: 'BRL'
        });
        expect(chipIds(review.log.at(-1))).toEqual(['statement.confirm', 'statement.fix']);
        expect(review.effects).toEqual([{ type: 'modules', modules: { portfolio: false, spending: true } }]);

        const confirmed: ScriptTurn = ONBOARDING_SCRIPT.reduce(review.state, {
            type: 'CONFIRM_STATEMENT',
            saved: importedOf({ accountName: 'Itaú', uncategorized: 3 })
        });
        expect(texts(confirmed.messages)).toEqual([
            'person: Salvar nos gastos',
            'vera: Li 84 transações de 01/09/2026 a 27/11/2026 e salvei em Itaú.'
        ]);
        expect(confirmed.messages.at(-1)?.payload.chips?.[0]?.label).toBe('Revisar as 3 agora');
        expect(confirmed.state.spending.review).toBeNull();
    });

    it('a permissão vale só para aquele arquivo: outro PDF com modelConsent pede de novo e não lê', () => {
        const run: Run = play([...ASKED, { file: { ...file('outro.pdf', 'model'), modelConsent: true } }]);

        expect(run.reads).toEqual([]);
        expect(cardOf(run.log.at(-1))).toMatchObject({ type: 'consent', fileName: 'outro.pdf' });
    });

    it('a leitura vencida pede o arquivo de novo, sem gravar', () => {
        const review: Run = play([
            ...ASKED,
            { file: { ...STATEMENT_PDF, modelConsent: true }, expectRead: { consent: true }, outcome: readingOf() }
        ]);

        const stale: ScriptTurn = ONBOARDING_SCRIPT.reduce(review.state, { type: 'CONFIRM_STATEMENT', stale: true });

        expect(stale.messages.at(-1)?.text).toBe(
            'Essa leitura venceu: eu guardo o que li por 30 minutos. Manda o arquivo de novo que eu leio na hora.'
        );
        expect(stale.state.spending.review).toBeNull();
        expect(stale.effects).toEqual([]);
    });

    it('"Tem algo errado" descarta a leitura, e confirmar depois responde 409', () => {
        const review: Run = play([
            ...ASKED,
            { file: { ...STATEMENT_PDF, modelConsent: true }, expectRead: { consent: true }, outcome: readingOf() }
        ]);

        const fixed: ScriptTurn = ONBOARDING_SCRIPT.reduce(review.state, { type: 'FIX_IMPORT' });

        expect(texts(fixed.messages)).toEqual([
            'person: Tem algo errado',
            'vera: Descartei essa leitura; nada foi salvo. Manda o arquivo certo, ou o extrato em OFX ou CSV, que eu leio de novo.'
        ]);
        expect(() => ONBOARDING_SCRIPT.reduce(fixed.state, { type: 'CONFIRM_STATEMENT' })).toThrow(OnboardingActionOutOfStepError);
    });

    it('o modelo sem transação recebe "não consegui ler", e a etapa continua', () => {
        const run: Run = play([
            ...ASKED,
            { file: { ...STATEMENT_PDF, modelConsent: true }, expectRead: { consent: true }, outcome: readingOf({ transactions: 0 }) }
        ]);

        expect(run.log.at(-1)?.text).toBe(
            'Não consegui ler esse arquivo, e nada foi salvo. Manda outro arquivo, ou o mesmo em outro formato.'
        );
        expect(run.state.step).toBe('statement');
    });
});

describe('sincronização automática', () => {
    it('Só gastos, com sincronização automática: vai direto ao cartão de conectar banco, avisa que é só leitura e cita Celcoin', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'BANK_CONNECTED', connections: 2 } },
            { action: { type: 'GOAL', goalBps: 3000 } }
        ]);

        expect(texts(run.log).slice(-8)).toEqual([
            'person: Sincronização automática',
            'vera: Escolha seu banco abaixo para trazer os gastos automaticamente pelo Open Finance. É só leitura: nada sai da sua conta.',
            'system: Banco conectado pelo Open Finance.',
            'vera: Banco conectado. Os gastos aparecem aqui assim que chegarem.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?',
            'person: 30% da renda',
            'vera: Meta de guardar 30% da renda por mês. Eu acompanho no resumo do mês.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:'
        ]);
        const connectMessage: ScriptMessage | undefined = run.log.at(-7);
        expect(connectMessage?.text).toContain('só leitura');
        expect(connectMessage?.text).toContain('Celcoin');
        expect(cardOf(connectMessage)).toEqual({
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        });
        expect(chipIds(connectMessage)).toEqual(['spendPath.statement']);
        expect(run.effects.at(-1)).toEqual({ type: 'savingsGoal', goalBps: 3000 });
        expect(run.state.status).toBe('done');
    });

    it('BANK_CONNECTED sem conexão autorizada continua no cartão de conectar, com a saída pelo extrato', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'BANK_CONNECTED', connections: 0 } },
            { action: BY_STATEMENT }
        ]);

        expect(texts(run.log).slice(-3)).toEqual([
            'vera: Ainda não recebi a autorização do banco. Conclua no app do banco e volte aqui; se preferir, dá para mandar o extrato.',
            'person: Prefiro mandar o extrato',
            'vera: De qual banco é o extrato? Se tiver mais de um, começa pelo principal.'
        ]);
        expect(cardOf(run.log.at(-3))).toEqual({
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        });
    });

    it('"Prefiro mandar o extrato" sai do cartão de conectar para a escolha do banco', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'bank' } }, { action: BY_STATEMENT }]);

        expect(texts(run.log.slice(-2))).toEqual([
            'person: Prefiro mandar o extrato',
            'vera: De qual banco é o extrato? Se tiver mais de um, começa pelo principal.'
        ]);
    });

    it('pergunta solta em bankConnect mantém o cartão do banco e o botão do extrato, e BANK_CONNECTED avança uma única vez', () => {
        const asked: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'TEXT', text: 'como faço?' } }
        ]);

        const reply: ScriptMessage | undefined = asked.log.at(-1);
        expect(asked.state.step).toBe('bankConnect');
        expect(cardOf(reply)).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(reply)).toEqual(['spendPath.statement']);
        expect(reply?.payload.chips?.[0]?.label).toBe('Prefiro mandar o extrato');

        const connected: ScriptTurn = ONBOARDING_SCRIPT.reduce(asked.state, { type: 'BANK_CONNECTED', connections: 1 });
        expect(connected.state.step).toBe('goal');
        expect(connected.state.plan).toEqual([]);
        expect(connected.messages.at(-1)?.payload.card).toBeUndefined();
        expect(() => ONBOARDING_SCRIPT.reduce(connected.state, { type: 'BANK_CONNECTED', connections: 1 })).toThrow(
            OnboardingActionOutOfStepError
        );
    });

    it('duas perguntas soltas seguidas em bankConnect mantêm o cartão e o botão do extrato', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'TEXT', text: 'como faço?' } },
            { action: { type: 'TEXT', text: 'é seguro conectar?' } }
        ]);

        const firstReply: ScriptMessage | undefined = run.log.at(-3);
        const secondReply: ScriptMessage | undefined = run.log.at(-1);
        expect(cardOf(firstReply)).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(firstReply)).toEqual(['spendPath.statement']);
        expect(cardOf(secondReply)).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(secondReply)).toEqual(['spendPath.statement']);
        expect(run.state.step).toBe('bankConnect');
    });

    it.each([LEGACY_SPENDING_STEPS.pluggySecret, LEGACY_SPENDING_STEPS.pluggyWidget])(
        'pergunta solta no passo legado %s mantém o cartão do banco e permite avançar uma vez com BANK_CONNECTED',
        (legacyStep: string) => {
            const atBank: ScriptState = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'bank' } }]).state;
            const legacyState: ScriptState = { ...atBank, step: legacyStep };

            const asked: ScriptTurn = ONBOARDING_SCRIPT.reduce(legacyState, { type: 'TEXT', text: 'como faço?' });

            expect(cardOf(asked.messages.at(-1))).toEqual(BANK_CONNECT_CARD);
            expect(chipIds(asked.messages.at(-1))).toEqual(['spendPath.statement']);

            const connected: ScriptTurn = ONBOARDING_SCRIPT.reduce(asked.state, { type: 'BANK_CONNECTED', connections: 1 });
            expect(connected.state.step).toBe('goal');
            expect(() => ONBOARDING_SCRIPT.reduce(connected.state, { type: 'BANK_CONNECTED', connections: 1 })).toThrow(
                OnboardingActionOutOfStepError
            );
        }
    );

    it('pergunta solta em pluggyRange mantém apenas o botão Combinado, sem cartão de banco', () => {
        const base: ScriptState = play([{ action: ONLY_SPENDING }]).state;
        const atRange: ScriptState = {
            ...base,
            step: LEGACY_SPENDING_STEPS.pluggyRange,
            plan: [],
            offered: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }]
        };

        const asked: ScriptTurn = ONBOARDING_SCRIPT.reduce(atRange, { type: 'TEXT', text: 'como faço?' });

        expect(cardOf(asked.messages.at(-1))).toBeUndefined();
        expect(chipIds(asked.messages.at(-1))).toEqual(['pluggyRange.ok']);
    });

    it('pergunta solta em bankConnect pausado ou com oferta de módulo pendente não devolve o cartão do banco', () => {
        const paused: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'SKIP' } },
            { action: { type: 'TEXT', text: 'como faço?' } }
        ]);
        expect(cardOf(paused.log.at(-1))).toBeUndefined();
        expect(paused.state.status).toBe('paused');

        const offering: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { file: NEGOTIATION },
            { action: { type: 'TEXT', text: 'como faço?' } }
        ]);
        expect(cardOf(offering.log.at(-1))).toBeUndefined();
        expect(chipIds(offering.log.at(-1))).toEqual(['enable.portfolio', 'enable.portfolio.skip']);
    });

    it('pergunta solta em bankConnect após ligar Investimentos não devolve o cartão do banco e "Mais tarde" registra a pendência', () => {
        const asked: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'TEXT', text: 'quero ligar investimentos' } },
            { action: { type: 'TEXT', text: 'como faço?' } }
        ]);

        expect(cardOf(asked.log.at(-1))).toBeUndefined();
        expect(chipIds(asked.log.at(-1))).toEqual(['configure.portfolio.now', 'configure.portfolio.later']);

        const later: ScriptTurn = ONBOARDING_SCRIPT.reduce(asked.state, {
            type: 'CONFIGURE_MODULE',
            module: 'portfolio',
            now: false
        });
        expect(pendingKeys(later.state)).toEqual(['setup.sources']);
        expect(later.state.step).toBe('bankConnect');
        expect(cardOf(later.messages.at(-1))).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(later.messages.at(-1))).toEqual(['spendPath.statement']);
    });

    it('"Gastos já está ligado." em bankConnect mantém o cartão do banco junto com o botão do extrato', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { action: { type: 'TEXT', text: 'quero ligar gastos' } }
        ]);

        expect(run.log.at(-1)?.text).toBe('Gastos já está ligado.');
        expect(cardOf(run.log.at(-1))).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(run.log.at(-1))).toEqual(['spendPath.statement']);
    });

    it('"Agora não" ao recusar a oferta de Investimentos em bankConnect reabre o cartão do banco junto com o botão do extrato', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'bank' } },
            { file: NEGOTIATION },
            { action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false } }
        ]);

        expect(run.log.at(-1)?.text).toBe('Descartei o arquivo. Seguimos de onde paramos.');
        expect(cardOf(run.log.at(-1))).toEqual(BANK_CONNECT_CARD);
        expect(chipIds(run.log.at(-1))).toEqual(['spendPath.statement']);
    });

    it('conversa salva em qualquer passo antigo da Pluggy continua dali sem erro e só avança com conexão válida', () => {
        const base: ScriptState = play([{ action: ONLY_SPENDING }]).state;

        const fromOldPath: ScriptTurn = ONBOARDING_SCRIPT.reduce(base, { type: 'SPEND_PATH', path: 'pluggy' });
        expect(fromOldPath.state.step).toBe('bankConnect');
        expect(cardOf(fromOldPath.messages.at(-1))).toMatchObject({ type: 'bankConnect' });

        const atSecret: ScriptState = { ...base, step: 'pluggySecret', plan: [] };
        expect(ONBOARDING_SCRIPT.view(atSecret).step).toBe('bankConnect');
        const secretRetry: ScriptTurn = ONBOARDING_SCRIPT.reduce(atSecret, { type: 'CREDENTIALS_SAVED', connections: 0 });
        expect(secretRetry.state.step).toBe('bankConnect');
        expect(cardOf(secretRetry.messages.at(-1))).toMatchObject({ type: 'bankConnect' });
        const secretDone: ScriptTurn = ONBOARDING_SCRIPT.reduce(atSecret, { type: 'BANK_CONNECTED', connections: 1 });
        expect(secretDone.state.step).toBe('goal');
        expect(ONBOARDING_SCRIPT.reduce(atSecret, BY_STATEMENT).state.step).toBe('statementBank');

        const atWidget: ScriptState = { ...base, step: 'pluggyWidget', plan: [] };
        expect(ONBOARDING_SCRIPT.view(atWidget).step).toBe('bankConnect');
        const widgetDone: ScriptTurn = ONBOARDING_SCRIPT.reduce(atWidget, { type: 'PLUGGY_CONNECTED', connections: 1 });
        expect(widgetDone.state.step).toBe('goal');

        const atRange: ScriptState = { ...base, step: 'pluggyRange', plan: [], spending: { ...base.spending, connections: 1 } };
        const rangeWithoutValid: ScriptTurn = ONBOARDING_SCRIPT.reduce(atRange, { type: 'PLUGGY_RANGE', connections: 0 });
        expect(rangeWithoutValid.state.step).toBe('bankConnect');
        expect(cardOf(rangeWithoutValid.messages.at(-1))).toMatchObject({ type: 'bankConnect' });
        const rangeWithValid: ScriptTurn = ONBOARDING_SCRIPT.reduce(atRange, { type: 'PLUGGY_RANGE', connections: 1 });
        expect(rangeWithValid.state.step).toBe('goal');
        expect(rangeWithValid.messages[1]?.text).toBe('Banco conectado. Os gastos aparecem aqui assim que chegarem.');

        const resumedSecret: ScriptTurn = ONBOARDING_SCRIPT.reduce(
            { ...base, status: 'paused', step: 'pluggySecret', plan: ['pluggySecret'] },
            { type: 'RESUME' }
        );
        expect(resumedSecret.state.step).toBe('bankConnect');
        expect(cardOf(resumedSecret.messages.at(-1))).toMatchObject({ type: 'bankConnect' });

        const resumedRangeWithoutValid: ScriptTurn = ONBOARDING_SCRIPT.reduce(
            { ...base, status: 'paused', step: 'pluggyRange', plan: ['pluggyRange'], spending: { ...base.spending, connections: 1 } },
            { type: 'RESUME', authorizedConnections: 0 }
        );
        expect(resumedRangeWithoutValid.state.step).toBe('bankConnect');
        expect(cardOf(resumedRangeWithoutValid.messages.at(-1))).toMatchObject({ type: 'bankConnect' });

        const resumedRangeWithValid: ScriptTurn = ONBOARDING_SCRIPT.reduce(
            { ...base, status: 'paused', step: 'pluggyRange', plan: ['pluggyRange'], spending: { ...base.spending, connections: 1 } },
            { type: 'RESUME', authorizedConnections: 1 }
        );
        expect(resumedRangeWithValid.state.step).toBe('goal');
    });
});

describe('caminhos curtos, arquivos que não servem e ações fora de hora', () => {
    it('"Depois" deixa a pendência das transações e segue para a meta', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'later' } }]);

        expect(texts(run.log.slice(-3))).toEqual([
            'person: Depois',
            'vera: Ok. Os gastos ficam ligados, vazios até você trazer o extrato ou ligar a sincronização automática.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?'
        ]);
        expect(run.state.pending).toEqual([{ key: 'spending.transactions', label: 'Gastos: trazer as transações' }]);
    });

    it('"Não tenho agora" deixa a pendência do extrato e segue para a meta', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } },
            { action: { type: 'NO_FILE' } }
        ]);

        expect(run.state.step).toBe('goal');
        expect(pendingKeys(run.state)).toEqual(['spending.statement']);
    });

    it('o CSV que precisa de mapeamento manda para a importação, sem gravar', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'otherbank' } },
            {
                file: BANK_CSV,
                expectRead: { consent: false },
                outcome: { module: 'spending', result: { kind: 'unreadable', reason: 'imports.mapping_required' } }
            }
        ]);

        expect(run.log.at(-1)?.text).toBe(
            'Esse CSV não tem as colunas num formato que eu reconheço sozinha, e nada foi salvo. Manda o OFX, ou importa esse CSV em Gastos › Importar, onde dá para dizer qual coluna é o quê.'
        );
        expect(run.state.step).toBe('statement');
    });

    it('o mesmo extrato de novo, sem nada novo, segue para a meta', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } },
            { file: OFX, expectRead: { consent: false }, outcome: imported({ inserted: 0, duplicates: 84, uncategorized: 0 }) }
        ]);

        expect(texts(run.log.slice(-2))).toEqual([
            'vera: Li o extrato, mas essas transações já estavam aqui: nada novo foi salvo. Seguindo.',
            'vera: Última coisa dos gastos: quer uma meta de economia por mês?'
        ]);
    });

    it('a Negociação da B3 na etapa do extrato, com Investimentos ligado, recebe o pedido do extrato', () => {
        const run: Run = play([
            { action: BOTH },
            { action: { type: 'PICK_SOURCES', sources: [] } },
            { action: { type: 'TARGET', choice: 'later' } },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } },
            { file: NEGOTIATION }
        ]);

        expect(run.log.at(-1)?.text).toBe(
            'Esse arquivo não parece um extrato de banco. Confere o passo a passo acima e manda o extrato em OFX ou CSV.'
        );
        expect(run.reads).toEqual([]);
    });

    it('o OFX fora da etapa do extrato, com Gastos ligado, recebe "estamos em outra etapa"', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { file: OFX }]);

        expect(run.log.at(-2)?.text).toBe(
            'Recebi extrato-nubank-set-nov.ofx, mas agora estamos em outra etapa (Como trazer os gastos). Termina esta que eu te peço o arquivo na hora certa.'
        );
        expect(run.log.at(-1)?.text).toBe(run.log.at(-4)?.text);
        expect(run.log.at(-1)?.payload).toEqual(run.log.at(-4)?.payload);
        expect(run.reads).toEqual([]);
    });

    it('CONFIRM_STATEMENT sem leitura aberta, REVIEW_UNCATEGORIZED sem transação para revisar e GOAL fora da meta respondem 409', () => {
        const atStatement: Run = play([
            { action: ONLY_SPENDING },
            { action: BY_STATEMENT },
            { action: { type: 'PICK_BANK', bank: 'nubank' } }
        ]);

        expect(() => ONBOARDING_SCRIPT.reduce(atStatement.state, { type: 'CONFIRM_STATEMENT' })).toThrow(OnboardingActionOutOfStepError);
        expect(() => ONBOARDING_SCRIPT.reduce(atStatement.state, REVIEW_LATER)).toThrow(OnboardingActionOutOfStepError);
        expect(() => ONBOARDING_SCRIPT.reduce(atStatement.state, NO_GOAL)).toThrow(OnboardingActionOutOfStepError);
        expect(() => ONBOARDING_SCRIPT.reduce(atStatement.state, { type: 'CONSENT', allow: false })).toThrow(
            OnboardingActionOutOfStepError
        );
    });

    it('"Concluir agora" no meio dos gastos deixa uma pendência por etapa que faltou', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { action: BY_STATEMENT }, { action: { type: 'FINISH_NOW' } }]);

        expect(run.state.pending).toEqual([{ key: 'setup.statementBank', label: 'Gastos: escolher o banco do extrato' }]);
        expect(run.state.status).toBe('done');
    });
});

describe('integração bancária desligada no primeiro uso', () => {
    const OFF: ScriptCapabilities = { bankConnectionsEnabled: false };

    function assertNoNewFormat(messages: readonly ScriptMessage[], state: ScriptState): void {
        const serializedMessages: string = JSON.stringify(messages);
        const serializedState: string = JSON.stringify(state);
        expect(serializedMessages).not.toContain('"bankConnect"');
        expect(serializedMessages).not.toContain('"path":"bank"');
        expect(serializedMessages).not.toContain('"BANK_CONNECTED"');
        expect(serializedState).not.toContain('"bankConnect"');
        expect(serializedState).not.toContain('"path":"bank"');
        expect(serializedState).not.toContain('"BANK_CONNECTED"');
        expect(state.step).not.toBe('bankConnect');
    }

    it('não oferece sincronização automática em spendPath, ajusta a frase de Depois e não grava nenhum formato novo', () => {
        const run: Run = play(
            [
                { action: ONLY_SPENDING },
                { action: BY_STATEMENT },
                { action: { type: 'PICK_BANK', bank: 'itau' } },
                { file: OFX, expectRead: { consent: false }, outcome: imported({ uncategorized: 0 }) },
                { action: { type: 'GOAL', goalBps: 2000 } },
                { action: { type: 'GO_DASHBOARD' } }
            ],
            OFF
        );

        const spendPathMessage: ScriptMessage | undefined = run.log[3];
        expect(spendPathMessage?.text).toBe('Agora os gastos. Você pode mandar o extrato em OFX ou CSV, ou deixar para depois.');
        expect(spendPathMessage?.text.toLowerCase()).not.toContain('sincroniza');
        expect(chipIds(spendPathMessage)).toEqual(['spendPath.statement', 'spendPath.later']);
        expect(run.state.status).toBe('done');
        assertNoNewFormat(run.log, run.state);

        const later: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'later' } }, { action: NO_GOAL }], OFF);
        expect(later.log[5]?.text).toBe('Ok. Os gastos ficam ligados, vazios até você trazer o extrato.');
        expect(later.log[5]?.text.toLowerCase()).not.toContain('sincroniza');
        expect(later.state.status).toBe('done');
        assertNoNewFormat(later.log, later.state);
    });

    it('botão antigo, path bank e texto digitado levam para o envio do extrato com frase curta, sem gravar bankConnect', () => {
        const byBank: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'bank' } }], OFF);
        const byPluggy: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'pluggy' } }], OFF);
        const byText: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'TEXT', text: 'quero sincronização automática' } }], OFF);
        const byConnectText: Run = play([{ action: ONLY_SPENDING }, { action: { type: 'TEXT', text: 'conectar o banco' } }], OFF);

        for (const run of [byBank, byPluggy, byText, byConnectText]) {
            expect(run.state.step).toBe('statementBank');
            expect(run.log.at(-2)?.text).toBe(BANK_CONNECT_UNAVAILABLE_TEXT);
            expect(run.log.at(-1)?.text).toBe('De qual banco é o extrato? Se tiver mais de um, começa pelo principal.');
            expect(chipIds(run.log.at(-1))).toContain('banks.nubank');
            assertNoNewFormat(run.log, run.state);
        }
        expect(byText.log.at(-3)).toEqual({ role: 'person', text: 'quero sincronização automática', payload: {} });
    });

    it('pergunta solta em spendPath com offered antigo contendo path bank remove o botão de banco e não o regrava', () => {
        const withStaleOffered: ScriptState = play([{ action: ONLY_SPENDING }]).state;

        const asked: ScriptTurn = ONBOARDING_SCRIPT.reduce(withStaleOffered, { type: 'TEXT', text: 'quanto rendeu?' }, OFF);

        expect(asked.state.step).toBe('spendPath');
        expect(chipIds(asked.messages.at(-1))).toEqual(['spendPath.statement', 'spendPath.later']);
        assertNoNewFormat(asked.messages, asked.state);
    });

    it('conversa parada em bankConnect ou passos antigos da Pluggy sai para o extrato sem ficar presa', () => {
        const base: ScriptState = play([{ action: ONLY_SPENDING }], OFF).state;
        const atBank: ScriptState = play([{ action: ONLY_SPENDING }, { action: { type: 'SPEND_PATH', path: 'bank' } }]).state;

        const retries: ScriptTurn[] = [
            ONBOARDING_SCRIPT.reduce(atBank, { type: 'BANK_CONNECTED', connections: 0 }, OFF),
            ONBOARDING_SCRIPT.reduce(
                { ...atBank, step: LEGACY_SPENDING_STEPS.pluggySecret },
                { type: 'CREDENTIALS_SAVED', connections: 0 },
                OFF
            ),
            ONBOARDING_SCRIPT.reduce(
                { ...atBank, step: LEGACY_SPENDING_STEPS.pluggyWidget },
                { type: 'PLUGGY_CONNECTED', connections: 0 },
                OFF
            ),
            ONBOARDING_SCRIPT.reduce(
                { ...base, step: LEGACY_SPENDING_STEPS.pluggyRange, plan: [] },
                { type: 'PLUGGY_RANGE', connections: 0 },
                OFF
            ),
            ONBOARDING_SCRIPT.reduce(atBank, { type: 'TEXT', text: 'como faço?' }, OFF),
            ONBOARDING_SCRIPT.reduce({ ...atBank, step: LEGACY_SPENDING_STEPS.pluggySecret }, { type: 'TEXT', text: 'oi' }, OFF),
            ONBOARDING_SCRIPT.reduce(
                {
                    ...base,
                    step: LEGACY_SPENDING_STEPS.pluggyRange,
                    plan: [],
                    offered: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }]
                },
                { type: 'TEXT', text: 'oi' },
                OFF
            ),
            ONBOARDING_SCRIPT.reduce({ ...atBank, status: 'paused', plan: ['bankConnect'] }, { type: 'RESUME' }, OFF),
            ONBOARDING_SCRIPT.reduce({ ...base, status: 'paused', step: 'pluggySecret', plan: ['pluggySecret'] }, { type: 'RESUME' }, OFF),
            ONBOARDING_SCRIPT.reduce(
                { ...base, status: 'paused', step: 'pluggyRange', plan: ['pluggyRange'] },
                { type: 'RESUME', authorizedConnections: 0 },
                OFF
            )
        ];

        for (const turn of retries) {
            expect(turn.state.step).toBe('statementBank');
            expect(turn.messages.some((message: ScriptMessage): boolean => message.text === BANK_CONNECT_UNAVAILABLE_TEXT)).toBe(true);
            assertNoNewFormat(turn.messages, turn.state);
        }

        const stray: FileStep = ONBOARDING_FILES.receive(atBank, OFX, null, OFF);
        expect(stray.kind).toBe('turn');
        if (stray.kind === 'turn') {
            expect(stray.turn.state.step).toBe('statementBank');
            assertNoNewFormat(stray.turn.messages, stray.turn.state);
        }

        for (const stoppedStep of [
            SPENDING_STEPS.spendPath,
            SPENDING_STEPS.bankConnect,
            LEGACY_SPENDING_STEPS.pluggySecret,
            LEGACY_SPENDING_STEPS.pluggyWidget,
            LEGACY_SPENDING_STEPS.pluggyRange
        ]) {
            const exited: ScriptTurn = ONBOARDING_SCRIPT.reduce(
                { ...base, step: stoppedStep, plan: [] },
                { type: 'SPEND_PATH', path: 'statement' },
                OFF
            );
            expect(exited.state.step, stoppedStep).toBe('statementBank');
            assertNoNewFormat(exited.messages, exited.state);
        }
    });

    it('com Investimentos e Gastos ligados, terminar carteira entra em spendPath sem sincronização automática', () => {
        const run: Run = play(
            [{ action: BOTH }, { action: { type: 'PICK_SOURCES', sources: [] } }, { action: { type: 'TARGET', choice: 'later' } }],
            OFF
        );

        expect(run.state.step).toBe('spendPath');
        expect(chipIds(run.log.at(-1))).toEqual(['spendPath.statement', 'spendPath.later']);
        assertNoNewFormat(run.log, run.state);
    });
});
