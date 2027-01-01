import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DateUtil } from '../../src/shared/utils/date.util';
import { monthEndOf, monthOfDate, shiftMonth } from '../../src/shared/utils/month.util';

export function fixture(name: string): Buffer {
    return readFileSync(join(process.cwd(), 'test', 'fixtures', 'statements', name));
}

export function ofxInClosedMonth(name: string, referenceDate: string = DateUtil.todayInBrazil()): Buffer {
    const currentMonth: string = monthOfDate(referenceDate);
    const closedMonth: string = shiftMonth(currentMonth, -1);
    const closedCompact: string = closedMonth.replaceAll('-', '');
    const closedEndCompact: string = monthEndOf(closedMonth).replaceAll('-', '');
    const currentCompact: string = currentMonth.replaceAll('-', '');
    const text: string = fixture(name)
        .toString('latin1')
        .replaceAll('20260930', closedEndCompact)
        .replaceAll('202609', closedCompact)
        .replaceAll('<DTSERVER>20261001', `<DTSERVER>${currentCompact}01`);
    return Buffer.from(text, 'latin1');
}
