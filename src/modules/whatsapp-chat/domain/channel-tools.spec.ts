import { describe, expect, it } from 'vitest';
import { WHATSAPP_CHANNEL_TOOLS, pendingKindOfTool } from './channel-tools';

describe('channel-tools', () => {
    it('lista leitura de gastos, cortes, carteira e objetivos, assinaturas e contas, agenda, lembretes e o lançamento de gasto, e nada além', () => {
        expect([...WHATSAPP_CHANNEL_TOOLS].sort()).toEqual([
            'calendar_create_event',
            'calendar_list_events',
            'contribution_suggestion',
            'goals_overview',
            'list_categories',
            'portfolio_overview',
            'recurring_overview',
            'reminder_cancel',
            'reminder_create',
            'reminder_list',
            'spending_by_category',
            'spending_cuts',
            'spending_month_summary',
            'transaction_create'
        ]);
    });

    it('só as ferramentas que escrevem viram ação pendente', () => {
        expect(pendingKindOfTool('calendar_create_event')).toBe('calendar_create');
        expect(pendingKindOfTool('reminder_create')).toBe('reminder_create');
        expect(pendingKindOfTool('reminder_cancel')).toBe('reminder_delete');
        expect(pendingKindOfTool('transaction_create')).toBe('transaction_create');
        expect(pendingKindOfTool('spending_cuts')).toBeNull();
    });
});
