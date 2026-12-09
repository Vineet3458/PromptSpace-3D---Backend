import { env } from "../../config/env.js";
import { emitJobStatusUpdate } from "../../sockets/jobSocket.js";
import { AppError } from "../../utils/appError.js";
import { generateValidatedScenePlan } from "../ai/ai.service.js";
import type { ScenePlanRequestDto, ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";
import {
  createUnrecoverableJobError,
  generationQueueManager,
  type JobAttemptContext,
  type QueueRuntimeOptions
} from "./job.queue.js";
import {
  clearMemoryJobs,
  createJobRecord,
  findActiveDuplicateJob,
  findJobById,
  listJobsForOwner,
  updateJobRecord
} from "./job.repository.js";
import {
  ACTIVE_JOB_STATUSES,
  computeJobDedupKey,
  createGenerationJobId,
  sanitizeJobError,
  type EnqueueGenerationJobDto,
  type GenerationJobDto
} from "./job.schemas.js";

export type JobPlanRunner = (request: ScenePlanRequestDto) => Promise<ScenePlanResponseDto>;

export interface JobServiceInitOptions extends QueueRuntimeOptions {
  timeoutMs?: number;
  planRunner?: JobPlanRunner;
}

const NON_RETRYABLE_CODES = new Set([
  "AI_PLAN_TARGET_LOCKED",
  "AI_PLAN_UNSAFE_PAYLOAD",
  "AI_PLAN_INVALID_REFERENCE",
  "JOB_CANCELLED"
]);

const jobPayloads = new Map<string, ScenePlanRequestDto>();
const cancelledJobIds = new Set<string>();
const inFlightControllers = new Map<string, AbortController>();

let configuredTimeoutMs = env.JOB_TIMEOUT_MS;
let configuredMaxAttempts = env.JOB_ATTEMPTS;
let configuredPlanRunner: JobPlanRunner = (request) => generateValidatedScenePlan(request);

async function runWithTimeoutAndAbort<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  controller: AbortController
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      const timeoutError = new Error(
        `Generation job timed out after ${Math.round(timeoutMs / 1000)}s.`
      );
      timeoutError.name = "TimeoutError";
      reject(timeoutError);
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const cancelError = new Error("Generation job was cancelled.");
      cancelError.name = "AbortError";
      reject(cancelError);
    };

    if (controller.signal.aborted) {
      onAbort();
      return;
    }
    controller.signal.addEventListener("abort", onAbort, { once: true });

    work().then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

