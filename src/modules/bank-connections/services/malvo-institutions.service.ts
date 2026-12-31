import { Injectable } from '@nestjs/common';
import { compareCodeUnits } from '../../../shared/utils/compare-code-units';
import { InstitutionLogoService } from '../../transactions/services/institution-logo.service';
import { InstitutionNotFoundError, InstitutionUnavailableError, ProviderUnavailableError } from '../domain/bank-connections.errors';
import { INSTITUTION_AVAILABILITIES, InstitutionAvailability, InstitutionsList, InstitutionView } from '../domain/bank-connections.types';
import { MalvoSession } from '../drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoClientPort, MalvoConnector } from '../ports/malvo-client.port';
import { BankConnectionsLogService } from './bank-connections-log.service';
import { MalvoAuthenticatorService } from './malvo-authenticator.service';
import { MalvoAvailabilityService } from './malvo-availability.service';

const CACHE_TTL_MS: number = 15 * 60_000;
const BRAZIL_COUNTRY: string = 'BR';
const PERSONAL_BANK_TYPE: string = 'PERSONAL_BANK';
const CPF_CREDENTIAL: string = 'cpf';

interface CachedConnectors {
    readonly key: string;
    readonly items: readonly MalvoConnector[];
    readonly expiresAt: number;
}

function cacheKeyOf(includeSandbox: boolean): string {
    return `global:bank-institutions:sandbox=${String(includeSandbox)}`;
}

function requiresOnlyCpf(credentialNames: readonly string[]): boolean {
    return credentialNames.length === 1 && credentialNames[0]?.trim().toLowerCase() === CPF_CREDENTIAL;
}

function isSupportedConnector(connector: MalvoConnector, includeSandbox: boolean): boolean {
    const supported: boolean =
        connector.country.toUpperCase() === BRAZIL_COUNTRY &&
        connector.type === PERSONAL_BANK_TYPE &&
        requiresOnlyCpf(connector.credentialNames);
    return supported && (includeSandbox || !connector.isSandbox);
}

function availabilityOf(healthStatus: string | null): InstitutionAvailability {
    const normalized: string = (healthStatus ?? '').trim().toUpperCase();
    if (normalized === 'OFFLINE') {
        return INSTITUTION_AVAILABILITIES.offline;
    }
    if (normalized === 'UNSTABLE') {
        return INSTITUTION_AVAILABILITIES.unstable;
    }
    return INSTITUTION_AVAILABILITIES.online;
}

function sortByName(connectors: readonly MalvoConnector[]): MalvoConnector[] {
    return [...connectors].sort((left: MalvoConnector, right: MalvoConnector): number =>
        compareCodeUnits(left.name.toLowerCase(), right.name.toLowerCase())
    );
}

@Injectable()
export class MalvoInstitutionsService {
    private cached: CachedConnectors | null = null;

    public constructor(
        private readonly client: MalvoClientPort,
        private readonly authenticator: MalvoAuthenticatorService,
        private readonly availability: MalvoAvailabilityService,
        private readonly logos: InstitutionLogoService,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async list(): Promise<InstitutionsList> {
        this.availability.assertEnabled();
        const connectors: readonly MalvoConnector[] = await this.loadSupported();
        return {
            institutions: connectors.map((entry: MalvoConnector): InstitutionView => ({
                id: entry.id,
                name: entry.name,
                logoUrl: this.logos.pathFor(entry.institutionLogoUrl),
                availability: availabilityOf(entry.healthStatus)
            }))
        };
    }

    public async requireAvailable(connectorId: number): Promise<MalvoConnector> {
        this.availability.assertEnabled();
        const connectors: readonly MalvoConnector[] = await this.loadSupported();
        const found: MalvoConnector | undefined = connectors.find(
            (candidate: MalvoConnector): boolean => candidate.id === connectorId
        );
        if (found === undefined) {
            throw new InstitutionNotFoundError(connectorId);
        }
        if (availabilityOf(found.healthStatus) === INSTITUTION_AVAILABILITIES.offline) {
            throw new InstitutionUnavailableError(connectorId);
        }
        return found;
    }

    public invalidate(): void {
        this.cached = null;
    }

    private async loadSupported(): Promise<readonly MalvoConnector[]> {
        const includeSandbox: boolean = this.availability.includeSandbox;
        const key: string = cacheKeyOf(includeSandbox);
        if (this.cached !== null && this.cached.key === key && Date.now() < this.cached.expiresAt) {
            return this.cached.items;
        }
        const raw: readonly MalvoConnector[] = await this.fetchConnectors(includeSandbox);
        const supported: MalvoConnector[] = sortByName(
            raw.filter((connector: MalvoConnector): boolean => isSupportedConnector(connector, includeSandbox))
        );
        this.cached = { key, items: supported, expiresAt: Date.now() + CACHE_TTL_MS };
        return supported;
    }

    private async fetchConnectors(includeSandbox: boolean): Promise<readonly MalvoConnector[]> {
        try {
            return await this.authenticator.withSession(
                async (session: MalvoSession): Promise<readonly MalvoConnector[]> =>
                    this.client.listConnectors(session, { includeSandbox })
            );
        } catch (error: unknown) {
            if (error instanceof MalvoAuthRejectedError) {
                this.logs.providerAuthFailed(null);
                throw new ProviderUnavailableError();
            }
            if (error instanceof MalvoUnavailableError) {
                throw new ProviderUnavailableError(error.retryAfterSeconds ?? undefined);
            }
            throw error;
        }
    }
}
