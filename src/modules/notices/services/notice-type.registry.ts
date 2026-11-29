import { Injectable } from '@nestjs/common';
import { compareCodeUnits } from '../../../shared/utils/compare-code-units';
import { NoticeTypeWithoutLineError, UnknownNoticeTypeError } from '../domain/notices.errors';
import { NoticeLineRenderer, NoticeTypeDefinition } from '../domain/notices.types';

export type { NoticeData, NoticeGroup, NoticeLine, NoticeTypeDefinition } from '../domain/notices.types';

@Injectable()
export class NoticeTypeRegistry {
    private readonly definitions: Map<string, NoticeTypeDefinition> = new Map();

    public register(definition: NoticeTypeDefinition): void {
        this.definitions.set(definition.type, definition);
    }

    public require(type: string): NoticeTypeDefinition {
        const definition: NoticeTypeDefinition | undefined = this.definitions.get(type);
        if (definition === undefined) {
            throw new UnknownNoticeTypeError(type);
        }
        return definition;
    }

    public requireLine(type: string): NoticeLineRenderer {
        const line: NoticeLineRenderer | undefined = this.require(type).line;
        if (line === undefined) {
            throw new NoticeTypeWithoutLineError(type);
        }
        return line;
    }

    public lineOf(type: string): NoticeLineRenderer | null {
        return this.definitions.get(type)?.line ?? null;
    }

    public has(type: string): boolean {
        return this.definitions.has(type);
    }

    public types(): string[] {
        return [...this.definitions.keys()].sort(compareCodeUnits);
    }
}
