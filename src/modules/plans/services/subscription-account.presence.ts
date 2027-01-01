import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataPresencePort } from '../../identity/services/account-data-presence.port';
import { SubscriptionSnapshot } from '../domain/plans.types';
import { SubscriptionSummaryRegistry } from './subscription-summary.registry';

export const SUBSCRIPTION_PRESENCE_AREA: string = 'billing_subscription';

function isLiveSubscription(snapshot: SubscriptionSnapshot | null): boolean {
    if (snapshot === null) {
        return false;
    }
    if (snapshot.subscription.status === 'expired') {
        return false;
    }
    return snapshot.subscription.status === 'canceled' ? snapshot.subscription.canResume : true;
}

@Injectable()
export class SubscriptionAccountPresence extends AccountDataPresencePort {
    public readonly area: string = SUBSCRIPTION_PRESENCE_AREA;

    public constructor(private readonly subscriptions: SubscriptionSummaryRegistry) {
        super();
    }

    @AsCompany()
    public async hasRealData(_companyId: string): Promise<boolean> {
        return isLiveSubscription(await this.subscriptions.current());
    }
}
