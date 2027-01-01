export abstract class AccountDataPresencePort {
    public abstract readonly area: string;
    public abstract hasRealData(companyId: string): Promise<boolean>;
}
