import { Injectable } from '@nestjs/common';
import { PluggyCredentialsRepository } from '../repositories/pluggy-credentials.repository';

@Injectable()
export class PluggyCredentialsDomain {
    public constructor(private readonly credentials: PluggyCredentialsRepository) {}

    public async eraseAll(): Promise<number> {
        return this.credentials.eraseAll();
    }
}
