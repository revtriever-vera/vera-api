import { Request } from 'express';

const CLOUDFLARE_CLIENT_IP: string = 'cf-connecting-ip';
/* eslint-disable-next-line sonar/S1313 -- o cloudflared da mesma tarefa fala com a API pelo loopback */
const TUNNEL_PEERS: ReadonlySet<string> = new Set<string>(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function clientIp(req: Request): string | undefined {
    if (req.ip === undefined || !TUNNEL_PEERS.has(req.ip)) {
        return req.ip;
    }
    const header: string | string[] | undefined = req.headers[CLOUDFLARE_CLIENT_IP];
    const forwarded: string | undefined = Array.isArray(header) ? header[0] : header;
    return forwarded?.trim() || req.ip;
}
