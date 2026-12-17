import { describe, expect, it } from 'vitest';
import type { InvestmentFileReading } from '../../../../investment-import/services/investment-file-intake.service';
import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { ONBOARDING_FILES, ONBOARDING_SCRIPT } from '../onboarding-steps';
import { FileStep, ScriptFile, ScriptFileOutcome } from '../script-files';
import { ScriptAction, ScriptEffect, ScriptMessage, ScriptState, ScriptTurn } from '../script.types';

type Move =
    | { readonly action: ScriptAction }
    | { readonly file: ScriptFile; readonly outcome?: ScriptFileOutcome; readonly expectRead?: { readonly consent: boolean } };

interface Run {
    readonly state: ScriptState;
    readonly log: ScriptMessage[];
    readonly effects: ScriptEffect[];
    readonly reads: { readonly consent: boolean }[];
}

const NEGOTIATION: ScriptFile = file('negociacao-b3-2019-11-a-2026-11.xlsx', 'b3', ['negotiation']);
const MOVEMENT: ScriptFile = file('movimentacao-b3-2019-11-a-2026-11.xlsx', 'b3', ['movement']);
const POSITION: ScriptFile = file('posicao-b3-2026-11-28.xlsx', 'b3', ['position']);
const AVENUE_PDF: ScriptFile = file('extrato-avenue-out-2026.pdf', 'model', []);
const WALLET_PRINT: ScriptFile = file('print-carteira-metamask.png', 'model', []);
const BINANCE_CSV: ScriptFile = file('binance-historico.csv', 'crypto_csv', []);

function file(name: string, format: ScriptFile['format'], b3Reports: readonly string[]): ScriptFile {
    return { name, sha256: `sha-${name}`, format, b3Reports, modelConsent: false, enableModule: null };
}

function reading(overrides: Partial<InvestmentFileReading> = {}): ScriptFileOutcome {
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
                positions: [{ ticker: 'PETR4', name: 'Petrobras PN', quantity: '200', averagePrice: '38.12' }],
                ...overrides
            }
        }
    };
}

const UNREADABLE: ScriptFileOutcome = { module: 'portfolio', result: { kind: 'unreadable', reason: 'model.unreadable' } };

function play(moves: readonly Move[]): Run {
    const first: ScriptTurn = ONBOARDING_SCRIPT.initial('Marina');
    const run: { state: ScriptState; log: ScriptMessage[]; effects: ScriptEffect[]; reads: { consent: boolean }[] } = {
        state: first.state,
        log: [...first.messages],
        effects: [],
        reads: []
    };
    for (const move of moves) {
        const turn: ScriptTurn = 'action' in move ? ONBOARDING_SCRIPT.reduce(run.state, move.action) : received(run, move);
        run.state = turn.state;
        run.log.push(...turn.messages);
        run.effects.push(...turn.effects);
    }
    return run;
}

function received(run: { state: ScriptState; reads: { consent: boolean }[] }, move: Extract<Move, { file: ScriptFile }>): ScriptTurn {
    const first: FileStep = ONBOARDING_FILES.receive(run.state, move.file, null);
    if (first.kind === 'turn') {
        expect(move.expectRead).toBeUndefined();
        return first.turn;
    }
    expect({ consent: first.consent }).toEqual(move.expectRead);
    run.reads.push({ consent: first.consent });
    const second: FileStep = ONBOARDING_FILES.receive(run.state, move.file, move.outcome ?? reading());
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

const ONLY_PORTFOLIO: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: true, spending: false };
const BOTH: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: true, spending: true };
const CONFIRM: ScriptAction = { type: 'CONFIRM_IMPORT' };
const TARGET_LATER: ScriptAction = { type: 'TARGET', choice: 'later' };

