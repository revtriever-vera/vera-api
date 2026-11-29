import type { SummaryLine } from '../../notices/services/weekly-summary-source.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { formatMoney } from '../../../shared/utils/format-money';

const SPENDING_PATH: string = '/spending';
const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);

interface WeekSpendingCopy {
    readonly spent: (amount: string) => string;
    readonly average: (amount: string) => string;
    readonly outlier: (name: string, spent: string, usual: string) => string;
}

const COPY: Readonly<Record<AppLocale, WeekSpendingCopy>> = {
    'pt-BR': {
        spent: (amount: string): string => `Você gastou ${amount} na semana passada.`,
        average: (amount: string): string => ` Sua média por semana é ${amount}.`,
        outlier: (name: string, spent: string, usual: string): string =>
            `${name} foi o que mais fugiu: ${spent}, contra ${usual} de costume.`
    },
    en: {
        spent: (amount: string): string => `You spent ${amount} last week.`,
        average: (amount: string): string => ` Your weekly average is ${amount}.`,
        outlier: (name: string, spent: string, usual: string): string => `${name} strayed the most: ${spent}, against a usual ${usual}.`
    }
};

function money(amountMinor: number, locale: AppLocale): string {
    return formatMoney(amountMinor, locale).replaceAll(NO_BREAK_SPACE, ' ');
}

/** "Você gastou R$ 1.840,00 na semana passada. Sua média por semana é R$ 1.500,00." Sem média (nenhum mês fechado com dado), só a primeira frase. */
export function weekSpentLine(spentMinor: number, weeklyAverageMinor: number | null, locale: AppLocale): SummaryLine | null {
    if (spentMinor <= 0) {
        return null;
    }
    const copy: WeekSpendingCopy = COPY[locale];
    const average: string = weeklyAverageMinor === null || weeklyAverageMinor <= 0 ? '' : copy.average(money(weeklyAverageMinor, locale));
    return { text: `${copy.spent(money(spentMinor, locale))}${average}`, path: SPENDING_PATH };
}

/** "Delivery e restaurantes foi o que mais fugiu: R$ 310,00, contra R$ 150,00 de costume." */
export function weekOutlierLine(name: string, spentMinor: number, usualMinor: number, locale: AppLocale): SummaryLine {
    return { text: COPY[locale].outlier(name, money(spentMinor, locale), money(usualMinor, locale)), path: SPENDING_PATH };
}
