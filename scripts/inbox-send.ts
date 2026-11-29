import { randomUUID } from 'node:crypto';
import { loadEnvFile } from 'node:process';
import { LOCAL_INBOX_SIGNING_SECRET } from '../src/modules/spending-inbox/config/spending-inbox.config';
import { buildMessage, sampleAttachments, SignedRequest, signedCheck, signedReceive } from './inbox-message-core';

interface SendOptions {
    readonly to: string;
    readonly from: string;
    readonly api: string;
}

const DEFAULT_API: string = 'http://localhost:3333';
const DEFAULT_FROM: string = 'faturas@banco-exemplo.com.br';

function valueOf(args: readonly string[], flag: string): string | undefined {
    const index: number = args.indexOf(flag);
    return index < 0 ? undefined : args[index + 1];
}

function optionsFrom(args: readonly string[]): SendOptions {
    const to: string | undefined = valueOf(args, '--to');
    if (to === undefined) {
        throw new Error('uso: npm run inbox:send -- --to <endereço da conta> [--from <remetente>] [--api <url da API>]');
    }
    return { to, from: valueOf(args, '--from') ?? DEFAULT_FROM, api: valueOf(args, '--api') ?? DEFAULT_API };
}

async function post(url: string, request: SignedRequest): Promise<string> {
    const response: Response = await fetch(url, { method: 'POST', headers: request.headers, body: new Uint8Array(request.body) });
    return `${String(response.status)} ${await response.text()}`;
}

async function main(): Promise<void> {
    try {
        loadEnvFile();
    } catch {
        void 0;
    }
    const options: SendOptions = optionsFrom(process.argv.slice(2));
    const secret: string = process.env['INBOX_SIGNING_SECRET'] ?? LOCAL_INBOX_SIGNING_SECRET;
    const raw: Buffer = buildMessage({
        from: options.from,
        to: options.to,
        messageId: `${randomUUID()}@vera-qa.invalid`,
        subject: 'Extrato de exemplo da Vera',
        attachments: sampleAttachments(new Date().toISOString().slice(0, 10))
    });
    console.log(
        `check: ${await post(`${options.api}/inbound/email/check`, signedCheck(secret, options.to, options.from, raw.length, new Date()))}`
    );
    console.log(`receive: ${await post(`${options.api}/inbound/email`, signedReceive(secret, options.to, raw, new Date()))}`);
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
});
