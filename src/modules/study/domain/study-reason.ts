import { AppLocale } from '../../../shared/i18n/locale';
import { FiredTrigger } from './study-situation.types';
import { StudyClassKey } from './study.types';

const NO_BREAK_SPACE: string = String.fromCodePoint(0xa0);
const NARROW_NO_BREAK_SPACE: string = String.fromCodePoint(0x202f);
const BPS_PER_PERCENT: number = 100;
const SINGLE_MONTH: number = 1;

const CLASS_SUBJECTS: Readonly<Record<StudyClassKey, Readonly<Record<AppLocale, string>>>> = {
    rf_pos: { 'pt-BR': 'Sua renda fixa pós-fixada é', en: 'Your floating-rate fixed income is' },
    rf_pre: { 'pt-BR': 'Sua renda fixa prefixada é', en: 'Your fixed-rate fixed income is' },
    rf_ipca: { 'pt-BR': 'Sua renda fixa atrelada ao IPCA é', en: 'Your inflation-linked fixed income is' },
    acoes_br: { 'pt-BR': 'Suas ações brasileiras são', en: 'Your Brazilian stocks are' },
    fii: { 'pt-BR': 'Seus FIIs são', en: 'Your FIIs are' },
    acoes_eua: { 'pt-BR': 'Suas ações dos EUA são', en: 'Your US stocks are' },
    reits: { 'pt-BR': 'Seus REITs são', en: 'Your REITs are' },
    cripto: { 'pt-BR': 'Suas criptomoedas são', en: 'Your crypto assets are' }
};

function plain(text: string): string {
    return text.replaceAll(NO_BREAK_SPACE, ' ').replaceAll(NARROW_NO_BREAK_SPACE, ' ');
}

export function percentText(bps: number, locale: AppLocale): string {
    const formatter: Intl.NumberFormat = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
    return plain(formatter.format(Math.round(bps / BPS_PER_PERCENT) / BPS_PER_PERCENT));
}

export function monthYearText(date: string, locale: AppLocale): string {
    const formatter: Intl.DateTimeFormat = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return formatter.format(new Date(`${date}T00:00:00Z`));
}

function averageWindow(months: number, locale: AppLocale): string {
    if (locale === 'en') {
        return months === SINGLE_MONTH ? "last month's average" : `the average of the last ${String(months)} months`;
    }
    return months === SINGLE_MONTH ? 'da média do mês anterior' : `da média dos últimos ${String(months)} meses`;
}

type Fired<K extends FiredTrigger['trigger']> = Extract<FiredTrigger, { trigger: K }>;

function fgcReason(fired: Fired<'fgc_over_limit'>, locale: AppLocale): string {
    return locale === 'en'
        ? `What you hold at ${fired.groupName} is above the FGC guarantee limit.`
        : `O que você tem em ${fired.groupName} passa do limite de garantia do FGC.`;
}

function maturityReason(fired: Fired<'maturity_soon'>, locale: AppLocale): string {
    const month: string = monthYearText(fired.maturityDate, locale);
    return locale === 'en' ? `${fired.name} matures in ${month}.` : `${fired.name} vence em ${month}.`;
}

function classReason(fired: Fired<'class_concentration'>, locale: AppLocale): string {
    const share: string = percentText(fired.shareBps, locale);
    const subject: string = CLASS_SUBJECTS[fired.classKey][locale];
    return locale === 'en' ? `${subject} ${share} of your investments.` : `${subject} ${share} do que você tem investido.`;
}

function issuerReason(fired: Fired<'issuer_concentration'>, locale: AppLocale): string {
    const share: string = percentText(fired.shareBps, locale);
    return locale === 'en'
        ? `${fired.groupName} holds ${share} of your investments, excluding matured securities.`
        : `${fired.groupName} concentra ${share} do que você tem investido, sem contar títulos vencidos.`;
}

