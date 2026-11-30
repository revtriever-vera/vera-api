import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { IdUtil } from '../../../shared/utils/id.util';
import { ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { assertTradeDateNotFuture, manualBuyOf } from '../domain/manual-buy';
import { PositionDomain } from '../domain/position.domain';
import { toPositionView } from '../domain/position.mapper';
import { PositionNotFoundError } from '../domain/positions.errors';
import { BuyInput, POSITION_ACTIONS, POSITION_SUBJECT_TYPE, Position, PositionAction, PositionView } from '../domain/positions.types';
import { PositionOperationsService } from '../services/position-operations.service';
import { PositionsLogService } from '../services/positions-log.service';
import { PositionsMetricsService } from '../services/positions-metrics.service';

@Injectable()
export class PositionBuyApplication {
    public constructor(
        private readonly operations: PositionOperationsService,
        private readonly positions: PositionDomain,
        private readonly catalog: AssetCatalogService,
        private readonly assignments: ClassAssignmentService,
        private readonly timezones: CompanyTimezoneService,
        private readonly context: AppContext,
        private readonly logs: PositionsLogService,
        private readonly metrics: PositionsMetricsService
    ) {}

    public async buy(input: BuyInput): Promise<PositionView> {
        const asset: Asset = await this.catalog.requireById(input.assetId);
        const holderUserId: string | null = await this.holderOf(input);
        assertTradeDateNotFuture(input.tradeDate, await this.timezones.todayInCompany());
        const before: Position | null = await this.positions.findByAssetAndHolder(asset.id, holderUserId);
        await this.operations.recordBuy({
            createdBy: this.context.getOrNull()?.userId ?? null,
            holderUserId,
            classId: input.classId ?? null,
            operation: manualBuyOf({
                assetId: asset.id,
                currency: asset.currency,
                tradeDate: input.tradeDate,
                quantity: input.quantity,
                unitPrice: input.unitPrice,
                sourceRef: `manual:${IdUtil.newId()}`
            })
        });
        const after: Position = await this.requireHolding(asset.id, holderUserId);
        this.recordWrite(before === null ? POSITION_ACTIONS.created : POSITION_ACTIONS.updated, after);
        return toPositionView(after, await this.assignments.requireClassId(POSITION_SUBJECT_TYPE, after.id));
    }

    private async holderOf(input: BuyInput): Promise<string | null> {
        if (input.positionId === undefined) {
            return input.holderUserId ?? null;
        }
        const position: Position | null = await this.positions.findById(input.positionId);
        if (position?.assetId !== input.assetId) {
            throw new PositionNotFoundError(input.positionId);
        }
        return position.holderUserId;
    }

    private async requireHolding(assetId: string, holderUserId: string | null): Promise<Position> {
        const position: Position | null = await this.positions.findByAssetAndHolder(assetId, holderUserId);
        if (position === null) {
            throw new Error(`Position for asset "${assetId}" missing after the buy`);
        }
        return position;
    }

    private recordWrite(action: PositionAction, position: Position): void {
        this.logs.written(action, position.id, position.assetId);
        this.metrics.action(action);
    }
}
