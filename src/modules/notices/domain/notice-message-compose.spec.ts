import { describe, expect, it } from 'vitest';
import { ComposedMessage, composeMessage, LineSource, noticeDataOf, oneSentence, TITLE_MAX_LENGTH } from './notice-message-compose';
import { NoticeData, NoticeLine, NoticeRow } from './notices.types';

function row(id: string, type: string, data: unknown): NoticeRow {
    return {
        id,
        companyId: 'c',
        userId: 'u',
        type,
        key: id,
        data: data as NoticeRow['data'],
        priority: 1,
        status: 'pending',
        reason: null,
        expiresOn: '2026-11-27',
        deliverOn: '2026-11-27',
        sentOn: null,
        channel: null,
        messageId: null,
        seenAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null
    };
}

const SOURCE: LineSource = {
    group: 'bills',
    line: (data: NoticeData, locale: string): NoticeLine => ({ text: `${locale}: ${data['text'] ?? ''}`, path: '/spending/recurring' })
};

describe('composeMessage', () => {
    it('writes one line per notice, the first one as the title, and skips a type nobody renders', () => {
        const message: ComposedMessage = composeMessage(
            [row('a', 'bill', { text: 'Amanhã vence a luz.' }), row('b', 'gone', { text: 'x' }), row('c', 'bill', { text: 'Outra' })],
            (type: string): LineSource | null => (type === 'bill' ? SOURCE : null),
            'pt-BR'
        );
        expect(message.title).toBe('pt-BR: Amanhã vence a luz.');
        expect(message.body).toBe('pt-BR: Amanhã vence a luz.\npt-BR: Outra');
        expect(message.lines.map((line) => [line.noticeId, line.group, line.path])).toEqual([
            ['a', 'bills', '/spending/recurring'],
            ['c', 'bills', '/spending/recurring']
        ]);
    });

    it('keeps the title in one sentence without line breaks and within 300 characters', () => {
        expect(oneSentence('Linha\n  com   quebra\r\nno meio')).toBe('Linha com quebra no meio');
        const long: string = oneSentence('a'.repeat(400));
        expect(long).toHaveLength(TITLE_MAX_LENGTH);
        expect(long.endsWith('…')).toBe(true);
    });

    it('reads only string values from the stored data', () => {
        expect(noticeDataOf(row('a', 'bill', { text: 'ok', count: 2 }))).toEqual({ text: 'ok' });
        expect(noticeDataOf(row('a', 'bill', ['x']))).toEqual({});
        expect(noticeDataOf(row('a', 'bill', null))).toEqual({});
    });
});
