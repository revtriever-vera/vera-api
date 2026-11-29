import { describe, expect, it, vi } from 'vitest';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { NoticeService } from '../../notices/services/notice.service';
import { DueNotice, RecurringNoticeSenderService } from './recurring-notice-sender.service';
import { RecurringNoticesLogService } from './recurring-notices-log.service';

const NOTICE: DueNotice = {
    userId: 'u1',
    key: 's1-2026-12-02',
    date: '2026-12-02',
    due: { name: 'Netflix', amountMinor: 5590, estimate: false, card: true, account: 'Cartão', lastDate: '2026-11-02' }
};

function build(delivers: boolean) {
    const notify = vi.fn().mockResolvedValue({ sent: 1, skipped: 0 });
    const raise = vi.fn().mockResolvedValue({ raised: 1, skipped: 0 });
    const sender = new RecurringNoticeSenderService(
        { notify } as unknown as NoticeService,
        { delivers: () => delivers, raise } as unknown as NoticeCenterService,
        { delivered: vi.fn(), raised: vi.fn() } as unknown as RecurringNoticesLogService,
        { APP_URL: 'https://app.example.com' }
    );
    return { sender, notify, raise };
}

describe('RecurringNoticeSenderService', () => {
    it('com a entrega desligada manda o e-mail da véspera como antes e guarda o aviso na lista', async () => {
        const { sender, notify, raise } = build(false);

        await sender.sendDue('c1', NOTICE);

        expect(notify).toHaveBeenCalledWith('c1', {
            type: 'recurring_due',
            key: 's1-2026-12-02',
            userId: 'u1',
            props: expect.objectContaining({ name: 'Netflix', amountMinor: '5590', appUrl: 'https://app.example.com' }) as Record<
                string,
                string
            >
        });
        expect(raise).toHaveBeenCalledWith('c1', {
            type: 'recurring_due',
            key: 's1-2026-12-02',
            userId: 'u1',
            data: { name: 'Netflix', amountMinor: '5590', estimate: 'false' },
            expiresOn: '2026-12-02'
        });
    });

    it('com a entrega ligada não manda o e-mail antigo e só levanta o aviso', async () => {
        const { sender, notify, raise } = build(true);

        await sender.sendDue('c1', NOTICE);

        expect(notify).not.toHaveBeenCalled();
        expect(raise).toHaveBeenCalledTimes(1);
    });

    it('as contas da semana seguem pelo e-mail de antes nos dois casos', async () => {
        const { sender, notify, raise } = build(true);

        await sender.sendWeek('c1', 'week-2026-11-30', { totalMinor: '100' });

        expect(notify).toHaveBeenCalledWith('c1', {
            type: 'recurring_week',
            key: 'week-2026-11-30',
            props: { totalMinor: '100', appUrl: 'https://app.example.com' }
        });
        expect(raise).not.toHaveBeenCalled();
    });
});
