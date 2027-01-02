import { Injectable } from '@nestjs/common';
import { NewVeraChange, PlatformAccountSettingsService } from '../../identity/services/platform-account-settings.service';
import { PlatformAccountNotFoundError } from '../domain/platform-admin.errors';
import { PlatformAccountsService } from '../services/platform-accounts.service';
import {
    AccessRequestDto,
    AccessResponseView,
    AccountListView,
    AccountsQueryDto,
    ChangeNewVeraDto,
    NewVeraChangeView,
    OverviewView
} from '../validation/platform-accounts.schemas';

@Injectable()
export class PlatformAccountsApplication {
    public constructor(
        private readonly accounts: PlatformAccountsService,
        private readonly settings: PlatformAccountSettingsService
    ) {}

    public async overview(): Promise<OverviewView> {
        return this.accounts.overview();
    }

    public async list(query: AccountsQueryDto): Promise<AccountListView> {
        return this.accounts.list(query);
    }

    public async changeNewVera(accountId: string, input: ChangeNewVeraDto): Promise<NewVeraChangeView> {
        const change: NewVeraChange | null = await this.settings.changeNewVera(accountId, input);
        if (!change) {
            throw new PlatformAccountNotFoundError();
        }
        return { accountId, ...change };
    }

    public async access(accountId: string, input: AccessRequestDto): Promise<AccessResponseView> {
        return this.accounts.access(accountId, input);
    }
}
