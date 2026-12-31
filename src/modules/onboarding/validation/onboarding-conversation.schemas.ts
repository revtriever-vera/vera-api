import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
    LEGACY_SCRIPT_CARD_TYPES,
    MAX_SCRIPT_TEXT_CHARS,
    SCRIPT_ACTION_TYPES,
    SCRIPT_CARD_TYPES,
    SCRIPT_MODULES,
    SUSTAIN_TOLD,
    SCRIPT_ROLES,
    SCRIPT_STATUSES,
    SCRIPT_VERSION,
    SIMPLE_ACTION_TYPES
} from '../domain/script/script.types';
import { EVOLUTION_PREVIEW_HREF } from '../domain/script/portfolio/portfolio.types';
import { PORTFOLIO_REQUIRED_FIELDS, portfolioActionFields, portfolioActionSchemas, portfolioStateSchema } from './portfolio-script.schemas';
import { SPENDING_REQUIRED_FIELDS, spendingActionFields, spendingActionSchemas, spendingStateSchema } from './spending-script.schemas';

const EVOLUTION_PREVIEW_CARD = 'evolutionPreview' as const;
const BANK_CONNECT_CARD_TYPE = 'bankConnect' as const;

const moduleFlagsSchema = z.object({
    portfolio: z.boolean().describe('Investments module on'),
    spending: z.boolean().describe('Spending module on')
});

export const scriptActionSchema = z.union([
    z.object({
        type: z.literal('CHOOSE_MODULES'),
        portfolio: z.boolean(),
        spending: z.boolean(),
        typed: z.string().optional()
    }),
    z.object({ type: z.literal('TEXT'), text: z.string() }),
    z.object({ type: z.literal('CONSENT'), allow: z.boolean() }),
    z.object({
        type: z.literal('ENABLE_MODULE'),
        module: z.nativeEnum(SCRIPT_MODULES),
        fromFile: z.boolean().optional(),
        typed: z.boolean().optional()
    }),
    z.object({ type: z.literal('CONFIGURE_MODULE'), module: z.nativeEnum(SCRIPT_MODULES), now: z.boolean() }),
    ...portfolioActionSchemas,
    ...spendingActionSchemas,
    z.object({ type: z.enum(SIMPLE_ACTION_TYPES) })
]);

const chipSchema = z.object({
    id: z.string().describe('Stable id of the button, such as `modules.portfolio`'),
    label: z.string().describe('Text of the button'),
    quiet: z.boolean().optional().describe('True for the secondary option, drawn with less weight'),
    action: scriptActionSchema.describe('Body to send to POST /onboarding/conversation/actions when the button is pressed')
});

const genericCardSchema = z
    .object({
        type: z
            .enum(SCRIPT_CARD_TYPES)
            .exclude([EVOLUTION_PREVIEW_CARD, BANK_CONNECT_CARD_TYPE])
            .describe('Which card the front draws under the message')
    })
    .passthrough()
    .describe('Card drawn under the message; the fields besides `type` depend on the card');

const bankConnectCardSchema = z
    .object({
        type: z.literal(BANK_CONNECT_CARD_TYPE).describe('Bank connection card for Open Finance authorization'),
        institutions: z.literal('GET /spending/connections/institutions').describe('Endpoint that lists available banks'),
        start: z.literal('POST /spending/connections').describe('Endpoint that starts bank authorization with connectorId and CPF'),
        check: z
            .literal('POST /spending/connections/:id/check')
            .describe('Endpoint that checks authorization status on return from the bank')
    })
    .describe('Card that lets the user choose a bank, enter CPF, authorize in the bank app and return to Vera');

