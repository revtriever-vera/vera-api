import { describe, expect, it } from 'vitest';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { NoticeTypeRegistry } from '../../notices/services/notice-type.registry';
import { PortfolioWatchNoticeRegistrar } from './portfolio-watch-notice.registrar';

describe('PortfolioWatchNoticeRegistrar', () => {
    it('registra os tipos de aviso: quatro com o mesmo template de lista, o do e-mail semanal e o do Raio-X do mês', () => {
        const registry: NoticeTypeRegistry = new NoticeTypeRegistry();

        new PortfolioWatchNoticeRegistrar(registry, { delivers: () => false } as unknown as NoticeCenterService).onModuleInit();

        expect(registry.types()).toEqual([
            'fixed_income_maturity_soon',
            'portfolio_assembly_soon',
            'portfolio_ex_date_tomorrow',
            'portfolio_monthly_review',
            'portfolio_payment_today',
            'portfolio_weekly_changes'
        ]);
        expect(registry.require('portfolio_payment_today').template).toBe('portfolio-watch-digest');
        expect(registry.require('portfolio_weekly_changes').template).toBe('portfolio-weekly-changes');
        expect(registry.require('portfolio_monthly_review').template).toBe('portfolio-monthly-review');
        expect(registry.lineOf('portfolio_payment_today')).not.toBeNull();
        expect(registry.lineOf('fixed_income_maturity_soon')).not.toBeNull();
        expect(registry.lineOf('portfolio_weekly_changes')).toBeNull();
    });

    it('o e-mail semanal "o que mudou" fica na lista de preferências só enquanto a central não entrega', () => {
        const off: NoticeTypeRegistry = new NoticeTypeRegistry();
        const on: NoticeTypeRegistry = new NoticeTypeRegistry();

        new PortfolioWatchNoticeRegistrar(off, { delivers: () => false } as unknown as NoticeCenterService).onModuleInit();
        new PortfolioWatchNoticeRegistrar(on, { delivers: () => true } as unknown as NoticeCenterService).onModuleInit();

        expect(off.listedTypes()).toContain('portfolio_weekly_changes');
        expect(on.listedTypes()).not.toContain('portfolio_weekly_changes');
        expect(on.has('portfolio_weekly_changes')).toBe(true);
    });
});
