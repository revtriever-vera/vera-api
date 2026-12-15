import type { AskDraft } from '../../ai-assistant/services/ask-vera.service';
import { TurnDraftRow } from './assistant-chat.types';

export type TurnDraftWrite = (draft: TurnDraftRow) => Promise<void>;

export type TurnDraftFailure = (error: unknown) => void;

/** Keeps only the latest draft and writes it at most once per interval, one write at a time; closing writes the last one. */
export class TurnDraftSink {
    private readonly tools: string[] = [];
    private latest: TurnDraftRow | null = null;
    private writing: Promise<void> | null = null;
    private timer: NodeJS.Timeout | null = null;
    private lastWriteAt: number = Number.NEGATIVE_INFINITY;
    private closed: boolean = false;

    public constructor(
        private readonly write: TurnDraftWrite,
        private readonly intervalMs: number,
        private readonly onFailure: TurnDraftFailure
    ) {}

    public push(draft: AskDraft): void {
        if (this.closed) {
            return;
        }
        if (draft.tool !== null) {
            this.tools.push(draft.tool);
        }
        this.latest = { text: draft.text, toolsUsed: [...this.tools] };
        this.pump();
    }

    public async close(): Promise<void> {
        this.closed = true;
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        await this.writing;
        const last: TurnDraftRow | null = this.latest;
        this.latest = null;
        if (last !== null) {
            await this.stored(last);
        }
    }

    private pump(): void {
        if (this.closed || this.writing !== null || this.timer !== null || this.latest === null) {
            return;
        }
        const wait: number = this.lastWriteAt + this.intervalMs - Date.now();
        if (wait > 0) {
            this.timer = setTimeout((): void => {
                this.timer = null;
                this.pump();
            }, wait);
            return;
        }
        this.writeLatest(this.latest);
    }

    private writeLatest(draft: TurnDraftRow): void {
        this.latest = null;
        this.lastWriteAt = Date.now();
        this.writing = this.stored(draft).finally((): void => {
            this.writing = null;
            this.pump();
        });
    }

    private async stored(draft: TurnDraftRow): Promise<void> {
        try {
            await this.write(draft);
        } catch (error: unknown) {
            this.onFailure(error);
        }
    }
}
