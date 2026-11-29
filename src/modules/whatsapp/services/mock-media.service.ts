import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';

export type MockMedia = { readonly bytes: Uint8Array; readonly mimeType: string };

@Injectable()
export class MockMediaStore {
    private readonly media: Map<string, MockMedia> = new Map<string, MockMedia>();

    public put(bytes: Uint8Array, mimeType: string): string {
        const id: string = `mock-media-${IdUtil.newId()}`;
        this.media.set(id, { bytes, mimeType });
        return id;
    }

    public get(id: string): MockMedia | null {
        return this.media.get(id) ?? null;
    }
}
