import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CONTRIBUTION_SOURCES, MAX_MONTHLY_CONTRIBUTION_MINOR, PROJECTION_STATES } from '../domain/sustain-projection.types';

const contributionMinorSchema = z
    .number()
    .int()
    .describe(`Monthly contribution in BRL minor units, from 0 to ${String(MAX_MONTHLY_CONTRIBUTION_MINOR)} (R$ 1.000.000,00)`);

const detectedSourceSchema = z
    .enum([CONTRIBUTION_SOURCES.operations, CONTRIBUTION_SOURCES.spendingTransfers, CONTRIBUTION_SOURCES.none])
    .describe(
        'operations: imported history of the last 12 closed months, buys (gross + fees) minus sells (gross − fees) minus income ' +
            'received (net of withheld tax), divided by the closed months since the first operation of the account (up to 12, at least 3), ' +
            'rounded down, used when above zero; spending_transfers: net outflows to the system category Investments in the months of ' +
            'the spending average, divided by those months, rounded down, used when above zero; none: no new contributions (0)'
    );

const contributionSchema = z
    .object({
        monthlyMinor: z.number().int().describe('Monthly contribution used in the projection, in BRL minor units'),
        source: z
            .enum([
                CONTRIBUTION_SOURCES.simulated,
                CONTRIBUTION_SOURCES.informed,
                CONTRIBUTION_SOURCES.operations,
                CONTRIBUTION_SOURCES.spendingTransfers,
                CONTRIBUTION_SOURCES.none
            ])
            .describe(
                'First that applies: simulated (the contributionMinor query parameter, nothing saved), informed (saved with ' +
                    'PATCH /sustain/settings), then the detected source (see detected.source)'
            ),
        months: z.number().int().nullable().describe('Months averaged by a detected source; null for simulated, informed and none')
    })
    .nullable()
    .describe('Contribution the projection used; null when the projection is unavailable');

const detectedSchema = z
    .object({
        monthlyMinor: z.number().int().describe('Detected monthly contribution, in BRL minor units (0 with source none)'),
        source: detectedSourceSchema,
        months: z.number().int().nullable().describe('Months averaged; null with source none'),
        excludedCount: z
            .number()
            .int()
            .describe('Operations in another currency without the BRL value, left out of the operations average')
    })
    .nullable()
    .describe('What the contribution would be without a simulated or informed value ("back to detected"); null when unavailable');

export const sustainProjectionSchema = z
    .object({
        state: z
            .enum([PROJECTION_STATES.ready, PROJECTION_STATES.already, PROJECTION_STATES.beyondHorizon, PROJECTION_STATES.unavailable])
            .describe(
                'unavailable: the sustain state is not ready; already: coverage.totalBps is 10000 or more; beyond_horizon: the target ' +
                    'takes more than horizonYears at this contribution; ready: year and months are filled'
            ),
        year: z
            .number()
            .int()
            .nullable()
            .describe('Calendar year of the month the target is reached (startMonth + months); filled only when ready'),
        months: z
            .number()
            .int()
            .nullable()
            .describe(
                'Months until portfolio.totalMinor reaches target.totalMinor, rounded up: n = ln((target + C/r) ÷ (netWorth + C/r)) ÷ ' +
                    'ln(1 + r), with C the monthly contribution and r = (1 + annualRateBps/10000)^(1/12) − 1 (compound, not rate ÷ 12). ' +
                    'Everything in today money: the expense stays constant and the portfolio grows at the rate above inflation. ' +
                    '0 when already, null when beyond_horizon or unavailable'
            ),
        annualRateBps: z.number().int().describe('Annual real growth rate above inflation, in basis points (400 = 4% a year)'),
        horizonYears: z.number().int().describe('Projection horizon in years (50); past it there is no year'),
        startMonth: z.string().describe('Month the projection starts from, YYYY-MM, in the account time zone'),
        contribution: contributionSchema,
        detected: detectedSchema,
        informedMonthlyMinor: z
            .number()
            .int()
            .nullable()
            .describe('Monthly contribution saved by the account (PATCH /sustain/settings), in BRL minor units; null when not set')
    })
    .describe('Year the investments cover 100% of the average expense at the monthly contribution');

export const sustainQuerySchema = z.object({
    contributionMinor: z
        .string()
        .regex(/^-?\d+$/)
        .optional()
        .describe(
            'Simulates the projection with this monthly contribution in BRL minor units (0 to 100000000), saving nothing. ' +
                'Out of range returns 422 sustain.invalid_contribution'
        )
});

export class SustainQueryDto extends createZodDto(sustainQuerySchema) {}

export const sustainSettingsSchema = z.object({
    monthlyContributionMinor: contributionMinorSchema
        .nullable()
        .describe('Saved monthly contribution in BRL minor units (0 to 100000000); null when not set (the detected one is used)')
});

export const updateSustainSettingsSchema = z
    .object({
        monthlyContributionMinor: z
            .number()
            .int()
            .nullable()
            .describe(
                'Monthly contribution in BRL minor units, from 0 to 100000000 (R$ 1.000.000,00); null clears it and the projection ' +
                    'goes back to the detected contribution. Out of range returns 422 sustain.invalid_contribution'
            )
    })
    .strict();

export class UpdateSustainSettingsDto extends createZodDto(updateSustainSettingsSchema) {}

export type SustainSettings = z.infer<typeof sustainSettingsSchema>;
