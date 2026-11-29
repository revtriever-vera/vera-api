import { AppLocale } from '../../../shared/i18n/locale';
import { NoticeGroup, NoticeMessageKind } from './notices.types';

export interface NoticeWhatsAppCopy {
    readonly details: Readonly<Record<NoticeMessageKind, string>>;
    readonly stop: Readonly<Record<NoticeMessageKind, string>>;
    readonly groups: Readonly<Record<NoticeGroup, string>>;
    readonly more: (count: number) => string;
    readonly stopped: (group: string) => string;
    readonly gone: string;
}

const COPY: Readonly<Record<AppLocale, NoticeWhatsAppCopy>> = {
    'pt-BR': {
        details: { notice: 'Ver detalhes', summary: 'Ver resumo' },
        stop: { notice: 'Não avisar mais', summary: 'Pausar resumos' },
        groups: {
            weekly_summary: 'Resumo da semana',
            income_maturity: 'Proventos e vencimentos',
            bills: 'Contas a pagar',
            goals: 'Objetivos',
            portfolio_events: 'Eventos da carteira',
            monthly_review: 'Raio-X do mês'
        },
        more: (count: number): string => (count === 1 ? 'E mais 1 aviso.' : `E mais ${String(count)} avisos.`),
        stopped: (group: string): string =>
            `Pronto, não vou mais avisar sobre ${group}. Para ligar de novo, vá em Configurações › Avisos no app da Vera.`,
        gone: 'Esse aviso não está mais disponível. Os avisos de agora estão no app da Vera.'
    },
    en: {
        details: { notice: 'See details', summary: 'See summary' },
        stop: { notice: 'Stop these notices', summary: 'Pause summaries' },
        groups: {
            weekly_summary: 'Weekly summary',
            income_maturity: 'Income and maturities',
            bills: 'Bills to pay',
            goals: 'Goals',
            portfolio_events: 'Portfolio events',
            monthly_review: 'Monthly review'
        },
        more: (count: number): string => (count === 1 ? 'And 1 more notice.' : `And ${String(count)} more notices.`),
        stopped: (group: string): string =>
            `Done, I will no longer send notices about ${group}. To turn them back on, go to Settings › Notices in the Vera app.`,
        gone: 'This notice is no longer available. The current notices are in the Vera app.'
    }
};

export function noticeWhatsAppCopyFor(locale: AppLocale): NoticeWhatsAppCopy {
    return COPY[locale];
}
