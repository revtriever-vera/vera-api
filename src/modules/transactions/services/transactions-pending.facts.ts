import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { OnboardingPendingFactPort, PENDING_FACTS, PendingFact } from '../../onboarding/services/onboarding-pending-fact.port';
import { TransactionDomain } from '../domain/transaction.domain';

@Injectable()
export class TransactionsBroughtFact extends OnboardingPendingFactPort {
    public readonly fact: PendingFact = PENDING_FACTS.transactions;

    public constructor(private readonly transactions: TransactionDomain) {
        super();
    }

    @AsCompany()
    public async count(_companyId: string): Promise<number> {
        return this.transactions.countReal();
    }
}

@Injectable()
export class UncategorizedTransactionsFact extends OnboardingPendingFactPort {
    public readonly fact: PendingFact = PENDING_FACTS.uncategorized;

    public constructor(private readonly transactions: TransactionDomain) {
        super();
    }

    @AsCompany()
    public async count(_companyId: string): Promise<number> {
        return this.transactions.countUncategorizedOutgoing();
    }
}
