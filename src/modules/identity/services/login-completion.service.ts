import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppError } from '../../../shared/errors/app.error';
import { LOGIN_AUDIENCES, LOGIN_OUTCOMES, SocialIdentity, User } from '../domain/identity.types';
import { AuthTokens, RequestMeta, SessionIssuerPort } from '../ports/session-issuer.port';
import { AccountProvisioningService, ProvisionResult } from './account-provisioning.service';
import { IdentityMetricsService } from './identity-metrics.service';
import { LoginOfferOutcome } from './login-offer.port';
import { LoginOfferRegistry } from './login-offer.registry';

export interface LoginResult {
    readonly tokens: AuthTokens;
    readonly isNewAccount: boolean;
    readonly joinedAccount: boolean;
    readonly offer: LoginOfferOutcome | null;
}

export interface LoginLinks {
    readonly inviteToken?: string;
    readonly offerToken?: string;
}

@Injectable()
export class LoginCompletionService {
    public constructor(
        private readonly provisioning: AccountProvisioningService,
        private readonly sessionIssuer: SessionIssuerPort,
        private readonly context: AppContext,
        private readonly metrics: IdentityMetricsService,
        private readonly offers: LoginOfferRegistry
    ) {}

    public async complete(identity: SocialIdentity, meta: RequestMeta, links: LoginLinks): Promise<LoginResult> {
        const result: ProvisionResult = await this.provisioning.resolve(identity, this.context.get().locale, links.inviteToken);
        this.context.enrich({ companyId: result.user.companyId, userId: result.user.id });
        const tokens: AuthTokens = await this.sessionIssuer.issueForNewLogin(result.user, meta, identity.provider, LOGIN_AUDIENCES.app);
        this.metrics.login(identity.provider, result.outcome);
        const isNewAccount: boolean = result.outcome === LOGIN_OUTCOMES.newAccount;
        const joinedAccount: boolean = result.outcome === LOGIN_OUTCOMES.joined;
        const offer: LoginOfferOutcome | null =
            links.offerToken === undefined || joinedAccount
                ? null
                : await this.redeemOffer(links.offerToken, result.user, isNewAccount, meta);
        return { tokens, isNewAccount, joinedAccount, offer };
    }

    private async redeemOffer(token: string, user: User, isNewAccount: boolean, meta: RequestMeta): Promise<LoginOfferOutcome | null> {
        try {
            return await this.offers.redeem({ token, user, isNewAccount, ip: meta.ip ?? null });
        } catch (error: unknown) {
            if (error instanceof AppError) {
                return { redeemed: false, reason: error.code };
            }
            throw error;
        }
    }
}
