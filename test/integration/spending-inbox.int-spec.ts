import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    buildMessage,
    sampleAttachments,
    SampleAttachment,
    SignedRequest,
    signedCheck,
    signedReceive
} from '../../scripts/inbox-message-core';
import { QueueEnvelope } from '../../src/core/queue/queue.types';
import { SecretSealerPort } from '../../src/core/crypto/secret-sealer.port';
import { AccountDataRegistry } from '../../src/modules/identity/services/account-data.registry';
import { InboxItemRemoverHandler } from '../../src/modules/spending-inbox/access/queue/inbox-item-expiry.handler';
import { LOCAL_INBOX_SIGNING_SECRET } from '../../src/modules/spending-inbox/config/spending-inbox.config';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { PublishOptions } from '../../src/core/queue/queue.types';
import { QueueName } from '../../src/shared/constants/queues.constants';
import { CapturingPublisher, PublishedMessage } from './support/queue';

class FailingOncePublisher extends CapturingPublisher {
    public failNext: boolean = false;

    public override async publish(queue: QueueName, type: string, payload: unknown, options?: PublishOptions): Promise<void> {
        if (this.failNext) {
            this.failNext = false;
            throw new Error('queue down');
        }
        return super.publish(queue, type, payload, options);
    }
}

interface AddressBody {
    readonly address: string;
    readonly enabled: boolean;
}

interface CheckBody {
    readonly decision: 'accept' | 'reject';
    readonly reason: string | null;
}

interface ReceiveBody {
    readonly itemId?: string;
    readonly duplicate?: boolean;
    readonly type?: string;
    readonly meta?: Record<string, unknown>;
}

interface ItemsBody {
    readonly items: {
        readonly id: string;
        readonly from: string;
        readonly senderStatus: string;
        readonly status: string;
        readonly attachments: { readonly kind: string; readonly fileName: string }[];
        readonly attachmentsDiscarded: number;
    }[];
}

interface Reply<T> {
    readonly status: number;
    readonly body: T;
}

const SECRET: string = LOCAL_INBOX_SIGNING_SECRET;
const BANK: string = 'faturas@banco-exemplo.com.br';
const TODAY: string = new Date().toISOString().slice(0, 10);
const DAY_MS: number = 86_400_000;
const INBOX_TABLES: readonly string[] = ['InboxAddresses', 'InboxSenders', 'InboxItems', 'InboxAttachments'];

function noise(): SampleAttachment {
    return { fileName: 'programa.exe', contentType: 'application/octet-stream', bytes: Buffer.from('MZ not a statement') };
}

