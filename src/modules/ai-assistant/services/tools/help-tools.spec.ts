import { describe, expect, it } from 'vitest';
import { AppContext } from '../../../../core/context/app-context.port';
import { CurrentUserService } from '../../../identity/services/current-user.service';
import { ASK_VERA_HELP_FEATURE } from '../../domain/ask-vera.types';
import { PlanGateService } from '../../../plans/services/plan-gate.service';
import { AiConsentService } from '../ai-consent.service';
import { DataLockedTool } from './data-locked.tool';
import { WhatsAppAudioService } from '../../../whatsapp/services/whatsapp-audio.service';
import { HelpSearchTool } from './help-search.tool';
import { WhereIsTool } from './where-is.tool';

function contextOf(locale: 'pt-BR' | 'en'): AppContext {
    return { get: () => ({ requestId: 'r', locale }) } as unknown as AppContext;
}

function audioOf(invited: boolean): WhatsAppAudioService {
    return { invited: () => Promise.resolve(invited) } as unknown as WhatsAppAudioService;
}

function consentOf(unified: boolean): AiConsentService {
    return { policy: () => Promise.resolve({ unified }) } as unknown as AiConsentService;
}

function usersOf(role: string): CurrentUserService {
    return { require: () => Promise.resolve({ role }) } as unknown as CurrentUserService;
}

describe('HelpSearchTool', () => {
    it('é de ajuda, sem plano pago, e só lê', () => {
        const tool: HelpSearchTool = new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false));
        expect(tool.name).toBe('help_search');
        expect(tool.feature).toBe(ASK_VERA_HELP_FEATURE);
        expect(tool.kind).toBe('read');
    });

    it('acha por sinônimo, no idioma da pessoa', async () => {
        const output = await new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            query: 'reduzir gastos'
        });
        expect(JSON.stringify(output.payload)).toContain('/spending/cuts');
    });

    it('a ajuda de privacidade explica a permissão da tela em uso', async () => {
        const query = { query: 'privacidade do modelo' };
        const current = new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false));
        const next = new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(true));
        expect(JSON.stringify((await current.run(query)).payload)).toContain('Desligue o envio de totais agregados');
        expect(JSON.stringify((await next.run(query)).payload)).toContain('inclusive as perguntas de ajuda');
    });

    it('com o áudio ligado, a ajuda do WhatsApp diz que dá para mandar áudio; desligado, fica como hoje', async () => {
        const on = await new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(true), consentOf(false)).run({
            query: 'vincular whatsapp'
        });
        const off = await new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            query: 'vincular whatsapp'
        });
        expect(JSON.stringify(on.payload)).toContain('gastei 80 no mercado');
        expect(JSON.stringify(off.payload)).not.toContain('áudio');
        expect(JSON.stringify(off.payload)).toContain('Vincule o seu número');
    });

    it('tira o link da tela que o papel não abre e diz o papel que a abre', async () => {
        const viewer = await new HelpSearchTool(contextOf('pt-BR'), usersOf('viewer'), audioOf(false), consentOf(false)).run({
            query: 'mudar plano'
        });
        const owner = await new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            query: 'mudar plano'
        });
        expect(JSON.stringify(viewer.payload)).not.toContain('/settings/plan');
        expect(viewer.payload).toMatchObject({
            entradas: expect.arrayContaining([expect.objectContaining({ semAcesso: true, papel: 'Dono' })])
        });
        expect(JSON.stringify(owner.payload)).toContain('/settings/plan');
    });

    it('o editor abre a tela de editor, mas não a do dono', async () => {
        const goals = await new HelpSearchTool(contextOf('pt-BR'), usersOf('editor'), audioOf(false), consentOf(false)).run({
            query: 'criar objetivo'
        });
        const plan = await new HelpSearchTool(contextOf('pt-BR'), usersOf('editor'), audioOf(false), consentOf(false)).run({
            query: 'mudar plano'
        });
        expect(JSON.stringify(goals.payload)).toContain('/portfolio/goals');
        expect(JSON.stringify(plan.payload)).not.toContain('/settings/plan');
        expect(plan.payload).toMatchObject({
            entradas: expect.arrayContaining([expect.objectContaining({ semAcesso: true, papel: 'Dono' })])
        });
    });

    it('papel desconhecido não recebe link de nenhuma tela', async () => {
        const output = await new HelpSearchTool(contextOf('en'), usersOf('guest'), audioOf(false), consentOf(false)).run({
            query: 'create a goal'
        });
        expect(JSON.stringify(output.payload)).not.toContain('](/');
        expect(JSON.stringify(output.payload)).not.toContain('"link"');
        expect(output.payload).toMatchObject({ entradas: expect.arrayContaining([expect.objectContaining({ semAcesso: true })]) });
    });

    it('diz que não há resultado', async () => {
        const output = await new HelpSearchTool(contextOf('en'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            query: 'cake recipe'
        });
        expect(output.payload).toEqual({ status: 'no_result', entradas: [] });
    });

    it('rejeita entrada vazia ou com campo a mais', () => {
        const tool: HelpSearchTool = new HelpSearchTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false));
        expect(tool.inputSchema.safeParse({ query: '' }).success).toBe(false);
        expect(tool.inputSchema.safeParse({ query: 'x', extra: 1 }).success).toBe(false);
    });
});

