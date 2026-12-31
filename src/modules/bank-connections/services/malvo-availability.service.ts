import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { bankConnectionsConfig, MalvoDriver } from '../config/bank-connections.config';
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

    public assertEnabled(): void {
        if (!this.config.MALVO_ENABLED) {
            throw new ProviderDisabledError();
        }
    }
}
