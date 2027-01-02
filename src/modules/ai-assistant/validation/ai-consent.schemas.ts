import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const consentRequestSchema = z
    .object({
        noticeVersion: z
            .number()
            .int()
            .min(1)
            .describe('Version actually displayed and accepted. Use unified.noticeVersion for files, questions and audio'),
        source: z.enum(['summary_card', 'privacy_settings']).describe('Where the person accepted: the summary card or the privacy settings')
    })
    .strict();

export const consentViewSchema = z.object({
    available: z.boolean().describe('The plan and the installation allow the AI features'),
    granted: z.boolean().describe('The account allowed sending aggregated figures'),
    needsConsent: z.boolean().describe('The account needs to allow sending aggregated figures'),
    noticeVersion: z.number().int().describe('Version of the original aggregate-only notice'),
    unified: z
        .object({
            noticeVersion: z.number().int().describe('Version to send on acceptance of the displayed notice'),
            notice: z.string().describe('Account-wide notice in the resolved language, specific to the installation'),
            granted: z.boolean().describe('Current permission covers files, screenshots, questions, audio and summaries')
        })
        .describe('Use this permission for the new screen. The top-level granted field covers aggregates only'),
    acceptedNoticeVersion: z.number().int().nullable().describe('Notice version the account accepted, null when never accepted'),
    grantedAt: z.string().datetime().nullable().describe('When the permission was given, null when never given'),
    source: z
        .enum(['summary_card', 'privacy_settings', 'whatsapp_link'])
        .nullable()
        .describe('Where the permission was given, null when never given'),
    canChange: z.boolean().describe('The signed-in member may turn the permission on and off (owner and editor)')
});

export type ConsentRequest = z.infer<typeof consentRequestSchema>;
export type ConsentView = z.infer<typeof consentViewSchema>;

export class ConsentRequestDto extends createZodDto(consentRequestSchema) {}
