import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { BillingSubscriptionDomain } from '../domain/billing-subscription.domain';
import { resumableUntilOf } from '../domain/billing-trial.rules';
import { BillingSubscription } from '../domain/billing.types';
import { BillingEnginePort } from '../ports/billing-engine.port';

export const BILLING_SUBSCRIPTION_PRESENCE_AREA: string = 'billing_subscription';

@Injectable()
export class BillingSubscriptionAccountPresence extends AccountDataPresencePort {
    public readonly area: string = BILLING_SUBSCRIPTION_PRESENCE_AREA;

    public constructor(
        private readonly engine: BillingEnginePort,
        private readonly subscriptions: BillingSubscriptionDomain
    ) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        const open: BillingSubscription | null = await this.subscriptions.findOpen(this.engine.engine);
        if (open !== null) {
            return true;
        }
        const current: BillingSubscription | null = await this.subscriptions.findCurrent(this.engine.engine);
        const resumableUntil: Date | null = resumableUntilOf(current);
        return resumableUntil !== null && new Date() < resumableUntil;
    }
}