describe('roteiro de investimentos (roteiros guiados do protótipo)', () => {
    it('Só investimentos: Negociação e Movimentação da B3, lidas direto e conferidas antes de gravar', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: CONFIRM },
            { file: MOVEMENT, expectRead: { consent: false }, outcome: reading({ operations: 25, assets: 3 }) },
            { action: CONFIRM },
            { action: TARGET_LATER },
            { action: { type: 'GO_DASHBOARD' } }
        ]);

        expect(texts(run.log.slice(1))).toEqual([
            'person: Meus investimentos',
            'vera: Fechado. Gastos fica desligado por enquanto; dá para ligar em Configurações › Módulos, ou é só me pedir aqui.',
            'vera: Onde estão seus investimentos hoje? Pode marcar mais de um.',
            'person: Corretora no Brasil',
            'vera: Na B3 são dois arquivos em Excel: primeiro a Negociação, com suas compras e vendas. Eu leio direto, sem modelo de linguagem.',
            'person: negociacao-b3-2019-11-a-2026-11.xlsx',
            'vera: Foi isso que eu vi no arquivo: 12 operações em 4 ativos. Confere antes de eu salvar na carteira:',
            'person: Adicionar à carteira',
            'vera: Salvei na carteira: 12 operações em 4 ativos.',
            'vera: Agora a Movimentação: é ela que traz proventos, desdobramentos e transferências entre corretoras. Sem ela, a quantidade de alguns ativos fica errada.',
            'person: movimentacao-b3-2019-11-a-2026-11.xlsx',
            'vera: Foi isso que eu vi no arquivo: 25 operações em 3 ativos. Confere antes de eu salvar na carteira:',
            'person: Adicionar à carteira',
            'vera: Salvei na carteira: 25 operações em 3 ativos.',
            'vera: Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.',
            'person: Depois',
            'vera: Ok, fica para depois.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:',
            'person: Ir para o painel',
            'system: A pessoa vai para a Visão geral. O que ficou pendente aparece num cartão "Continuar configuração".'
        ]);
        expect(run.reads).toEqual([{ consent: false }, { consent: false }]);
        expect(run.effects).toEqual([
            { type: 'modules', modules: { portfolio: true, spending: false } },
            { type: 'portfolioImport', previewId: '0190c0de-0000-7000-8000-000000000001' },
            { type: 'portfolioImport', previewId: '0190c0de-0000-7000-8000-000000000001' },
            { type: 'evolutionPreview', at: 2 }
        ]);
        expect(run.state.status).toBe('done');
        expect(pendingKeys(run.state)).toEqual(['portfolio.target']);
    });

    it('o guia da B3 vem no cartão de envio com link e o selo de conferido', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { action: { type: 'PICK_SOURCES', sources: ['b3'] } }]);
        const card: Record<string, unknown> | undefined = run.log.at(-1)?.payload.card;

        expect(card).toMatchObject({
            type: 'upload',
            expect: 'a Negociação (Excel é o melhor)',
            guide: {
                key: 'b3neg',
                title: 'Negociação da B3 (compras e vendas)',
                checked: true,
                reviewedOn: '2026-11-28',
                links: [{ label: 'Área do Investidor da B3', url: 'https://www.investidor.b3.com.br/login' }]
            }
        });
        expect(chipIds(run.log.at(-1))).toEqual(['files.none']);
    });

    it('a revisão mostra as posições e nada é gravado antes de CONFIRM_IMPORT', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: NEGOTIATION, expectRead: { consent: false }, outcome: reading({ blocked: 2, addsToPosition: 1 }) }
        ]);
        const review: ScriptMessage | undefined = run.log.at(-1);

        expect(run.effects.some((effect: ScriptEffect): boolean => effect.type === 'portfolioImport')).toBe(false);
        expect(review?.text.split('\n\n')).toEqual([
            'Foi isso que eu vi no arquivo: 10 operações em 4 ativos. Confere antes de eu salvar na carteira:',
            '2 linhas ficam de fora porque não consegui casar com um ativo que eu conheço. Você cadastra à mão depois, na carteira.',
            '1 linha mexe em ativos que já estão na carteira; eu somo à posição.'
        ]);
        expect(review?.payload.card).toMatchObject({
            type: 'review',
            previewId: '0190c0de-0000-7000-8000-000000000001',
            blocked: 2,
            missingCost: false,
            positions: [{ ticker: 'PETR4', quantity: '200' }]
        });
        expect(chipIds(review)).toEqual(['review.confirm', 'review.fix']);
    });

    it('Os dois, permissão negada (parte de investimentos): sem a Movimentação, Avenue negada, nada vai ao modelo', () => {
        const run: Run = play([
            { action: BOTH },
            { action: { type: 'PICK_SOURCES', sources: ['b3', 'ext'] } },
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: CONFIRM },
            { action: { type: 'NO_FILE' } },
            { action: { type: 'PICK_BROKER', broker: 'avenue' } },
            { file: AVENUE_PDF },
            { action: { type: 'CONSENT', allow: false } },
            { action: TARGET_LATER }
        ]);

        expect(texts(run.log).slice(-13)).toEqual([
            'person: Não tenho agora',
            'vera: Sem problema, deixo anotado e te lembro no painel. Seguindo.',
            'vera: Em qual corretora no exterior?',
            'person: Avenue',
            'vera: Manda o extrato mensal, de preferência o PDF. Se só tiver print ou outro formato, manda também.',
            'person: extrato-avenue-out-2026.pdf',
            'vera: Para ler esse extrato, eu envio o arquivo a um modelo de linguagem, por um serviço da Vercel. Nome do titular, documento e número da conta vão mascarados quando o arquivo tem texto; numa imagem, podem aparecer.',
            'person: Não enviar',
            'vera: Não enviei nada. Descartei o arquivo e anotei para você cadastrar à mão depois.',
            'vera: Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.',
            'person: Depois',
            'vera: Ok, fica para depois.',
            'vera: Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.'
        ]);
        expect(run.reads).toEqual([{ consent: false }]);
        expect(run.state.step).toBe('spendPath');
        expect(pendingKeys(run.state)).toEqual(['portfolio.b3Movement', 'portfolio.foreignManual', 'portfolio.target']);
        expect(run.state.portfolio.consent).toBeNull();
    });

    it('o pedido de permissão leva o cartão do arquivo e os dois botões', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['ext'] } },
            { action: { type: 'PICK_BROKER', broker: 'inter' } },
            { file: AVENUE_PDF }
        ]);
        const asked: ScriptMessage | undefined = run.log.at(-1);

        expect(run.log.at(-3)?.payload.card).toMatchObject({ guide: { key: 'inter', checked: false } });
        expect(asked?.text.split('\n\n').at(-1)).toBe('Permite o envio deste arquivo?');
        expect(asked?.payload.card).toEqual({
            type: 'consent',
            fileName: 'extrato-avenue-out-2026.pdf',
            resend: { modelConsent: true }
        });
        expect(asked?.payload.chips?.map((chip: { action: ScriptAction }) => chip.action)).toEqual([
            { type: 'CONSENT', allow: true },
            { type: 'CONSENT', allow: false }
        ]);
    });

    it('Cripto na carteira própria: o print pede a permissão, e a conferência avisa que falta o preço de compra', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['crypto'] } },
            { action: { type: 'PICK_EXCHANGE', exchange: 'selfcustody' } },
            { file: WALLET_PRINT },
            {
                file: { ...WALLET_PRINT, modelConsent: true },
                expectRead: { consent: true },
                outcome: reading({ source: 'model', documentType: 'screenshot', operations: 2, assets: 2, assumedCost: 2 })
            },
            { action: CONFIRM },
            { action: TARGET_LATER }
        ]);

        expect(texts(run.log.slice(1))).toEqual([
            'person: Meus investimentos',
            'vera: Fechado. Gastos fica desligado por enquanto; dá para ligar em Configurações › Módulos, ou é só me pedir aqui.',
            'vera: Onde estão seus investimentos hoje? Pode marcar mais de um.',
            'person: Cripto',
            'vera: Onde está sua cripto? Se estiver em mais de um lugar, começa pelo maior.',
            'person: Carteira própria',
            'vera: Na carteira própria não tem extrato para exportar. Me manda um print dos saldos ou qualquer arquivo que mostre as moedas e as quantidades.',
            'person: print-carteira-metamask.png',
            'vera: Para ler esse arquivo, eu envio ele a um modelo de linguagem, por um serviço da Vercel. Endereços de carteira que aparecerem vão junto; seed e chave privada nunca devem estar no arquivo.',
            'person: Permitir este envio',
            'vera: Foi isso que eu vi no arquivo: 2 operações em 2 ativos. Confere antes de eu salvar na carteira:',
            'person: Adicionar à carteira',
            'vera: Salvei na carteira: 2 operações em 2 ativos.',
            'vera: Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.',
            'person: Depois',
            'vera: Ok, fica para depois.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:'
        ]);
        const review: ScriptMessage | undefined = run.log[11];
        expect(review?.text).toContain('O print não traz o preço de compra');
        expect(review?.payload.card).toMatchObject({ missingCost: true });
        expect(run.log[7]?.payload.card).toMatchObject({ guide: { key: 'selfcustody', checked: true } });
        expect(run.reads).toEqual([{ consent: true }]);
        expect(pendingKeys(run.state)).toEqual(['portfolio.target']);
    });

    it('Fora do roteiro (parte de investimentos): pergunta solta, Negociação antes de escolher, Posição, pausa e "quero ligar gastos"', () => {
        const run: Run = play([
            { action: { type: 'TEXT', text: 'quanto rendeu minha carteira?' } },
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: CONFIRM },
            { file: POSITION, expectRead: { consent: false } },
            { action: { type: 'SKIP' } },
            { action: { type: 'RESUME' } },
            { action: { type: 'TEXT', text: 'quero ligar gastos também' } }
        ]);

        expect(texts(run.log.slice(1))).toEqual([
            'person: quanto rendeu minha carteira?',
            'vera: Aqui eu sigo um roteiro curto para montar a conta, então ainda não respondo perguntas soltas.',
            'person: negociacao-b3-2019-11-a-2026-11.xlsx',
            'system: Investimentos ligado pelo arquivo. Gastos fica desligado; dá para ligar depois.',
            'vera: Foi isso que eu vi no arquivo: 12 operações em 4 ativos. Confere antes de eu salvar na carteira:',
            'person: Adicionar à carteira',
            'vera: Salvei na carteira: 12 operações em 4 ativos.',
            'vera: Agora a Movimentação: é ela que traz proventos, desdobramentos e transferências entre corretoras. Sem ela, a quantidade de alguns ativos fica errada.',
            'person: posicao-b3-2026-11-28.xlsx',
            'vera: Esse é o relatório de Posição. Ele serve para conferir, mas não monta a carteira: preciso da Negociação e da Movimentação.',
            'person: Continuar depois',
            'vera: Tudo bem. Guardei a conversa e tudo o que você já fez. No painel fica um cartão para você continuar daqui, quando quiser.',
            'system: A pessoa vai para o painel. Cartão "Continuar configuração · 2 etapas pela frente".',
            'system: A pessoa tocou em "Continuar configuração" no painel. A conversa reabre com todo o histórico acima.',
            'vera: Que bom te ver de volta. Continuo de onde paramos: Movimentação da B3.',
            'vera: Agora a Movimentação: é ela que traz proventos, desdobramentos e transferências entre corretoras. Sem ela, a quantidade de alguns ativos fica errada.',
            'person: quero ligar gastos também',
            'vera: Gastos ligado. Quer configurar agora? Leva uns dois minutos.'
        ]);
        expect(run.effects.at(-1)).toEqual({ type: 'modules', modules: { portfolio: true, spending: true } });
        expect(chipIds(run.log.at(-1))).toEqual(['configure.spending.now', 'configure.spending.later']);
    });

    it('uma nota no lugar da B3 pede a permissão e, gravada, deixa a pendência da Negociação e da Movimentação', () => {
        const note: ScriptFile = file('nota-corretagem.pdf', 'model', []);
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: note },
            {
                file: { ...note, modelConsent: true },
                expectRead: { consent: true },
                outcome: reading({ source: 'model', operations: 1, assets: 1 })
            },
            { action: CONFIRM }
        ]);

        expect(run.log[7]?.text).toMatch(/^Esse arquivo \(nota-corretagem\.pdf\) não é o Excel da B3, que eu leio direto\./);
        expect(pendingKeys(run.state)).toEqual(['portfolio.b3Reports']);
        expect(run.state.step).toBe('target');
    });

    it('a permissão vale só para aquele arquivo: outro arquivo com modelConsent pede de novo e não lê', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['ext'] } },
            { action: { type: 'PICK_BROKER', broker: 'avenue' } },
            { file: AVENUE_PDF },
            { file: { ...file('outro.pdf', 'model', []), modelConsent: true } }
        ]);

        expect(run.reads).toEqual([]);
        expect(run.state.portfolio.consent).toMatchObject({ sha256: 'sha-outro.pdf', origin: 'foreign' });
        expect(run.log.at(-1)?.payload.card).toMatchObject({ type: 'consent', fileName: 'outro.pdf' });
    });

    it('arquivo ilegível recebe "não consegui ler", sem gravar, e a etapa continua', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['ext'] } },
            { action: { type: 'PICK_BROKER', broker: 'avenue' } },
            { file: AVENUE_PDF },
            { file: { ...AVENUE_PDF, modelConsent: true }, expectRead: { consent: true }, outcome: UNREADABLE }
        ]);

        expect(run.log.at(-1)?.text).toBe(
            'Não consegui ler esse arquivo, e nada foi salvo. Manda outro arquivo, ou o mesmo em outro formato.'
        );
        expect(run.state.step).toBe('extFile');
        expect(run.state.portfolio.review).toBeNull();
        expect(run.effects.filter((effect: ScriptEffect): boolean => effect.type === 'portfolioImport')).toEqual([]);
    });

    it('o mesmo arquivo de novo, sem nada novo, não abre revisão', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: NEGOTIATION, expectRead: { consent: false }, outcome: reading({ duplicates: 12 }) }
        ]);

        expect(run.log.at(-1)?.text).toMatch(/^Li o arquivo, mas não achei nada novo para salvar/);
        expect(run.state.portfolio.review).toBeNull();
    });

    it('a Binance pelo CSV é lida direto; um print na etapa do CSV recebe o pedido do CSV', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['crypto'] } },
            { action: { type: 'PICK_EXCHANGE', exchange: 'binance' } },
            { file: WALLET_PRINT },
            { file: BINANCE_CSV, expectRead: { consent: false }, outcome: reading({ source: 'crypto_csv', operations: 3, assets: 2 }) },
            { action: CONFIRM }
        ]);

        expect(run.log[7]?.payload.card).toMatchObject({ accept: '.csv', guide: { key: 'binance', checked: true } });
        expect(run.log[9]?.text).toBe('Para cripto, preciso do CSV exportado da exchange.');
        expect(run.reads).toEqual([{ consent: false }]);
        expect(run.state.step).toBe('target');
    });

    it('no C6 Global Invest, a Vera explica e cria a pendência de cadastro à mão', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['ext'] } },
            { action: { type: 'PICK_BROKER', broker: 'c6' } }
        ]);

        expect(texts(run.log.slice(-3))).toEqual([
            'person: C6 Global Invest',
            'vera: No C6 Global Invest o dinheiro fica num fundo do próprio C6, então não existe o extrato mensal de corretora que eu leio.',
            'vera: Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.'
        ]);
        expect(pendingKeys(run.state)).toEqual(['portfolio.c6']);
    });

    it('renda fixa no banco: o formulário, o FGC do emissor e "Definir agora", que abre o editor da carteira-alvo no fim', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['bank'] } },
            { action: { type: 'BANK_FIXED', issuer: 'Banco Exemplo' } },
            { action: { type: 'TARGET', choice: 'now' } }
        ]);

        expect(run.log[5]?.payload.card).toEqual({ type: 'fixedIncome', submit: 'POST /fixed-income/titles' });
        expect(texts(run.log.slice(6, 10))).toEqual([
            'person: Título do Banco Exemplo cadastrado',
            'vera: Anotado. Como está no Banco Exemplo, eu acompanho a cobertura do FGC desse emissor para você.',
            'vera: Quer definir a carteira-alvo agora? É a divisão que você quer entre as classes.',
            'person: Definir agora'
        ]);
        expect(texts(run.log.slice(10, 11))).toEqual([
            'vera: Quando terminarmos aqui, abro a carteira-alvo já preenchida com uma sugestão moderada: você ajusta o que quiser ou só salva. Seguindo.'
        ]);
        expect(pendingKeys(run.state)).toEqual(['portfolio.target']);
        expect(run.state.portfolio.targetNow).toBe(true);
        expect(ONBOARDING_SCRIPT.view(run.state)).toMatchObject({ status: 'done', exitScreen: 'targets' });
    });

    it('"Depois" na carteira-alvo deixa a pendência e sai pela tela inicial do módulo', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: [] } },
            { action: { type: 'TARGET', choice: 'later' } }
        ]);

        expect(pendingKeys(run.state)).toContain('portfolio.target');
        expect(ONBOARDING_SCRIPT.view(run.state)).toMatchObject({ status: 'done', exitScreen: null });
    });

    it('nenhuma fonte marcada deixa a pendência de cadastro à mão e segue para a carteira-alvo', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { action: { type: 'PICK_SOURCES', sources: [] } }]);

        expect(texts(run.log.slice(-3, -1))).toEqual([
            'person: Nenhum desses',
            'vera: Tudo bem. Você cadastra os ativos à mão depois, em Carteira › Adicionar.'
        ]);
        expect(run.state.step).toBe('target');
        expect(pendingKeys(run.state)).toEqual(['portfolio.manual']);
    });
});

