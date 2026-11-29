import { Injectable } from '@nestjs/common';
import { ImportCommitView, UploadedStatement } from '../domain/statement-import.types';
import { IMPORT_CHANNELS } from '../../transactions/services/transaction-import.service';
import { CommitInput, ModelCommitInput, StatementCommitService } from '../services/statement-commit.service';

@Injectable()
export class ImportCommitApplication {
    public constructor(private readonly commits: StatementCommitService) {}

    public async commit(upload: UploadedStatement, input: CommitInput): Promise<ImportCommitView> {
        return this.commits.commit(upload, input, IMPORT_CHANNELS.upload);
    }

    public async commitPreview(input: ModelCommitInput): Promise<ImportCommitView> {
        return this.commits.commitPreview(input, IMPORT_CHANNELS.upload);
    }
}
