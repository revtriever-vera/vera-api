import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { PositionDomain } from '../domain/position.domain';
import { BuyInput, Position } from '../domain/positions.types';
import { PositionOperationsService } from '../services/position-operations.service';
import { PositionsLogService } from '../services/positions-log.service';
import { PositionsMetricsService } from '../services/positions-metrics.service';
import { PositionBuyApplication } from './position-buy.application';

type Mock = ReturnType<typeof vi.fn>;

function makePosition(overrides: Partial<Position> = {}): Position {
    return {
        id: 'position-1',
        companyId: 'company-1',
        assetId: 'asset-1',
        quantity: '20',
        averagePrice: '25',
        holderUserId: 'person-1',
        createdAt: new Date('2026-10-11T10:00:00.000Z'),
        updatedAt: new Date('2026-10-11T10:00:00.000Z'),
        deletedAt: null,
        isSample: false,
        ...overrides
    };
}

interface Doubles {
    readonly application: PositionBuyApplication;
    readonly recordBuy: Mock;
    readonly findById: Mock;
    readonly action: Mock;
}

function build(held: Position | null, found: Position | null): Doubles {
    const recordBuy: Mock = vi.fn().mockResolvedValue({ applied: 1, skippedDuplicates: 0, effects: [] });
    const findById: Mock = vi.fn().mockResolvedValue(found);
    const findByAssetAndHolder: Mock = vi.fn().mockResolvedValueOnce(held).mockResolvedValue(makePosition());
    const action: Mock = vi.fn();
    const application: PositionBuyApplication = new PositionBuyApplication(
        { recordBuy } as unknown as PositionOperationsService,
        { findById, findByAssetAndHolder } as unknown as PositionDomain,
        { requireById: vi.fn().mockResolvedValue({ id: 'asset-1', currency: 'BRL' }) } as unknown as AssetCatalogService,
        { requireClassId: vi.fn().mockResolvedValue('class-1') } as unknown as ClassAssignmentService,
        { todayInCompany: vi.fn().mockResolvedValue('2026-11-30') } as unknown as CompanyTimezoneService,
        { getOrNull: vi.fn().mockReturnValue({ userId: 'user-1' }) } as unknown as AppContext,
        { written: vi.fn() } as unknown as PositionsLogService,
        { action } as unknown as PositionsMetricsService
    );
    return { application, recordBuy, findById, action };
}

const INPUT: BuyInput = { assetId: 'asset-1', tradeDate: '2026-11-30', quantity: '10', unitPrice: '30' };

describe('PositionBuyApplication', () => {
    it('buys for the holder of the position named and returns the position after the buy', async () => {
        const doubles: Doubles = build(makePosition({ quantity: '10' }), makePosition());

        const view = await doubles.application.buy({ ...INPUT, positionId: 'position-1', holderUserId: null });

        expect(doubles.recordBuy).toHaveBeenCalledWith(
            expect.objectContaining({ createdBy: 'user-1', holderUserId: 'person-1', classId: null })
        );
        expect(doubles.action).toHaveBeenCalledWith('updated');
        expect(view).toMatchObject({ id: 'position-1', quantity: '20', averagePrice: '25', classId: 'class-1' });
    });

    it('creates the holding of the holder sent when no position is named', async () => {
        const doubles: Doubles = build(null, null);

        await doubles.application.buy({ ...INPUT, classId: 'class-2' });

        expect(doubles.findById).not.toHaveBeenCalled();
        expect(doubles.recordBuy).toHaveBeenCalledWith(expect.objectContaining({ holderUserId: null, classId: 'class-2' }));
        expect(doubles.action).toHaveBeenCalledWith('created');
    });

    it('refuses a future date before writing', async () => {
        const doubles: Doubles = build(null, null);

        await expect(doubles.application.buy({ ...INPUT, tradeDate: '2026-12-01' })).rejects.toMatchObject({
            code: 'positions.trade_date_in_future'
        });
        expect(doubles.recordBuy).not.toHaveBeenCalled();
    });
});
