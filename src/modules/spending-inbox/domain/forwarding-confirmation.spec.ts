import { describe, expect, it } from 'vitest';
import { forwardingCodeOf, GMAIL_FORWARDING_SENDER } from './forwarding-confirmation';

describe('forwardingCodeOf', () => {
    it('acha o código no assunto em inglês e em português', () => {
        expect(
            forwardingCodeOf(GMAIL_FORWARDING_SENDER, '(#740123456) Gmail Forwarding Confirmation - Receive Mail from a@b.c', null)
        ).toBe('740123456');
        expect(
            forwardingCodeOf(GMAIL_FORWARDING_SENDER, '(nº 740123456) Confirmação de encaminhamento do Gmail - Receber e-mails', null)
        ).toBe('740123456');
    });

    it('sem código no assunto, procura no texto', () => {
        expect(forwardingCodeOf(GMAIL_FORWARDING_SENDER, 'Confirmação', 'Código de confirmação: 512345678\nhttps://x.invalid')).toBe(
            '512345678'
        );
        expect(forwardingCodeOf(GMAIL_FORWARDING_SENDER, null, 'Confirmation code: 612345678')).toBe('612345678');
    });

    it('outro remetente ou mensagem sem código não é confirmação', () => {
        expect(forwardingCodeOf('faturas@banco-exemplo.com.br', '(#740123456) Gmail Forwarding Confirmation', null)).toBeNull();
        expect(forwardingCodeOf(GMAIL_FORWARDING_SENDER, 'Aviso', 'nada aqui')).toBeNull();
    });
});
