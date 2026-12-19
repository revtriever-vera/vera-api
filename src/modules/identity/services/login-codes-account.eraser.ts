import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { User } from '../domain/identity.types';
import { LoginCodeDomain } from '../domain/login-code.domain';
import { UserDomain } from '../domain/user.domain';
import { AccountDataEraserPort } from './account-data-eraser.port';
import { LoginCodeHasher } from './login-code-hasher.service';

export const LOGIN_CODES_ERASE_AREA: string = 'login_codes';

@Injectable()
export class LoginCodesAccountEraser extends AccountDataEraserPort {
    public readonly area: string = LOGIN_CODES_ERASE_AREA;

    public constructor(
        private readonly users: UserDomain,
        private readonly codes: LoginCodeDomain,
        private readonly hasher: LoginCodeHasher
    ) {
        super();
    }

    @AsCompany()
    public async eraseAll(_companyId: string): Promise<number> {
        const members: User[] = await this.users.listMembers();
        return this.codes.eraseForEmailHashes(members.map((member: User): string => this.hasher.emailHashOf(member.email)));
    }
}
