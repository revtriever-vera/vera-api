import { z } from 'zod';
import { STUDY_CLASS_KEYS, STUDY_FORMATS, STUDY_SOURCES, STUDY_THEMES, STUDY_TRIGGERS } from '../domain/study.types';

export const studyMaterialSchema = z.object({
    id: z.string().describe('Stable id of the material, kebab-case (cvm-fii, b3-fgc). Used by /learn/<id> in the web app'),
    source: z
        .enum(STUDY_SOURCES)
        .describe('Public source of the content: cvm (Portal do Investidor), bcb (Banco Central), tesouro_direto or b3 (Bora Investir)'),
    url: z.string().describe('Official https page of the source; the app links to it and never embeds or copies the content'),
    imageUrl: z
        .string()
        .nullable()
        .describe(
            'Share image (og:image) the source publishes for the page, https on a host of the source (only B3 Bora Investir today), shown as a ' +
                'link preview with the source name and loaded straight from the source; null when there is none, and the app draws the Vera cover'
        ),
    format: z.enum(STUDY_FORMATS).describe('page for a web page, pdf for a PDF file served by the source'),
    contentLocale: z
        .literal('pt-BR')
        .describe('Language of the content at the source; always pt-BR, even when title and summary come in en'),
    theme: z
        .enum(STUDY_THEMES)
        .describe(
            'Theme of the material. orcamento and dividas belong to Spending, objetivos and reserva to both modules, the rest to Investments'
        ),
    triggers: z
        .array(z.enum(STUDY_TRIGGERS))
        .describe('Account states the material explains (fgc_over_limit, maturity_soon, ...); empty when the material is library only'),
    classKeys: z
        .array(z.enum(STUDY_CLASS_KEYS))
        .describe('System asset classes of allocation the material is about (fii, rf_ipca, ...); empty when it is not about a class'),
    checkedAt: z.string().describe('Date the link was last checked in a browser, YYYY-MM-DD'),
    title: z.string().describe('Title of the material in the account language (pt-BR or en)'),
    summary: z.string().describe('Short summary written by Vera, one or two sentences, up to 240 characters, in the account language')
});

export const studyMaterialsResponseSchema = z.object({
    items: z
        .array(studyMaterialSchema)
        .describe('Study library visible to the account, in catalog order. Materials of a module turned off for the account are left out')
});

export const studySuggestionSchema = z.object({
    trigger: z
        .enum(STUDY_TRIGGERS)
        .describe(
            'Account state that picked the material, in priority order: fgc_over_limit, maturity_soon, class_concentration, ' +
                'issuer_concentration, target_deviation, spending_above_average, cut_suggested, goal_behind'
        ),
    classKey: z
        .enum(STUDY_CLASS_KEYS)
        .nullable()
        .describe(
            'System asset class behind the state (the class of the maturing title, or the concentrated class); null for the other states'
        ),
    reason: z
        .string()
        .describe(
            'Why the material was picked, one sentence ready to display, in the account language, with the account figures already ' +
                'formatted ("Seus FIIs são 42% do que você tem investido.", "Mercado está 35% acima da média dos últimos 3 meses.")'
        ),
    material: studyMaterialSchema.describe('The library material picked for the state, same shape as GET /study/materials')
});

export const studySuggestionsResponseSchema = z.object({
    items: z
        .array(studySuggestionSchema)
        .describe(
            'Up to 3 materials picked by the current state of the account, one per state and never the same material twice, ' +
                'most important state first. Empty when the account shows none of the states'
        )
});