function deviationReason(fired: Fired<'target_deviation'>, locale: AppLocale): string {
    const share: string = percentText(fired.shareBps, locale);
    const target: string = percentText(fired.targetBps, locale);
    return locale === 'en'
        ? `${fired.className} is ${share} of your portfolio, against a ${target} target.`
        : `A classe ${fired.className} está em ${share} da carteira, com meta de ${target}.`;
}

function spendingReason(fired: Fired<'spending_above_average'>, locale: AppLocale): string {
    const delta: string = percentText(fired.deltaBps, locale);
    const window: string = averageWindow(fired.averageMonths, locale);
    return locale === 'en' ? `${fired.categoryName} is ${delta} above ${window}.` : `${fired.categoryName} está ${delta} acima ${window}.`;
}

function cutReason(fired: Fired<'cut_suggested'>, locale: AppLocale): string {
    const goal: string = percentText(fired.goalBps, locale);
    return locale === 'en'
        ? `Last month's spending does not leave room for your goal of saving ${goal} of income.`
        : `Os gastos do último mês não deixam espaço para a meta de guardar ${goal} da renda.`;
}

function goalReason(fired: Fired<'goal_behind'>, locale: AppLocale): string {
    return locale === 'en' ? `Your goal “${fired.goalName}” is behind schedule.` : `O objetivo “${fired.goalName}” está atrasado.`;
}

export type ReasonWriter = (fired: FiredTrigger, locale: AppLocale) => string;

function anonymousMaturityReason(fired: Fired<'maturity_soon'>, locale: AppLocale): string {
    const month: string = monthYearText(fired.maturityDate, locale);
    return locale === 'en'
        ? `A fixed income security in your portfolio matures in ${month}.`
        : `Um título de renda fixa da carteira vence em ${month}.`;
}

function anonymousDeviationReason(fired: Fired<'target_deviation'>, locale: AppLocale): string {
    const share: string = percentText(fired.shareBps, locale);
    const target: string = percentText(fired.targetBps, locale);
    return locale === 'en'
        ? `One class is ${share} of your portfolio, against a ${target} target.`
        : `Uma classe está em ${share} da carteira, com meta de ${target}.`;
}

function anonymousSpendingReason(fired: Fired<'spending_above_average'>, locale: AppLocale): string {
    const delta: string = percentText(fired.deltaBps, locale);
    const window: string = averageWindow(fired.averageMonths, locale);
    return locale === 'en' ? `One spending category is ${delta} above ${window}.` : `Uma categoria de gasto está ${delta} acima ${window}.`;
}

function anonymousGoalReason(locale: AppLocale): string {
    return locale === 'en' ? 'One of your goals is behind schedule.' : 'Um dos seus objetivos está atrasado.';
}

/** O motivo sem nome que a pessoa digitou (título, classe, categoria, objetivo): é o que vai ao modelo. */
export function anonymousReasonOf(fired: FiredTrigger, locale: AppLocale): string {
    switch (fired.trigger) {
        case 'maturity_soon':
            return anonymousMaturityReason(fired, locale);
        case 'target_deviation':
            return anonymousDeviationReason(fired, locale);
        case 'spending_above_average':
            return anonymousSpendingReason(fired, locale);
        case 'goal_behind':
            return anonymousGoalReason(locale);
        default:
            return reasonOf(fired, locale);
    }
}

export function reasonOf(fired: FiredTrigger, locale: AppLocale): string {
    switch (fired.trigger) {
        case 'fgc_over_limit':
            return fgcReason(fired, locale);
        case 'maturity_soon':
            return maturityReason(fired, locale);
        case 'class_concentration':
            return classReason(fired, locale);
        case 'issuer_concentration':
            return issuerReason(fired, locale);
        case 'target_deviation':
            return deviationReason(fired, locale);
        case 'spending_above_average':
            return spendingReason(fired, locale);
        case 'cut_suggested':
            return cutReason(fired, locale);
        case 'goal_behind':
            return goalReason(fired, locale);
    }
}
