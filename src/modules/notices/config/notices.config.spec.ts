import { describe, expect, it } from 'vitest';
import { NoticesSettings, parseNoticesConfig } from './notices.config';

describe('parseNoticesConfig', () => {
    it('defaults to the local addresses, the plan limits and the delivery turned off', () => {
        expect(parseNoticesConfig({})).toEqual({
            PUBLIC_API_URL: 'http://localhost:3333',
            APP_URL: 'http://localhost:5173',
            NOTICES_DEV_ROUTES: false,
            center: {
                enabled: false,
                maxLines: 3,
                maxPerDay: 1,
                maxPerWeek: 3,
                windowStartHour: 9,
                windowEndHour: 21,
                waitMinutes: 10,
                retentionDays: 90
            },
            whatsapp: { enabled: false, maxTemplatesPerMonth: 12 }
        });
    });

    it('turns the WhatsApp channel on only with its own flag', () => {
        expect(parseNoticesConfig({ NOTICES_DELIVERY_ENABLED: 'true' }).whatsapp.enabled).toBe(false);
        expect(parseNoticesConfig({ NOTICES_WHATSAPP_ENABLED: 'true', NOTICES_WHATSAPP_MAX_TEMPLATES_MONTH: '0' }).whatsapp).toEqual({
            enabled: true,
            maxTemplatesPerMonth: 0
        });
    });

    it('drops the trailing slash and treats a blank value as unset', () => {
        expect(
            parseNoticesConfig({ PUBLIC_API_URL: 'https://api.vera.example/', APP_URL: '  ', NOTICES_DELIVERY_ENABLED: ' ' })
        ).toMatchObject({
            PUBLIC_API_URL: 'https://api.vera.example',
            APP_URL: 'http://localhost:5173',
            center: { enabled: false }
        });
    });

    it('turns the delivery on only with the explicit flag and the dev route only in the local environment', () => {
        const parsed: NoticesSettings = parseNoticesConfig({
            NOTICES_DELIVERY_ENABLED: 'true',
            IS_LOCAL: 'true',
            NOTICES_WINDOW_START_HOUR: '0',
            NOTICES_WINDOW_END_HOUR: '24'
        });
        expect(parsed.center).toMatchObject({ enabled: true, windowStartHour: 0, windowEndHour: 24 });
        expect(parsed.NOTICES_DEV_ROUTES).toBe(true);
    });

    it('refuses a window that closes before it opens and an unknown flag value', () => {
        expect(() => parseNoticesConfig({ NOTICES_WINDOW_START_HOUR: '21', NOTICES_WINDOW_END_HOUR: '9' })).toThrow();
        expect(() => parseNoticesConfig({ NOTICES_DELIVERY_ENABLED: 'sim' })).toThrow();
    });
});