describe('prévia da evolução depois da B3', () => {
    const TO_B3: readonly Move[] = [{ action: ONLY_PORTFOLIO }, { action: { type: 'PICK_SOURCES', sources: ['b3'] } }];

    function previews(run: Run): ScriptEffect[] {
        return run.effects.filter((effect: ScriptEffect): boolean => effect.type === 'evolutionPreview');
    }

    it('a Negociação sozinha não pede a prévia: ela espera a Movimentação', () => {
        const run: Run = play([...TO_B3, { file: NEGOTIATION, expectRead: { consent: false } }, { action: CONFIRM }]);

        expect(run.state.step).toBe('b3Movement');
        expect(previews(run)).toEqual([]);
        expect(run.state.portfolio.evolutionPreviewed).toBe(false);
    });

    it('sem a Movimentação ("Não tenho agora"), a prévia sai logo depois da resposta, antes da etapa seguinte', () => {
        const negotiated: Run = play([...TO_B3, { file: NEGOTIATION, expectRead: { consent: false } }, { action: CONFIRM }]);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(negotiated.state, { type: 'NO_FILE' });

        expect(turn.effects).toEqual([{ type: 'evolutionPreview', at: 2 }]);
        expect(texts(turn.messages.slice(0, 2))).toEqual([
            'person: Não tenho agora',
            'vera: Sem problema, deixo anotado e te lembro no painel. Seguindo.'
        ]);
        expect(turn.state.portfolio.evolutionPreviewed).toBe(true);
    });

    it('"Não tenho agora" na Negociação não pede a prévia', () => {
        const run: Run = play([...TO_B3, { action: { type: 'NO_FILE' } }]);

        expect(previews(run)).toEqual([]);
    });

    it('um arquivo com a Negociação e a Movimentação pede a prévia uma vez, depois do "Salvei"', () => {
        const both: ScriptFile = file('b3-completo.xlsx', 'b3', ['negotiation', 'movement']);
        const run: Run = play([...TO_B3, { file: both, expectRead: { consent: false } }, { action: CONFIRM }]);

        expect(previews(run)).toEqual([{ type: 'evolutionPreview', at: 2 }]);
        expect(run.state.step).toBe('target');
    });

    it('com a prévia já mostrada, outra B3 gravada não pede de novo', () => {
        const reviewing: Run = play([
            ...TO_B3,
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: CONFIRM },
            { file: MOVEMENT, expectRead: { consent: false } }
        ]);
        const shown: ScriptState = { ...reviewing.state, portfolio: { ...reviewing.state.portfolio, evolutionPreviewed: true } };

        expect(ONBOARDING_SCRIPT.reduce(shown, CONFIRM).effects).toEqual([
            { type: 'portfolioImport', previewId: '0190c0de-0000-7000-8000-000000000001' }
        ]);
    });

    it('cripto e nota não pedem a prévia', () => {
        const note: ScriptFile = file('nota-corretagem.pdf', 'model', []);
        const noted: Run = play([
            ...TO_B3,
            { file: note },
            { file: { ...note, modelConsent: true }, expectRead: { consent: true }, outcome: reading({ source: 'model' }) },
            { action: CONFIRM }
        ]);
        const crypto: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['crypto'] } },
            { action: { type: 'PICK_EXCHANGE', exchange: 'binance' } },
            { file: BINANCE_CSV, expectRead: { consent: false }, outcome: reading({ source: 'crypto_csv' }) },
            { action: CONFIRM }
        ]);

        expect(previews(noted)).toEqual([]);
        expect(previews(crypto)).toEqual([]);
    });
});

