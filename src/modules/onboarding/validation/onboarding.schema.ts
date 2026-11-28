import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SCRIPT_STATUSES } from '../domain/script/script.types';

const ONBOARDING_STATUS_VALUES = ['welcome', 'assets', 'banks', 'summary', 'closed'] as const;

export const onboardingStepStampsSchema = z.object({
    doneAt: z.string().datetime().nullable().describe('When the step was completed, or null'),
    skippedAt: z.string().datetime().nullable().describe('When the step was skipped, or null')
});

export const onboardingScriptStateSchema = z
    .object({
        status: z
            .nativeEnum(SCRIPT_STATUSES)
            .describe('`active` while the script runs, `paused` after "Continuar depois", `done` once concluded'),
        step: z.string().describe('Current step of the script, such as `modules`, `explain` or `done`'),
        remainingSteps: z.number().int().describe('Steps still ahead, for the "Continuar configuração" card'),
        pending: z
            .array(
                z.object({
                    key: z.string().describe('Stable id of the pending item, such as `setup.sources`'),
                    label: z
                        .string()
                        .describe(
                            'Name of the pending item in the "Module: action" form, as shown on the notices bell. ' +
                                'For `spending.uncategorized` the count is the current one'
                        ),
                    automatic: z
                        .boolean()
                        .describe(
                            'True when the API checks the item against the account data and drops it by itself once done; ' +
                                'false when only POST /onboarding/pending/resolve ("Já resolvi") drops it'
                        )
                })
            )
            .describe(
                'What is still left, one item per step that was not done. Read against the account data on every call: an item ' +
                    'the account already settled (a target set, transactions brought, every transaction categorized) is not listed'
            )
    })
    .nullable()
    .describe(
        'Where the onboarding conversation stands, read without opening it. Null while the conversation was never opened, ' +
            'such as an account that finished the onboarding with the old screens'
    );

export const onboardingStateSchema = z.object({
    status: z
        .enum(ONBOARDING_STATUS_VALUES)
        .describe('Derived: `closed` once finished or dismissed, otherwise the first screen still open'),
    startedAt: z.string().datetime().nullable().describe('When the person left the welcome screen, or null'),
    steps: z.object({
        assets: onboardingStepStampsSchema.describe('Assets step, optional'),
        banks: onboardingStepStampsSchema.describe('Banks and spending step, optional')
    }),
    completedAt: z.string().datetime().nullable().describe('When the person went to the dashboard from the summary, or null'),
    dismissedAt: z.string().datetime().nullable().describe('When the person skipped the whole setup, or null'),
    sample: z.object({
        active: z.boolean().describe('True while sample data is loaded'),
        available: z.boolean().describe('True when a sample data provider is registered')
    }),
    script: onboardingScriptStateSchema
});

export const PENDING_KEY_PATTERN: RegExp = /^[a-z]+\.[A-Za-z0-9]+$/;

export const resolvePendingBodySchema = z.object({
    key: z
        .string()
        .max(64)
        .regex(PENDING_KEY_PATTERN)
        .describe('Key of the pending item the person settled by hand, as listed in `script.pending`, such as `portfolio.c6`')
});

export class ResolvePendingDto extends createZodDto(resolvePendingBodySchema) {}

export type OnboardingStateResponse = z.infer<typeof onboardingStateSchema>;

export const onboardingAreaSummarySchema = z
    .object({
        items: z.number().int().describe('How many items were configured in the area'),
        amountCents: z.number().int().nullable().describe('Total amount in integer cents, or null when the area has no amount'),
        currency: z.string().nullable().describe('Currency of `amountCents`, or null'),
        breakdown: z.record(z.string(), z.number()).optional().describe('Area specific counters, such as banks `connections` and `imports`')
    })
    .nullable()
    .describe('Null when no module registered a summary for the area or it failed');

export const onboardingSummarySchema = z.object({
    assets: onboardingAreaSummarySchema,
    banks: onboardingAreaSummarySchema,
    target: onboardingAreaSummarySchema
});

export type OnboardingSummaryResponse = z.infer<typeof onboardingSummarySchema>;
