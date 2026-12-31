import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { configOf } from '../../../../test/support/bank-connections-fakes';
import { MALVO_SIGNATURE_TOLERANCE_SECONDS, MalvoWebhookVerifierService } from './malvo-webhook-verifier.service';

const DOC_SECRET: string = 'whsec_testsecret';
const DOC_TIMESTAMP: number = 1_700_000_000;
const DOC_NOW: Date = new Date(DOC_TIMESTAMP * 1000);
const DOC_BODY: string = '{"event":"item/created","eventId":"evt_1","link":"https://a.test/?x=1&y=2"}';
const DOC_V1: string = 'dcaf77c8756a00f70a8dd760e8c84b6d7f165f6ab0b697bfa3b13c240634e6f2';

function verifierOf(secret: string | null = DOC_SECRET): MalvoWebhookVerifierService {
    return new MalvoWebhookVerifierService(configOf({ MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: secret }));
}

function sign(secret: string, timestamp: number, body: Buffer | string): string {
    const digest: string = createHmac('sha256', secret)
        .update(`${String(timestamp)}.`)
        .update(body)
        .digest('hex');
    return `t=${String(timestamp)},v1=${digest}`;
}

describe('MalvoWebhookVerifierService', () => {
    it('aceita o vetor de teste oficial da documentação sobre string e Buffer cru', () => {
        const verifier: MalvoWebhookVerifierService = verifierOf(DOC_SECRET);
        const header: string = `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`;

        expect(verifier.refusalOf(DOC_BODY, header, DOC_NOW)).toBeNull();
        expect(verifier.refusalOf(Buffer.from(DOC_BODY, 'utf8'), header, DOC_NOW)).toBeNull();
    });

    it('aceita múltiplos v1 no cabeçalho durante rotação do segredo na Malvo', () => {
        const verifier: MalvoWebhookVerifierService = verifierOf(DOC_SECRET);
        const other: string = '0'.repeat(64);

        expect(verifier.refusalOf(DOC_BODY, `t=${String(DOC_TIMESTAMP)},v1=${other},v1=${DOC_V1}`, DOC_NOW)).toBeNull();
        expect(verifier.refusalOf(DOC_BODY, `t=${String(DOC_TIMESTAMP)}, v1=${DOC_V1}, v1=${other}`, DOC_NOW)).toBeNull();
    });

    it('valida sobre os bytes exatos do corpo cru e recusa qualquer alteração de formatação ou conteúdo', () => {
        const verifier: MalvoWebhookVerifierService = verifierOf(DOC_SECRET);
        const header: string = `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`;
        const reformatted: string = '{"event": "item/created", "eventId": "evt_1", "link": "https://a.test/?x=1&y=2"}';
        const withUnicode: Buffer = Buffer.from('{"event":"item/updated","eventId":"evt_2","nota":"café"}', 'utf8');

        expect(verifier.refusalOf(reformatted, header, DOC_NOW)).toBe('bad_signature');
        expect(verifier.refusalOf(withUnicode, sign(DOC_SECRET, DOC_TIMESTAMP, withUnicode), DOC_NOW)).toBeNull();
    });

    it.each([
        ['ausente', null],
        ['vazio', ''],
        ['lixo', 'invalido'],
        ['timestamp vazio', `t=,v1=${DOC_V1}`],
        ['timestamp não inteiro', `t=1700000000.5,v1=${DOC_V1}`],
        ['timestamp duplicado', `t=${String(DOC_TIMESTAMP)},t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`],
        ['sem v1', `t=${String(DOC_TIMESTAMP)}`],
        ['v1 vazio', `t=${String(DOC_TIMESTAMP)},v1=`],
        ['hex maiúsculo', `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1.toUpperCase()}`],
        ['segredo diferente', sign('whsec_outro', DOC_TIMESTAMP, DOC_BODY)]
    ])('recusa assinatura inválida (%s) como bad_signature', (_label: string, header: string | null) => {
        expect(verifierOf(DOC_SECRET).refusalOf(DOC_BODY, header, DOC_NOW)).toBe('bad_signature');
    });

    it('recusa assinatura fora da janela de 5 minutos para o passado e para o futuro e aceita no limite exato', () => {
        const verifier: MalvoWebhookVerifierService = verifierOf(DOC_SECRET);
        const header: string = `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`;
        const toleranceMs: number = MALVO_SIGNATURE_TOLERANCE_SECONDS * 1000;

        expect(verifier.refusalOf(DOC_BODY, header, new Date(DOC_NOW.getTime() + toleranceMs))).toBeNull();
        expect(verifier.refusalOf(DOC_BODY, header, new Date(DOC_NOW.getTime() - toleranceMs))).toBeNull();
        expect(verifier.refusalOf(DOC_BODY, header, new Date(DOC_NOW.getTime() + toleranceMs + 1000))).toBe('stale');
        expect(verifier.refusalOf(DOC_BODY, header, new Date(DOC_NOW.getTime() - toleranceMs - 1000))).toBe('stale');
    });

    it('recusa como not_configured quando MALVO_WEBHOOK_SECRET não está definido', () => {
        const header: string = `t=${String(DOC_TIMESTAMP)},v1=${DOC_V1}`;

        expect(verifierOf(null).refusalOf(DOC_BODY, header, DOC_NOW)).toBe('not_configured');
    });
});
