import { AppLocale } from '../../../shared/i18n/locale';
import { INCOME_STATES, SustainIncome } from './sustain-income.types';
import { CONTRIBUTION_SOURCES, PROJECTION_HORIZON_YEARS, PROJECTION_STATES, SustainProjection } from './sustain-projection.types';
import { Sustain, SUSTAIN_CURRENCY, SUSTAIN_STATES } from './sustain.types';

const BPS_PER_PERCENT: number = 100;
const MINOR_PER_MAJOR: number = 100;
const NO_BREAK_SPACES: readonly string[] = [String.fromCodePoint(0xa0), String.fromCodePoint(0x202f)];

export interface SustainSentences {
    readonly coverage: readonly string[];
    readonly math: string | null;
    readonly income: string | null;
    readonly projection: readonly string[];
    readonly pending: readonly string[];
}

interface Texts {
    readonly headline: (percent: string, income: string, expense: string) => string;
    readonly fixed: (percent: string) => string;
    readonly math: (principal: string, rate: string, months: number) => string;
    readonly missingQuotes: (count: number) => string;
    readonly sample: string;
    readonly unsupported: string;
    readonly onlyPortfolio: (income: string) => string;
    readonly onlySpending: (expense: string, target: string) => string;
    readonly needsPortfolioData: string;
    readonly needsSpendingData: (income: string) => string;
    readonly needsClosedMonth: (income: string, date: string) => string;
    readonly incomeGroceries: (months: number, amount: string, count: number) => string;
    readonly incomeTotal: (months: number, amount: string) => string;
    readonly incomeFixed: (percent: string) => string;
    readonly incomeShort: (months: number, amount: string) => string;
    readonly incomeShortStep: string;
    readonly incomeNone: string;
    readonly projectionYear: (contribution: string | null, informed: boolean, year: number) => string;
    readonly projectionBeyond: (contribution: string | null, informed: boolean) => string;
    readonly projectionNoContribution: string;
    readonly projectionBeyondStep: string;
    readonly notice: string;
}

function rhythmPt(contribution: string | null, informed: boolean): string {
    if (contribution === null) {
        return 'Sem aportes novos';
    }
    return informed ? `No ritmo de ${contribution} por mês que você informou` : `No ritmo de ${contribution} por mês`;
}

function rhythmEn(contribution: string | null, informed: boolean): string {
    if (contribution === null) {
        return 'With no new contributions';
    }
    return informed ? `At the ${contribution} a month you entered` : `At ${contribution} a month`;
}

const PT: Texts = {
    headline: (percent: string, income: string, expense: string): string =>
        `Seus investimentos já sustentam ${percent} dos seus gastos: ${income} por mês de ${expense}.`,
    fixed: (percent: string): string => `Dos gastos fixos, já cobrem ${percent}.`,
    math: (principal: string, rate: string, months: number): string =>
        `A conta: ${principal} × ${rate} ao ano ÷ 12, comparado com a média dos seus gastos de ${String(months)} ${months === 1 ? 'mês' : 'meses'}. O detalhe fica no topo da Visão geral.`,
    missingQuotes: (count: number): string =>
        count === 1
            ? 'Não sei o valor de 1 ativo sem cotação, e ele ficou fora da conta.'
            : `Não sei o valor de ${String(count)} ativos sem cotação, e eles ficaram fora da conta.`,
    sample: 'A conta usa dados de exemplo.',
    unsupported: 'A conta do sustento só existe para carteira em reais, por enquanto.',
    onlyPortfolio: (income: string): string =>
        `Seus investimentos sustentam ${income} por mês. Se você ligar os Gastos, eu digo quanto disso paga da sua vida.`,
    onlySpending: (expense: string, target: string): string =>
        `Para seus investimentos pagarem seus gastos de ${expense} por mês, o alvo é ${target}. Se você ligar os Investimentos, eu digo quanto falta.`,
    needsPortfolioData: 'Falta a sua carteira para eu dizer quanto dos seus gastos ela já paga. Adicione seus investimentos na Carteira.',
    needsSpendingData: (income: string): string =>
        `Seus investimentos sustentam ${income} por mês. Falta um extrato para eu dizer quanto disso paga da sua vida: mande o extrato em Gastos.`,
    needsClosedMonth: (income: string, date: string): string =>
        `Seus investimentos sustentam ${income} por mês. Falta fechar o primeiro mês de gastos: em ${date} eu digo quanto disso paga da sua vida, ou antes, se você mandar o extrato de um mês anterior.`,
    incomeGroceries: (months: number, amount: string, count: number): string =>
        `Nos últimos ${String(months)} meses caíram ${amount} em proventos, o equivalente a ${String(count)} ${count === 1 ? 'mês' : 'meses'} de mercado.`,
    incomeTotal: (months: number, amount: string): string => `Nos últimos ${String(months)} meses caíram ${amount} em proventos.`,
    incomeFixed: (percent: string): string => `Pela média, os proventos cobrem ${percent} dos gastos fixos.`,
    incomeShort: (months: number, amount: string): string =>
        months === 1
            ? `No último mês caíram ${amount} em proventos. Ainda é cedo para uma média: ela aparece com 6 meses.`
            : `Nos últimos ${String(months)} meses caíram ${amount} em proventos. Ainda é cedo para uma média: ela aparece com 6 meses.`,
    incomeShortStep: 'Com a Movimentação da B3, eu conto os proventos dos 12 meses.',
    incomeNone: 'Ainda não há proventos registrados: mande a Movimentação da B3 para eu contar os dos últimos 12 meses.',
    projectionYear: (contribution: string | null, informed: boolean, year: number): string =>
        `${rhythmPt(contribution, informed)}, seus investimentos cobrem 100% dos gastos em ${String(year)}.`,
    projectionBeyond: (contribution: string | null, informed: boolean): string =>
        `${rhythmPt(contribution, informed)}, seus investimentos cobrem 100% dos gastos em mais de ${String(PROJECTION_HORIZON_YEARS)} anos.`,
    projectionNoContribution: 'Para incluir seus aportes, informe quanto você aporta por mês no cartão do topo da Visão geral.',
    projectionBeyondStep: 'Você pode testar outro valor de aporte no cartão do topo da Visão geral.',
    notice: 'Estimativa em dinheiro de hoje, com 4% ao ano acima da inflação; não é promessa de rendimento nem recomendação.'
};

