import { AppLocale } from '../../../shared/i18n/locale';
import { NoticeData, NoticeGroup, NoticeLine, NoticeLineRenderer, NoticeRow } from './notices.types';

export const TITLE_MAX_LENGTH: number = 300;
const WHITESPACE: RegExp = /\s+/g;

export interface ComposedLine extends NoticeLine {
    readonly noticeId: string;
    readonly type: string;
    readonly group: NoticeGroup;
}

export interface ComposedMessage {
    readonly title: string;
    readonly body: string;
    readonly lines: readonly ComposedLine[];
}

export interface LineSource {
    readonly line: NoticeLineRenderer;
    readonly group: NoticeGroup;
}

export function noticeDataOf(row: NoticeRow): NoticeData {
    const data: unknown = row.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        return {};
    }
    return Object.fromEntries(
        Object.entries(data).filter((entry: [string, unknown]): entry is [string, string] => typeof entry[1] === 'string')
    );
}

export function oneSentence(text: string): string {
    const flat: string = text.replace(WHITESPACE, ' ').trim();
    return flat.length <= TITLE_MAX_LENGTH ? flat : `${flat.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…`;
}

export function composeMessage(
    rows: readonly NoticeRow[],
    sourceOf: (type: string) => LineSource | null,
    locale: AppLocale
): ComposedMessage {
    const lines: ComposedLine[] = rows.flatMap((row: NoticeRow): ComposedLine[] => {
        const source: LineSource | null = sourceOf(row.type);
        if (source === null) {
            return [];
        }
        const line: NoticeLine = source.line(noticeDataOf(row), locale);
        return [{ noticeId: row.id, type: row.type, group: source.group, text: oneSentence(line.text), path: line.path }];
    });
    return {
        title: oneSentence(lines[0]?.text ?? ''),
        body: lines.map((line: ComposedLine): string => line.text).join('\n'),
        lines
    };
}
