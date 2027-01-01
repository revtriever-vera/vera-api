import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANK_GUIDES } from './guides/bank-guides';
import { DownloadGuide } from './guides/download-guide';
import { INVESTMENT_GUIDES } from './guides/investment-guides';
import { ONBOARDING_FILES, ONBOARDING_SCRIPT } from './onboarding-steps';
import { evolutionPreviewMessage } from './portfolio/evolution-preview';
import { PORTFOLIO_PENDING, PORTFOLIO_STEPS } from './portfolio/portfolio.types';
import { FileStep, ScriptFile, ScriptFileOutcome } from './script-files';
import { stepPendingLabelOf } from './script-pending';
import { ScriptAction, ScriptCapabilities, ScriptMessage, ScriptState, ScriptTurn, WELCOME_STEPS } from './script.types';
import { normalizeStoredScriptMessage } from './spending/legacy-message';
import { LEGACY_SPENDING_STEPS, SPENDING_PENDING, SPENDING_STEPS } from './spending/spending.types';

const FORBIDDEN_PROVIDERS: RegExp = /pluggy|malvo/i;
const SRC_ROOT: string = join(__dirname, '../../../..');

const VISIBLE_TEXT_TARGETS: readonly string[] = [
    'modules/ai-assistant/domain/help',
    'core/mail/templates',
    'modules/billing/templates',
    'modules/goal-notices/domain',
    'modules/goal-notices/services/goal-behind.templates.ts',
    'modules/identity/templates',
    'modules/notices/domain',
    'modules/notices/templates',
    'modules/onboarding/domain/script/guides',
    'modules/plans/templates',
    'modules/portfolio-watch/domain',
    'modules/portfolio-watch/services/portfolio-monthly-review.templates.ts',
    'modules/portfolio-watch/services/portfolio-watch-digest.templates.ts',
    'modules/portfolio-watch/services/portfolio-weekly-changes.templates.ts',
    'modules/recurring-notices/domain',
    'modules/recurring-notices/templates',
    'modules/whatsapp/domain/template-catalog.ts'
];

interface LegacyFixture {
    readonly role: string;
    readonly text: string;
    readonly payload: Record<string, unknown>;
    readonly expectCard?: boolean;
}

const LEGACY_MAIN_MESSAGES: readonly LegacyFixture[] = [
    {
        role: 'vera',
        text: 'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.',
        payload: {
            card: {
                type: 'credentials',
                provider: 'pluggy',
                submit: 'PUT /spending/connections/credentials',
                guide: {
                    key: 'pluggy',
                    title: 'Ligar a sincronização automática (Meu Pluggy)',
                    links: [
                        { label: 'Meu Pluggy', url: 'https://meu.pluggy.ai' },
                        { label: 'Painel da Pluggy', url: 'https://dashboard.pluggy.ai' }
                    ]
                }
            },
            chips: [{ id: 'spendPath.statement', label: 'Prefiro mandar o extrato', action: { type: 'SPEND_PATH', path: 'statement' } }]
        },
        expectCard: true
    },
    {
        role: 'vera',
        text: 'Ainda não encontrei uma credencial que o Meu Pluggy aceite.\n\nCola o Client ID e o Client Secret no cartão abaixo. Se o Meu Pluggy recusar, confere se copiou o Client Secret inteiro: ele só aparece uma vez no painel; se perdeu, gera outro.',
        payload: {
            card: { type: 'credentials', provider: 'pluggy', retry: true, submit: 'PUT /spending/connections/credentials' }
        },
        expectCard: true
    },
    {
        role: 'vera',
        text: 'Ainda não encontrei uma credencial que o Meu Pluggy aceite.\n\nCola o Client ID e o Client Secret no cartão abaixo. Se o Meu Pluggy recusar, confere se copiou o Client Secret inteiro: ele só aparece uma vez no painel; se perdeu, gera outro.',
        payload: {}
    },
    { role: 'person', text: 'Credencial do Meu Pluggy salva', payload: {} },
    {
        role: 'vera',
        text: 'Guardei a chave cifrada e testei: está funcionando.\n\nAgora abre a janela do Meu Pluggy aqui mesmo e entra com a sua conta. Eu pego seus bancos sozinha, sem você copiar nada.',
        payload: {
            card: {
                type: 'pluggyConnect',
                connector: 'MeuPluggy',
                token: 'POST /spending/connections/connect-token',
                result: 'POST /spending/connections/connect-result'
            }
        },
        expectCard: true
    },
    {
        role: 'vera',
        text: 'Ainda não recebi nenhum banco do Meu Pluggy. Abre a janela de novo e entra com a sua conta; se preferir, dá para mandar o extrato.',
        payload: { card: { type: 'pluggyConnect', connector: 'MeuPluggy' } },
        expectCard: true
    },
    {
        role: 'vera',
        text: 'Ainda não recebi nenhum banco do Meu Pluggy. Abre a janela de novo e entra com a sua conta; se preferir, dá para mandar o extrato.',
        payload: {}
    },
    {
        role: 'system',
        text: 'A pessoa entrou no Meu Pluggy pela janela da Pluggy. A Vera recebeu 2 conexões.',
        payload: {}
    },
    {
        role: 'vera',
        text: 'Recebi 2 conexões do Meu Pluggy.\n\nNa primeira sincronização eu trago o histórico que o banco liberar; depois, atualizo sozinha.',
        payload: { chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }] }
    },
    { role: 'vera', text: 'Que bom te ver de volta. Continuo de onde paramos: Credencial do Meu Pluggy.', payload: {} },
    { role: 'vera', text: 'Que bom te ver de volta. Continuo de onde paramos: Entrar no Meu Pluggy.', payload: {} },
    {
        role: 'vera',
        text: 'Recebi extrato.ofx, mas agora estamos em outra etapa (Credencial do Meu Pluggy). Termina esta que eu te peço o arquivo na hora certa.',
        payload: {}
    }
];

