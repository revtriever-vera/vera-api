import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblemResponse } from '../../../../core/http/api-problem.decorator';
import { ApiZodQuery, ApiZodResponse } from '../../../../core/http/api-zod.decorators';
import { holderFilterOf } from '../../../../shared/holder/holder-filter';
import { JwtAuthGuard } from '../../../identity/services/jwt-auth.guard';
import { RolesGuard } from '../../../identity/services/roles.guard';
import { TaxReportApplication } from '../../application/tax-report.application';
import { TaxReportQueryDto, taxReportQuerySchema, TaxReportResponse, taxReportResponseSchema } from '../../validation/tax-report.schemas';

const REPORT_EXAMPLE: TaxReportResponse = {
    year: 2025,
    partial: false,
    minYear: 2024,
    maxYear: 2026,
    codesFrom: { exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2026 },
    holders: [
        {
            holderUserId: null,
            assets: [
                {
                    assetId: '0199c2a4-7b1e-7cc0-9f4e-2a6d1c3b5e01',
                    symbol: 'PETR4',
                    name: 'Petrobras PN',
                    kind: 'stock',
                    previous: { date: '2024-12-31', quantity: '100', costMinor: 300000 },
                    current: { date: '2025-12-31', quantity: '150', costMinor: 525000 },
                    today: { quantity: '150', costMinor: 525000 },
                    status: 'verified',
                    reason: null,
                    operationsCount: 3,
                    firstTradeDate: '2024-03-10',
                    lastTradeDate: '2025-08-05',
                    group: '03',
                    code: '01',
                    issuerCnpj: '33000167000101',
                    description: '150 ações de Petrobras PN (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 35,00 por unidade.'
                }
            ],
            fromStatements: [{ label: 'CDB Banco Exemplo 2027', institution: 'Banco Exemplo', reason: 'fixed_income' }],
            income: {
                source: 'statement',
                groups: [
                    {
                        sheet: 'exempt',
                        code: '09',
                        reason: null,
                        label: 'Lucros e dividendos',
                        payers: [
                            {
                                assetId: '0199c2a4-7b1e-7cc0-9f4e-2a6d1c3b5e01',
                                symbol: 'PETR4',
                                name: 'Petrobras PN',
                                issuerCnpj: '33000167000101',
                                amountMinor: 15000,
                                withholdingLikely: false
                            }
                        ]
                    },
                    {
                        sheet: 'exclusive',
                        code: '10',
                        reason: null,
                        label: 'Juros sobre capital próprio, como creditado na B3',
                        payers: [
                            {
                                assetId: '0199c2a4-7b1e-7cc0-9f4e-2a6d1c3b5e01',
                                symbol: 'PETR4',
                                name: 'Petrobras PN',
                                issuerCnpj: '33000167000101',
                                amountMinor: 8500,
                                withholdingLikely: false
                            }
                        ]
                    }
                ]
            },
            saleMonths: [
                { month: '2025-03', stocksSoldMinor: 2200000, otherSoldMinor: 0, review: true, unknownAmount: false },
                { month: '2025-08', stocksSoldMinor: 225000, otherSoldMinor: 0, review: false, unknownAmount: false },
                { month: '2025-09', stocksSoldMinor: 0, otherSoldMinor: 105000, review: true, unknownAmount: false }
            ]
        }
    ]
};

@ApiTags('tax-report')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('tax-report')
export class TaxReportController {
    public constructor(private readonly reports: TaxReportApplication) {}

    @Get()
    @ApiOperation({
        summary: 'Holdings at 31/12 by average cost, for the income tax return',
        description:
            'For one calendar year, grouped by holder: every stock, FII, ETF and BDR of B3 in BRL with the quantity and the acquisition ' +
            'cost (quantity x average price) at 31/12 of the year before and at 31/12 of the year (today for the current year). ' +
            'The numbers are rebuilt from every stored operation, including the ones imported as history only; the rebuild up to today ' +
            'is compared with the current position and the status says whether the numbers could be verified. Each asset carries the ' +
            'group, code, issuer CNPJ and description of the Bens e Direitos sheet, and each holder lists what to fetch from the ' +
            'statements (fixed income, Tesouro, funds, crypto, foreign) and the income credited in the year, summed by paying source ' +
            'and split by sheet and code of the return (only what was credited, never the estimated agenda), and the months with a sale, ' +
            'with the gross value sold in stocks and in FII, ETF and BDR, marking the months the person should check on the ReVar of the ' +
            'Receita (stocks above R$ 20.000,00 in the month, any FII, ETF or BDR sale, or a sale without value). Read only: nothing is ' +
            'stored and no tax is computed. Example data is never included.'
    })
    @ApiZodQuery(taxReportQuerySchema)
    @ApiZodResponse({
        status: 200,
        description: 'Holdings of the year, by holder',
        schema: taxReportResponseSchema,
        example: REPORT_EXAMPLE
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid query, or year outside the accepted range (tax_report.year_out_of_range)',
        example: {
            type: 'tax_report.year_out_of_range',
            title: 'TaxReportYearOutOfRangeError',
            status: 400,
            meta: { year: 2019, minYear: 2024, maxYear: 2026 }
        }
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async report(@Query() query: TaxReportQueryDto): Promise<TaxReportResponse> {
        return this.reports.report(query.year, holderFilterOf(query.holder));
    }
}
