import { zodToOpenAPI } from 'nestjs-zod';
import { ZodTypeAny } from 'zod';
import { ProblemDoc } from '../../../core/http/api-problem.decorator';

export const FILES_PER_HOUR: number = 60;
export const ONE_HOUR_SECONDS: number = 3600;

const MAX_FILE_MB: number = 10;

export function fileMultipartBody(schema: ZodTypeAny): Record<string, unknown> {
    const base: Record<string, unknown> = zodToOpenAPI(schema) as Record<string, unknown>;
    const properties: Record<string, unknown> = (base['properties'] ?? {}) as Record<string, unknown>;
    return {
        ...base,
        properties: {
            file: {
                type: 'string',
                format: 'binary',
                description: `The file the person sent: B3 Excel, exchange CSV, bank OFX or CSV, PDF or image (PNG, JPEG, HEIC, WEBP), up to ${String(MAX_FILE_MB)} MB`
            },
            ...properties
        },
        required: ['file']
    };
}

type FileProblem = 'invalid' | 'unauthorized' | 'forbidden' | 'tooLarge' | 'permission' | 'throttled' | 'modelUnavailable';

export const FILE_PROBLEMS: Readonly<Record<FileProblem, ProblemDoc>> = {
    invalid: {
        status: 400,
        description: 'The multipart field `file` is missing (file.required) or a field is invalid (zod validation details in meta.errors)',
        example: { type: 'file.required', title: 'FileRequiredError', status: 400 }
    },
    unauthorized: {
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    },
    forbidden: {
        status: 403,
        description: 'Viewers cannot run the onboarding (members.forbidden_role)',
        example: { type: 'members.forbidden_role', title: 'RoleForbiddenError', status: 403, meta: { required: 'editor' } }
    },
    tooLarge: {
        status: 413,
        description: 'The file is larger than 10 MB (file.too_large)',
        example: { type: 'file.too_large', title: 'FileTooLargeError', status: 413, meta: { maxBytes: 10485760 } }
    },
    permission: {
        status: 428,
        description:
            'A PDF or image needs permission on the new screen (model.confirmation_required or imports.model_confirmation_required)',
        example: { type: 'model.confirmation_required', title: 'ModelConfirmationRequiredError', status: 428 }
    },
    throttled: {
        status: 429,
        description:
            'More than 60 files in an hour for the account, more than 30 files read by the model in an hour, or the monthly AI limit of the account was reached (usage.cap_reached): a read by the model counts in the limit, the B3 Excel, the exchange CSV and the bank OFX or CSV do not',
        example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
    },
    modelUnavailable: {
        status: 503,
        description:
            'No language model is configured (model.unavailable, imports.model_unavailable); the B3 Excel, the exchange CSV and the bank OFX or CSV work without it',
        example: { type: 'model.unavailable', title: 'ModelUnavailableError', status: 503 }
    }
};
