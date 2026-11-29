import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { STUDY_CATALOG } from '../domain/study-catalog';
import { materialView, visibleMaterials } from '../domain/study-material';
import { StudyMaterial, StudyMaterialView, StudyModules } from '../domain/study.types';

export type { StudyMaterialView };

export interface StudyLibraryItem extends StudyMaterialView {
    readonly keywords: readonly string[];
    readonly synonyms: readonly string[];
}

@Injectable()
export class StudyLibraryService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly context: AppContext
    ) {}

    public async visible(): Promise<StudyLibraryItem[]> {
        const modules: StudyModules = await this.modules.current();
        const locale: AppLocale = this.context.get().locale;
        return visibleMaterials(STUDY_CATALOG, modules).map((material: StudyMaterial): StudyLibraryItem => ({
            ...materialView(material, locale),
            keywords: material.keywords,
            synonyms: material.synonyms
        }));
    }

    public materialIds(): readonly string[] {
        return STUDY_CATALOG.map((material: StudyMaterial): string => material.id);
    }
}
