import { z } from 'zod';
import { feedCursorSchema } from './learn-feed-cursor.schemas';
import { InvalidLearnFeedCursorError } from './learn-feed.errors';
import { FeedCursor } from './learn-feed.types';

const MAX_CURSOR_CHARS: number = 2000;

export function encodeFeedCursor(cursor: FeedCursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function parsedJson(raw: string): unknown {
    try {
        return JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
}

export function decodeFeedCursor(raw: string): FeedCursor {
    if (raw.length > MAX_CURSOR_CHARS || !/^[A-Za-z0-9_-]+$/.test(raw)) {
        throw new InvalidLearnFeedCursorError();
    }
    const parsed: z.SafeParseReturnType<unknown, FeedCursor> = feedCursorSchema.safeParse(parsedJson(raw));
    if (!parsed.success) {
        throw new InvalidLearnFeedCursorError();
    }
    return parsed.data;
}
