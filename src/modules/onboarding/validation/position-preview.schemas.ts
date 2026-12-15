import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { positionPreviewSchema } from '../../investment-import/services/position-intake.service';
import { MAX_SCRIPT_TEXT_CHARS } from '../domain/script/script.types';

export const previewTextSchema = z
    .object({
        text: z.string().trim().min(1).max(MAX_SCRIPT_TEXT_CHARS).describe('Investment balances in the person’s words'),
        modelConsent: z.boolean().optional().describe('True only after the person allowed sending this message to the model')
    })
    .strict();

export const previewFileSchema = z
    .object({
        modelConsent: z
            .enum(['true', 'false'])
            .optional()
            .describe('Send true only after the person allowed sending this file to the model')
    })
    .strict();

export class PreviewTextDto extends createZodDto(previewTextSchema) {}
export class PreviewFileDto extends createZodDto(previewFileSchema) {}

export const previewResponseSchema = positionPreviewSchema.describe('Editable balances, only ready rows can be confirmed');
