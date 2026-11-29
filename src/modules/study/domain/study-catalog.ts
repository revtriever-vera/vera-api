import { B3_STUDY_MATERIALS } from './study-entries-b3';
import { BCB_STUDY_MATERIALS } from './study-entries-bcb';
import { CVM_STUDY_MATERIALS } from './study-entries-cvm';
import { TESOURO_STUDY_MATERIALS } from './study-entries-tesouro';
import { StudyMaterial } from './study.types';

export const STUDY_CATALOG: readonly StudyMaterial[] = [
    ...CVM_STUDY_MATERIALS,
    ...BCB_STUDY_MATERIALS,
    ...TESOURO_STUDY_MATERIALS,
    ...B3_STUDY_MATERIALS
];
