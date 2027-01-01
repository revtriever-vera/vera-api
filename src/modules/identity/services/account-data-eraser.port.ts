export abstract class AccountDataEraserPort {
    public abstract readonly area: string;
    public abstract eraseAll(companyId: string): Promise<number>;

    public captureBeforeRemoval(_companyId: string): Promise<void> {
        return Promise.resolve();
    }
}