const evolutionPreviewCardSchema = z
    .object({
        type: z.literal(EVOLUTION_PREVIEW_CARD).describe('The evolution preview, sent once, right after the B3 files of the script'),
        firstMonth: z
            .string()
            .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
            .describe('Month of the first contribution (YYYY-MM), from the operations and titles, without prices'),
        operationCount: z.number().int().nonnegative().describe('Operations recorded for the positions of the account'),
        contributionMinor: z
            .number()
            .int()
            .describe('Net contribution since `firstMonth`, in the minor unit of `currency`; exact, it does not depend on prices'),
        currency: z.enum(['BRL', 'USD']).describe('Base currency of the account, the currency of `contributionMinor`'),
        status: z
            .enum(['ready', 'building', 'empty'])
            .describe('Status of GET /portfolio/evolution at that moment: `building` while the months are being rebuilt'),
        href: z.literal(EVOLUTION_PREVIEW_HREF).describe('Screen opened by "Ver a evolução"')
    })
    .describe('Evolution preview card: only sent with ONBOARDING_EVOLUTION_CARD_ENABLED on');

const cardSchema = z
    .union([evolutionPreviewCardSchema, bankConnectCardSchema, genericCardSchema])
    .describe('Card drawn under the message; the fields besides `type` depend on the card');

const legacyCardSchema = z.object({ type: z.enum(LEGACY_SCRIPT_CARD_TYPES) }).passthrough();

const LEGACY_CARD_TYPES: ReadonlySet<string> = new Set<string>(LEGACY_SCRIPT_CARD_TYPES);

const storedCardSchema = z.union([cardSchema, legacyCardSchema]);

export type LegacyCardView = z.infer<typeof legacyCardSchema>;
export type StoredCard = z.infer<typeof storedCardSchema>;

export function isLegacyBankCard(card: StoredCard): card is LegacyCardView {
    return LEGACY_CARD_TYPES.has(card.type);
}

export const storedPayloadSchema = z.object({
    chips: z.array(chipSchema).optional(),
    card: storedCardSchema.optional()
});

const pendingSchema = z.object({
    key: z.string().describe('Stable id of the pending item, such as `setup.sources`'),
    label: z.string().describe('Name of the pending item, as shown on the dashboard card')
});

export const storedScriptStateSchema = z.object({
    version: z.literal(SCRIPT_VERSION),
    status: z.nativeEnum(SCRIPT_STATUSES),
    step: z.string(),
    plan: z.array(z.string()),
    chosen: z.boolean(),
    modules: moduleFlagsSchema,
    pending: z.array(pendingSchema),
    offered: z.array(chipSchema).nullable(),
    moduleOffer: z
        .object({ module: z.nativeEnum(SCRIPT_MODULES), sha256: z.string(), offered: z.array(chipSchema).nullable() })
        .nullable()
        .default(null),
    sustainTold: z.nativeEnum(SUSTAIN_TOLD).nullable().default(null),
    portfolio: portfolioStateSchema,
    spending: spendingStateSchema
});

const REQUIRED_FIELDS: Readonly<Record<string, readonly string[]>> = {
    CONSENT: ['allow'],
    ENABLE_MODULE: ['module'],
    CONFIGURE_MODULE: ['module', 'now'],
    ...PORTFOLIO_REQUIRED_FIELDS,
    ...SPENDING_REQUIRED_FIELDS
};

