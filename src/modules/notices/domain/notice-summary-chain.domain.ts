import { Injectable } from '@nestjs/common';
import { ChainFinish, NoticeSummaryChainsRepository } from '../repositories/notice-summary-chains.repository';
import { NoticeSummaryChain } from './notices.types';

export type { ChainFinish } from '../repositories/notice-summary-chains.repository';

@Injectable()
export class NoticeSummaryChainDomain {
    public constructor(private readonly chains: NoticeSummaryChainsRepository) {}

    public async current(): Promise<NoticeSummaryChain | null> {
        return this.chains.ofCompany();
    }

    public async schedule(scheduledFor: string, resetEmpty: boolean): Promise<NoticeSummaryChain> {
        return this.chains.schedule(scheduledFor, resetEmpty);
    }

    public async finish(chain: NoticeSummaryChain, patch: ChainFinish): Promise<boolean> {
        return this.chains.finish(chain.lastRunOn, patch);
    }
}