describe('spending inbox', () => {
    let harness: AllocationHarness;
    let publisher: FailingOncePublisher;
    let origin: string;

    beforeAll(async () => {
        publisher = new FailingOncePublisher();
        harness = await AllocationHarness.start('spending_inbox', publisher);
        const address = (harness.app.getHttpServer() as { address(): { port: number } }).address();
        origin = `http://127.0.0.1:${String(address.port)}`;
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function send<T>(path: string, request: SignedRequest): Promise<Reply<T>> {
        const response: Response = await fetch(`${origin}${path}`, {
            method: 'POST',
            headers: request.headers,
            body: new Uint8Array(request.body)
        });
        return { status: response.status, body: (await response.json()) as T };
    }

    async function check(to: string, rawSize: number = 1000, secret: string = SECRET, now: Date = new Date()): Promise<Reply<CheckBody>> {
        return send<CheckBody>('/inbound/email/check', signedCheck(secret, to, BANK, rawSize, now));
    }

    function message(from: string, to: string, messageId: string = crypto.randomUUID(), extra: SampleAttachment[] = []): Buffer {
        return buildMessage({ from, to, messageId, subject: 'Fatura', attachments: [...sampleAttachments(TODAY), ...extra] });
    }

    async function receive(to: string, raw: Buffer, secret: string = SECRET): Promise<Reply<ReceiveBody>> {
        return send<ReceiveBody>('/inbound/email', signedReceive(secret, to, raw, new Date()));
    }

    async function addressOf(account: Account): Promise<string> {
        const reply: ApiResponse<AddressBody> = await harness.call<AddressBody>(account.token, 'GET', '/spending/inbox/address');
        expect(reply.status).toBe(200);
        return reply.body.address;
    }

    async function countOf(account: Account, table: string): Promise<number> {
        const result = await harness.pg.query<{ total: string }>(`SELECT count(*) AS total FROM "${table}" WHERE "companyId" = $1`, [
            account.company.id
        ]);
        return Number(result.rows[0]?.total);
    }

    it('cria o endereço na primeira leitura, devolve o mesmo depois e não guarda o código', async () => {
        const owner: Account = await harness.signUp('inbox_address');

        const first: string = await addressOf(owner);
        const second: string = await addressOf(owner);

        expect(first).toMatch(/^extrato\+[0-9a-hjkmnp-tv-z]{26}@inbox\.vera\.localhost$/);
        expect(second).toBe(first);
        const code: string = first.slice('extrato+'.length, first.indexOf('@'));
        const stored = await harness.pg.query('SELECT * FROM "InboxAddresses" WHERE "companyId" = $1', [owner.company.id]);
        expect(JSON.stringify(stored.rows)).not.toContain(code);
        expect(JSON.stringify(stored.rows)).not.toContain(owner.user.email);
    });

    it('Leitura recebe 403 no endereço e vê a lista; Editor vê e troca', async () => {
        const owner: Account = await harness.signUp('inbox_roles');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        const editor: Account = await asRole(harness, owner, 'editor');

        expect((await harness.call(viewer.token, 'GET', '/spending/inbox/address')).status).toBe(403);
        expect((await harness.call(viewer.token, 'POST', '/spending/inbox/address/rotate')).status).toBe(403);
        expect((await harness.call(viewer.token, 'PATCH', '/spending/inbox/address', { enabled: false })).status).toBe(403);
        expect((await harness.call(viewer.token, 'GET', '/spending/inbox/items')).status).toBe(200);
        expect((await harness.call(editor.token, 'GET', '/spending/inbox/address')).status).toBe(200);
        expect((await harness.call(editor.token, 'POST', '/spending/inbox/address/rotate')).status).toBe(200);
        expect((await harness.call(null, 'GET', '/spending/inbox/items')).status).toBe(401);
    });

    it('a conferência recusa código inventado, desligado, grande demais e assinatura errada ou vencida', async () => {
        const owner: Account = await harness.signUp('inbox_check');
        const address: string = await addressOf(owner);
        const invented: string = address.replace(/\+[^@]+@/, '+0000000000000000000000000a@');

        expect((await check(address)).body).toEqual({ decision: 'accept', reason: null });
        expect((await check(invented)).body).toEqual({ decision: 'reject', reason: 'unknown_address' });
        expect((await check(address.replace('@inbox.vera.localhost', '@outro.example.com'))).body.reason).toBe('unknown_address');
        expect((await check(address, 15 * 1024 * 1024 + 1)).body).toEqual({ decision: 'reject', reason: 'too_large' });
        expect((await check(address, 1000, 'segredo-errado-com-mais-de-trinta-e-dois-caracteres')).status).toBe(401);
        expect((await check(address, 1000, SECRET, new Date(Date.now() - 6 * 60_000))).status).toBe(401);

        await harness.call(owner.token, 'PATCH', '/spending/inbox/address', { enabled: false });
        expect((await check(address)).body).toEqual({ decision: 'reject', reason: 'disabled' });
        await harness.call(owner.token, 'PATCH', '/spending/inbox/address', { enabled: true });
        expect((await check(address)).body.decision).toBe('accept');
    });

    it('trocar o endereço faz o antigo ser recusado na hora', async () => {
        const owner: Account = await harness.signUp('inbox_rotate');
        const old: string = await addressOf(owner);

        const rotated: ApiResponse<AddressBody> = await harness.call<AddressBody>(owner.token, 'POST', '/spending/inbox/address/rotate');

        expect(rotated.body.address).not.toBe(old);
        expect((await check(old)).body.reason).toBe('unknown_address');
        expect((await check(rotated.body.address)).body.decision).toBe('accept');
        expect((await receive(old, message(owner.user.email, old))).body).toMatchObject({
            type: 'inbox.message_refused',
            meta: { reason: 'unknown_address' }
        });
    });

    it('guarda a mensagem com OFX e PDF selados, descarta o resto, e marca o remetente conhecido ou novo', async () => {
        const owner: Account = await harness.signUp('inbox_receive');
        const address: string = await addressOf(owner);

        const known: Reply<ReceiveBody> = await receive(address, message(owner.user.email, address, crypto.randomUUID(), [noise()]));
        const fresh: Reply<ReceiveBody> = await receive(address, message(BANK, address));

        expect(known.status).toBe(200);
        expect(fresh.status).toBe(200);
        const list: ApiResponse<ItemsBody> = await harness.call<ItemsBody>(owner.token, 'GET', '/spending/inbox/items');
        const byId = new Map(list.body.items.map((item) => [item.id, item]));
        expect(byId.get(known.body.itemId ?? '')).toMatchObject({
            senderStatus: 'known',
            status: 'received',
            attachmentsDiscarded: 1,
            attachments: [
                { kind: 'ofx', fileName: 'extrato-vera-qa.ofx' },
                { kind: 'pdf', fileName: 'fatura-vera-qa.pdf' }
            ]
        });
        expect(byId.get(fresh.body.itemId ?? '')).toMatchObject({ senderStatus: 'new', from: BANK });
        const sealed = await harness.pg.query<{ sealed: string; kind: string }>(
            'SELECT "sealed", "kind" FROM "InboxAttachments" WHERE "itemId" = $1 ORDER BY "position"',
            [known.body.itemId]
        );
        expect(sealed.rows[0]?.sealed).not.toContain('OFXHEADER');
        const opened: string = await harness.app
            .get(SecretSealerPort)
            .open(sealed.rows[0]?.sealed ?? '', { companyId: owner.company.id, purpose: 'spending-inbox-attachment' });
        expect(Buffer.from(opened, 'base64').toString('latin1')).toContain('OFX');
        const stored = await harness.pg.query('SELECT * FROM "InboxItems" WHERE "id" = $1', [known.body.itemId]);
        expect(JSON.stringify(stored.rows)).not.toContain('nao-siga');
    });

    it('o mesmo Message-ID duas vezes guarda um item só', async () => {
        const owner: Account = await harness.signUp('inbox_duplicate');
        const address: string = await addressOf(owner);
        const raw: Buffer = message(BANK, address, 'repetida@banco-exemplo.com.br');

        const first: Reply<ReceiveBody> = await receive(address, raw);
        const second: Reply<ReceiveBody> = await receive(address, raw);

        expect(second.body).toEqual({ itemId: first.body.itemId, duplicate: true });
        expect(await countOf(owner, 'InboxItems')).toBe(1);
        expect(await countOf(owner, 'InboxAttachments')).toBe(2);
    });

    it('recusa assinatura errada no recebimento e a 21ª mensagem do dia', async () => {
        const owner: Account = await harness.signUp('inbox_limit');
        const address: string = await addressOf(owner);

        expect((await receive(address, message(BANK, address), 'segredo-errado-com-mais-de-trinta-e-dois-caracteres')).status).toBe(401);
        const tampered: SignedRequest = signedReceive(SECRET, address, message(BANK, address), new Date());
        expect((await send('/inbound/email', { ...tampered, body: Buffer.concat([tampered.body, Buffer.from('x')]) })).status).toBe(401);
        await harness.pg.query(
            `INSERT INTO "InboxItems" ("id","companyId","messageId","fromEmail","senderStatus","status","sizeBytes","expiresAt")
             SELECT gen_random_uuid(), $1, 'seed-' || n, 'x@example.com', 'new', 'received', 10, now() + interval '7 days'
             FROM generate_series(1, 20) AS n`,
            [owner.company.id]
        );

        expect((await check(address)).body).toEqual({ decision: 'reject', reason: 'daily_limit' });
        expect((await receive(address, message(BANK, address))).body).toMatchObject({ meta: { reason: 'daily_limit' } });
        expect(await countOf(owner, 'InboxItems')).toBe(20);
    });

    it('um endereço nunca grava em outra conta, e o membro de uma conta é remetente novo na outra', async () => {
        const a: Account = await harness.signUp('inbox_iso_a');
        const b: Account = await harness.signUp('inbox_iso_b');
        const addressA: string = await addressOf(a);
        const addressB: string = await addressOf(b);

        expect(addressA).not.toBe(addressB);
        const intoB: Reply<ReceiveBody> = await receive(addressB, message(a.user.email, addressB));

        expect(intoB.status).toBe(200);
        const companyOfItem = await harness.pg.query<{ companyId: string; senderStatus: string }>(
            'SELECT "companyId", "senderStatus" FROM "InboxItems" WHERE "id" = $1',
            [intoB.body.itemId]
        );
        expect(companyOfItem.rows[0]).toEqual({ companyId: b.company.id, senderStatus: 'new' });
        expect(await countOf(a, 'InboxItems')).toBe(0);
        expect((await harness.call<ItemsBody>(a.token, 'GET', '/spending/inbox/items')).body.items).toEqual([]);
        expect((await harness.call<ItemsBody>(b.token, 'GET', '/spending/inbox/items')).body.items).toHaveLength(1);
    });

    it('agenda a remoção em 7 dias e o job apaga só o item vencido, com os anexos', async () => {
        const owner: Account = await harness.signUp('inbox_expiry');
        const address: string = await addressOf(owner);
        const stored: Reply<ReceiveBody> = await receive(address, message(BANK, address));
        const scheduled: PublishedMessage | undefined = publisher
            .ofType('spending-inbox.item.expired')
            .find((entry: PublishedMessage) => (entry.payload as { itemId: string }).itemId === stored.body.itemId);
        expect(scheduled?.options?.jobId).toBe(`spending-inbox-item-expired-${stored.body.itemId ?? ''}`);
        expect(scheduled?.options?.delayMs).toBeGreaterThan(7 * DAY_MS - 60_000);
        const handler: InboxItemRemoverHandler = harness.app.get(InboxItemRemoverHandler, { strict: false });
        const envelope: QueueEnvelope = {
            type: 'spending-inbox.item.expired',
            requestId: 'int-test',
            companyId: owner.company.id,
            occurredAt: new Date().toISOString(),
            trace: {},
            payload: { itemId: stored.body.itemId }
        };

        await harness.inCompany(owner.company.id, async () => handler.handle(envelope));
        expect(await countOf(owner, 'InboxItems')).toBe(1);

        await harness.pg.query(`UPDATE "InboxItems" SET "expiresAt" = now() - interval '1 minute' WHERE "id" = $1`, [stored.body.itemId]);
        expect((await harness.call<ItemsBody>(owner.token, 'GET', '/spending/inbox/items')).body.items).toEqual([]);
        await harness.inCompany(owner.company.id, async () => handler.handle(envelope));
        expect(await countOf(owner, 'InboxItems')).toBe(0);
        expect(await countOf(owner, 'InboxAttachments')).toBe(0);
    });

    it('exporta o endereço e os remetentes, e apagar a conta apaga tudo e recusa o código antigo', async () => {
        const owner: Account = await harness.signUp('inbox_erase');
        const other: Account = await harness.signUp('inbox_erase_other');
        const address: string = await addressOf(owner);
        await addressOf(other);
        await receive(address, message(BANK, address));
        await harness.pg.query(`INSERT INTO "InboxSenders" ("id","companyId","email") VALUES (gen_random_uuid(), $1, $2)`, [
            owner.company.id,
            BANK
        ]);
        const registry: AccountDataRegistry = harness.app.get(AccountDataRegistry, { strict: false });

        const sections = await harness.inCompany(owner.company.id, async () => registry.exportSections(owner.company.id));

        expect(sections['spending_inbox']).toMatchObject({ address: { address, enabled: true }, acceptedSenders: [{ email: BANK }] });
        const deleted: Response = await fetch(`${origin}/account`, {
            method: 'DELETE',
            headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ confirmEmail: owner.user.email })
        });
        expect(deleted.status).toBe(204);
        for (const table of INBOX_TABLES) {
            expect(await countOf(owner, table), table).toBe(0);
        }
        expect(await countOf(other, 'InboxAddresses')).toBe(1);
        expect((await check(address)).body.reason).toBe('unknown_address');
    });

    function expiryJobsOf(itemId: string | undefined): PublishedMessage[] {
        return publisher
            .ofType('spending-inbox.item.expired')
            .filter((entry: PublishedMessage) => (entry.payload as { itemId: string }).itemId === itemId);
    }

    it('recusa pelo Content-Length acima do teto antes de ler o corpo e antes da assinatura', async () => {
        const owner: Account = await harness.signUp('inbox_too_large');
        const address: string = await addressOf(owner);
        const huge: Buffer = Buffer.alloc(15 * 1024 * 1024 + 1, 0x61);

        const reply: Reply<ReceiveBody> = await send<ReceiveBody>('/inbound/email', {
            headers: { 'content-type': 'message/rfc822', 'x-vera-recipient': address, 'x-vera-signature': 't=1,v1=00' },
            body: huge
        });

        expect(reply.status).toBe(413);
        expect(reply.body.type).toBe('inbox.message_too_large');
        expect(await countOf(owner, 'InboxItems')).toBe(0);
    });

    it('sem conseguir agendar o prazo, não grava nada e responde 503; a nova tentativa grava com o prazo agendado', async () => {
        const owner: Account = await harness.signUp('inbox_publish_fails');
        const address: string = await addressOf(owner);
        const raw: Buffer = message(BANK, address, 'falha-na-fila@banco-exemplo.com.br');
        publisher.failNext = true;

        const failed: Reply<ReceiveBody> = await receive(address, raw);

        expect(failed.status).toBe(503);
        expect(failed.body.type).toBe('inbox.receiving_failed');
        expect(await countOf(owner, 'InboxItems')).toBe(0);
        const retried: Reply<ReceiveBody> = await receive(address, raw);
        expect(retried.status).toBe(200);
        expect(expiryJobsOf(retried.body.itemId)).toHaveLength(1);
    });

    it('o duplicado também agenda o prazo do item que já existe, com o mesmo jobId', async () => {
        const owner: Account = await harness.signUp('inbox_duplicate_schedule');
        const address: string = await addressOf(owner);
        const raw: Buffer = message(BANK, address, 'dup-agenda@banco-exemplo.com.br');

        const first: Reply<ReceiveBody> = await receive(address, raw);
        await receive(address, raw);

        const jobs: PublishedMessage[] = expiryJobsOf(first.body.itemId);
        expect(jobs).toHaveLength(2);
        expect(new Set(jobs.map((job: PublishedMessage) => job.options?.jobId))).toEqual(
            new Set([`spending-inbox-item-expired-${first.body.itemId ?? ''}`])
        );
    });

    it('recebimentos simultâneos não passam do limite diário', async () => {
        const owner: Account = await harness.signUp('inbox_concurrent');
        const address: string = await addressOf(owner);
        await harness.pg.query(
            `INSERT INTO "InboxItems" ("id","companyId","messageId","fromEmail","senderStatus","status","sizeBytes","expiresAt")
             SELECT gen_random_uuid(), $1, 'seed-' || n, 'x@example.com', 'new', 'received', 10, now() + interval '7 days'
             FROM generate_series(1, 18) AS n`,
            [owner.company.id]
        );

        const replies: Reply<ReceiveBody>[] = await Promise.all(
            Array.from({ length: 6 }, async () => receive(address, message(BANK, address)))
        );

        expect(replies.filter((reply) => reply.status === 200)).toHaveLength(2);
        expect(replies.filter((reply) => reply.body.meta?.['reason'] === 'daily_limit')).toHaveLength(4);
        expect(await countOf(owner, 'InboxItems')).toBe(20);
    });
});
