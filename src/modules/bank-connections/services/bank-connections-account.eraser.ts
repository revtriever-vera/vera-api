import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataEraserPort } from '../../identity/services/account-data-eraser.port';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { BankConnection, BankPendingItemDeletion, PENDING_DELETION_REASONS, STATUS_REASONS } from '../domain/bank-connections.types';
import { ConnectionCheckService } from './connection-check.service';
import { MalvoItemDeletionService } from './malvo-item-deletion.service';

export const BANK_CONNECTIONS_ERASE_AREA: string = 'bank_connections';

function hasOwnedExternalItem(connection: BankConnection): connection is BankConnection & { readonly externalItemId: string } {
    return connection.externalItemId !== null && connection.statusReason !== STATUS_REASONS.itemOwnerMismatch;
}

@Injectable()
export class BankConnectionsAccountEraser extends AccountDataEraserPort {
    public readonly area: string = BANK_CONNECTIONS_ERASE_AREA;

    public constructor(
        private readonly connections: BankConnectionDomain,
        private readonly checker: ConnectionCheckService,
        private readonly itemDeletion: MalvoItemDeletionService
    ) {
        super();
    }

    @AsCompany()
    public async eraseAll(_companyId: string): Promise<number> {
        const rows: BankConnection[] = await this.connections.listAllIncludingDeleted();
        const recorded: BankPendingItemDeletion[] = await this.preparePendingDeletions(rows);
        await this.cancelScheduledChecks(rows);
        for (const pending of recorded) {
            await this.itemDeletion.executeOrEnqueue(pending);
        }
        return recorded.length;
    }

    private async preparePendingDeletions(rows: readonly BankConnection[]): Promise<BankPendingItemDeletion[]> {
        const recorded: BankPendingItemDeletion[] = [];
        for (const row of rows) {
            if (!hasOwnedExternalItem(row)) {
                continue;
            }
            recorded.push(
                await this.itemDeletion.recordPending({
                    connectionId: row.id,
                    externalItemId: row.externalItemId,
                    reason: PENDING_DELETION_REASONS.accountDeleted,
                    expectedAuthorizationRequestedAt: null
                })
            );
        }
        return recorded;
    }

    private async cancelScheduledChecks(rows: readonly BankConnection[]): Promise<void> {
        for (const row of rows) {
            if (row.deletedAt === null) {
                await this.checker.cancelChecks(row.id, row.authorizationRequestedAt);
            }
        }
    }
}
