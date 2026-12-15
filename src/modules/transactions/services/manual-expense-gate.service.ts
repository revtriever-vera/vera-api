import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { MemberDirectoryService } from '../../identity/services/member-directory.service';
import { readerRefusalText, spendingOffText } from '../domain/manual-expense-texts';

export type ManualExpenseBlock = { readonly status: 'reader' | 'module_off'; readonly say: string };

@Injectable()
export class ManualExpenseGateService {
    public constructor(
        private readonly members: MemberDirectoryService,
        private readonly modules: AccountModulesService,
        private readonly context: AppContext
    ) {}

    public async blocked(locale: AppLocale): Promise<ManualExpenseBlock | null> {
        if (!(await this.members.canEdit(this.context.get().userId ?? ''))) {
            return { status: 'reader', say: readerRefusalText(locale) };
        }
        return (await this.spendingOn()) ? null : { status: 'module_off', say: spendingOffText(locale) };
    }

    public async spendingOn(): Promise<boolean> {
        return (await this.modules.current()).spending;
    }
}
