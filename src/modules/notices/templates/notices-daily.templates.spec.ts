import { describe, expect, it } from 'vitest';
import { MailContent } from '../../../core/mail/mail.types';
import { NOTICES_DAILY_LINES_PROP, NOTICES_DAILY_STOPS_PROP, renderNoticesDaily } from './notices-daily.templates';

function props(lines: { text: string; url: string }[]): Record<string, string> {
    return {
        firstName: 'Ana',
        [NOTICES_DAILY_LINES_PROP]: JSON.stringify(lines),
        [NOTICES_DAILY_STOPS_PROP]: JSON.stringify([{ group: 'bills', url: 'https://api.example.com/notifications/unsubscribe/t' }]),
        unsubscribeUrl: 'https://api.example.com/notifications/unsubscribe/all'
    };
}

describe('notices daily e-mail', () => {
    it('uses the only line as the subject and links it to its screen', () => {
        const mail: MailContent = renderNoticesDaily(
            'pt-BR',
            props([{ text: 'Amanhã vence a luz: R$ 120,00.', url: 'https://app.example.com/x' }])
        );
        expect(mail.subject).toBe('Amanhã vence a luz: R$ 120,00.');
        expect(mail.html).toContain('href="https://app.example.com/x"');
        expect(mail.html).toContain('Não avisar mais: Contas a pagar');
        expect(mail.text).toContain('- Amanhã vence a luz: R$ 120,00. https://app.example.com/x');
        expect(mail.text).toContain('Olá, Ana.');
    });

    it('counts the notices in the subject when there is more than one, in the language of the person', () => {
        const lines: { text: string; url: string }[] = [
            { text: 'One <b>', url: 'https://app.example.com/a' },
            { text: 'Two', url: 'https://app.example.com/b' }
        ];
        const mail: MailContent = renderNoticesDaily('en', { ...props(lines), firstName: '' });
        expect(mail.subject).toBe('2 notices from Vera today');
        expect(mail.html).toContain('One &lt;b&gt;');
        expect(mail.html).toContain('Stop these notices: Bills');
        expect(mail.text).toContain('Hi.');
    });
});
