import { SimulationSourceData } from '../domain/simulation.types';

export interface SimulationRequest {
    readonly assetIds: readonly string[];
    readonly titleIds: readonly string[];
    readonly currencies: readonly string[];
    readonly weeks: readonly string[];
    readonly today: string;
    readonly now: Date;
}

export abstract class SimulationSourcePort {
    public abstract weekEnds(count: number, now: Date): string[];
    public abstract load(request: SimulationRequest): Promise<SimulationSourceData>;
}