async function processGenerationAttempt(context: JobAttemptContext): Promise<void> {
  const { jobId, ownerKey, attempt, maxAttempts } = context;
  if (cancelledJobIds.has(jobId)) {
    throw createUnrecoverableJobError("Job cancelled before attempt execution.");
  }

  const stored = await findJobById(jobId);
  if (!stored || stored.dto.status === "cancelled") {
    throw createUnrecoverableJobError("Job record missing or already cancelled.");
  }

  const request = context.request ?? jobPayloads.get(jobId);
  if (!request) {
    const failed = await updateJobRecord(jobId, {
      status: "failed",
      progress: 100,
      stage: "Generation payload missing",
      errorCode: "JOB_PAYLOAD_MISSING",
      errorSummary: "Job payload could not be restored. Please resubmit your prompt.",
      completedAt: new Date()
    });
    if (failed) emitJobStatusUpdate(ownerKey, failed.dto);
    throw createUnrecoverableJobError("Job payload unavailable.");
  }

  const providerLabel =
    stored.dto.provider === "ollama" ? `Ollama (${env.OLLAMA_MODEL})` : "Local Heuristic";
  const processingUpdate = await updateJobRecord(jobId, {
    status: "processing",
    attempt,
    progress: 30,
    stage:
      attempt > 1
        ? `Retrying generation (attempt ${attempt}/${maxAttempts}) with ${providerLabel}...`
        : `Interpreting prompt with ${providerLabel}...`,
    ...(attempt === 1 ? { startedAt: new Date() } : {})
  });
  if (processingUpdate) {
    emitJobStatusUpdate(ownerKey, processingUpdate.dto);
  }

  const controller = new AbortController();
  inFlightControllers.set(jobId, controller);

  try {
    const midUpdate = await updateJobRecord(jobId, {
      progress: 65,
      stage: "Validating structured 3D scene instructions..."
    });
    if (midUpdate) {
      emitJobStatusUpdate(ownerKey, midUpdate.dto);
    }

    const result = await runWithTimeoutAndAbort(
      () => configuredPlanRunner(request),
      stored.dto.timeoutMs,
      controller
    );

    if (cancelledJobIds.has(jobId)) {
      throw createUnrecoverableJobError("Job cancelled while waiting for AI response.");
    }

    const doneUpdate = await updateJobRecord(jobId, {
      status: "succeeded",
      provider: result.provider,
      progress: 100,
      stage:
        result.status === "needs_clarification"
          ? "Clarification needed from user"
          : "Scene plan ready to apply",
      result,
      completedAt: new Date()
    });
    if (doneUpdate) {
      emitJobStatusUpdate(ownerKey, doneUpdate.dto);
    }
    jobPayloads.delete(jobId);
  } catch (error) {
    if (cancelledJobIds.has(jobId) || (error instanceof Error && error.name === "AbortError")) {
      const latest = await findJobById(jobId);
      if (latest && latest.dto.status !== "cancelled") {
        const cancelUpdate = await updateJobRecord(jobId, {
          status: "cancelled",
          stage: "Cancelled by user",
          errorCode: "JOB_CANCELLED",
          errorSummary: "Generation job was cancelled before completion.",
          cancelledAt: new Date(),
          completedAt: new Date()
        });
        if (cancelUpdate) emitJobStatusUpdate(ownerKey, cancelUpdate.dto);
      }
      jobPayloads.delete(jobId);
      throw createUnrecoverableJobError("Job cancelled.");
    }

    const sanitized = sanitizeJobError(error);
    const nonRetryable = NON_RETRYABLE_CODES.has(sanitized.code);

    if (!nonRetryable && attempt < maxAttempts) {
      const retryStage = `Attempt ${attempt} failed (${sanitized.summary}); scheduling retry ${attempt + 1}/${maxAttempts}...`;
      const retryUpdate = await updateJobRecord(jobId, {
        status: "queued",
        progress: 15,
        stage: retryStage,
        errorCode: sanitized.code,
        errorSummary: sanitized.summary
      });
      if (retryUpdate) {
        emitJobStatusUpdate(ownerKey, retryUpdate.dto);
      }
      throw error instanceof Error ? error : new Error(sanitized.summary);
    }

    const failedUpdate = await updateJobRecord(jobId, {
      status: "failed",
      progress: 100,
      stage: "Generation failed",
      errorCode: sanitized.code,
      errorSummary: sanitized.summary,
      completedAt: new Date()
    });
    if (failedUpdate) {
      emitJobStatusUpdate(ownerKey, failedUpdate.dto);
    }
    jobPayloads.delete(jobId);

    if (nonRetryable) {
      throw createUnrecoverableJobError(sanitized.summary);
    }
    throw error instanceof Error ? error : new Error(sanitized.summary);
  } finally {
    inFlightControllers.delete(jobId);
  }
}

export async function initGenerationJobs(
  options: JobServiceInitOptions = {}
): Promise<"bullmq" | "memory"> {
  configuredTimeoutMs = options.timeoutMs ?? env.JOB_TIMEOUT_MS;
  configuredMaxAttempts = options.attempts ?? env.JOB_ATTEMPTS;
  configuredPlanRunner = options.planRunner ?? ((request) => generateValidatedScenePlan(request));

  cancelledJobIds.clear();
  for (const controller of inFlightControllers.values()) {
    controller.abort();
  }
  inFlightControllers.clear();
  jobPayloads.clear();

  return generationQueueManager.initialize(processGenerationAttempt, options);
}

export async function shutdownGenerationJobs(): Promise<void> {
  for (const controller of inFlightControllers.values()) {
    controller.abort();
  }
  inFlightControllers.clear();
  jobPayloads.clear();
  cancelledJobIds.clear();
  await generationQueueManager.shutdown();
}