function collectFiles(target: string): string[] {
    if (!statSync(target).isDirectory()) {
        return [target];
    }
    return readdirSync(target, { withFileTypes: true }).flatMap((entry): string[] => {
        const path: string = join(target, entry.name);
        if (entry.isDirectory()) {
            return collectFiles(path);
        }
        return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
    });
}

function offendersIn(entries: readonly string[]): string[] {
    return entries.filter((entry: string): boolean => FORBIDDEN_PROVIDERS.test(entry));
}

function guideTexts(guide: DownloadGuide): string[] {
    return [guide.title, guide.where, ...guide.steps, ...guide.notes, ...guide.links.flatMap((link): string[] => [link.label, link.url])];
}

function visibleFromMessages(messages: readonly ScriptMessage[]): string[] {
    return messages.flatMap((message: ScriptMessage): string[] => [
        message.text,
        ...(message.payload.chips ?? []).map((chip): string => chip.label),
        ...(message.payload.card === undefined ? [] : [JSON.stringify(message.payload.card)])
    ]);
}

function runSequence(
    start: ScriptState,
    actions: readonly ScriptAction[],
    capabilities: ScriptCapabilities = { bankConnectionsEnabled: true }
): { state: ScriptState; messages: ScriptMessage[] } {
    let state: ScriptState = start;
    const messages: ScriptMessage[] = [];
    for (const action of actions) {
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(state, action, capabilities);
        state = turn.state;
        messages.push(...turn.messages);
    }
    return { state, messages };
}

function receiveFile(
    state: ScriptState,
    file: ScriptFile,
    outcome: ScriptFileOutcome | null
): { state: ScriptState; messages: ScriptMessage[] } {
    const step: FileStep = ONBOARDING_FILES.receive(state, file, outcome);
    if (step.kind === 'read') {
        throw new Error(`unexpected read request for ${file.name}`);
    }
    return { state: step.turn.state, messages: [...step.turn.messages] };
}

function collectPortfolioMessages(opened: ScriptState): ScriptMessage[] {
    const both = runSequence(opened, [
        { type: 'CHOOSE_MODULES', portfolio: true, spending: true },
        { type: 'PICK_SOURCES', sources: ['b3', 'ext', 'crypto', 'bank'] }
    ]);
    const b3File: ScriptFile = {
        name: 'negociacao.xlsx',
        sha256: 's1',
        format: 'b3',
        b3Reports: ['negotiation'],
        modelConsent: false,
        enableModule: null
    };
    const b3Read = receiveFile(both.state, b3File, {
        module: 'portfolio',
        result: {
            kind: 'read',
            reading: {
                previewId: '0190c0de-0000-7000-8000-000000000001',
                expiresAt: '2026-11-28T15:30:00.000Z',
                source: 'b3',
                documentType: 'b3_report',
                operations: 10,
                assets: 3,
                blocked: 0,
                duplicates: 0,
                addsToPosition: 0,
                assumedCost: 0,
                positions: []
            }
        }
    });
    const rest = runSequence(b3Read.state, [
        { type: 'CONFIRM_IMPORT' },
        { type: 'NO_FILE' },
        { type: 'PICK_BROKER', broker: 'c6' },
        { type: 'PICK_EXCHANGE', exchange: 'selfcustody' },
        { type: 'NO_FILE' },
        { type: 'BANK_FIXED', issuer: 'Banco Exemplo' },
        { type: 'TARGET', choice: 'now' }
    ]);
    const manualPortfolio = runSequence(opened, [
        { type: 'CHOOSE_MODULES', portfolio: true, spending: false },
        { type: 'PICK_SOURCES', sources: [] },
        { type: 'TARGET', choice: 'later' },
        { type: 'ENABLE_MODULE', module: 'spending' },
        { type: 'CONFIGURE_MODULE', module: 'spending', now: false },
        { type: 'GO_DASHBOARD' }
    ]);
    const preview = evolutionPreviewMessage(
        { status: 'ready', currency: 'BRL', firstMonth: '2024-01', contributionMinor: 100000, operationCount: 5 },
        true
    );
    return [...both.messages, ...b3Read.messages, ...rest.messages, ...manualPortfolio.messages, ...(preview === null ? [] : [preview])];
}

