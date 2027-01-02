export abstract class FixedIncomeTitleRetiredPort {
    public abstract onTitleRetired(titleId: string): Promise<void>;
}
