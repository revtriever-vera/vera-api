import { DelayedError, UnrecoverableError } from 'bullmq';
import { RunningJob } from '../../../../core/queue/queue.types';

export interface RetryDirective {
    readonly retryAfterSeconds: number | null;
    readonly failure: unknown;
}

const MILLISECONDS: number = 1000;

function errorToThrow(failure: unknown, fallbackMessage: string, job: RunningJob | undefined): Error {
    if (failure instanceof DelayedError || failure instanceof UnrecoverableError) {
        return failure;
    }
    const error: Error = failure instanceof Error ? failure : new Error(fallbackMessage);
    if (job !== undefined && job.attemptsStarted >= job.maxAttempts) {
        return new UnrecoverableError(error.message);
    }
    return error;
}

async function applyDirective(directive: RetryDirective, job: RunningJob | undefined, fallbackMessage: string): Promise<void> {
    if (directive.retryAfterSeconds !== null && job !== undefined) {
        const delayUntil: number = Date.now() + directive.retryAfterSeconds * MILLISECONDS;
        if (directive.failure === null) {
            await job.yieldToDelayed(delayUntil);
            throw new DelayedError(fallbackMessage);
        }
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(delayUntil);
            throw new DelayedError(fallbackMessage);
        }
        throw errorToThrow(directive.failure, fallbackMessage, job);
    }
    if (directive.failure !== null) {
        throw errorToThrow(directive.failure, fallbackMessage, job);
    }
}

export async function runWithDirective(
    work: () => Promise<RetryDirective>,
    job: RunningJob | undefined,
    fallbackMessage: string
): Promise<void> {
    let directive: RetryDirective;
    try {
        directive = await work();
    } catch (error: unknown) {
        throw errorToThrow(error, fallbackMessage, job);
    }
    await applyDirective(directive, job, fallbackMessage);
}
