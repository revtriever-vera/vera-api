import { AppLocale } from '../../src/shared/i18n/locale';

export const FORBIDDEN_VOICE_TERMS: Readonly<Record<AppLocale, RegExp>> = {
    'pt-BR': /(?<![\p{L}\p{N}_])(?:IA|inteligente|inteligência|jornada|assistente|copiloto)(?![\p{L}\p{N}_])|!/iu,
    en: /(?<![\p{L}\p{N}_])(?:AI|smart|intelligent|journey|assistant|copilot)(?![\p{L}\p{N}_])|!/iu
};
