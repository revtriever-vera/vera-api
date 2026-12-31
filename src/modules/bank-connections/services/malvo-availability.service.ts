import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { bankConnectionsConfig, MalvoDriver } from '../config/bank-connections.config';
import { buildOauthRedirectUri } from '../domain/authorization-url';
import { ProviderDisabledError } from '../domain/bank-connections.errors';

@Injectable()
export class MalvoAvailabilityService {
    public constructor(@Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>) {}

    public get driver(): MalvoDriver {
        return this.config.MALVO_DRIVER;
    }

    public get enabled(): boolean {
        return this.config.MALVO_ENABLED;
    }

    public get includeSandbox(): boolean {
        return this.config.MALVO_INCLUDE_SANDBOX;
    }

    public assertEnabled(): void {
        if (!this.config.MALVO_ENABLED) {
            throw new ProviderDisabledError();
        }
    }

    public oauthRedirectUriFor(connectionId: string): string | null {
        return buildOauthRedirectUri(this.config.APP_URL, connectionId);
    }
}