describe('arquivo de investimento com Investimentos desligado', () => {
    const ONLY_SPENDING: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: false, spending: true };

    it('oferece "Ligar Investimentos e ler"; o mesmo arquivo com enableModule liga o módulo e abre a revisão', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { file: NEGOTIATION },
            { file: { ...NEGOTIATION, enableModule: 'portfolio' }, expectRead: { consent: false } }
        ]);

        expect(texts(run.log.slice(-4, -1))).toEqual([
            'person: negociacao-b3-2019-11-a-2026-11.xlsx',
            'vera: Esse parece um arquivo de investimentos, e você deixou Investimentos desligado.',
            'person: Ligar Investimentos e ler'
        ]);
        expect(run.log.at(-3)?.payload.chips).toEqual([
            {
                id: 'enable.portfolio',
                label: 'Ligar Investimentos e ler',
                action: { type: 'ENABLE_MODULE', module: 'portfolio', fromFile: true }
            },
            {
                id: 'enable.portfolio.skip',
                label: 'Agora não',
                quiet: true,
                action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false }
            }
        ]);
        expect(run.log.at(-1)?.payload.card).toMatchObject({ type: 'review' });
        expect(run.effects.at(-1)).toEqual({ type: 'modules', modules: { portfolio: true, spending: true } });
        expect(run.state).toMatchObject({ status: 'active', step: 'b3File', plan: ['target', 'spendPath'], moduleOffer: null });
    });

    it('um PDF com o módulo desligado liga e pede a permissão antes de ler', () => {
        const run: Run = play([{ action: ONLY_SPENDING }, { file: AVENUE_PDF }, { file: { ...AVENUE_PDF, enableModule: 'portfolio' } }]);

        expect(run.reads).toEqual([]);
        expect(run.state.step).toBe('extFile');
        expect(run.log.at(-1)?.payload.card).toMatchObject({ type: 'consent', resend: { modelConsent: true } });
    });

    it('"Agora não" descarta o arquivo e não liga nada', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { file: NEGOTIATION },
            { action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false } }
        ]);

        expect(texts(run.log.slice(-2))).toEqual(['person: Agora não', 'vera: Descartei o arquivo. Seguimos de onde paramos.']);
        expect(run.state.modules).toEqual({ portfolio: false, spending: true });
        expect(run.state.moduleOffer).toBeNull();
    });

    it('ligar Investimentos depois de concluir e configurar agora entra nas fontes', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'ENABLE_MODULE', module: 'portfolio' } },
            { action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: true } }
        ]);

        expect(texts(run.log.slice(-4))).toEqual([
            'person: Ligar Investimentos',
            'vera: Investimentos ligado. Quer configurar agora? Leva uns dois minutos.',
            'person: Configurar agora',
            'vera: Onde estão seus investimentos hoje? Pode marcar mais de um.'
        ]);
        expect(run.state).toMatchObject({ status: 'active', step: 'sources' });
    });

    it('"Mais tarde" deixa a pendência e a conversa concluída', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'SPEND_PATH', path: 'later' } },
            { action: { type: 'GOAL', goalBps: null, incomeMinor: null } },
            { action: { type: 'ENABLE_MODULE', module: 'portfolio' } },
            { action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false } }
        ]);

        expect(run.log.at(-1)?.text).toBe('Ok. Fica um cartão no painel para você continuar.');
        expect(run.state.status).toBe('done');
        expect(pendingKeys(run.state)).toContain('setup.sources');
    });

    it('"Mais tarde" no meio dos gastos deixa a pendência e volta à etapa em que estava', () => {
        const run: Run = play([
            { action: ONLY_SPENDING },
            { action: { type: 'ENABLE_MODULE', module: 'portfolio' } },
            { action: { type: 'CONFIGURE_MODULE', module: 'portfolio', now: false } }
        ]);

        expect(texts(run.log.slice(-2))).toEqual([
            'vera: Ok. Fica um cartão no painel para você continuar.',
            'vera: Agora os gastos. Você pode ligar a sincronização automática, que traz as transações do banco sozinha todo dia, ou mandar o extrato em OFX ou CSV.'
        ]);
        expect(run.state).toMatchObject({ status: 'active', step: 'spendPath' });
        expect(pendingKeys(run.state)).toContain('setup.sources');
    });
});

