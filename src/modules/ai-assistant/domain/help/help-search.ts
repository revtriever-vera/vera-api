import { AppLocale } from '../../../../shared/i18n/locale';
import { searchByText, SearchableText } from '../../../../shared/text/text-search';
import { HELP_MAX_RESULTS, HelpEntry, HelpText } from './help.types';

function helpTextOf(entry: HelpEntry, locale: AppLocale): SearchableText {
    const text: HelpText = entry.texts[locale];
    return { id: entry.id, keywords: entry.keywords, synonyms: entry.synonyms, title: text.title, body: text.body };
}

export function searchHelp(
    catalog: readonly HelpEntry[],
    rawQuery: string,
    locale: AppLocale,
    limit: number = HELP_MAX_RESULTS
): readonly HelpEntry[] {
    return searchByText(catalog, rawQuery, (entry: HelpEntry): SearchableText => helpTextOf(entry, locale), limit);
}