export function resetGenerationJobStateForTests(): void {
  clearMemoryJobs();
  cancelledJobIds.clear();
  for (const controller of inFlightControllers.values()) {
    controller.abort();
  }
  inFlightControllers.clear();
  jobPayloads.clear();
}

async function ensureQueueInitialized(): Promise<void> {
  if (!generationQueueManager.isInitialized()) {
    await initGenerationJobs();
  }
}

export function getJobQueueHealth(): {
  queueBackend: "bullmq" | "memory";
  initialized: boolean;
  maxAttempts: number;
  timeoutMs: number;
} {
  return {
    queueBackend: generationQueueManager.getBackend(),
    initialized: generationQueueManager.isInitialized(),
    maxAttempts: configuredMaxAttempts,
    timeoutMs: configuredTimeoutMs
  };
}

export async function enqueueGenerationJob(
  ownerKey: string,
  input: EnqueueGenerationJobDto
): Promise<{ job: GenerationJobDto; deduplicated: boolean }> {
  await ensureQueueInitialized();

  const dedupKey = computeJobDedupKey({
    ownerKey,
    sceneId: input.sceneContext.sceneId,
    kind: input.kind,
    prompt: input.prompt,
    preferredProvider: input.preferredProvider
  });

  const existingDuplicate = await findActiveDuplicateJob(ownerKey, dedupKey);
  if (existingDuplicate) {
    return { job: existingDuplicate, deduplicated: true };
  }

  const chosenProvider = input.preferredProvider ?? env.AI_PROVIDER;
  const jobId = createGenerationJobId();
  const planRequest: ScenePlanRequestDto = {
    prompt: input.prompt,
    preferredProvider: input.preferredProvider,
    sceneContext: input.sceneContext
  };

  const created = await createJobRecord({
    jobId,
    ownerKey,
    sceneId: input.sceneContext.sceneId,
    dedupKey,
    kind: input.kind,
    prompt: input.prompt,
    provider: chosenProvider === "ollama" ? "ollama" : "local-heuristic",
    queueBackend: generationQueueManager.getBackend(),
    maxAttempts: configuredMaxAttempts,
    timeoutMs: configuredTimeoutMs
  });

  jobPayloads.set(jobId, planRequest);
  emitJobStatusUpdate(ownerKey, created);

  await generationQueueManager.enqueue({
    jobId,
    ownerKey,
    request: planRequest
  });

  return { job: created, deduplicated: false };
}

export async function getGenerationJobForOwner(
  ownerKey: string,
  jobId: string
): Promise<GenerationJobDto> {
  const stored = await findJobById(jobId);
  if (!stored) {
    throw new AppError(404, "JOB_NOT_FOUND", "Generation job was not found.");
  }
  if (stored.ownerKey !== ownerKey) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to access this job.");
  }
  return stored.dto;
}

export async function listGenerationJobsForOwner(
  ownerKey: string,
  sceneId?: string,
  limit = 15
): Promise<GenerationJobDto[]> {
  return listJobsForOwner(ownerKey, sceneId, limit);
}

export async function cancelGenerationJobForOwner(
  ownerKey: string,
  jobId: string
): Promise<GenerationJobDto> {
  await ensureQueueInitialized();
  const stored = await findJobById(jobId);
  if (!stored) {
    throw new AppError(404, "JOB_NOT_FOUND", "Generation job was not found.");
  }
  if (stored.ownerKey !== ownerKey) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to cancel this job.");
  }

  if (!ACTIVE_JOB_STATUSES.has(stored.dto.status)) {
    return stored.dto;
  }

  cancelledJobIds.add(jobId);
  inFlightControllers.get(jobId)?.abort();
  await generationQueueManager.cancelQueued(jobId);

  const updated = await updateJobRecord(jobId, {
    status: "cancelled",
    stage: "Cancelled by user",
    errorCode: "JOB_CANCELLED",
    errorSummary: "Generation job was cancelled before completion.",
    cancelledAt: new Date(),
    completedAt: new Date()
  });

  const dto = updated ? updated.dto : stored.dto;
  emitJobStatusUpdate(ownerKey, dto);
  jobPayloads.delete(jobId);
  return dto;
}
