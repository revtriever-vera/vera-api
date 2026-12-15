import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { holderQuerySchema } from '../../../shared/holder/holder-filter';
import { SUMMARY_KIND_LIST } from '../../market-documents/services/market-documents-reader.service';
import { studyMaterialSchema, studySuggestionSchema } from '../../study/services/study-feed.service';
import { LEARN_FEED_DEFAULT_LIMIT, LEARN_FEED_FILTERS, LEARN_FEED_MAX_LIMIT } from '../domain/learn-feed.types';

const MIN_SEARCH_CHARS: number = 2;
const MAX_SEARCH_CHARS: number = 80;
const MAX_RAW_SEARCH_CHARS: number = 400;
const MAX_CURSOR_CHARS: number = 2000;

export const learnFeedQuerySchema = z.object({
    cursor: z
        .string()
        .max(MAX_CURSOR_CHARS)
        .optional()
        .describe('nextCursor of the previous page, as returned; leave out for the first page. A cursor not issued here is a 400'),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(LEARN_FEED_MAX_LIMIT)
        .default(LEARN_FEED_DEFAULT_LIMIT)
        .describe('Items per page, 1 to 50, default 20'),
    q: z
        .string()
        .max(MAX_RAW_SEARCH_CHARS)
        .optional()
        .transform((value: string | undefined): string => value?.trim() ?? '')
        .refine((value: string): boolean => value === '' || (value.length >= MIN_SEARCH_CHARS && value.length <= MAX_SEARCH_CHARS), {
            message: 'q must have 2 to 80 characters after trimming'
        })
        .transform((value: string): string | null => (value === '' ? null : value))
        .describe(
            'Search by asset, ticker or subject, 2 to 80 characters after trimming, without case or accent differences; empty is no search. ' +
                'Matches the ticker and name of the assets held, the title and summary of the documents, the study materials and the ' +
                'monthly posts. With a search there are no suggestions on top'
        ),
    filter: z
        .enum(LEARN_FEED_FILTERS)
        .default('all')
        .describe('all (default): everything; assets: only documents and monthly posts; study: only suggestions and study materials'),
    holder: holderQuerySchema
});

export class LearnFeedQueryDto extends createZodDto(learnFeedQuerySchema) {}

export const learnFeedDocumentSchema = z.object({
    type: z.literal('document').describe('An official document about an asset the account holds'),
    id: z.string().uuid().describe('Id of the document'),
    date: z.string().describe('Publication moment, ISO 8601 in UTC; the feed is ordered by it, newest first'),
    assetId: z.string().uuid().describe('Catalog asset the document is about, the heaviest in the portfolio when it covers more than one'),
    symbol: z.string().describe('Ticker of the asset. Untrusted text'),
    assetName: z.string().describe('Name of the asset as held. Untrusted text'),
    logoUrl: z
        .string()
        .nullable()
        .describe(
            'https logo of the company or fund (brapi), loaded straight from its host; null when there is none and the app draws the cover'
        ),
    kind: z.enum(SUMMARY_KIND_LIST).nullable().describe('What the document is, from the summary; null when there is no summary'),
    category: z.string().describe('Category of the document as published, for example relevant_fact, the type badge of the card'),
    title: z.string().describe('Title of the document as published. Untrusted text'),
    summary: z
        .string()
        .describe(
            'Summary of 2 to 3 sentences in the language of the account, or "Resumo indisponível" when there is none. Untrusted text'
        ),
    summaryAvailable: z.boolean().describe('False when the document has only its title and link'),
    weightLine: z.string().nullable().describe('Sentence written by the code, for example "XPLG11 é 8% da sua carteira."'),
    documentUrl: z.string().describe('Link to the official document'),
    source: z.string().describe('Where the document comes from: cvm_ipe, cvm_itr or b3_fnet')
});

export const learnFeedStudySchema = studyMaterialSchema.extend({
    type: z.literal('study').describe('A study material of the library'),
    suggestion: studySuggestionSchema
        .pick({ trigger: true, classKey: true, reason: true })
        .nullable()
        .describe(
            'Why the material is suggested for the account ("Seus FIIs são 42% do que você tem investido."); only on the suggestions at the top of the ' +
                'first page of all and study without search, null elsewhere'
        )
});

export const learnFeedReviewSchema = z.object({
    type: z.literal('review').describe('The monthly review of the portfolio as a post; the title and the headline are written by the app'),
    id: z.string().uuid().describe('Id of the stored monthly review'),
    month: z.string().describe('Month reviewed, YYYY-MM; the detail is GET /portfolio-watch/monthly-reviews/{month}'),
    date: z.string().describe('Moment the review was produced, ISO 8601 in UTC; the feed is ordered by it'),
    baseCurrency: z.string().describe('Base currency of the amounts, ISO 4217'),
    returnPct: z
        .number()
        .nullable()
        .describe('Return of the whole portfolio in the month, in percent; null when the operations do not explain it'),
    topMover: z
        .object({
            symbol: z.string().describe('Ticker of the asset. Untrusted text'),
            variationPct: z.number().describe('Price variation in the month, in percent')
        })
        .nullable()
        .describe('The asset that moved the most in price in the month, up or down; null when there is none'),
    incomeMinor: z.number().int().describe('Income of the month, minor units of the base currency'),
    sustainCoveragePct: z
        .number()
        .nullable()
        .describe(
            'Share of the average monthly spending that the investments paid in the month, in percent (the same number as GET /sustain ' +
                'coverage.totalBps ÷ 100, closed when the review was produced); null when Spending or Investments is off or there is no number for the month'
        )
});

export const learnFeedItemSchema = z.union([learnFeedDocumentSchema, learnFeedReviewSchema, learnFeedStudySchema]);

export const learnFeedResponseSchema = z.object({
    notice: z.string().describe('Fixed line, written by the code, that this is not a recommendation to buy or sell'),
    items: z
        .array(learnFeedItemSchema)
        .describe(
            'Page of the feed: suggestions first on the first page, then the dated items (documents and monthly posts) newest first with one study material after every 4, ' +
                'then the remaining materials. Tell the kinds apart by type'
        ),
    nextCursor: z.string().nullable().describe('Cursor of the next page; null at the end of the feed')
});

export type LearnFeedQuery = z.infer<typeof learnFeedQuerySchema>;
export type LearnFeedDocument = z.infer<typeof learnFeedDocumentSchema>;
export type LearnFeedStudy = z.infer<typeof learnFeedStudySchema>;
export type LearnFeedReview = z.infer<typeof learnFeedReviewSchema>;
export type LearnFeedItem = z.infer<typeof learnFeedItemSchema>;
export type LearnFeedResponse = z.infer<typeof learnFeedResponseSchema>;
