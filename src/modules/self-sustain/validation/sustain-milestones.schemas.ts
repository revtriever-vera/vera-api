import { z } from 'zod';

export const reviewRecordedPayloadSchema = z.object({
    companyId: z.string().uuid(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
});

export type ReviewRecordedPayload = z.infer<typeof reviewRecordedPayloadSchema>;
