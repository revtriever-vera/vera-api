import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../../core/context/app-context.port';
import { StudyLibraryService } from '../../../study/services/study-library.service';
import { StudySuggestion, StudySuggestionsService } from '../../../study/services/study-suggestions.service';
import { AccountModulesService } from '../../../identity/services/account-modules.service';
import { ASK_VERA_FEATURE, ASK_VERA_HELP_FEATURE, INVESTMENT_NOTICE_TOOLS } from '../../domain/ask-vera.types';
import { StudyForMeTool } from './study-for-me.tool';
import { StudySearchTool } from './study-search.tool';

function contextOf(locale: 'pt-BR' | 'en'): AppContext {
    return { get: () => ({ requestId: 'r', locale }) } as unknown as AppContext;
}

function libraryOf(modules: { portfolio: boolean; spending: boolean }, locale: 'pt-BR' | 'en' = 'pt-BR'): StudyLibraryService {
    const accountModules: AccountModulesService = { current: () => Promise.resolve(modules) } as unknown as AccountModulesService;
    return new StudyLibraryService(accountModules, contextOf(locale));
}

const BOTH = { portfolio: true, spending: true };

describe('StudySearchTool', () => {
    it('é de ajuda, sem plano pago, só lê e fica fora do aviso de investimento', () => {
        const tool: StudySearchTool = new StudySearchTool(libraryOf(BOTH), contextOf('pt-BR'));
        expect(tool.name).toBe('study_search');
        expect(tool.feature).toBe(ASK_VERA_HELP_FEATURE);
        expect(tool.kind).toBe('read');
        expect(INVESTMENT_NOTICE_TOOLS.has('study_search')).toBe(false);
    });

    it('acha o material do FGC no catálogo de verdade, com o link interno e até 3 materiais', async () => {
        const output = await new StudySearchTool(libraryOf(BOTH), contextOf('pt-BR')).run(
            { query: 'o que é o FGC' },
            { acceptsLink: true }
        );
        const materials = output.payload['materiais'] as { link: string }[];
        expect(materials.length).toBeLessThanOrEqual(3);
        expect(materials[0]?.link).toBe('/learn/b3-fgc');
        expect(JSON.stringify(output.payload)).not.toContain('https://');
    });

    it('acha marcação a mercado e, em inglês, FIIs', async () => {
        const pt = await new StudySearchTool(libraryOf(BOTH), contextOf('pt-BR')).run(
            { query: 'marcação a mercado' },
            { acceptsLink: true }
        );
        const en = await new StudySearchTool(libraryOf(BOTH, 'en'), contextOf('en')).run(
            { query: 'I want to understand FIIs' },
            { acceptsLink: true }
        );
        expect(JSON.stringify(pt.payload)).toContain('/learn/td-rentabilidade-negativa');
        expect(JSON.stringify(en.payload)).toContain('/learn/b3-fiis');
    });

    it('no WhatsApp, sem link nenhum', async () => {
        const output = await new StudySearchTool(libraryOf(BOTH), contextOf('pt-BR')).run({ query: 'FGC' }, { acceptsLink: false });
        expect(JSON.stringify(output.payload)).not.toContain('/learn');
    });

    it('com Investimentos desligado, não acha material de investimento', async () => {
        const output = await new StudySearchTool(libraryOf({ portfolio: false, spending: true }), contextOf('pt-BR')).run(
            { query: 'FGC' },
            { acceptsLink: true }
        );
        expect(output.payload['status']).toBe('no_result');
    });

    it('rejeita entrada vazia ou com campo a mais', () => {
        const tool: StudySearchTool = new StudySearchTool(libraryOf(BOTH), contextOf('pt-BR'));
        expect(tool.inputSchema.safeParse({ query: '' }).success).toBe(false);
        expect(tool.inputSchema.safeParse({ query: 'x', extra: 1 }).success).toBe(false);
    });
});

describe('StudyForMeTool', () => {
    const suggestion: StudySuggestion = {
        trigger: 'class_concentration',
        classKey: 'fii',
        reason: 'Seus FIIs são 42% do que você tem investido.',
        material: {
            id: 'cvm-fii',
            source: 'cvm',
            url: 'https://www.gov.br/investidor/pt-br/investir/tipos-de-investimentos/fundos-de-investimentos-imobiliarios-fii',
            imageUrl: null,
            format: 'page',
            contentLocale: 'pt-BR',
            theme: 'fiis',
            triggers: ['class_concentration'],
            classKeys: ['fii'],
            checkedAt: '2026-11-28',
            title: 'Fundos de Investimentos Imobiliários (FII)',
            summary: 'Resumo.'
        }
    };

    it('lê dados da conta: pede a permissão de envio e leva o aviso de investimento', () => {
        const tool: StudyForMeTool = new StudyForMeTool({} as StudySuggestionsService, contextOf('pt-BR'));
        expect(tool.name).toBe('study_for_me');
        expect(tool.feature).toBe(ASK_VERA_FEATURE);
        expect(tool.kind).toBe('read');
        expect(INVESTMENT_NOTICE_TOOLS.has('study_for_me')).toBe(true);
    });

    it('devolve as sugestões com o motivo sem nome digitado e o link interno, nunca a URL da fonte', async () => {
        const forAssistant = vi.fn().mockResolvedValue([suggestion]);
        const forAccount = vi.fn();
        const service = { forAssistant, forAccount } as unknown as StudySuggestionsService;
        const output = await new StudyForMeTool(service, contextOf('pt-BR')).run({}, { acceptsLink: true });
        expect(forAssistant).toHaveBeenCalledOnce();
        expect(forAccount).not.toHaveBeenCalled();
        expect(output.payload).toMatchObject({
            sugestoes: [{ motivo: 'Seus FIIs são 42% do que você tem investido.', fonte: 'CVM', link: '/learn/cvm-fii' }],
            tela: { link: '/learn' }
        });
        expect(JSON.stringify(output.payload)).not.toContain('https://');
    });
});