const EN: Texts = {
    headline: (percent: string, income: string, expense: string): string =>
        `Your investments already cover ${percent} of your spending: ${income} a month out of ${expense}.`,
    fixed: (percent: string): string => `Of your fixed spending, they already cover ${percent}.`,
    math: (principal: string, rate: string, months: number): string =>
        `The math: ${principal} × ${rate} a year ÷ 12, compared with your average spending over ${String(months)} ${months === 1 ? 'month' : 'months'}. The details are at the top of Overview.`,
    missingQuotes: (count: number): string =>
        count === 1
            ? 'I do not know the value of 1 asset with no quote, and it was left out of the math.'
            : `I do not know the value of ${String(count)} assets with no quote, and they were left out of the math.`,
    sample: 'The math uses sample data.',
    unsupported: 'The self-sustain math only exists for a portfolio in reais, for now.',
    onlyPortfolio: (income: string): string =>
        `Your investments sustain ${income} a month. If you turn on Spending, I can tell how much of your life that pays for.`,
    onlySpending: (expense: string, target: string): string =>
        `For your investments to pay your spending of ${expense} a month, the target is ${target}. If you turn on Investments, I can tell how much is missing.`,
    needsPortfolioData:
        'Your portfolio is missing for me to tell how much of your spending it already pays. Add your investments in Portfolio.',
    needsSpendingData: (income: string): string =>
        `Your investments sustain ${income} a month. A statement is missing for me to tell how much of your life that pays for: send one in Spending.`,
    needsClosedMonth: (income: string, date: string): string =>
        `Your investments sustain ${income} a month. The first month of spending has not closed yet: on ${date} I can tell how much of your life that pays for, or sooner, if you send a statement for an earlier month.`,
    incomeGroceries: (months: number, amount: string, count: number): string =>
        `In the last ${String(months)} months, ${amount} came in as income from your investments, the same as ${String(count)} ${count === 1 ? 'month' : 'months'} of groceries.`,
    incomeTotal: (months: number, amount: string): string =>
        `In the last ${String(months)} months, ${amount} came in as income from your investments.`,
    incomeFixed: (percent: string): string => `On average, that income covers ${percent} of your fixed spending.`,
    incomeShort: (months: number, amount: string): string =>
        months === 1
            ? `In the last month, ${amount} came in as income from your investments. It is too early for an average: it shows with 6 months.`
            : `In the last ${String(months)} months, ${amount} came in as income from your investments. It is too early for an average: it shows with 6 months.`,
    incomeShortStep: 'With the B3 transaction history, I can count the income of the 12 months.',
    incomeNone: 'There is no investment income recorded yet: send the B3 transaction history for me to count the last 12 months.',
    projectionYear: (contribution: string | null, informed: boolean, year: number): string =>
        `${rhythmEn(contribution, informed)}, your investments cover 100% of your spending in ${String(year)}.`,
    projectionBeyond: (contribution: string | null, informed: boolean): string =>
        `${rhythmEn(contribution, informed)}, your investments cover 100% of your spending in more than ${String(PROJECTION_HORIZON_YEARS)} years.`,
    projectionNoContribution: 'To include your contributions, enter how much you invest a month on the card at the top of Overview.',
    projectionBeyondStep: 'You can try another contribution amount on the card at the top of Overview.',
    notice: 'Estimate in today’s money, at 4% a year above inflation; not a promise of returns nor a recommendation.'
};

