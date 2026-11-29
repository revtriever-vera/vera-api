import type { NoticeData, NoticeLine, NoticeLineRenderer } from '../../notices/services/notice-type.registry';
import { AppLocale } from '../../../shared/i18n/locale';
import { formatMoney } from '../../../shared/utils/format-money';
import { DueProps } from './notice-props';

const RECURRING_PATH: string = '/spending/recurring';
const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);

interface LocaleLine {
    readonly exact: (name: string, amount: string) => string;
    readonly estimate: (name: string, amount: string) => string;
}

const LINES: Readonly<Record<AppLocale, LocaleLine>> = {
    'pt-BR': {
        exact: (name: string, amount: string): string => `Amanhã vence ${name}: ${amount}.`,
        estimate: (name: string, amount: string): string => `Amanhã vence ${name}: cerca de ${amount}.`
    },
    en: {
        exact: (name: string, amount: string): string => `${name} is due tomorrow: ${amount}.`,
        estimate: (name: string, amount: string): string => `${name} is due tomorrow: about ${amount}.`
    }
};

export function recurringDueData(due: DueProps): Record<string, string> {
    return { name: due.name, amountMinor: String(due.amountMinor), estimate: String(due.estimate) };
}

export const recurringDueLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine => {
    const amount: string = formatMoney(Number(data['amountMinor'] ?? 0), locale).replaceAll(NO_BREAK_SPACE, ' ');
    const lines: LocaleLine = LINES[locale];
    const name: string = data['name'] ?? '';
    return { text: data['estimate'] === 'true' ? lines.estimate(name, amount) : lines.exact(name, amount), path: RECURRING_PATH };
};
