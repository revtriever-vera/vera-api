import type { NoticeData, NoticeLine, NoticeLineRenderer } from '../../notices/services/notice-type.registry';
import { AppLocale } from '../../../shared/i18n/locale';
import type { BehindGoal } from '../../goals/services/goals-reader.service';
import { moneyFormatter } from './goal-behind-copy';

const GOALS_PATH: string = '/portfolio/goals';

interface LocaleLine {
    readonly one: (name: string, remaining: string) => string;
    readonly many: (count: string) => string;
}

const LINES: Readonly<Record<AppLocale, LocaleLine>> = {
    'pt-BR': {
        one: (name: string, remaining: string): string => `Objetivo atrasado: ${name}. Faltam ${remaining}.`,
        many: (count: string): string => `${count} objetivos atrasados.`
    },
    en: {
        one: (name: string, remaining: string): string => `Goal behind: ${name}. ${remaining} to go.`,
        many: (count: string): string => `${count} goals behind.`
    }
};

export function goalBehindData(goals: readonly BehindGoal[]): Record<string, string> {
    const [first]: readonly BehindGoal[] = goals;
    return { count: String(goals.length), name: first?.name ?? '', remainingMinor: String(first?.remainingMinor ?? 0) };
}

export const goalBehindLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine => {
    const count: string = data['count'] ?? '1';
    const text: string =
        count === '1'
            ? LINES[locale].one(data['name'] ?? '', moneyFormatter(locale)(Number(data['remainingMinor'] ?? 0)))
            : LINES[locale].many(count);
    return { text, path: GOALS_PATH };
};
