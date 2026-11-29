const PAGE_HEADER_BYTES: number = 27;
const GRANULE_OFFSET: number = 6;
const SERIAL_OFFSET: number = 14;
const SEQUENCE_OFFSET: number = 18;
const SEGMENTS_OFFSET: number = 26;
const OPUS_SAMPLE_RATE: number = 48_000;
const OPUS_PRE_SKIP: number = 312;
const MAX_SEGMENT_BYTES: number = 255;
const BEGIN_OF_STREAM: number = 2;
const END_OF_STREAM: number = 4;
const SYNTHETIC_SERIAL: number = 0x56455241;
const CAPTURE: Uint8Array = new TextEncoder().encode('OggS');
const OPUS_TAGS: Uint8Array = new TextEncoder().encode('OpusTags\u0004\u0000\u0000\u0000vera\u0000\u0000\u0000\u0000');

function isPageAt(bytes: Uint8Array, index: number): boolean {
    return (
        bytes[index] === CAPTURE[0] &&
        bytes[index + 1] === CAPTURE[1] &&
        bytes[index + 2] === CAPTURE[2] &&
        bytes[index + 3] === CAPTURE[3] &&
        bytes[index + 4] === 0
    );
}

function granuleAt(bytes: Uint8Array, index: number): bigint | null {
    if (!isPageAt(bytes, index)) {
        return null;
    }
    const granule: bigint = new DataView(bytes.buffer, bytes.byteOffset + index + GRANULE_OFFSET, 8).getBigInt64(0, true);
    return granule > 0n ? granule : null;
}

export function oggDurationSeconds(bytes: Uint8Array): number | null {
    for (let index: number = bytes.length - PAGE_HEADER_BYTES; index >= 0; index -= 1) {
        const granule: bigint | null = granuleAt(bytes, index);
        if (granule !== null) {
            return Number(granule) / OPUS_SAMPLE_RATE;
        }
    }
    return null;
}

function pageOf(headerType: number, granule: bigint, sequence: number, data: Uint8Array): Uint8Array {
    const length: number = Math.min(data.length, MAX_SEGMENT_BYTES - 1);
    const page: Uint8Array = new Uint8Array(PAGE_HEADER_BYTES + 1 + length);
    const view: DataView = new DataView(page.buffer);
    page.set(CAPTURE, 0);
    view.setUint8(5, headerType);
    view.setBigInt64(GRANULE_OFFSET, granule, true);
    view.setUint32(SERIAL_OFFSET, SYNTHETIC_SERIAL, true);
    view.setUint32(SEQUENCE_OFFSET, sequence, true);
    view.setUint8(SEGMENTS_OFFSET, 1);
    view.setUint8(PAGE_HEADER_BYTES, length);
    page.set(data.subarray(0, length), PAGE_HEADER_BYTES + 1);
    return page;
}

function opusHead(): Uint8Array {
    const head: Uint8Array = new Uint8Array(19);
    const view: DataView = new DataView(head.buffer);
    head.set(new TextEncoder().encode('OpusHead'), 0);
    view.setUint8(8, 1);
    view.setUint8(9, 1);
    view.setUint16(10, OPUS_PRE_SKIP, true);
    view.setUint32(12, OPUS_SAMPLE_RATE, true);
    return head;
}

/** Silent Ogg/Opus container with the given duration, for the dev inbound route and tests; `seed` makes each one unique. */
export function syntheticVoiceNote(seconds: number, seed: Uint8Array): Uint8Array {
    const pages: Uint8Array[] = [
        pageOf(BEGIN_OF_STREAM, 0n, 0, opusHead()),
        pageOf(0, 0n, 1, OPUS_TAGS),
        pageOf(END_OF_STREAM, BigInt(Math.round(seconds * OPUS_SAMPLE_RATE)), 2, seed)
    ];
    const note: Uint8Array = new Uint8Array(pages.reduce((total: number, page: Uint8Array): number => total + page.length, 0));
    let offset: number = 0;
    for (const page of pages) {
        note.set(page, offset);
        offset += page.length;
    }
    return note;
}
