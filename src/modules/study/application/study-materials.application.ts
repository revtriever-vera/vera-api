import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { AppLocale } from '../../../shared/i18n/locale';
import { STUDY_CATALOG } from '../domain/study-catalog';
import { materialView, visibleMaterials } from '../domain/study-material';
import { StudyMaterial, StudyMaterialView, StudyModules } from '../domain/study.types';

export interface StudyMaterialList {
    readonly items: readonly StudyMaterialView[];
}

@Injectable()
export class StudyMaterialsApplication {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly context: AppContext
    ) {}

    public async list(): Promise<StudyMaterialList> {
        const modules: StudyModules = await this.modules.current();
        const locale: AppLocale = this.context.get().locale;
        return {
            items: visibleMaterials(STUDY_CATALOG, modules).map((material: StudyMaterial): StudyMaterialView =>
                materialView(material, locale)
            )
        };
    }
}
