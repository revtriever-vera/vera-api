import { describe, expect, it } from 'vitest';
import { ScriptCapabilities } from '../domain/script/script.types';
import { BANK_CONNECT_UNAVAILABLE_TEXT, SPEND_PATH_TEXT_WITHOUT_BANK } from '../domain/script/spending/spending-steps';
import { OnboardingConversationView } from '../validation/onboarding-conversation.schemas';
import { conversationViewOf } from './onboarding-conversation.view';

const AT: Date = new Date('2026-11-28T12:00:00.000Z');
const ON: ScriptCapabilities = { bankConnectionsEnabled: true };
const OFF: ScriptCapabilities = { bankConnectionsEnabled: false };

describe('conversationViewOf', () => {
    it('só a última mensagem com botões fica aberta, e a pergunta livre vem sem payload', () => {
        const view: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000001',
            script: { status: 'active', step: 'modules', remainingSteps: 1, pending: [] },
            modules: { portfolio: true, spending: true },
            capabilities: ON,
            messages: [
                {
                    id: '01970000-0000-7000-8000-000000000002',
                    role: 'vera',
                    text: 'Oi!',
                    payload: {
                        chips: [
                            { id: 'modules.both', label: 'Os dois', action: { type: 'CHOOSE_MODULES', portfolio: true, spending: true } }
                        ]
                    },
                    createdAt: AT
                },
                { id: '01970000-0000-7000-8000-000000000003', role: 'person', text: 'pergunta livre', payload: null, createdAt: AT },
                { id: '01970000-0000-7000-8000-000000000004', role: 'system', text: 'nota', payload: {}, createdAt: AT },
                {
                    id: '01970000-0000-7000-8000-000000000005',
                    role: 'vera',
                    text: 'Pronto',
                    payload: { card: { type: 'summary' } },
                    createdAt: AT
                }
            ]
        });

        expect(view.messages.map((message) => message.payload?.open)).toEqual([false, undefined, false, true]);
        expect(view.messages[1]).toEqual({
            id: '01970000-0000-7000-8000-000000000003',
            role: 'person',
            text: 'pergunta livre',
            createdAt: AT.toISOString(),
            payload: undefined
        });
        expect(view.messages[2]?.role).toBe('system');
    });

    it('converte cartões e textos antigos da Pluggy na leitura sem alterar texto livre da pessoa', () => {
        const view: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000010',
            script: {
                status: 'active',
                step: 'bankConnect',
                remainingSteps: 1,
                pending: [{ key: 'setup.pluggySecret', label: 'Gastos: salvar a credencial do Meu Pluggy' }]
            },
            modules: { portfolio: false, spending: true },
            capabilities: ON,
            messages: [
                {
                    id: '01970000-0000-7000-8000-000000000011',
                    role: 'vera',
                    text: 'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.',
                    payload: {
                        card: {
                            type: 'credentials',
                            provider: 'pluggy',
                            submit: 'PUT /spending/connections/credentials',
                            guide: { key: 'pluggy', title: 'Meu Pluggy' }
                        },
                        chips: [
                            { id: 'spendPath.pluggy', label: 'Sincronização automática', action: { type: 'SPEND_PATH', path: 'pluggy' } }
                        ]
                    },
                    createdAt: AT
                },
                {
                    id: '01970000-0000-7000-8000-000000000012',
                    role: 'person',
                    text: 'Credencial do Meu Pluggy salva',
                    payload: {},
                    createdAt: AT
                },
                {
                    id: '01970000-0000-7000-8000-000000000013',
                    role: 'person',
                    text: 'o que é pluggy?',
                    payload: {},
                    createdAt: AT
                },
                {
                    id: '01970000-0000-7000-8000-000000000014',
                    role: 'system',
                    text: 'A pessoa entrou no Meu Pluggy pela janela da Pluggy. A Vera recebeu 2 conexões.',
                    payload: {},
                    createdAt: AT
                },
                {
                    id: '01970000-0000-7000-8000-000000000015',
                    role: 'vera',
                    text: 'Guardei a chave cifrada e testei: está funcionando.\n\nAgora abre a janela do Meu Pluggy aqui mesmo e entra com a sua conta. Eu pego seus bancos sozinha, sem você copiar nada.',
                    payload: {
                        card: {
                            type: 'pluggyConnect',
                            connector: 'MeuPluggy',
                            token: 'POST /spending/connections/connect-token',
                            result: 'POST /spending/connections/connect-result'
                        },
                        chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }]
                    },
                    createdAt: AT
                }
            ]
        });

        const expectedCard = {
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        };
        expect(view.messages[0]?.payload?.card).toEqual(expectedCard);
        expect(view.messages[0]?.text).toContain('só leitura');
        expect(view.messages[0]?.text).toContain('Celcoin');
        expect(view.messages[0]?.payload?.open).toBe(false);
        expect(view.messages[1]?.text).toBe('Conexão com o banco iniciada');
        expect(view.messages[2]?.text).toBe('o que é pluggy?');
        expect(view.messages[3]?.text).toBe('Etapa anterior de conexão bancária registrada.');
        expect(view.messages[4]?.payload?.card).toEqual(expectedCard);
        expect(view.messages[4]?.text).toContain('Celcoin');
        expect(view.messages[4]?.payload?.open).toBe(true);
        expect(view.pending).toEqual([{ key: 'setup.pluggySecret', label: 'Gastos: conectar o banco' }]);
    });

    it('mensagens antigas de pluggyRange e sistema viram texto neutro sem afirmar que o banco está conectado', () => {
        const view: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000020',
            script: { status: 'active', step: 'pluggyRange', remainingSteps: 1, pending: [] },
            modules: { portfolio: false, spending: true },
            capabilities: ON,
            messages: [
                {
                    id: '01970000-0000-7000-8000-000000000021',
                    role: 'system',
                    text: 'A pessoa entrou no Meu Pluggy pela janela da Pluggy. A Vera recebeu 1 conexão.',
                    payload: {},
                    createdAt: AT
                },
                {
                    id: '01970000-0000-7000-8000-000000000022',
                    role: 'vera',
                    text: 'Recebi 1 conexão do Meu Pluggy.\n\nNa primeira sincronização eu trago o histórico que o banco liberar; depois, atualizo sozinha.',
                    payload: { chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }] },
                    createdAt: AT
                }
            ]
        });

        expect(view.messages[0]?.text).toBe('Etapa anterior de conexão bancária registrada.');
        expect(view.messages[0]?.text).not.toContain('Banco conectado');
        expect(view.messages[1]?.text).toBe(
            'Quando o banco estiver conectado pelo Open Finance, os gastos aparecem aqui assim que chegarem.'
        );
        expect(view.messages[1]?.text).not.toContain('Banco conectado');
    });

    it('mensagem com cartão antigo e fala de sustento preserva o texto e converte o cartão', () => {
        const sustainText: string = 'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900.';
        const view: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000030',
            script: { status: 'active', step: 'bankConnect', remainingSteps: 1, pending: [] },
            modules: { portfolio: true, spending: true },
            capabilities: ON,
            messages: [
                {
                    id: '01970000-0000-7000-8000-000000000031',
                    role: 'vera',
                    text: sustainText,
                    payload: {
                        card: {
                            type: 'credentials',
                            provider: 'pluggy',
                            submit: 'PUT /spending/connections/credentials'
                        }
                    },
                    createdAt: AT
                }
            ]
        });

        expect(view.messages[0]?.text).toBe(sustainText);
        expect(view.messages[0]?.payload?.card).toEqual({
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        });
    });

    it('com integração desligada, oculta cartão e botão do banco e troca o texto só na última mensagem ativa, mantendo histórico e saída para o extrato', () => {
        const cases: readonly {
            readonly step: string;
            readonly payload: Record<string, unknown>;
            readonly expectedChipIds: readonly string[];
            readonly expectedText: string;
        }[] = [
            {
                step: 'spendPath',
                payload: {
                    chips: [
                        { id: 'spendPath.bank', label: 'Sincronização automática', action: { type: 'SPEND_PATH', path: 'bank' } },
                        { id: 'spendPath.statement', label: 'Mandar o extrato', action: { type: 'SPEND_PATH', path: 'statement' } },
                        { id: 'spendPath.later', label: 'Depois', quiet: true, action: { type: 'SPEND_PATH', path: 'later' } }
                    ]
                },
                expectedChipIds: ['spendPath.statement', 'spendPath.later'],
                expectedText: SPEND_PATH_TEXT_WITHOUT_BANK
            },
            {
                step: 'spendPath',
                payload: {
                    chips: [
                        { id: 'spendPath.pluggy', label: 'Sincronização automática', action: { type: 'SPEND_PATH', path: 'pluggy' } },
                        { id: 'spendPath.statement', label: 'Mandar o extrato', action: { type: 'SPEND_PATH', path: 'statement' } }
                    ]
                },
                expectedChipIds: ['spendPath.statement'],
                expectedText: SPEND_PATH_TEXT_WITHOUT_BANK
            },
            {
                step: 'pluggySecret',
                payload: {
                    card: { type: 'credentials', provider: 'pluggy', submit: 'PUT /spending/connections/credentials' }
                },
                expectedChipIds: ['spendPath.statement'],
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT
            },
            {
                step: 'pluggyWidget',
                payload: {
                    card: {
                        type: 'pluggyConnect',
                        connector: 'MeuPluggy',
                        token: 'POST /spending/connections/connect-token',
                        result: 'POST /spending/connections/connect-result'
                    }
                },
                expectedChipIds: ['spendPath.statement'],
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT
            },
            {
                step: 'pluggyRange',
                payload: {
                    chips: [{ id: 'pluggyRange.ok', label: 'Combinado', action: { type: 'PLUGGY_RANGE' } }]
                },
                expectedChipIds: ['spendPath.statement'],
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT
            },
            {
                step: 'bankConnect',
                payload: {
                    card: {
                        type: 'bankConnect',
                        institutions: 'GET /spending/connections/institutions',
                        start: 'POST /spending/connections',
                        check: 'POST /spending/connections/:id/check'
                    },
                    chips: [
                        {
                            id: 'spendPath.statement',
                            label: 'Prefiro mandar o extrato',
                            quiet: true,
                            action: { type: 'SPEND_PATH', path: 'statement' }
                        }
                    ]
                },
                expectedChipIds: ['spendPath.statement'],
                expectedText: BANK_CONNECT_UNAVAILABLE_TEXT
            }
        ];

        for (const entry of cases) {
            const view: OnboardingConversationView = conversationViewOf({
                conversationId: '01970000-0000-7000-8000-000000000040',
                script: { status: 'active', step: entry.step, remainingSteps: 1, pending: [] },
                modules: { portfolio: false, spending: true },
                capabilities: OFF,
                messages: [
                    {
                        id: '01970000-0000-7000-8000-000000000042',
                        role: 'vera',
                        text: 'Histórico antigo preservado',
                        payload: {},
                        createdAt: AT
                    },
                    {
                        id: '01970000-0000-7000-8000-000000000041',
                        role: 'vera',
                        text: 'Escolha seu banco abaixo para sincronizar.',
                        payload: entry.payload,
                        createdAt: AT
                    }
                ]
            });

            expect(view.messages[0]?.text, entry.step).toBe('Histórico antigo preservado');
            const message = view.messages[1];
            expect(message?.text, entry.step).toBe(entry.expectedText);
            expect(message?.payload?.card, entry.step).toBeUndefined();
            expect(message?.payload?.open, entry.step).toBe(true);
            expect(
                message?.payload?.chips?.map((chip) => chip.id),
                entry.step
            ).toEqual(entry.expectedChipIds);
            expect(
                message?.payload?.chips?.some((chip) => chip.action.type === 'SPEND_PATH' && chip.action.path === 'statement'),
                entry.step
            ).toBe(true);
        }

        const paused: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000045',
            script: { status: 'paused', step: 'bankConnect', remainingSteps: 1, pending: [] },
            modules: { portfolio: false, spending: true },
            capabilities: OFF,
            messages: [
                {
                    id: '01970000-0000-7000-8000-000000000046',
                    role: 'vera',
                    text: 'Tudo bem. Guardei a conversa.',
                    payload: {},
                    createdAt: AT
                }
            ]
        });
        expect(paused.messages[0]?.text).toBe('Tudo bem. Guardei a conversa.');
    });

    it('em spendPath com integração desligada, preserva o próprio texto quando a última mensagem não oferecia banco', () => {
        const statementChips = [
            { id: 'spendPath.statement', label: 'Mandar o extrato', action: { type: 'SPEND_PATH', path: 'statement' } },
            { id: 'spendPath.later', label: 'Depois', quiet: true, action: { type: 'SPEND_PATH', path: 'later' } }
        ];
        const preservedCases: readonly {
            readonly name: string;
            readonly text: string;
            readonly payload: Record<string, unknown>;
            readonly expectedChipIds: readonly string[];
        }[] = [
            {
                name: 'pergunta solta',
                text: 'Aqui eu sigo um roteiro curto para montar a conta, então ainda não respondo perguntas soltas.',
                payload: { chips: statementChips },
                expectedChipIds: ['spendPath.statement', 'spendPath.later']
            },
            {
                name: 'recusa de arquivo de investimentos',
                text: 'Esse parece um arquivo de investimentos, e você deixou Investimentos desligado.\n\nQuer ligar agora e eu leio esse arquivo?',
                payload: {
                    chips: [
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
                    ]
                },
                expectedChipIds: ['enable.portfolio', 'enable.portfolio.skip']
            },
            {
                name: 'confirmação de descarte',
                text: 'Descartei o arquivo. Seguimos de onde paramos.',
                payload: { chips: statementChips },
                expectedChipIds: ['spendPath.statement', 'spendPath.later']
            }
        ];

        for (const entry of preservedCases) {
            const view: OnboardingConversationView = conversationViewOf({
                conversationId: '01970000-0000-7000-8000-000000000050',
                script: { status: 'active', step: 'spendPath', remainingSteps: 1, pending: [] },
                modules: { portfolio: false, spending: true },
                capabilities: OFF,
                messages: [
                    {
                        id: '01970000-0000-7000-8000-000000000051',
                        role: 'vera',
                        text: entry.text,
                        payload: entry.payload,
                        createdAt: AT
                    }
                ]
            });

            expect(view.messages[0]?.text, entry.name).toBe(entry.text);
            expect(
                view.messages[0]?.payload?.chips?.map((chip) => chip.id),
                entry.name
            ).toEqual(entry.expectedChipIds);
        }
    });
});
