import type { StatementImported } from '../../../../statement-import/services/statement-file-intake.service';
import { dropPending, plural, say, withState } from '../script-turn';
import { PendingItem, ScriptChip, ScriptFlow, ScriptTurn } from '../script.types';
import {
    BANKS,
    BankId,
    OTHER_BANK,
    SPENDING_PENDING,
    SPENDING_STEPS,
    SpendingScriptState,
    UNCATEGORIZED_PENDING_KEY
} from './spending.types';

export function withSpending(turn: ScriptTurn, patch: Partial<SpendingScriptState>): ScriptTurn {
    return withState(turn, { spending: { ...turn.state.spending, ...patch } });
}

export function withoutSpendingHolds(turn: ScriptTurn): ScriptTurn {
    return withSpending(turn, { review: null, consent: null });
}

export function toGoal(turn: ScriptTurn, flow: ScriptFlow): ScriptTurn {
    const later: readonly string[] = turn.state.plan.filter((step: string): boolean => step !== SPENDING_STEPS.goal);
    return flow.advance(withState(turn, { plan: [SPENDING_STEPS.goal, ...later] }));
}

export function bankLabelOf(bank: BankId | null): string | null {
    if (bank === null || bank === OTHER_BANK) {
        return null;
    }
    return BANKS.find((option: { readonly id: BankId }): boolean => option.id === bank)?.label ?? null;
}

export function uncategorizedPending(count: number): PendingItem {
    return { key: UNCATEGORIZED_PENDING_KEY, label: `Gastos: revisar ${plural(count, 'transação', 'transações')} sem categoria` };
}

export function dayOf(date: string | null): string {
    if (date === null) {
        return '';
    }
    const [year, month, day] = date.split('-');
    return `${day ?? ''}/${month ?? ''}/${year ?? ''}`;
}

export function periodText(start: string | null, end: string | null): string {
    if (start === null || end === null) {
        return '';
    }
    return start === end ? ` de ${dayOf(start)}` : ` de ${dayOf(start)} a ${dayOf(end)}`;
}

export function reviewNowLabel(count: number): string {
    return count === 1 ? 'Revisar a transação agora' : `Revisar as ${String(count)} agora`;
}

function reviewChips(count: number): readonly ScriptChip[] {
    return [
        {
            id: 'uncategorized.now',
            label: reviewNowLabel(count),
            action: { type: 'REVIEW_UNCATEGORIZED', now: true }
        },
        { id: 'uncategorized.later', label: 'Revisar depois', quiet: true, action: { type: 'REVIEW_UNCATEGORIZED', now: false } }
    ];
}

function broughtIn(turn: ScriptTurn): ScriptTurn {
    const keys: readonly string[] = [
        SPENDING_PENDING.statement.key,
        SPENDING_PENDING.statementFormat.key,
        SPENDING_PENDING.transactions.key
    ];
    return keys.reduce((acc: ScriptTurn, key: string): ScriptTurn => dropPending(acc, key), withoutSpendingHolds(turn));
}

function readText(imported: StatementImported): string {
    const read: string = `Li ${plural(imported.inserted, 'transação', 'transações')}${periodText(imported.periodStart, imported.periodEnd)} e salvei em ${imported.accountName}.`;
    if (imported.duplicates === 0) {
        return read;
    }
    return `${read} ${plural(imported.duplicates, 'já estava', 'já estavam')} aqui e ${imported.duplicates === 1 ? 'ficou' : 'ficaram'} de fora.`;
}

export function narrateImport(turn: ScriptTurn, imported: StatementImported, flow: ScriptFlow): ScriptTurn {
    const kept: ScriptTurn = broughtIn(turn);
    if (imported.inserted === 0) {
        return toGoal(say(kept, 'Li o extrato, mas essas transações já estavam aqui: nada novo foi salvo. Seguindo.'), flow);
    }
    const counted: ScriptTurn = withSpending(kept, { uncategorized: imported.uncategorized });
    if (imported.uncategorized === 0) {
        return toGoal(say(counted, [readText(imported), 'Separei todas por categoria.']), flow);
    }
    return say(
        counted,
        [
            readText(imported),
            `Separei por categoria; ${plural(imported.uncategorized, 'ficou', 'ficaram')} sem categoria porque a descrição não diz o que é.`
        ],
        { chips: reviewChips(imported.uncategorized) }
    );
}
