import { AppLocale } from '../../../shared/i18n/locale';
import { ManualExpenseView, manualProposalSummary, manualRecordedText } from '../domain/manual-expense-texts';

export function expenseCardText(view: ManualExpenseView, locale: AppLocale): { summary: string; resultText: string } {
    return { summary: manualProposalSummary(view, null, locale), resultText: manualRecordedText(view, null, locale) };
}
