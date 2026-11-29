import { z } from 'zod';

export const transcriptionCaseSchema = z
    .object({
        id: z.string().regex(/^[a-z0-9-]+$/),
        locale: z.enum(['pt-BR', 'en']),
        audio: z.string().regex(/^audio\/[a-z0-9-]+\.ogg$/),
        phrase: z.string(),
        keywords: z.array(z.string().min(1)),
        expectEmpty: z.boolean().default(false)
    })
    .strict()
    .refine((item) => item.expectEmpty === (item.keywords.length === 0), 'a case expects an empty text or lists keywords, never both');

export type TranscriptionCase = z.infer<typeof transcriptionCaseSchema>;
