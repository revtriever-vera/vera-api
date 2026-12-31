import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataEraserPort } from '../../identity/services/account-data-eraser.port';
import { BankConnectionDomain } from '../domain/bank-connection.domain';
import { BankConnection, STATUS_REASONS } from '../domain/bank-connections.types';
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
        return this.connections.countAll();
    }

    @AsCompany()
    public override async captureBeforeRemoval(_companyId: string): Promise<void> {
        const rows: BankConnection[] = await this.connections.lockAllIncludingDeleted();
        for (const row of rows) {
            if (row.deletedAt === null) {
                await this.checker.cancelChecks(row.id, row.authorizationRequestedAt);
            }
            if (hasOwnedExternalItem(row)) {
                await this.itemDeletion.recordAndEnqueueForAccountDeletion(row.id, row.externalItemId);
            }
        }
    }
}