function collectSpendingMessages(opened: ScriptState): ScriptMessage[] {
    const start = runSequence(opened, [{ type: 'CHOOSE_MODULES', portfolio: false, spending: true }]);
    const bankPath = runSequence(start.state, [
        { type: 'SPEND_PATH', path: 'bank' },
        { type: 'BANK_CONNECTED', connections: 0 },
        { type: 'BANK_CONNECTED', connections: 2 },
        { type: 'GOAL', goalBps: 2000 }
    ]);
    const statementStart = runSequence(start.state, [
        { type: 'SPEND_PATH', path: 'statement' },
        { type: 'PICK_BANK', bank: 'itau' }
    ]);
    const pdf: ScriptFile = { name: 'extrato.pdf', sha256: 's2', format: 'model', b3Reports: [], modelConsent: false, enableModule: null };
    const askedConsent = receiveFile(statementStart.state, pdf, null);
    const review = receiveFile(
        askedConsent.state,
        { ...pdf, modelConsent: true },
        {
            module: 'spending',
            result: {
                kind: 'read',
                reading: {
                    previewId: '0190c0de-0000-7000-8000-0000000000b2',
                    expiresAt: '2026-11-28T15:30:00.000Z',
                    transactions: 12,
                    periodStart: '2026-09-01',
                    periodEnd: '2026-09-30',
                    currency: 'BRL',
                    uncategorized: null,
                    inflowMinor: 500000,
                    outflowMinor: 250000,
                    pagesNotRead: 1,
                    suggestedAccountId: null,
                    institution: null,
                    numberLast4: null,
                    alreadyImportedAt: null,
                    sample: []
                }
            }
        }
    );
    const confirmed = runSequence(review.state, [
        {
            type: 'CONFIRM_STATEMENT',
            saved: {
                importId: '0190c0de-0000-7000-8000-0000000000a1',
                accountId: '0190c0de-0000-7000-8000-0000000000a3',
                accountName: 'Itaú',
                inserted: 12,
                duplicates: 1,
                uncategorized: 2,
                periodStart: '2026-09-01',
                periodEnd: '2026-09-30'
            }
        },
        { type: 'REVIEW_UNCATEGORIZED', now: false },
        { type: 'GOAL', goalBps: null }
    ]);
    const stale = runSequence(review.state, [{ type: 'CONFIRM_STATEMENT', stale: true }]);
    const fixed = runSequence(review.state, [{ type: 'FIX_IMPORT' }]);
    const denied = runSequence(askedConsent.state, [{ type: 'CONSENT', allow: false }]);
    const later = runSequence(start.state, [
        { type: 'SPEND_PATH', path: 'later' },
        { type: 'SKIP' },
        { type: 'RESUME' },
        { type: 'FINISH_NOW' }
    ]);
    const legacy = [
        ...runSequence({ ...start.state, step: LEGACY_SPENDING_STEPS.pluggySecret, plan: [] }, [
            { type: 'CREDENTIALS_SAVED', connections: 0 },
            { type: 'BANK_CONNECTED', connections: 1 }
        ]).messages,
        ...runSequence({ ...start.state, step: LEGACY_SPENDING_STEPS.pluggyWidget, plan: [] }, [
            { type: 'PLUGGY_CONNECTED', connections: 1 }
        ]).messages,
        ...runSequence({ ...start.state, step: LEGACY_SPENDING_STEPS.pluggyRange, plan: [] }, [{ type: 'PLUGGY_RANGE', connections: 0 }])
            .messages,
        ...runSequence({ ...start.state, step: LEGACY_SPENDING_STEPS.pluggyRange, plan: [] }, [{ type: 'PLUGGY_RANGE', connections: 1 }])
            .messages
    ];
    const disabled: ScriptMessage[] = [
        ...runSequence(
            opened,
            [
                { type: 'CHOOSE_MODULES', portfolio: false, spending: true },
                { type: 'SPEND_PATH', path: 'bank' }
            ],
            {
                bankConnectionsEnabled: false
            }
        ).messages,
        ...runSequence(
            opened,
            [
                { type: 'CHOOSE_MODULES', portfolio: false, spending: true },
                { type: 'SPEND_PATH', path: 'later' }
            ],
            {
                bankConnectionsEnabled: false
            }
        ).messages
    ];
    return [
        ...start.messages,
        ...bankPath.messages,
        ...statementStart.messages,
        ...askedConsent.messages,
        ...review.messages,
        ...confirmed.messages,
        ...stale.messages,
        ...fixed.messages,
        ...denied.messages,
        ...later.messages,
        ...legacy,
        ...disabled
    ];
}

