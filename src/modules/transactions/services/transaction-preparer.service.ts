import { Injectable } from '@nestjs/common';
import { HmacPort } from '../../../core/crypto/hmac.port';
import { DescriptionNormalizerService } from '../../spending-categories/services/description-normalizer.service';
import { compareByDateAndExternalId, isIngestible, prepare, PreparationTools } from '../domain/transaction-preparer';
import { IncomingTransaction, PreparedTransaction } from '../domain/transactions.types';

export interface PreparedBatch {
    readonly items: PreparedTransaction[];
    readonly rejected: number;
    readonly duplicates: number;
}

@Injectable()
export class TransactionPreparerService {
    private readonly tools: PreparationTools;

    public constructor(normalizer: DescriptionNormalizerService, hmac: HmacPort) {
        this.tools = {
            normalize: (text: string): string => normalizer.normalize(text),
            hashDocument: (digits: string): string => hmac.sha256Hex(`doc:${digits}`)
        };
    }

    public prepareBatch(incoming: readonly IncomingTransaction[]): PreparedBatch {
        const valid: IncomingTransaction[] = incoming.filter((item: IncomingTransaction): boolean => isIngestible(item));
        const unique: Map<string, PreparedTransaction> = new Map<string, PreparedTransaction>();
        for (const item of valid) {
            if (!unique.has(item.externalId)) {
                unique.set(item.externalId, prepare(item, this.tools));
            }
        }
        return {
            items: [...unique.values()].sort(compareByDateAndExternalId),
            rejected: incoming.length - valid.length,
            duplicates: valid.length - unique.size
        };
    }

    public prepareOutgoing(incoming: readonly IncomingTransaction[]): PreparedTransaction[] {
        return incoming
            .filter((item: IncomingTransaction): boolean => isIngestible(item) && item.amountMinor < 0)
            .map((item: IncomingTransaction): PreparedTransaction => prepare(item, this.tools));
    }
}
