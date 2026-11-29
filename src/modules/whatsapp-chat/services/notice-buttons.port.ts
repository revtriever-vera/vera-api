import { AppLocale } from '../../../shared/i18n/locale';

export const NOTICE_BUTTON_PREFIX: string = 'ntc';

export type NoticeButtonAction = 'details' | 'stop';

export const NOTICE_BUTTON_ACTIONS: { readonly details: 'details'; readonly stop: 'stop' } = { details: 'details', stop: 'stop' };

export function noticeButtonIdOf(action: NoticeButtonAction, messageId: string): string {
    return `${NOTICE_BUTTON_PREFIX}:${action}:${messageId}`;
}

export abstract class NoticeButtonsPort {
    public abstract apply(action: NoticeButtonAction, messageId: string, locale: AppLocale): Promise<string>;
}
