import type { NoticeData, NoticeLine, NoticeLineRenderer } from '../../notices/services/notice-type.registry';
import { AppLocale } from '../../../shared/i18n/locale';

const SPENDING_PATH: string = '/spending';
const PCT_PER_BPS: number = 100;

const LINES: Readonly<Record<AppLocale, (pct: string) => string>> = {
    'pt-BR': (pct: string): string => `Seus investimentos já pagam ${pct}% dos seus gastos.`,
    en: (pct: string): string => `Your investments already pay for ${pct}% of your spending.`
};

export function sustainMilestoneData(milestoneBps: number): Record<string, string> {
    return { milestoneBps: String(milestoneBps) };
}

export const sustainMilestoneLine: NoticeLineRenderer = (data: NoticeData, locale: AppLocale): NoticeLine => {
    const pct: number = Math.floor(Number(data['milestoneBps'] ?? 0) / PCT_PER_BPS);
    return { text: LINES[locale](String(pct)), path: SPENDING_PATH };
};
