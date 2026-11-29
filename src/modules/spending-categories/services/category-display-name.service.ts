import { Injectable } from '@nestjs/common';
import { AppLocale } from '../../../shared/i18n/locale';
import { categoryDisplayName } from '../domain/system-category-names';

@Injectable()
export class CategoryDisplayNameService {
    public nameOf(systemKey: string | null, name: string | null, locale: AppLocale): string | null {
        return categoryDisplayName(systemKey, name, locale);
    }
}
