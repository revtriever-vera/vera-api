import { afterAll, afterEach, beforeAll, describe, expect, it, inject } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { AppModule } from '../../src/app.module';
import { isolateRedisForWorker } from './support/queue';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';

const MALVO_ENV_KEYS: readonly string[] = ['MALVO_DRIVER', 'MALVO_CLIENT_ID', 'MALVO_CLIENT_SECRET', 'MALVO_WEBHOOK_SECRET'];

function restoreEnv(snapshot: ReadonlyMap<string, string | undefined>): void {
    for (const [key, value] of snapshot.entries()) {
        if (value === undefined) {
            Reflect.deleteProperty(process.env, key);
            continue;
        }
        process.env[key] = value;
    }
}

describe('application bootstrap', () => {
    const savedEnv: Map<string, string | undefined> = new Map<string, string | undefined>();
    let app: INestApplication | null = null;
    let database: IsolatedDatabase;

    beforeAll(async () => {
        for (const key of MALVO_ENV_KEYS) {
            savedEnv.set(key, process.env[key]);
        }
        database = await createIsolatedDatabase('bootstrap');
        process.env['DATABASE_URL'] = database.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        process.env['MALVO_DRIVER'] = 'mock';
    });

    afterEach(async () => {
        await app?.close();
        app = null;
    });

    afterAll(async () => {
        try {
            await database.drop();
        } finally {
            restoreEnv(savedEnv);
        }
    });

    it('resolves every dependency in the module graph, which no other test does', async () => {
        process.env['MALVO_DRIVER'] = 'mock';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = testing.createNestApplication();

        await expect(app.init()).resolves.toBeDefined();
    });

    it('sobe com MALVO_DRIVER=off sem credenciais da Malvo', async () => {
        process.env['MALVO_DRIVER'] = 'off';
        process.env['MALVO_CLIENT_ID'] = '';
        process.env['MALVO_CLIENT_SECRET'] = '';
        process.env['MALVO_WEBHOOK_SECRET'] = '';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = testing.createNestApplication();

        await expect(app.init()).resolves.toBeDefined();
    });

    it('recusa subir com MALVO_DRIVER=live sem credenciais obrigatórias e cita só o nome da variável', async () => {
        process.env['MALVO_DRIVER'] = 'live';
        process.env['MALVO_CLIENT_ID'] = '';
        process.env['MALVO_CLIENT_SECRET'] = 'vera-sentinel-live-secret';
        process.env['MALVO_WEBHOOK_SECRET'] = 'whsec_vera-sentinel-webhook';

        let caught: unknown = null;
        try {
            await Test.createTestingModule({ imports: [AppModule] }).compile();
        } catch (error: unknown) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(Error);
        const message: string = (caught as Error).message;
        expect(message).toContain('MALVO_CLIENT_ID');
        expect(message).not.toContain('vera-sentinel');
    });

    it('sobe com MALVO_DRIVER=live quando todas as credenciais estão definidas, sem chamar rede', async () => {
        process.env['MALVO_DRIVER'] = 'live';
        process.env['MALVO_CLIENT_ID'] = '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6';
        process.env['MALVO_CLIENT_SECRET'] = 'vera-live-client-secret-placeholder';
        process.env['MALVO_WEBHOOK_SECRET'] = 'whsec_vera_live_webhook_placeholder';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
        app = testing.createNestApplication();

        await expect(app.init()).resolves.toBeDefined();
    });
});