function collectConvertedLegacyTexts(): string[] {
    return LEGACY_MAIN_MESSAGES.flatMap((entry: LegacyFixture): string[] => {
        const normalized = normalizeStoredScriptMessage(entry.role, entry.text, entry.payload);
        if (entry.expectCard === true) {
            expect(normalized.text).toContain('só leitura');
            expect(normalized.text).toContain('Celcoin');
        }
        const chips = Array.isArray(normalized.payload?.chips)
            ? normalized.payload.chips.map((chip: { label?: string }): string => chip.label ?? '')
            : [];
        const card: string[] = normalized.payload?.card === undefined ? [] : [JSON.stringify(normalized.payload.card)];
        return [normalized.text, ...chips, ...card];
    });
}

describe('textos visíveis sem Pluggy nem Malvo', () => {
    it('arquivos visíveis de ajuda, e-mails, avisos (incluindo portfolio-watch) e guias não citam Pluggy nem Malvo', () => {
        const files: string[] = VISIBLE_TEXT_TARGETS.flatMap((relative: string): string[] => collectFiles(join(SRC_ROOT, relative)));
        const contents: string[] = files.map((file: string): string => readFileSync(file, 'utf8'));

        expect(files.length).toBeGreaterThan(30);
        expect(offendersIn(contents)).toEqual([]);
    });

    it('todo o roteiro (carteira, extrato, banco), cartões, guias e pendências não citam Pluggy nem Malvo', () => {
        const opened: ScriptTurn = ONBOARDING_SCRIPT.initial('Marina');
        const explain = runSequence(opened.state, [{ type: 'EXPLAIN' }, { type: 'TEXT', text: 'quanto rendeu?' }]);
        const messages: ScriptMessage[] = [
            ...opened.messages,
            ...explain.messages,
            ...collectPortfolioMessages(opened.state),
            ...collectSpendingMessages(opened.state)
        ];
        const allSteps: string[] = [
            ...Object.values(WELCOME_STEPS),
            ...Object.values(PORTFOLIO_STEPS),
            ...Object.values(SPENDING_STEPS),
            ...Object.values(LEGACY_SPENDING_STEPS)
        ];
        const pendingLabels: string[] = [
            ...allSteps.map((step: string): string => stepPendingLabelOf(step) ?? ''),
            ...Object.values(SPENDING_PENDING).map((item): string => item.label),
            ...Object.values(PORTFOLIO_PENDING).map((item): string => item.label)
        ];
        const allGuides: string[] = [...BANK_GUIDES.values(), ...INVESTMENT_GUIDES.values()].flatMap((guide: DownloadGuide): string[] =>
            guideTexts(guide)
        );
        const visible: string[] = [...visibleFromMessages(messages), ...pendingLabels, ...allGuides];

        expect(visible.length).toBeGreaterThan(80);
        expect(offendersIn(visible)).toEqual([]);
    });

    it('mensagens antigas reais da main são convertidas sem Pluggy nem Malvo no texto nem no cartão, preservando fala livre', () => {
        const converted: string[] = collectConvertedLegacyTexts();
        const freeText = normalizeStoredScriptMessage('person', 'quero saber sobre pluggy', {});

        expect(converted.length).toBeGreaterThanOrEqual(LEGACY_MAIN_MESSAGES.length);
        expect(offendersIn(converted)).toEqual([]);
        expect(freeText.text).toBe('quero saber sobre pluggy');
    });

    it.each([
        ['arquivos visíveis', ['src/help.ts: conecte via Pluggy'], ['src/notice.ts: sync Malvo']],
        [
            'roteiro e cartões',
            visibleFromMessages([{ role: 'vera', text: 'ok', payload: { card: { type: 'bankConnect', note: 'Pluggy' } } }]),
            visibleFromMessages([{ role: 'vera', text: 'via Malvo', payload: {} }])
        ],
        ['mensagens antigas convertidas', ['texto com pluggy'], ['{"card":{"provider":"malvo"}}']]
    ])('o detector falha quando um nome proibido aparece no grupo %s', (_group, withPluggy, withMalvo) => {
        expect(offendersIn(withPluggy).length).toBeGreaterThan(0);
        expect(offendersIn(withMalvo).length).toBeGreaterThan(0);
    });
});