describe('arquivo fora da etapa e ações fora de hora', () => {
    it('arquivo na etapa das fontes recebe "estamos em outra etapa"', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { file: NEGOTIATION }]);

        expect(run.log.at(-2)?.text).toBe(
            'Recebi negociacao-b3-2019-11-a-2026-11.xlsx, mas agora estamos em outra etapa (Onde estão os investimentos). Termina esta que eu te peço o arquivo na hora certa.'
        );
    });

    it('arquivo na etapa das fontes não devolve os botões da escolha de módulos (#518)', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { file: NEGOTIATION }]);

        expect(chipIds(run.log.at(-1))).toEqual([]);
        expect(run.log.at(-1)?.payload.card?.type).toBe('sources');
        expect(run.state.offered).toBeNull();
    });

    it('pergunta solta na etapa das fontes mostra a lista de novo, aberta (#518)', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { action: { type: 'TEXT', text: 'quanto rende o CDI?' } }]);

        expect(run.log.at(-1)?.payload.card?.type).toBe('sources');
        expect(chipIds(run.log.at(-1))).toEqual([]);
    });

    it('arquivo durante a pausa oferece retomar a configuração', () => {
        const run: Run = play([{ action: ONLY_PORTFOLIO }, { action: { type: 'SKIP' } }, { file: NEGOTIATION }]);

        expect(run.log.at(-1)?.text).toBe('Recebi. Para usar esse arquivo, volto à configuração rapidinho.');
        expect(chipIds(run.log.at(-1))).toEqual(['resume']);
    });

    it('PDF antes de escolher os módulos pede a escolha primeiro', () => {
        const run: Run = play([{ file: AVENUE_PDF }]);

        expect(run.log.at(-1)?.text).toBe('Antes do arquivo, me diz o que você quer acompanhar: assim eu sei o que fazer com ele.');
        expect(run.state.chosen).toBe(false);
    });

    it('a revisão vencida pede o arquivo de novo, sem gravar', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: { type: 'CONFIRM_IMPORT', stale: true } }
        ]);

        expect(run.log.at(-1)?.text).toMatch(/^Essa leitura venceu/);
        expect(run.effects.filter((effect: ScriptEffect): boolean => effect.type === 'portfolioImport')).toEqual([]);
        expect(run.state.portfolio.review).toBeNull();
    });

    it('"Tem algo errado" descarta a leitura', () => {
        const run: Run = play([
            { action: ONLY_PORTFOLIO },
            { action: { type: 'PICK_SOURCES', sources: ['b3'] } },
            { file: NEGOTIATION, expectRead: { consent: false } },
            { action: { type: 'FIX_IMPORT' } }
        ]);

        expect(run.log.at(-1)?.text).toMatch(/^Descartei essa leitura; nada foi salvo\./);
        expect(run.state.portfolio.review).toBeNull();
    });

    it.each<[string, readonly Move[], ScriptAction]>([
        ['CONFIRM_IMPORT sem revisão', [{ action: ONLY_PORTFOLIO }, { action: { type: 'PICK_SOURCES', sources: ['b3'] } }], CONFIRM],
        [
            'CONSENT com allow=true pelas ações',
            [
                { action: ONLY_PORTFOLIO },
                { action: { type: 'PICK_SOURCES', sources: ['ext'] } },
                { action: { type: 'PICK_BROKER', broker: 'avenue' } },
                { file: AVENUE_PDF }
            ],
            { type: 'CONSENT', allow: true }
        ],
        [
            'CONSENT sem pedido',
            [{ action: ONLY_PORTFOLIO }, { action: { type: 'PICK_SOURCES', sources: ['b3'] } }],
            { type: 'CONSENT', allow: false }
        ],
        ['ENABLE_MODULE fromFile pelas ações', [{ action: ONLY_PORTFOLIO }], { type: 'ENABLE_MODULE', module: 'spending', fromFile: true }],
        ['ENABLE_MODULE antes de escolher', [], { type: 'ENABLE_MODULE', module: 'spending' }],
        ['PICK_BROKER na etapa das fontes', [{ action: ONLY_PORTFOLIO }], { type: 'PICK_BROKER', broker: 'avenue' }],
        [
            'CONFIGURE_MODULE de módulo desligado sem oferta',
            [{ action: ONLY_PORTFOLIO }],
            { type: 'CONFIGURE_MODULE', module: 'spending', now: true }
        ]
    ])('%s responde onboarding.action_out_of_step', (_label: string, before: readonly Move[], action: ScriptAction) => {
        const { state } = play(before);

        expect(() => ONBOARDING_SCRIPT.reduce(state, action)).toThrow(OnboardingActionOutOfStepError);
    });
});