export const conversationActionBodySchema = z
    .object({
        type: z
            .enum(SCRIPT_ACTION_TYPES)
            .describe('The action, as sent by the button the person pressed. An action that does not fit the current step answers 409'),
        portfolio: z.boolean().optional().describe('CHOOSE_MODULES only: turn the investments module on'),
        spending: z.boolean().optional().describe('CHOOSE_MODULES only: turn the spending module on'),
        text: z
            .string()
            .trim()
            .min(1)
            .max(MAX_SCRIPT_TEXT_CHARS)
            .optional()
            .describe('TEXT only: what the person typed, up to 1000 characters'),
        allow: z
            .boolean()
            .optional()
            .describe(
                'CONSENT only: `false` declines sending the file to the model. `true` is never sent here: the front sends the same file again to POST /onboarding/conversation/files with modelConsent=true'
            ),
        module: z.nativeEnum(SCRIPT_MODULES).optional().describe('ENABLE_MODULE and CONFIGURE_MODULE only: the module'),
        fromFile: z
            .boolean()
            .optional()
            .describe(
                'ENABLE_MODULE only: `true` is never sent here: "Ligar e ler" sends the same file again to POST /onboarding/conversation/files with enableModule'
            ),
        now: z
            .boolean()
            .optional()
            .describe(
                'CONFIGURE_MODULE: `true` configures the module now; `false` leaves it for later (or declines the file offer). REVIEW_UNCATEGORIZED: `true` opens the review of the uncategorized transactions after the script; `false` leaves it as a pending item'
            ),
        ...portfolioActionFields,
        ...spendingActionFields
    })
    .superRefine((body: Record<string, unknown> & { type: string }, ctx: z.RefinementCtx): void => {
        if (body.type === 'CHOOSE_MODULES' && body['portfolio'] !== true && body['spending'] !== true) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['portfolio'], message: 'CHOOSE_MODULES needs at least one module on' });
        }
        const required: readonly string[] = body.type === 'TEXT' ? ['text'] : (REQUIRED_FIELDS[body.type] ?? []);
        const missing: readonly string[] = required.filter((name: string): boolean => body[name] === undefined);
        for (const field of missing) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${body.type} needs ${field}` });
        }
    });

export const conversationFileBodySchema = z.object({
    modelConsent: z
        .enum(['true', 'false'])
        .optional()
        .transform((value: 'true' | 'false' | undefined): boolean => value === 'true')
        .describe(
            'Send `true` when the person pressed "Permitir este envio" for this same file. Without it, a PDF or image is never sent to the model: the answer asks for the permission. Valid only for the file the conversation asked about'
        ),
    enableModule: z
        .nativeEnum(SCRIPT_MODULES)
        .optional()
        .describe(
            'Send the module when the person pressed "Ligar Investimentos e ler" or "Ligar Gastos e ler" for this same file: the module is turned on and the file is read'
        )
});

export class ConversationFileDto extends createZodDto(conversationFileBodySchema) {}

export type ConversationFileBody = z.infer<typeof conversationFileBodySchema>;

export class ConversationActionDto extends createZodDto(conversationActionBodySchema) {}

export type ConversationActionBody = z.infer<typeof conversationActionBodySchema>;

const messageSchema = z.object({
    id: z.string().uuid().describe('Message id'),
    role: z
        .nativeEnum(SCRIPT_ROLES)
        .describe('Who wrote it: Vera, the person, or a system note about something that happened outside the chat'),
    text: z.string().describe('Text of the message; paragraphs are separated by a blank line'),
    createdAt: z.string().datetime().describe('When it was written (ISO 8601)'),
    payload: z
        .object({
            chips: z.array(chipSchema).optional().describe('Answer buttons under the message'),
            card: cardSchema.optional(),
            open: z.boolean().describe('True only on the last message, while its buttons or card can still be used')
        })
        .optional()
        .describe('Present on the messages of the script; absent on free questions')
});

export const onboardingConversationSchema = z.object({
    conversationId: z.string().uuid().describe('The onboarding conversation, one per account'),
    status: z
        .nativeEnum(SCRIPT_STATUSES)
        .describe('`active` while the script runs, `paused` after "Continuar depois", `done` once concluded'),
    step: z.string().describe('Current step of the script, such as `modules`, `explain` or `done`'),
    remainingSteps: z.number().int().describe('Steps still ahead, for the "Continuar configuração" card'),
    modules: moduleFlagsSchema.describe('Modules of the account, as in GET /auth/me'),
    pending: z.array(pendingSchema).describe('What was left for later, one item per step that was not done'),
    messages: z.array(messageSchema).describe('The whole conversation, oldest first')
});

export type OnboardingConversationView = z.infer<typeof onboardingConversationSchema>;
export type ConversationMessageView = z.infer<typeof messageSchema>;
export type ConversationCardView = z.infer<typeof cardSchema>;
export type StoredPayload = z.infer<typeof storedPayloadSchema>;
