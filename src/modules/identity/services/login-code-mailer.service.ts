import { Injectable } from '@nestjs/common';
import { MailerPort } from '../../../core/mail/mailer.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { LOGIN_CODE_TTL_SECONDS } from '../domain/login-code-rules';
import { LOGIN_CODE_TEMPLATE } from '../templates/login-code.template';

const SECONDS_PER_MINUTE: number = 60;

@Injectable()
export class LoginCodeMailer {
    public constructor(private readonly mailer: MailerPort) {}

    public async send(email: string, code: string, locale: AppLocale): Promise<void> {
        await this.mailer.enqueue({
            template: LOGIN_CODE_TEMPLATE,
            locale,
            props: { code, minutes: String(LOGIN_CODE_TTL_SECONDS / SECONDS_PER_MINUTE) },
            to: { email },
            ephemeral: true
        });
    }
}
