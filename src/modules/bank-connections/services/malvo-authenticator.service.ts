import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { bankConnectionsConfig, MalvoDriver } from '../config/bank-connections.config';
import { MalvoCredentialsPlain, MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError } from '../ports/malvo-client.errors';
import { MalvoClientPort } from '../ports/malvo-client.port';
import { MalvoAvailabilityService } from './malvo-availability.service';

const SESSION_TTL_MS: number = 110 * 60_000;
const MOCK_CLIENT_ID: string = 'mock-malvo-client';
const MOCK_CLIENT_CREDENTIAL: string = 'mock-malvo-credential';

interface CachedSession {
    readonly session: MalvoSession;
    readonly expiresAt: number;
}

interface AcquiredSession {
    readonly session: MalvoSession;
    readonly fromCache: boolean;
}

@Injectable()
export class MalvoAuthenticatorService {
    private cached: CachedSession | null = null;

    public constructor(
        private readonly client: MalvoClientPort,
        public readonly availability: MalvoAvailabilityService,
        @Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>
    ) {}

    public get driver(): MalvoDriver {
        return this.availability.driver;
    }

    public get enabled(): boolean {
        return this.availability.enabled;
    }

    public get driver(): MalvoDriver {
        return this.availability.driver;
    }

    public assertEnabled(): void {
        this.availability.assertEnabled();
    }

    public oauthRedirectUriFor(connectionId: string): string | null {
        return this.availability.oauthRedirectUriFor(connectionId);
    }

    public webhookUrl(): string | null {
        return this.availability.webhookUrl();
    }

    public async withSession<T>(work: (session: MalvoSession, client: MalvoClientPort) => Promise<T>): Promise<T> {
        this.availability.assertEnabled();
        const acquired: AcquiredSession = await this.acquire();
        try {
            return await work(acquired.session, this.client);
        } catch (error: unknown) {
            if (!(error instanceof MalvoAuthRejectedError)) {
                throw error;
            }
            this.cached = null;
            if (!acquired.fromCache) {
                throw error;
            }
            return work(await this.authenticateFresh(), this.client);
        }
    }

    public invalidate(): void {
        this.cached = null;
    }

    private async acquire(): Promise<AcquiredSession> {
        if (this.cached !== null && Date.now() < this.cached.expiresAt) {
            return { session: this.cached.session, fromCache: true };
        }
        return { session: await this.authenticateFresh(), fromCache: false };
    }

    private async authenticateFresh(): Promise<MalvoSession> {
        const credentials: MalvoCredentialsPlain = new MalvoCredentialsPlain(
            this.config.MALVO_CLIENT_ID ?? MOCK_CLIENT_ID,
            this.config.MALVO_CLIENT_SECRET ?? MOCK_CLIENT_CREDENTIAL
        );
        const session: MalvoSession = await this.client.authenticate(credentials);
        this.cached = { session, expiresAt: Date.now() + SESSION_TTL_MS };
        return session;
    }
}
