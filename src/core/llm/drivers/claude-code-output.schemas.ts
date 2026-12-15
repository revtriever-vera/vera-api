import { z } from 'zod';

const usageSchema = z.object({
    input_tokens: z.number().default(0),
    output_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().default(0),
    cache_creation_input_tokens: z.number().default(0)
});

export const claudeCodeOutputSchema = z.object({
    is_error: z.boolean().default(false),
    subtype: z.string().nullish(),
    result: z.string().default(''),
    structured_output: z.unknown().optional(),
    stop_reason: z.string().nullish(),
    num_turns: z.number().default(0),
    total_cost_usd: z.number().default(0),
    usage: usageSchema.default({}),
    modelUsage: z.record(z.string(), z.unknown()).default({})
});

export type ClaudeCodeOutput = z.infer<typeof claudeCodeOutputSchema>;

export const claudeCodeStreamEventSchema = z.object({
    type: z.literal('stream_event'),
    event: z.object({
        type: z.string(),
        delta: z.object({ type: z.string(), text: z.string().optional() }).optional()
    })
});

export type ClaudeCodeStreamEvent = z.infer<typeof claudeCodeStreamEventSchema>;
