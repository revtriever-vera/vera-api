import { AppLocale } from '../../../shared/i18n/locale';
import { NoticeGroup } from './notices.types';

export interface NoticesDailyCopy {
    readonly subjectMany: (count: number) => string;
    readonly fixedSubject: string | null;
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
        fixedSubject: null,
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
        fixedSubject: null,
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

export const NOTICES_SUMMARY_COPY: Readonly<Record<AppLocale, NoticesDailyCopy>> = {
    'pt-BR': {
        ...NOTICES_DAILY_COPY['pt-BR'],
        fixedSubject: 'Seu resumo da semana na Vera',
        title: 'Seu resumo da semana',
        intro: 'O que importa nesta semana:',
        footnote: 'A Vera manda o resumo uma vez por semana, na segunda, e só quando tem o que dizer.'
    },
    en: {
        ...NOTICES_DAILY_COPY.en,
        fixedSubject: 'Your week on Vera',
        title: 'Your week',
        intro: 'What matters this week:',
        footnote: 'Vera sends the summary once a week, on Monday, and only when there is something to say.'
    }
};
