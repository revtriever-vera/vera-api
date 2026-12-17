import { describe, expect, it } from 'vitest';
import { APP_AI_TOOLS, APP_HELP_TOOLS, APP_WRITE_TOOLS, appToolsOf } from './channel-tools';

describe('ferramentas do app por modo', () => {
    it('help só recebe as de ajuda, sem nenhuma ferramenta de número', () => {
        expect([...appToolsOf('help', true)].sort()).toEqual(['data_locked', 'help_search', 'study_search', 'where_is']);
        expect(appToolsOf('help', true).has('study_for_me')).toBe(false);
        expect(appToolsOf('help', true)).toBe(APP_HELP_TOOLS);
        for (const name of ['market_benchmarks', 'asset_lookup', 'fund_performance', 'fixed_income_vs_benchmark']) {
            expect(appToolsOf('help', true).has(name)).toBe(false);
        }
    });

    it('ai recebe as de ajuda e as de leitura, com as ferramentas de concentração, vencimentos, indicadores de mercado e pesquisa de ativo e fundo, notícias da carteira, patrimônio líquido, e nada de agenda nem lembrete', () => {
        expect([...appToolsOf('ai', false)].sort()).toEqual([
            'asset_lookup',
            'concentration_overview',
            'contribution_suggestion',
            'fixed_income_maturities',
            'fixed_income_vs_benchmark',
            'fund_performance',
            'goals_overview',
            'help_search',
            'list_categories',
            'market_benchmarks',
            'net_worth_overview',
            'portfolio_news',
            'portfolio_overview',
            'recurring_overview',
            'self_sustain',
            'spending_by_category',
            'spending_cuts',
            'spending_month_summary',
            'study_for_me',
            'study_search',
            'where_is'
        ]);
        expect(appToolsOf('ai', false)).toBe(APP_AI_TOOLS);
        expect([...APP_AI_TOOLS].some((tool: string): boolean => /calendar|reminder/.test(tool))).toBe(false);
    });

    it('as ferramentas de ação só vão para quem edita, e nunca em help', () => {
        expect([...APP_WRITE_TOOLS].sort()).toEqual(['goal_create', 'transaction_categorize', 'transaction_create']);
        expect([...appToolsOf('ai', true)].filter((tool: string): boolean => APP_WRITE_TOOLS.has(tool)).sort()).toEqual([
            'goal_create',
            'transaction_categorize',
            'transaction_create'
        ]);
        expect([...appToolsOf('ai', false)].some((tool: string): boolean => APP_WRITE_TOOLS.has(tool))).toBe(false);
        expect([...appToolsOf('help', true)].some((tool: string): boolean => APP_WRITE_TOOLS.has(tool))).toBe(false);
    });
});
