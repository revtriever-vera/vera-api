import { describe, expect, it } from 'vitest';
import { IdUtil } from '../../../shared/utils/id.util';
import { balanceInverseSchema, batchUndoBalanceSchema, undoBalanceRequestSchema } from './investment-balances.schemas';

describe('investment balances batch undo schemas', () => {
    it('accepts either a single balanceId or a unique non-empty balanceIds list', () => {
        const changeId = IdUtil.newId();
        const firstId = IdUtil.newId();
        const secondId = IdUtil.newId();

        expect(undoBalanceRequestSchema.parse({ changeId, balanceId: firstId })).toEqual({
            changeId,
            balanceId: firstId
        });
        expect(undoBalanceRequestSchema.parse({ changeId, balanceIds: [firstId, secondId] })).toEqual({
            changeId,
            balanceIds: [firstId, secondId]
        });
        expect(batchUndoBalanceSchema.parse({ changeId, balanceIds: [firstId, secondId] })).toEqual({
            changeId,
            balanceIds: [firstId, secondId]
        });
        expect(balanceInverseSchema.parse({ kind: 'insert', replacedIds: [], balanceIds: [firstId, secondId] })).toEqual({
            kind: 'insert',
            replacedIds: [],
            balanceIds: [firstId, secondId]
        });
        expect(balanceInverseSchema.parse({ kind: 'insert', replacedIds: [firstId] })).toEqual({
            kind: 'insert',
            replacedIds: [firstId]
        });
    });

    it('rejects empty, duplicated, missing or ambiguous undo payloads', () => {
        const changeId = IdUtil.newId();
        const firstId = IdUtil.newId();

        for (const invalid of [
            { changeId },
            { changeId, balanceId: firstId, balanceIds: [firstId] },
            { changeId, balanceIds: [] },
            { changeId, balanceIds: [firstId, firstId] },
            { changeId, balanceIds: ['not-a-uuid'] },
            { changeId, balanceIds: [firstId], extra: true }
        ]) {
            expect(undoBalanceRequestSchema.safeParse(invalid).success).toBe(false);
        }
    });
});
