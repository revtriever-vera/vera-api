import { z } from 'zod';
import { LEARN_FEED_CURSOR_VERSION } from './learn-feed.types';

const MAX_SUGGESTED: number = 10;
const MAX_ID_CHARS: number = 100;

export const feedCursorSchema = z
    .object({
        version: z.literal(LEARN_FEED_CURSOR_VERSION),
        last: z.object({ date: z.string().datetime({ offset: true }), id: z.string().min(1).max(MAX_ID_CHARS) }).nullable(),
        datedDone: z.boolean(),
        datedOut: z.number().int().nonnegative(),
        materialsOut: z.number().int().nonnegative(),
        suggested: z.array(z.string().min(1).max(MAX_ID_CHARS)).max(MAX_SUGGESTED)
    })
    .strict();
