export type PendingFact = 'targets' | 'assets' | 'transactions' | 'uncategorized';

export const PENDING_FACTS: { readonly [K in PendingFact]: K } = {
    targets: 'targets',
    assets: 'assets',
    transactions: 'transactions',
    uncategorized: 'uncategorized'
};

export abstract class OnboardingPendingFactPort {
    public abstract readonly fact: PendingFact;
    public abstract count(companyId: string): Promise<number>;
}
