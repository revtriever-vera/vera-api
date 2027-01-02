import { vi } from 'vitest';
import { IssuerDirectoryService } from '../../src/modules/issuers/services/issuer-directory.service';
import { IssuersLogService } from '../../src/modules/issuers/services/issuers-log.service';

export function makeIssuerDirectory(): IssuerDirectoryService {
    const directory: IssuerDirectoryService = new IssuerDirectoryService({
        loaded: vi.fn(),
        failed: vi.fn()
    } as unknown as IssuersLogService);
    directory.onModuleInit();
    return directory;
}
