import { LEGACY_SCRIPT_CARD_TYPES, SCRIPT_ROLES } from '../script.types';
import { BANK_CONNECT_CARD, BANK_CONNECT_INTRO_TEXT, BANK_CONNECT_RETRY_TEXT, BANK_CONNECT_STEP_LABEL } from './spending-steps';

interface NormalizedScriptPayload {
    readonly payload: Record<string, unknown>;
    readonly convertedCard: boolean;
}

export interface NormalizedScriptMessage {
    readonly text: string;
    readonly payload: Record<string, unknown> | null;
}

const LEGACY_CARD_TYPE_SET: ReadonlySet<string> = new Set<string>(LEGACY_SCRIPT_CARD_TYPES);

const LEGACY_PERSON_CREDENTIAL_SAVED: string = 'Credencial do Meu Pluggy salva';
const LEGACY_SYSTEM_CONNECTED: RegExp = /^A pessoa entrou no Meu Pluggy pela janela da Pluggy\. A Vera recebeu \d+ conex(?:ão|ões)\.$/;
const LEGACY_RANGE_ENTER: RegExp =
    /^Recebi \d+ conex(?:ão|ões) do Meu Pluggy\.\n\nNa primeira sincronização eu trago o histórico que o banco liberar; depois, atualizo sozinha\.$/;

const LEGACY_SYSTEM_NEUTRAL_TEXT: string = 'Etapa anterior de conexão bancária registrada.';
const LEGACY_RANGE_NEUTRAL_TEXT: string = 'Quando o banco estiver conectado pelo Open Finance, os gastos aparecem aqui assim que chegarem.';

const LEGACY_VERA_TEXTS: ReadonlyMap<string, string> = new Map<string, string>([
    [
        'A sincronização automática funciona pelo Meu Pluggy, com a sua própria conta. É só leitura: nada sai do seu banco. O passo a passo está abaixo; quando tiver os códigos, cola no cartão.',
        BANK_CONNECT_INTRO_TEXT
    ],
    [
        'Ainda não encontrei uma credencial que o Meu Pluggy aceite.\n\nCola o Client ID e o Client Secret no cartão abaixo. Se o Meu Pluggy recusar, confere se copiou o Client Secret inteiro: ele só aparece uma vez no painel; se perdeu, gera outro.',
        BANK_CONNECT_RETRY_TEXT
    ],
    [
        'Guardei a chave cifrada e testei: está funcionando.\n\nAgora abre a janela do Meu Pluggy aqui mesmo e entra com a sua conta. Eu pego seus bancos sozinha, sem você copiar nada.',
        BANK_CONNECT_INTRO_TEXT
    ],
    [
        'Ainda não recebi nenhum banco do Meu Pluggy. Abre a janela de novo e entra com a sua conta; se preferir, dá para mandar o extrato.',
        BANK_CONNECT_RETRY_TEXT
    ]
]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isLegacyBankCard(value: unknown): boolean {
    return isRecord(value) && typeof value.type === 'string' && LEGACY_CARD_TYPE_SET.has(value.type);
}

function convertLegacyVeraText(text: string, convertedCard: boolean): string {
    const exact: string | undefined = LEGACY_VERA_TEXTS.get(text);
    if (exact !== undefined) {
        return convertedCard ? BANK_CONNECT_INTRO_TEXT : exact;
    }
    if (LEGACY_RANGE_ENTER.test(text)) {
        return LEGACY_RANGE_NEUTRAL_TEXT;
    }
    return text.replaceAll('Credencial do Meu Pluggy', BANK_CONNECT_STEP_LABEL).replaceAll('Entrar no Meu Pluggy', BANK_CONNECT_STEP_LABEL);
}

function convertLegacyPayload(raw: unknown): NormalizedScriptPayload | null {
    if (!isRecord(raw)) {
        return null;
    }
    if (isLegacyBankCard(raw.card)) {
        return { payload: { ...raw, card: BANK_CONNECT_CARD }, convertedCard: true };
    }
    return { payload: { ...raw }, convertedCard: false };
}

function convertLegacyScriptText(role: string, text: string, convertedCard: boolean): string {
    if (role === SCRIPT_ROLES.person) {
        return text === LEGACY_PERSON_CREDENTIAL_SAVED ? 'Conexão com o banco iniciada' : text;
    }
    if (role === SCRIPT_ROLES.system) {
        return LEGACY_SYSTEM_CONNECTED.test(text) ? LEGACY_SYSTEM_NEUTRAL_TEXT : text;
    }
    return convertLegacyVeraText(text, convertedCard);
}

export function normalizeStoredScriptMessage(role: string, text: string, rawPayload: unknown): NormalizedScriptMessage {
    const converted: NormalizedScriptPayload | null = convertLegacyPayload(rawPayload);
    if (converted === null) {
        return { text, payload: null };
    }
    return {
        text: convertLegacyScriptText(role, text, converted.convertedCard),
        payload: converted.payload
    };
}
