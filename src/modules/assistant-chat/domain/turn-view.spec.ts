import { describe, expect, it } from 'vitest';
import { UsageState } from '../../../core/usage/usage.types';
import { investmentNoticeText } from '../../ai-assistant/services/ask-vera.service';
import { accessOf, retentionCutoffOf, scriptedMessageOf, sentAvailableOf, sentOf, splitNotice, toolsOf, usageViewOf } from './turn-view';

const STATE: UsageState = {
    period: '2026-11',
    capMicros: 4_000_000,
    usedMicros: 1_000_000,
    usedBps: 2500,
    byFeature: { ai: 2500, whatsapp: 0, help: 0 },
    state: 'ok',
    resetsAt: '2026-12-01T03:00:00.000Z',
    help: { separate: true, capMicros: 500_000, usedMicros: 450_000, usedBps: 9000, state: 'warning' }
};

describe('turn-view', () => {
    it('separa a linha de aviso de investimento do texto, em qualquer idioma', () => {
        const line: string = investmentNoticeText('en');

        expect(splitNotice(`Resposta.\n${line}`)).toEqual({ text: 'Resposta.', notice: line });
        expect(splitNotice('Sem aviso.')).toEqual({ text: 'Sem aviso.', notice: null });
    });

    it('lê as ferramentas e se há o que foi enviado', () => {
        expect(toolsOf({ toolsUsed: ['help_search'] })).toEqual(['help_search']);
        expect(toolsOf({ toolsUsed: 'x' })).toEqual([]);
        expect(sentAvailableOf({ sent: [{ tool: 'a' }] })).toBe(true);
        expect(sentAvailableOf({ sent: [] })).toBe(false);
        expect(sentAvailableOf({ sent: null })).toBe(false);
    });

    it('mostra a faixa do modo: ajuda pelo teto próprio, ai pelo total', () => {
        expect(usageViewOf(STATE, 'help')).toEqual({ state: 'warning', usedBps: 9000, resetsAt: STATE.resetsAt });
        expect(usageViewOf(STATE, 'ai')).toEqual({ state: 'ok', usedBps: 2500, resetsAt: STATE.resetsAt });
    });

    it('calcula o corte da retenção em dias', () => {
        expect(retentionCutoffOf(new Date('2026-12-01T00:00:00.000Z'), 30).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    });

    it('devolve o que foi enviado como está, e lista vazia sem nada gravado', () => {
        const sent = [{ tool: 'portfolio_overview', payload: { total: 'R$ 1.000' } }];

        expect(sentOf({ sent })).toEqual(sent);
        expect(sentOf({ sent: null })).toEqual([]);
    });

    it('só marca acesso travado na resposta que usou data_locked; as demais são ok', () => {
        expect(accessOf({ toolsUsed: ['data_locked'] }, 'premium_required')).toBe('premium_required');
        expect(accessOf({ toolsUsed: ['data_locked'] }, 'permission_required')).toBe('permission_required');
        expect(accessOf({ toolsUsed: ['help_search'] }, 'premium_required')).toBe('ok');
        expect(accessOf({ toolsUsed: [] }, 'permission_required')).toBe('ok');
    });

    it('converte cartão e texto antigos da Pluggy no scriptedMessageOf sem sobrescrever fala de sustento nem mensagem livre', () => {
        const legacyCard = {
            type: 'credentials',
            provider: 'pluggy',
            guide: { key: 'pluggy', links: [{ label: 'Meu Pluggy', url: 'https://meu.pluggy.ai' }] },
            submit: 'PUT /spending/connections/credentials'
        };
        const expectedCard = {
            type: 'bankConnect',
            institutions: 'GET /spending/connections/institutions',
            start: 'POST /spending/connections',
            check: 'POST /spending/connections/:id/check'
        };

        const converted = scriptedMessageOf(
            {
                role: 'vera',
                text: 'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.',
                payload: { card: legacyCard }
            },
            true
        );
        expect(converted.payload).toEqual({ card: expectedCard, open: true });
        expect(converted.text).toContain('só leitura');
        expect(converted.text).toContain('Celcoin');
        expect(converted.text.toLowerCase()).not.toContain('pluggy');

        const sustainText: string = 'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900.';
        const withSustain = scriptedMessageOf({ role: 'vera', text: sustainText, payload: { card: legacyCard } }, true);
        expect(withSustain).toEqual({ text: sustainText, payload: { card: expectedCard, open: true } });

        const freeUser = scriptedMessageOf({ role: 'person', text: 'posso usar pluggy?', payload: null }, false);
        expect(freeUser).toEqual({ text: 'posso usar pluggy?', payload: null });

        const typedDuringScript = scriptedMessageOf({ role: 'person', text: 'posso usar pluggy?', payload: {} }, false);
        expect(typedDuringScript.text).toBe('posso usar pluggy?');
    });
});
