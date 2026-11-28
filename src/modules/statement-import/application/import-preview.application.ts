import { Injectable } from '@nestjs/common';
import { ImportPreview, UploadedStatement } from '../domain/statement-import.types';
import { PreviewInput, StatementPreviewService } from '../services/statement-preview.service';

@Injectable()
export class ImportPreviewApplication {
    public constructor(private readonly previews: StatementPreviewService) {}

    public async preview(upload: UploadedStatement, input: PreviewInput): Promise<ImportPreview> {
        return this.previews.preview(upload, input);
    }

    public async expire(previewId: string): Promise<void> {
        await this.previews.expire(previewId);
    }
}