const TEXTS: Readonly<Record<AppLocale, Texts>> = { 'pt-BR': PT, en: EN };

const NO_INCOME_STATES: ReadonlySet<Sustain['state']> = new Set<Sustain['state']>([
    SUSTAIN_STATES.unsupportedCurrency,
    SUSTAIN_STATES.needsPortfolioData
]);

export function sustainMoneyOf(minor: number, locale: AppLocale): string {
    const formatter: Intl.NumberFormat = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: SUSTAIN_CURRENCY,
        maximumFractionDigits: 0
    });
    return NO_BREAK_SPACES.reduce(
        (text: string, space: string): string => text.replaceAll(space, ' '),
        formatter.format(Math.floor(minor / MINOR_PER_MAJOR))
    );
}

export function sustainPercentOf(bps: number, locale: AppLocale): string {
    const whole: number = Math.floor(bps / BPS_PER_PERCENT);
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(whole / BPS_PER_PERCENT);
}

function dateOf(isoDate: string, locale: AppLocale): string {
    const date: Date = new Date(`${isoDate}T12:00:00Z`);
    if (locale === 'en') {
        return new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(date);
    }
    const month: string = new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(date);
    const day: number = date.getUTCDate();
    return `${day === 1 ? '1º' : String(day)} de ${month}`;
}

function portfolioNotes(sustain: Sustain, texts: Texts): string[] {
    const missing: number = sustain.portfolio?.missingQuotes ?? 0;
    const sample: boolean = sustain.portfolio?.hasSample === true || sustain.spending?.hasSample === true;
    return [...(missing > 0 ? [texts.missingQuotes(missing)] : []), ...(sample ? [texts.sample] : [])];
}

export function coverageSentences(sustain: Sustain, locale: AppLocale): readonly string[] {
    const texts: Texts = TEXTS[locale];
    const average: number | null = sustain.spending?.averageMinor ?? null;
    if (sustain.state !== SUSTAIN_STATES.ready || sustain.coverage === null || sustain.sustainable === null || average === null) {
        return [];
    }
    const fixed: number | null = sustain.coverage.fixedBps;
    return [
        texts.headline(
            sustainPercentOf(sustain.coverage.totalBps, locale),
            sustainMoneyOf(sustain.sustainable.monthlyMinor, locale),
            sustainMoneyOf(average, locale)
        ),
        ...(fixed === null ? [] : [texts.fixed(sustainPercentOf(fixed, locale))]),
        ...portfolioNotes(sustain, texts)
    ];
}

export function mathSentence(sustain: Sustain, locale: AppLocale): string | null {
    const months: number = sustain.spending?.months.length ?? 0;
    if (sustain.state !== SUSTAIN_STATES.ready || sustain.portfolio === null || months === 0) {
        return null;
    }
    return TEXTS[locale].math(sustainMoneyOf(sustain.portfolio.totalMinor, locale), sustainPercentOf(sustain.rateBps, locale), months);
}

function readyIncomeSentence(income: SustainIncome, total: number, texts: Texts, locale: AppLocale): string {
    const amount: string = sustainMoneyOf(total, locale);
    const groceries: number | null = income.groceriesMonths;
    const main: string =
        groceries === null || groceries === 0
            ? texts.incomeTotal(income.months, amount)
            : texts.incomeGroceries(income.months, amount, groceries);
    return income.fixedCoverageBps === null ? main : `${main} ${texts.incomeFixed(sustainPercentOf(income.fixedCoverageBps, locale))}`;
}

