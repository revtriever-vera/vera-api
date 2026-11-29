import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailContent } from '../../../core/mail/mail.types';
import { TemplateProps, TemplateRegistry } from '../../../core/mail/template.registry';
import { baseLayout, textFooter } from '../../../core/mail/templates/base-layout';
import { AppLocale } from '../../../shared/i18n/locale';
import { NOTICES_DAILY_COPY, NOTICES_SUMMARY_COPY, NoticesDailyCopy } from '../domain/notices-daily-copy';
import { WEEKLY_SUMMARY_TEMPLATE } from '../domain/weekly-summary';
import { NoticesDailyLines, noticesDailyLinesSchema, NoticesDailyStops, noticesDailyStopsSchema } from '../validation/notices.schemas';

export const NOTICES_DAILY_TEMPLATE: string = 'notices-daily';
export const NOTICES_DAILY_LINES_PROP: string = 'lines';
export const NOTICES_DAILY_STOPS_PROP: string = 'stops';

const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const HTML_SPECIALS: RegExp = /[&<>"']/g;

interface DailyContent {
    readonly copy: NoticesDailyCopy;
    readonly lines: NoticesDailyLines;
    readonly stops: NoticesDailyStops;
    readonly greeting: string;
    readonly unsubscribeUrl: string | undefined;
}

function escapeHtml(value: string): string {
    return value.replace(HTML_SPECIALS, (character: string): string => HTML_ESCAPES[character] ?? character);
}

function greetingOf(locale: AppLocale, firstName: string | undefined): string {
    const hello: string = locale === 'en' ? 'Hi' : 'Olá';
    return firstName ? `${hello}, ${firstName}.` : `${hello}.`;
}

function stopLabel(content: DailyContent, stop: NoticesDailyStops[number]): string {
    return `${content.copy.stop}: ${content.copy.groups[stop.group]}`;
}

function subjectOf(content: DailyContent): string {
    if (content.copy.fixedSubject !== null) {
        return content.copy.fixedSubject;
    }
    const [first]: NoticesDailyLines = content.lines;
    return content.lines.length === 1 && first !== undefined ? first.text : content.copy.subjectMany(content.lines.length);
}

function htmlOf(locale: AppLocale, content: DailyContent): string {
    const items: string = content.lines
        .map(
            (line: NoticesDailyLines[number]): string =>
                `<li>${escapeHtml(line.text)} <a href="${escapeHtml(line.url)}">${escapeHtml(content.copy.open)}</a></li>`
        )
        .join('');
    const stops: string = content.stops
        .map((stop: NoticesDailyStops[number]): string => `<a href="${escapeHtml(stop.url)}">${escapeHtml(stopLabel(content, stop))}</a>`)
        .join('<br>');
    return baseLayout({
        locale,
        title: escapeHtml(content.copy.title),
        bodyHtml: `<p>${escapeHtml(content.greeting)}</p><p>${escapeHtml(content.copy.intro)}</p><ul>${items}</ul><p style="font-size:13px">${stops}</p>`,
        footnote: escapeHtml(content.copy.footnote),
        unsubscribeUrl: content.unsubscribeUrl
    });
}

function textOf(locale: AppLocale, content: DailyContent): string {
    const items: string[] = content.lines.map((line: NoticesDailyLines[number]): string => `- ${line.text} ${line.url}`);
    const stops: string[] = content.stops.map((stop: NoticesDailyStops[number]): string => `${stopLabel(content, stop)}: ${stop.url}`);
    return (
        [content.greeting, '', content.copy.intro, ...items, '', content.copy.footnote, '', ...stops].join('\n') +
        textFooter(locale, content.unsubscribeUrl)
    );
}

export function renderNoticesDaily(
    locale: AppLocale,
    props: TemplateProps,
    copies: Readonly<Record<AppLocale, NoticesDailyCopy>> = NOTICES_DAILY_COPY
): MailContent {
    const content: DailyContent = {
        copy: copies[locale],
        lines: noticesDailyLinesSchema.parse(JSON.parse(props[NOTICES_DAILY_LINES_PROP] ?? '[]')),
        stops: noticesDailyStopsSchema.parse(JSON.parse(props[NOTICES_DAILY_STOPS_PROP] ?? '[]')),
        greeting: greetingOf(locale, props['firstName']),
        unsubscribeUrl: props['unsubscribeUrl']
    };
    return { subject: subjectOf(content), html: htmlOf(locale, content), text: textOf(locale, content) };
}

@Injectable()
export class NoticesDailyTemplates implements OnModuleInit {
    public constructor(private readonly registry: TemplateRegistry) {}

    public onModuleInit(): void {
        this.registry.register(NOTICES_DAILY_TEMPLATE, 'pt-BR', (props: TemplateProps): MailContent => renderNoticesDaily('pt-BR', props));
        this.registry.register(NOTICES_DAILY_TEMPLATE, 'en', (props: TemplateProps): MailContent => renderNoticesDaily('en', props));
        this.registry.register(WEEKLY_SUMMARY_TEMPLATE, 'pt-BR', (props: TemplateProps): MailContent =>
            renderNoticesDaily('pt-BR', props, NOTICES_SUMMARY_COPY)
        );
        this.registry.register(WEEKLY_SUMMARY_TEMPLATE, 'en', (props: TemplateProps): MailContent =>
            renderNoticesDaily('en', props, NOTICES_SUMMARY_COPY)
        );
    }
}
