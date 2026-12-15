import { AppLocale } from '../../../shared/i18n/locale';
import { formatMoney } from '../../../shared/utils/format-money';
import { dayNumber } from './calendar';

export interface ManualExpenseView {
    readonly amountMinor: number;
    readonly description: string;
    readonly categoryLabel: string | null;
    readonly date: string;
}

const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);
const WEEKDAYS: Readonly<Record<AppLocale, readonly string[]>> = {
    'pt-BR': ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'],
    en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
};

function moneyOf(amountMinor: number, locale: AppLocale): string {
    return formatMoney(amountMinor, locale).replaceAll(NO_BREAK_SPACE, ' ');
}

function weekdayDate(date: string, locale: AppLocale): string {
    const day: Date = new Date(`${date}T00:00:00Z`);
    const dd: string = String(day.getUTCDate()).padStart(2, '0');
    const mm: string = String(day.getUTCMonth() + 1).padStart(2, '0');
    const weekday: string = WEEKDAYS[locale][day.getUTCDay()] ?? '';
    return locale === 'pt-BR' ? `${weekday} ${dd}/${mm}` : `${weekday} ${mm}/${dd}`;
}

export function dayLabel(date: string, today: string | null, locale: AppLocale): string {
    if (today === null) {
        return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : locale, {
            timeZone: 'UTC',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        }).format(new Date(date + 'T00:00:00Z'));
    }
    const ago: number = dayNumber(today) - dayNumber(date);
    if (ago === 0) {
        return locale === 'pt-BR' ? 'hoje' : 'today';
    }
    if (ago === 1) {
        return locale === 'pt-BR' ? 'ontem' : 'yesterday';
    }
    return weekdayDate(date, locale);
}

function whatOf(view: ManualExpenseView): string {
    return view.categoryLabel === null ? view.description : `${view.description} (${view.categoryLabel})`;
}

export function manualProposalSummary(view: ManualExpenseView, today: string | null, locale: AppLocale): string {
    const amount: string = moneyOf(view.amountMinor, locale);
    const day: string = dayLabel(view.date, today, locale);
    return locale === 'pt-BR'
        ? `Lançar ${amount} em ${whatOf(view)}, ${day}, na conta Dinheiro?`
        : `Log ${amount} for ${whatOf(view)}, ${day}, in the Cash account?`;
}

export function manualRecordedText(view: ManualExpenseView, today: string | null, locale: AppLocale): string {
    const amount: string = moneyOf(view.amountMinor, locale);
    const day: string = dayLabel(view.date, today, locale);
    return locale === 'pt-BR' ? `Lançado: ${amount} em ${view.description}, ${day}.` : `Logged: ${amount} for ${view.description}, ${day}.`;
}

export function manualCanceledText(locale: AppLocale): string {
    return locale === 'pt-BR' ? 'Combinado, não lancei nada.' : 'All right, nothing was logged.';
}

export function readerRefusalText(locale: AppLocale): string {
    return locale === 'pt-BR'
        ? 'Quem tem o papel Leitura não lança gastos. Peça a um Editor da conta.'
        : 'People with the Read-only role cannot log expenses. Ask an Editor of the account.';
}

export function spendingOffText(locale: AppLocale): string {
    return locale === 'pt-BR'
        ? 'Os Gastos estão desligados nesta conta. Ligue em Configurações › Módulos.'
        : 'Spending is turned off in this account. Turn it on in Settings › Modules.';
}

export function cashAccountName(locale: AppLocale): string {
    return locale === 'pt-BR' ? 'Dinheiro' : 'Cash';
}

export function transactionCreateDescription(locale: AppLocale): string {
    return locale === 'pt-BR'
        ? 'Propõe lançar um gasto que a pessoa contou que já fez ("gastei 80 no mercado", "paguei 32,50 de uber ontem") na conta Dinheiro. amount é o valor em reais, positivo; description é a palavra curta do que foi, como a pessoa disse; date (AAAA-MM-DD) só se a pessoa disser o dia; categoryKey só se ela nomear uma categoria, com a chave de list_categories. A pessoa confirma no botão: nunca diga que lançou. Status reader ou module_off: responda só com o texto de say. Status invalid_amount ou invalid_date: peça para a pessoa repetir o valor ou o dia, sem lançar.'
        : 'Proposes logging an expense the person says they already made ("I spent 80 at the market", "paid 32.50 for uber yesterday") in the Cash account. amount is the value in reais, positive; description is the short word for what it was, as the person said it; date (YYYY-MM-DD) only if the person says the day; categoryKey only if they name a category, with the key from list_categories. The person confirms on the button: never say it was logged. Status reader or module_off: answer only with the say text. Status invalid_amount or invalid_date: ask the person to repeat the amount or the day, without logging.';
}
