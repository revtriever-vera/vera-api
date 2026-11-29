import { Injectable } from '@nestjs/common';
import { NoticePreferencesRepository } from '../repositories/notice-preferences.repository';
import { NoticePreference } from './notices.types';
import { INHERITED_DEFAULTS } from './weekly-summary';

function userIdOf(row: NoticePreference): string {
    return row.userId;
}

export function defaultEnabled(type: string, stored: ReadonlyMap<string, boolean>): boolean {
    const inherited: readonly string[] = INHERITED_DEFAULTS[type] ?? [];
    return inherited.length === 0 || !inherited.every((legacy: string): boolean => stored.get(legacy) === false);
}

@Injectable()
export class NoticePreferenceDomain {
    public constructor(private readonly preferences: NoticePreferencesRepository) {}

    public async set(userId: string, type: string, enabled: boolean): Promise<NoticePreference> {
        return this.preferences.set(userId, type, enabled);
    }

    public async enabledTypesOf(userId: string, types: readonly string[]): Promise<Map<string, boolean>> {
        const stored: Map<string, boolean> = new Map(
            (await this.preferences.listOfUser(userId)).map((row: NoticePreference): [string, boolean] => [row.type, row.enabled])
        );
        return new Map(types.map((type: string): [string, boolean] => [type, stored.get(type) ?? defaultEnabled(type, stored)]));
    }

    public async disabledUserIds(type: string): Promise<Set<string>> {
        const inherited: readonly string[] = INHERITED_DEFAULTS[type] ?? [];
        if (inherited.length === 0) {
            return new Set((await this.preferences.listDisabled(type)).map(userIdOf));
        }
        const own: NoticePreference[] = await this.preferences.listOfType(type);
        const decided: Set<string> = new Set(own.map(userIdOf));
        const disabled: Set<string> = new Set(own.filter((row: NoticePreference): boolean => !row.enabled).map(userIdOf));
        for (const userId of await this.offInAll(inherited)) {
            if (!decided.has(userId)) {
                disabled.add(userId);
            }
        }
        return disabled;
    }

    public async listAll(offset: number, limit: number): Promise<NoticePreference[]> {
        return this.preferences.listAll(offset, limit);
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.preferences.removeOfUser(userId);
    }

    private async offInAll(types: readonly string[]): Promise<string[]> {
        const sets: Set<string>[] = [];
        for (const type of types) {
            sets.push(new Set((await this.preferences.listDisabled(type)).map(userIdOf)));
        }
        const [first, ...rest]: Set<string>[] = sets;
        return [...(first ?? [])].filter((userId: string): boolean => rest.every((set: Set<string>): boolean => set.has(userId)));
    }
}
