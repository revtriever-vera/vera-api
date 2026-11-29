import { ExecutionContext } from '@nestjs/common';
import { AppContext } from '../context/app-context.port';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { RateLimitOptions, RateLimitSubject } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { ThrottleService } from './throttle.service';

function contextWith(
    body: Record<string, unknown>,
    params: Record<string, string>,
    ip: string,
    headers: Record<string, string> = {}
): ExecutionContext {
    return {
        getHandler: () => (): void => undefined,
        switchToHttp: () => ({ getRequest: () => ({ body, params, ip, headers }) })
    } as unknown as ExecutionContext;
}

function reflectorReturning(options: RateLimitOptions | undefined): Reflector {
    return { get: () => options } as unknown as Reflector;
}

const CONTEXT: AppContext = { getOrNull: () => ({ requestId: 'req-1', companyId: 'company-1' }) } as unknown as AppContext;

function throttleStub(): { throttle: ThrottleService; assertAllowed: ReturnType<typeof vi.fn> } {
    const assertAllowed: ReturnType<typeof vi.fn> = vi.fn();
    return { throttle: { assertAllowed } as unknown as ThrottleService, assertAllowed };
}

describe('RateLimitGuard', () => {
    it('allows the request through when no @RateLimit metadata is present', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(undefined), throttle, CONTEXT);

        await expect(guard.canActivate(contextWith({}, {}, '127.0.0.1'))).resolves.toBe(true);
        expect(assertAllowed).not.toHaveBeenCalled();
    });

    it('allows the request through when identify() finds nothing to key on', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const options: RateLimitOptions = { key: 'login', limit: 5, windowSeconds: 60, identify: () => null };
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(options), throttle, CONTEXT);

        await expect(guard.canActivate(contextWith({}, {}, '127.0.0.1'))).resolves.toBe(true);
        expect(assertAllowed).not.toHaveBeenCalled();
    });

    it('asserts the throttle using the key built from the subject', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const options: RateLimitOptions = {
            key: 'login',
            limit: 5,
            windowSeconds: 60,
            identify: (subject: RateLimitSubject): string | null => subject.body['email'] as string
        };
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(options), throttle, CONTEXT);

        await guard.canActivate(contextWith({ email: 'ana@cliente.com' }, {}, '127.0.0.1'));

        expect(assertAllowed).toHaveBeenCalledWith('login:ana@cliente.com', 5, 60);
    });

    it('exposes the company of the session to identify()', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const options: RateLimitOptions = {
            key: 'catalog-search',
            limit: 60,
            windowSeconds: 60,
            identify: (subject: RateLimitSubject): string | null => subject.companyId ?? null
        };
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(options), throttle, CONTEXT);

        await guard.canActivate(contextWith({}, {}, '127.0.0.1'));

        expect(assertAllowed).toHaveBeenCalledWith('catalog-search:company-1', 60, 60);
    });

    it('keys an IP limit on the real client IP the tunnel forwards, not on the loopback of the task', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const options: RateLimitOptions = {
            key: 'signup-link-lookup',
            limit: 10,
            windowSeconds: 60,
            identify: (subject: RateLimitSubject): string | null => subject.ip
        };
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(options), throttle, CONTEXT);

        await guard.canActivate(contextWith({}, {}, '127.0.0.1', { 'cf-connecting-ip': '203.0.113.7' }));
        await guard.canActivate(contextWith({}, {}, '127.0.0.1', { 'cf-connecting-ip': '198.51.100.9' }));

        expect(assertAllowed).toHaveBeenNthCalledWith(1, 'signup-link-lookup:203.0.113.7', 10, 60);
        expect(assertAllowed).toHaveBeenNthCalledWith(2, 'signup-link-lookup:198.51.100.9', 10, 60);
    });

    it('ignores a forged Cloudflare header that did not come through the tunnel', async () => {
        const { throttle, assertAllowed } = throttleStub();
        const options: RateLimitOptions = {
            key: 'signup-link-lookup',
            limit: 10,
            windowSeconds: 60,
            identify: (subject: RateLimitSubject): string | null => subject.ip
        };
        const guard: RateLimitGuard = new RateLimitGuard(reflectorReturning(options), throttle, CONTEXT);

        await guard.canActivate(contextWith({}, {}, '10.0.0.5', { 'cf-connecting-ip': '203.0.113.7' }));

        expect(assertAllowed).toHaveBeenCalledWith('signup-link-lookup:10.0.0.5', 10, 60);
    });
});
