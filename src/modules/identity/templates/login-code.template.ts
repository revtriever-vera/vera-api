import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailContent } from '../../../core/mail/mail.types';
import { baseLayout, textSeal } from '../../../core/mail/templates/base-layout';
import { TemplateProps, TemplateRegistry } from '../../../core/mail/template.registry';
import { AppLocale } from '../../../shared/i18n/locale';
import { escapeHtml } from './escape-html.util';

export const LOGIN_CODE_TEMPLATE: string = 'login-code';

interface Copy {
    readonly subject: string;
    readonly intro: string;
    readonly validity: (minutes: string) => string;
    readonly ignore: string;
}

const COPIES: Readonly<Record<AppLocale, Copy>> = {
    'pt-BR': {
        subject: 'Seu código para entrar na Vera',
        intro: 'Use este código para entrar na Vera:',
        validity: (minutes: string): string => `Ele vale por ${minutes} minutos e só pode ser usado uma vez.`,
        ignore: 'Se não foi você que pediu, ignore este e-mail. Ninguém entra na sua conta sem o código.'
    },
    en: {
        subject: 'Your code to sign in to Vera',
        intro: 'Use this code to sign in to Vera:',
        validity: (minutes: string): string => `It is valid for ${minutes} minutes and works only once.`,
        ignore: 'If you did not ask for it, ignore this email. Nobody gets into your account without the code.'
    }
};

const CODE_STYLE: string =
    'margin:8px 0 20px;font-family:Menlo,Consolas,monospace;font-size:30px;font-weight:bold;letter-spacing:6px;color:#0F172A';

export function renderLoginCode(locale: AppLocale, props: TemplateProps): MailContent {
    const copy: Copy = COPIES[locale];
    const code: string = props['code'] ?? '';
    const validity: string = copy.validity(props['minutes'] ?? '');
    return {
        subject: copy.subject,
        html: baseLayout({
            locale,
            title: copy.subject,
            bodyHtml: [
                `<p>${escapeHtml(copy.intro)}</p>`,
                `<p style="${CODE_STYLE}">${escapeHtml(code)}</p>`,
                `<p>${escapeHtml(validity)}</p>`,
                `<p>${escapeHtml(copy.ignore)}</p>`
            ].join('')
        }),
        text: `${copy.intro}\n\n${code}\n\n${validity}\n\n${copy.ignore}\n\n${textSeal(locale)}`
    };
}

@Injectable()
export class LoginCodeTemplate implements OnModuleInit {
    public constructor(private readonly registry: TemplateRegistry) {}

    public onModuleInit(): void {
        this.registry.register(LOGIN_CODE_TEMPLATE, 'pt-BR', (props: TemplateProps): MailContent => renderLoginCode('pt-BR', props));
        this.registry.register(LOGIN_CODE_TEMPLATE, 'en', (props: TemplateProps): MailContent => renderLoginCode('en', props));
    }
}
