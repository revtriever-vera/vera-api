export abstract class PositionRetiredPort {
    public abstract onPositionRetired(positionId: string): Promise<void>;
}
