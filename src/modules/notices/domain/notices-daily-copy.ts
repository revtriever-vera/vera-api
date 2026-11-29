import { AppLocale } from '../../../shared/i18n/locale';
import { NoticeGroup } from './notices.types';

export interface NoticesDailyCopy {
    readonly subjectMany: (count: number) => string;
    readonly title: string;
    readonly intro: string;
    readonly footnote: string;
    readonly open: string;
    readonly stop: string;
    readonly groups: Readonly<Record<NoticeGroup, string>>;
}

export const NOTICES_DAILY_COPY: Readonly<Record<AppLocale, NoticesDailyCopy>> = {
    'pt-BR': {
        subjectMany: (count: number): string => `${String(count)} avisos da Vera hoje`,
        title: 'Avisos da Vera',
        intro: 'O que importa hoje:',
        footnote: 'A Vera manda no máximo um e-mail de avisos por dia.',
        open: 'Abrir',
        stop: 'Não avisar mais',
        groups: {
            weekly_summary: 'Resumo da semana',
            income_maturity: 'Proventos e vencimentos',
            bills: 'Contas a pagar',
            goals: 'Objetivos',
            portfolio_events: 'Eventos da carteira',
            monthly_review: 'Raio-X do mês'
        }
    },
    en: {
        subjectMany: (count: number): string => `${String(count)} notices from Vera today`,
        title: 'Notices from Vera',
        intro: 'What matters today:',
        footnote: 'Vera sends at most one notice e-mail a day.',
        open: 'Open',
        stop: 'Stop these notices',
        groups: {
            weekly_summary: 'Weekly summary',
            income_maturity: 'Income and maturities',
            bills: 'Bills',
            goals: 'Goals',
            portfolio_events: 'Portfolio events',
            monthly_review: 'Monthly review'
        }
    }
};