describe('saldos na primeira configuração', () => {
    const positions = [
        { product: 'CDB', institution: 'Nubank', amountCents: 2000000, currency: 'BRL', status: 'ready' },
        { product: 'PETR4', institution: null, amountCents: 500000, currency: 'BRL', status: 'ready' },
        { product: 'Tesouro IPCA', institution: null, amountCents: 1000000, currency: 'BRL', status: 'ready' }
    ] as const;
    const confirm: ScriptAction = { type: 'CONFIRM_POSITIONS', positions };

    it('um toque confirma o lote direto em sources, sem gravar antes nem aceitar repetição', () => {
        const chosen: Run = play([{ action: ONLY_PORTFOLIO }]);
        expect(chosen.effects).toEqual([{ type: 'modules', modules: { portfolio: true, spending: false } }]);
        const saved: ScriptTurn = ONBOARDING_SCRIPT.reduce(chosen.state, confirm);
        expect(saved.effects).toEqual([{ type: 'declaredPositions', positions }]);
        expect(saved.state.step).toBe('target');
        expect(() => ONBOARDING_SCRIPT.reduce(saved.state, confirm)).toThrow(OnboardingActionOutOfStepError);
    });

    it('taxa, índice e vencimento ausentes geram pendência sem exigir o formulário', () => {
        const result: Run = play([{ action: ONLY_PORTFOLIO }, { action: confirm }]);
        expect(result.state.pending).toContainEqual({
            key: 'portfolio.positionDetails',
            label: expect.stringMatching(/taxa.*índice.*vencimento/i)
        });
    });

    it('sem IA indica indisponibilidade e mantém o formulário de renda fixa', () => {
        const chosen: Run = play([{ action: ONLY_PORTFOLIO }]);
        expect(chosen.log.at(-1)?.payload.card).toMatchObject({ type: 'sources', positionInput: 'unavailable' });
        const bank: ScriptTurn = ONBOARDING_SCRIPT.reduce(chosen.state, { type: 'PICK_SOURCES', sources: ['bank'] });
        expect(bank.messages.at(-1)?.payload.card).toEqual({ type: 'fixedIncome', submit: 'POST /fixed-income/titles' });
        expect(ONBOARDING_SCRIPT.reduce(bank.state, { type: 'BANK_FIXED', issuer: 'Nubank' }).state.step).toBe('target');
    });

    it('recusar o consentimento não chama IA nem bloqueia o cadastro manual', () => {
        const first: ScriptState = { ...ONBOARDING_SCRIPT.initial(null).state, aiAvailable: true, askAiConsent: true };
        const chosen: ScriptTurn = ONBOARDING_SCRIPT.reduce(first, ONLY_PORTFOLIO);
        const declined: ScriptTurn = ONBOARDING_SCRIPT.reduce(chosen.state, { type: 'AI_CONSENT', allow: false });
        expect(declined.effects).toEqual([]);
        expect(declined.messages.at(-1)?.payload.card).toMatchObject({ positionInput: 'unavailable' });
        const manual: ScriptTurn = ONBOARDING_SCRIPT.reduce(declined.state, { type: 'PICK_SOURCES', sources: ['bank'] });
        expect(manual.messages.at(-1)?.payload.card).toMatchObject({ type: 'fixedIncome' });
        const saved: ScriptTurn = ONBOARDING_SCRIPT.reduce(manual.state, { type: 'BANK_FIXED', issuer: 'Nubank' });
        expect(ONBOARDING_SCRIPT.reduce(saved.state, TARGET_LATER).state.status).toBe('done');
    });

    it('conta nova permite a IA na origem e confirma sem escolher origens nem passar pelo formulário', () => {
        const first: ScriptState = { ...ONBOARDING_SCRIPT.initial(null).state, aiAvailable: true, askAiConsent: true };
        const chosen: ScriptTurn = ONBOARDING_SCRIPT.reduce(first, ONLY_PORTFOLIO);
        expect(chosen.messages.at(-1)?.payload.card).toMatchObject({ positionInput: 'consent' });
        const consent: ScriptTurn = ONBOARDING_SCRIPT.reduce(chosen.state, { type: 'AI_CONSENT', allow: true });
        expect(consent.effects).toEqual([{ type: 'aiConsent' }]);
        expect(consent.messages.at(-1)?.payload.card).toMatchObject({ positionInput: 'ready' });
        const saved: ScriptTurn = ONBOARDING_SCRIPT.reduce(consent.state, confirm);
        expect(saved.effects).toHaveLength(1);
        expect(saved.state.step).toBe('target');
        expect(ONBOARDING_SCRIPT.reduce(saved.state, TARGET_LATER).state.status).toBe('done');
    });
});