describe('WhereIsTool', () => {
    it('é de ajuda, sem plano pago, e só lê', () => {
        const tool: WhereIsTool = new WhereIsTool(contextOf('pt-BR'), usersOf('viewer'), audioOf(false), consentOf(false));
        expect(tool.name).toBe('where_is');
        expect(tool.feature).toBe(ASK_VERA_HELP_FEATURE);
        expect(tool.kind).toBe('read');
    });

    it('devolve o link quando o papel abre a tela', async () => {
        const output = await new WhereIsTool(contextOf('pt-BR'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            topic: 'convidar pessoas'
        });
        expect(output.payload).toMatchObject({ telas: [{ link: '/settings/people' }], semAcesso: [] });
    });

    it('põe em semAcesso, sem link, a tela que o papel não abre', async () => {
        const output = await new WhereIsTool(contextOf('pt-BR'), usersOf('viewer'), audioOf(false), consentOf(false)).run({
            topic: 'convidar pessoas'
        });
        expect(output.payload).toEqual({ telas: [], semAcesso: [{ tela: 'Pessoas', papel: 'Dono' }] });
    });

    it('diz que não há tela', async () => {
        const output = await new WhereIsTool(contextOf('en'), usersOf('owner'), audioOf(false), consentOf(false)).run({
            topic: 'cake recipe'
        });
        expect(output.payload).toMatchObject({ status: 'no_result' });
    });
});

describe('DataLockedTool', () => {
    const gateOf = (allows: boolean): PlanGateService => ({ allows: () => Promise.resolve(allows) }) as unknown as PlanGateService;
    const consent = {} as unknown as AiConsentService;

    it('é de ajuda e só lê', () => {
        const tool: DataLockedTool = new DataLockedTool(contextOf('pt-BR'), gateOf(false), consent, usersOf('owner'));
        expect(tool.name).toBe('data_locked');
        expect(tool.feature).toBe(ASK_VERA_HELP_FEATURE);
        expect(tool.kind).toBe('read');
    });

    it('sem o plano, aponta o Plano e uso', async () => {
        const output = await new DataLockedTool(contextOf('pt-BR'), gateOf(false), consent, usersOf('owner')).run();
        expect(output.payload).toMatchObject({ motivo: 'premium', link: '/settings/plan' });
    });

    it('sem o plano, quem não é dono não recebe o link do Plano e uso', async () => {
        for (const role of ['viewer', 'editor', 'guest']) {
            const output = await new DataLockedTool(contextOf('pt-BR'), gateOf(false), consent, usersOf(role)).run();
            expect(JSON.stringify(output.payload), role).not.toContain('/settings/plan');
            expect(output.payload, role).toMatchObject({ motivo: 'premium', semAcesso: true, papel: 'Dono' });
        }
    });

    it('com o plano e sem permissão, aponta Dados e privacidade', async () => {
        const output = await new DataLockedTool(contextOf('en'), gateOf(true), consent, usersOf('viewer')).run();
        expect(output.payload).toMatchObject({ motivo: 'permission', link: '/settings/privacy' });
    });
});
