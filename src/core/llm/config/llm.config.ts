import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { deployEnvironmentSchema, isLocalSchema } from '../../../shared/config/environment.schema';

export const DEFAULT_MODEL_ID: string = 'meta/muse-spark-1.3-contributor';
export const DEFAULT_TRANSCRIPTION_MODEL_ID: string = 'microsoft/mai-transcribe-2';
const DEFAULT_TIMEOUT_MS: number = 30_000;
const DEFAULT_MAX_RETRIES: number = 2;
const DEFAULT_REPEAT_LIMIT: number = 3;
const DEFAULT_CLAUDE_CODE_MODEL: string = 'sonnet';
const DEFAULT_CLAUDE_CODE_TIMEOUT_MS: number = 180_000;

export const LLM_DRIVER_SETTINGS = ['live', 'mock', 'claude-code'] as const;

const modelPriceSchema = z.union([
    z.object({
        input: z.number().min(0),
        output: z.number().min(0),
        cacheRead: z.number().min(0).default(0),
        perSecond: z.number().min(0).optional()
    }),
    z.object({ perSecond: z.number().min(0) }).transform((price) => ({ input: 0, output: 0, cacheRead: 0, perSecond: price.perSecond }))
]);

const priceTableSchema = z.record(z.string().min(1), modelPriceSchema);

export type LlmModelPrice = z.infer<typeof modelPriceSchema>;
export type LlmPriceTable = Readonly<Record<string, LlmModelPrice>>;

const priceTableEnvSchema = z
    .string()
    .default('{}')
    .transform((raw: string, context: z.RefinementCtx): LlmPriceTable => {
        try {
            const parsed = priceTableSchema.safeParse(JSON.parse(raw));
            if (parsed.success) {
                return parsed.data;
            }
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'LLM_PRICE_TABLE fora do formato esperado' });
        } catch {
            context.addIssue({ code: z.ZodIssueCode.custom, message: 'LLM_PRICE_TABLE não é JSON válido' });
        }
        return z.NEVER;
    });

const blankAsUndefined = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? undefined : value);

function refuseClaudeCodeOutsideLocal(driver: string, isLocal: boolean, context: z.RefinementCtx): void {
    if (driver !== 'claude-code' || isLocal) {
        return;
    }
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['LLM_DRIVER'], message: 'LLM_DRIVER=claude-code só vale com IS_LOCAL=true' });
}

function requireTokenPrices(models: readonly (string | undefined)[], table: LlmPriceTable, context: z.RefinementCtx): void {
    for (const model of models) {
        if (model !== undefined && table[model] === undefined) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['LLM_PRICE_TABLE'],
                message: `LLM_PRICE_TABLE não tem preço para o modelo ${model}`
            });
        }
    }
}

function requireSecondPrice(model: string, table: LlmPriceTable, context: z.RefinementCtx): void {
    if (table[model]?.perSecond !== undefined) {
        return;
    }
    context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LLM_PRICE_TABLE'],
        message: `LLM_PRICE_TABLE não tem preço por segundo para o modelo de transcrição ${model}`
    });
}

const schema = z
    .object({
        IS_LOCAL: isLocalSchema,
        LLM_DRIVER: z.enum(LLM_DRIVER_SETTINGS).default('mock'),
        LLM_CLAUDE_CODE_MODEL: z.preprocess(blankAsUndefined, z.string().trim().min(1).default(DEFAULT_CLAUDE_CODE_MODEL)),
        LLM_CLAUDE_CODE_TIMEOUT_MS: z.coerce.number().int().min(1).default(DEFAULT_CLAUDE_CODE_TIMEOUT_MS),
        AI_GATEWAY_API_KEY: z.string().default(''),
        LLM_MODEL_ID: z.preprocess(blankAsUndefined, z.string().trim().min(1).default(DEFAULT_MODEL_ID)),
        LLM_MODEL: z.preprocess(blankAsUndefined, z.string().trim().optional()),
        LLM_VISION_MODEL: z.preprocess(blankAsUndefined, z.string().trim().optional()),
        LLM_TRANSCRIPTION_MODEL: z.preprocess(blankAsUndefined, z.string().trim().min(1).default(DEFAULT_TRANSCRIPTION_MODEL_ID)),
        LLM_PRICE_TABLE: priceTableEnvSchema,
        LLM_TIMEOUT_MS: z.coerce.number().int().min(1).default(DEFAULT_TIMEOUT_MS),
        LLM_MAX_RETRIES: z.coerce.number().int().min(0).default(DEFAULT_MAX_RETRIES),
        LLM_REPEAT_LIMIT: z.coerce.number().int().min(1).default(DEFAULT_REPEAT_LIMIT),
        MARKET_DOCS_DAILY_CAP_MICROS: z.preprocess(blankAsUndefined, z.coerce.number().int().min(0).optional()),
        DEPLOY_ENV: deployEnvironmentSchema,
        DEPLOYMENT_MODE: z.enum(['hosted', 'self_hosted']).default('hosted')
    })
    .superRefine((value, context: z.RefinementCtx) => {
        refuseClaudeCodeOutsideLocal(value.LLM_DRIVER, value.IS_LOCAL, context);
        if (value.DEPLOYMENT_MODE !== 'hosted' || value.AI_GATEWAY_API_KEY.length === 0) {
            return;
        }
        requireTokenPrices([value.LLM_MODEL ?? value.LLM_MODEL_ID, value.LLM_VISION_MODEL], value.LLM_PRICE_TABLE, context);
        requireSecondPrice(value.LLM_TRANSCRIPTION_MODEL, value.LLM_PRICE_TABLE, context);
    })
    .transform((value) => ({ ...value, LLM_DRIVER: value.IS_LOCAL ? value.LLM_DRIVER : ('live' as const) }));

export type LlmConfig = z.infer<typeof schema>;

export const llmConfig = registerAs('llm', (): LlmConfig => schema.parse(process.env));
