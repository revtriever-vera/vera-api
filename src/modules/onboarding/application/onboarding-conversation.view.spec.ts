import { describe, expect, it } from 'vitest';
import { OnboardingConversationView } from '../validation/onboarding-conversation.schemas';
import { conversationViewOf } from './onboarding-conversation.view';

const AT: Date = new Date('2026-11-28T12:00:00.000Z');

describe('conversationViewOf', () => {
    it('só a última mensagem com botões fica aberta, e a pergunta livre vem sem payload', () => {
        const view: OnboardingConversationView = conversationViewOf({
            conversationId: '01970000-0000-7000-8000-000000000001',
            script: { status: 'active', step: 'modules', remainingSteps: 1, pending: [] },
            modules: { portfolio: true, spending: true },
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
        expect(view.messages[3]?.text).toBe('Banco conectado pelo Open Finance.');
        expect(view.messages[4]?.payload?.card).toEqual(expectedCard);
        expect(view.messages[4]?.text).toContain('Celcoin');
        expect(view.messages[4]?.payload?.open).toBe(true);
        expect(view.pending).toEqual([{ key: 'setup.pluggySecret', label: 'Gastos: conectar o banco' }]);
    });
});
