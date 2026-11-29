import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataEraserPort } from '../../identity/services/account-data-eraser.port';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { EXPORT_PAGE, NoticeRow } from '../domain/notices.types';
import { NoticeDeliveryPublisher } from './notice-delivery-publisher.service';

export const NOTICES_ERASE_AREA: string = 'notices';

interface PendingJob {
    readonly userId: string;
    readonly date: string;
}

@Injectable()
export class NoticesAccountEraser extends AccountDataEraserPort {
    public readonly area: string = NOTICES_ERASE_AREA;

    public constructor(
        private readonly items: NoticeItemDomain,
        private readonly publisher: NoticeDeliveryPublisher
    ) {
        super();
    }

    @AsCompany()
    public async eraseAll(_companyId: string): Promise<number> {
        const jobs: Map<string, PendingJob> = new Map();
        for (const row of await this.allPending()) {
            jobs.set(`${row.userId}:${row.deliverOn ?? ''}`, { userId: row.userId, date: row.deliverOn ?? '' });
        }
        for (const job of jobs.values()) {
            await this.publisher.cancel(job.userId, job.date);
        }
        return jobs.size;
    }

    private async allPending(): Promise<NoticeRow[]> {
        const all: NoticeRow[] = [];
        let page: NoticeRow[] = await this.items.pendingOfCompany(0, EXPORT_PAGE);
        while (page.length > 0) {
            all.push(...page);
            page = await this.items.pendingOfCompany(all.length, EXPORT_PAGE);
        }
        return all;
    }
}
