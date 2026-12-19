import { describe, expect, it } from 'vitest';
import { MailContent } from '../../../core/mail/mail.types';
import { TemplateRegistry } from '../../../core/mail/template.registry';
import { FORBIDDEN_VOICE_TERMS } from '../../../../test/support/voice-of-vera';
import { LOGIN_CODE_TEMPLATE, LoginCodeTemplate } from './login-code.template';

function registry(): TemplateRegistry {
    const templates: TemplateRegistry = new TemplateRegistry();
    new LoginCodeTemplate(templates).onModuleInit();
    return templates;
}

describe('LoginCodeTemplate', () => {
    it('em pt-BR traz o código, a validade e o que fazer se não foi a pessoa, sem o código no assunto', () => {
        const mail: MailContent = registry().render(LOGIN_CODE_TEMPLATE, 'pt-BR', { code: '042137', minutes: '10' });

        expect(mail.subject).toBe('Seu código para entrar na Vera');
        expect(mail.subject).not.toContain('042137');
        expect(mail.html).toContain('042137');
        expect(mail.text).toContain('042137');
        expect(mail.text).toContain('Ele vale por 10 minutos e só pode ser usado uma vez.');
        expect(mail.text).toContain('Se não foi você que pediu');
        expect(`${mail.subject} ${mail.text}`).not.toMatch(FORBIDDEN_VOICE_TERMS['pt-BR']);
    });

    it('em en traz o mesmo conteúdo em inglês', () => {
        const mail: MailContent = registry().render(LOGIN_CODE_TEMPLATE, 'en', { code: '042137', minutes: '10' });

        expect(mail.subject).toBe('Your code to sign in to Vera');
        expect(mail.text).toContain('042137');
        expect(mail.text).toContain('It is valid for 10 minutes and works only once.');
        expect(`${mail.subject} ${mail.text}`).not.toMatch(FORBIDDEN_VOICE_TERMS.en);
    });

    it('escapa o que entra no HTML', () => {
        const mail: MailContent = registry().render(LOGIN_CODE_TEMPLATE, 'pt-BR', { code: '<b>1</b>', minutes: '10' });

        expect(mail.html).not.toContain('<b>1</b>');
    });
});
