import { getDocumentProxy } from 'unpdf';

const PASSWORD_ERROR: string = 'PasswordException';
const PDF_PROBE_TIMEOUT_MS: number = 5000;

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

function timeout(): Promise<never> {
    return new Promise<never>((_resolve: (value: never) => void, reject: (reason: Error) => void): void => {
        setTimeout((): void => {
            reject(new Error('pdf probe timed out'));
        }, PDF_PROBE_TIMEOUT_MS).unref();
    });
}

export async function isPasswordProtectedPdf(bytes: Buffer): Promise<boolean> {
    let document: PdfDocument | null = null;
    try {
        document = await Promise.race([getDocumentProxy(new Uint8Array(bytes)), timeout()]);
        return false;
    } catch (error: unknown) {
        return error instanceof Error && error.name === PASSWORD_ERROR;
    } finally {
        await document?.loadingTask.destroy().catch((): void => undefined);
    }
}
