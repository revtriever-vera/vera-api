import { Injectable } from '@nestjs/common';
import { ImportCommitView, UploadedStatement } from '../domain/statement-import.types';
import { CommitInput, ModelCommitInput, StatementCommitService } from '../services/statement-commit.service';

@Injectable()
export class ImportCommitApplication {
    public constructor(private readonly commits: StatementCommitService) {}

    public async commit(upload: UploadedStatement, input: CommitInput): Promise<ImportCommitView> {
        return this.commits.commit(upload, input);
    }

    public async commitPreview(input: ModelCommitInput): Promise<ImportCommitView> {
        return this.commits.commitPreview(input);
    }
}
