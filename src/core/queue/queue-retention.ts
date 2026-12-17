import type { DefaultJobOptions, QueueOptions } from 'bullmq';

const SECONDS_PER_DAY: number = 24 * 60 * 60;

const COMPLETED_RETENTION_SECONDS: number = 10 * 60;
const RETAINED_JOBS_CAP: number = 1000;
const FAILED_RETENTION_SECONDS: number = 7 * SECONDS_PER_DAY;
const FAILED_JOBS_CAP: number = 5000;
const EVENTS_STREAM_MAX_LEN: number = 200;

export const SCHEDULED_JOB_RETENTION: Pick<DefaultJobOptions, 'removeOnComplete' | 'removeOnFail'> = {
    removeOnComplete: { age: COMPLETED_RETENTION_SECONDS, count: RETAINED_JOBS_CAP },
    removeOnFail: { age: FAILED_RETENTION_SECONDS, count: RETAINED_JOBS_CAP }
};

export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
    removeOnComplete: { age: COMPLETED_RETENTION_SECONDS, count: RETAINED_JOBS_CAP },
    removeOnFail: { age: FAILED_RETENTION_SECONDS, count: FAILED_JOBS_CAP }
};

/** Caps BullMQ's internal `<queue>:events` stream (default 10,000 entries ≈ 1.5 MiB per queue); nothing consumes `QueueEvents`. */
export const QUEUE_STREAMS_OPTIONS: NonNullable<QueueOptions['streams']> = {
    events: { maxLen: EVENTS_STREAM_MAX_LEN }
};
