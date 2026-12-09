import { Job, Queue, UnrecoverableError, Worker, type ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../../config/env.js";

import type { ScenePlanRequestDto } from "../ai/scenePlan.schemas.js";
import type { Generation3dMode } from "../generation3d/providers/model3dProvider.js";

export type QueuedJobTaskPayload =
  | {
      kind: "ai-scene-plan";
      planRequest: ScenePlanRequestDto;
    }
  | {
      kind: "generate-3d-asset";
      mode: Generation3dMode;
      prompt: string;
      sceneId: string;
      imageDataUrl?: string;
    };

export interface EnqueuedJobPayload {
  jobId: string;
  ownerKey: string;
  task?: QueuedJobTaskPayload;
}

export interface JobAttemptContext {
  jobId: string;
  ownerKey: string;
  task?: QueuedJobTaskPayload;
  attempt: number;
  maxAttempts: number;
}

export type JobProcessorFn = (context: JobAttemptContext) => Promise<void>;

export interface UnrecoverableJobSignal {
  isUnrecoverable: true;
  message: string;
}

export function createUnrecoverableJobError(message: string): Error {
  return new UnrecoverableError(message);
}

const QUEUE_NAME = "promptspace-generation";

function parseRedisConnectionOptions(redisUrl: string): ConnectionOptions {
  const parsed = new URL(redisUrl);
  const dbText = parsed.pathname.replace(/^\//, "");
  const db = dbText ? Number.parseInt(dbText, 10) : undefined;

  return {
    host: parsed.hostname || "127.0.0.1",
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(Number.isFinite(db) ? { db } : {}),
    ...(parsed.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null
  };
}

async function probeRedisConnection(redisUrl: string): Promise<boolean> {
  const probe = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 1500,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null
  });
  // Silence async socket error emissions while probing availability.
  probe.on("error", () => {});

  try {
    await probe.connect();
    const pong = await probe.ping();
    return pong === "PONG";
  } catch {
    return false;
  } finally {
    try {
      await probe.quit();
    } catch {
      probe.disconnect();
    }
  }
}

export interface QueueRuntimeOptions {
  redisUrl?: string;
  mode?: "auto" | "bullmq" | "memory";
  attempts?: number;
  backoffMs?: number;
}

export class GenerationQueueManager {
  private backend: "bullmq" | "memory" = "memory";
  private bullQueue: Queue<EnqueuedJobPayload> | null = null;
  private bullWorker: Worker<EnqueuedJobPayload> | null = null;
  private processor: JobProcessorFn | null = null;
  private memoryTimers = new Map<string, NodeJS.Timeout>();
  private initialized = false;
  private attempts = env.JOB_ATTEMPTS;
  private backoffMs = env.JOB_BACKOFF_MS;

  getBackend(): "bullmq" | "memory" {
    return this.backend;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  async initialize(
    processor: JobProcessorFn,
    options: QueueRuntimeOptions = {}
  ): Promise<"bullmq" | "memory"> {
    if (this.initialized) {
      await this.shutdown();
    }

    this.processor = processor;
    this.attempts = options.attempts ?? env.JOB_ATTEMPTS;
    this.backoffMs = options.backoffMs ?? env.JOB_BACKOFF_MS;

    const mode = options.mode ?? env.JOB_QUEUE_MODE;
    const redisUrl = (options.redisUrl ?? env.REDIS_URL)?.trim();

    if (mode !== "memory" && redisUrl) {
      const reachable = await probeRedisConnection(redisUrl);
      if (reachable) {
        const connection = parseRedisConnectionOptions(redisUrl);
        this.bullQueue = new Queue<EnqueuedJobPayload>(QUEUE_NAME, {
          connection,
          defaultJobOptions: {
            attempts: this.attempts,
            backoff: {
              type: "exponential",
              delay: this.backoffMs
            },
            removeOnComplete: 100,
            removeOnFail: 100
          }
        });
        this.bullQueue.on("error", (err) => {
          console.warn(`[jobs] BullMQ queue error: ${err.message}`);
        });

        this.bullWorker = new Worker<EnqueuedJobPayload>(
          QUEUE_NAME,
          async (job: Job<EnqueuedJobPayload>) => {
            if (!this.processor) return;
            const maxAttempts = job.opts.attempts ?? this.attempts;
            const attempt = job.attemptsMade + 1;
            await this.processor({
              jobId: job.data.jobId,
              ownerKey: job.data.ownerKey,
              task: job.data.task,
              attempt,
              maxAttempts
            });
          },
          {
            connection,
            concurrency: 2
          }
        );
        this.bullWorker.on("error", (err) => {
          console.warn(`[jobs] BullMQ worker error: ${err.message}`);
        });

        await this.bullWorker.waitUntilReady();
        this.backend = "bullmq";
        this.initialized = true;
        return "bullmq";
      }

      if (mode === "bullmq") {
        throw new Error("BullMQ strict mode requested, but Redis is unreachable.");
      }

      console.warn(
        "[jobs] Redis unavailable; using local in-process async queue fallback until Redis is started."
      );
    }

    this.backend = "memory";
    this.initialized = true;
    return "memory";
  }

  async enqueue(payload: EnqueuedJobPayload): Promise<void> {
    if (!this.initialized || !this.processor) {
      throw new Error("GenerationQueueManager is not initialized.");
    }

    if (this.backend === "bullmq" && this.bullQueue) {
      await this.bullQueue.add("generate-scene-plan", payload, {
        jobId: payload.jobId
      });
      return;
    }

    this.scheduleMemoryAttempt(payload, 1, 10);
  }

  private scheduleMemoryAttempt(
    payload: EnqueuedJobPayload,
    attempt: number,
    delayMs: number
  ): void {
    const timer = setTimeout(async () => {
      this.memoryTimers.delete(payload.jobId);
      if (!this.processor) return;

      try {
        await this.processor({
          jobId: payload.jobId,
          ownerKey: payload.ownerKey,
          task: payload.task,
          attempt,
          maxAttempts: this.attempts
        });
      } catch (error) {
        if (error instanceof UnrecoverableError || attempt >= this.attempts) {
          return;
        }
        const retryDelay = Math.min(10000, this.backoffMs * Math.pow(2, attempt - 1));
        this.scheduleMemoryAttempt(payload, attempt + 1, retryDelay);
      }
    }, delayMs);

    this.memoryTimers.set(payload.jobId, timer);
  }

  async cancelQueued(jobId: string): Promise<void> {
    const pendingTimer = this.memoryTimers.get(jobId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.memoryTimers.delete(jobId);
    }

    if (this.backend === "bullmq" && this.bullQueue) {
      try {
        const bullJob = await this.bullQueue.getJob(jobId);
        if (bullJob) {
          await bullJob.remove();
        }
      } catch {
        // Job may already be locked/processing; worker checks active cancellation state cleanly.
      }
    }
  }

  async shutdown(): Promise<void> {
    for (const timer of this.memoryTimers.values()) {
      clearTimeout(timer);
    }
    this.memoryTimers.clear();

    if (this.bullWorker) {
      await this.bullWorker.close();
      this.bullWorker = null;
    }
    if (this.bullQueue) {
      await this.bullQueue.close();
      this.bullQueue = null;
    }
    this.initialized = false;
  }
}

export const generationQueueManager = new GenerationQueueManager();
