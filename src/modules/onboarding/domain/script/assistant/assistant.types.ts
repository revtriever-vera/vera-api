export const ASSISTANT_STEPS = {
    aiConsent: 'aiConsent'
} as const;
export type AssistantStep = (typeof ASSISTANT_STEPS)[keyof typeof ASSISTANT_STEPS];

export type AssistantAction = { readonly type: 'AI_CONSENT'; readonly allow: boolean };

export type AssistantEffect = { readonly type: 'aiConsent' };