export function incomeSentence(income: SustainIncome | null, locale: AppLocale): string | null {
    const texts: Texts = TEXTS[locale];
    if (income === null) {
        return null;
    }
    if (income.state === INCOME_STATES.noHistory || income.totalMinor === null) {
        return texts.incomeNone;
    }
    if (income.state === INCOME_STATES.ready) {
        return readyIncomeSentence(income, income.totalMinor, texts, locale);
    }
    const short: string = texts.incomeShort(income.months, sustainMoneyOf(income.totalMinor, locale));
    return income.sources.operations === 0 ? `${short} ${texts.incomeShortStep}` : short;
}

export function projectionSentences(projection: SustainProjection, locale: AppLocale): readonly string[] {
    const texts: Texts = TEXTS[locale];
    const monthly: number = projection.contribution?.monthlyMinor ?? 0;
    const contribution: string | null = monthly > 0 ? sustainMoneyOf(monthly, locale) : null;
    const informed: boolean = projection.contribution?.source === CONTRIBUTION_SOURCES.informed;
    const step: string[] = contribution === null ? [texts.projectionNoContribution] : [];
    if (projection.state === PROJECTION_STATES.ready && projection.year !== null) {
        return [texts.projectionYear(contribution, informed, projection.year), ...step, texts.notice];
    }
    if (projection.state === PROJECTION_STATES.beyondHorizon) {
        return [
            texts.projectionBeyond(contribution, informed),
            ...(contribution === null ? step : [texts.projectionBeyondStep]),
            texts.notice
        ];
    }
    return [];
}

function incomeOf(sustain: Sustain, locale: AppLocale): string {
    return sustainMoneyOf(sustain.sustainable?.monthlyMinor ?? 0, locale);
}

function onlySpendingSentence(sustain: Sustain, texts: Texts, locale: AppLocale): string {
    return texts.onlySpending(
        sustainMoneyOf(sustain.spending?.averageMinor ?? 0, locale),
        sustainMoneyOf(sustain.target?.totalMinor ?? 0, locale)
    );
}

function closedMonthSentence(sustain: Sustain, texts: Texts, locale: AppLocale): string {
    const availableOn: string | null = sustain.spending?.availableOn ?? null;
    return availableOn === null
        ? texts.needsSpendingData(incomeOf(sustain, locale))
        : texts.needsClosedMonth(incomeOf(sustain, locale), dateOf(availableOn, locale));
}

function pendingHeadline(sustain: Sustain, texts: Texts, locale: AppLocale): string | null {
    const byState: Readonly<Record<Exclude<Sustain['state'], 'ready'>, () => string>> = {
        [SUSTAIN_STATES.unsupportedCurrency]: (): string => texts.unsupported,
        [SUSTAIN_STATES.needsSpendingModule]: (): string => texts.onlyPortfolio(incomeOf(sustain, locale)),
        [SUSTAIN_STATES.needsPortfolioModule]: (): string => onlySpendingSentence(sustain, texts, locale),
        [SUSTAIN_STATES.needsPortfolioData]: (): string => texts.needsPortfolioData,
        [SUSTAIN_STATES.needsSpendingData]: (): string => texts.needsSpendingData(incomeOf(sustain, locale)),
        [SUSTAIN_STATES.needsClosedMonth]: (): string => closedMonthSentence(sustain, texts, locale)
    };
    return sustain.state === SUSTAIN_STATES.ready ? null : byState[sustain.state]();
}

export function pendingSentences(sustain: Sustain, locale: AppLocale): readonly string[] {
    const texts: Texts = TEXTS[locale];
    const headline: string | null = pendingHeadline(sustain, texts, locale);
    if (headline === null) {
        return [];
    }
    const notes: string[] = sustain.state === SUSTAIN_STATES.unsupportedCurrency ? [] : portfolioNotes(sustain, texts);
    return [headline, ...notes];
}

export function sustainSentencesOf(sustain: Sustain, projection: SustainProjection | null, locale: AppLocale): SustainSentences {
    const ready: boolean = sustain.state === SUSTAIN_STATES.ready;
    const withoutIncome: boolean = NO_INCOME_STATES.has(sustain.state);
    return {
        coverage: coverageSentences(sustain, locale),
        math: mathSentence(sustain, locale),
        income: withoutIncome ? null : incomeSentence(sustain.income, locale),
        projection: ready && projection !== null ? projectionSentences(projection, locale) : [],
        pending: pendingSentences(sustain, locale)
    };
}

export function sustainAnswerText(sentences: SustainSentences): string {
    const parts: string[] = [...sentences.pending, ...sentences.coverage, ...(sentences.income === null ? [] : [sentences.income])];
    return [parts.join(' '), sentences.projection.join(' ')].filter((part: string): boolean => part !== '').join('\n');
}
