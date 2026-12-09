import crypto from "node:crypto";
import { z } from "zod";
import { AppError } from "../../utils/appError.js";
import { scenePlanRequestSchema, type ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";

export const JOB_STATUSES = ["queued", "processing", "succeeded", "failed", "cancelled"] as const;
export type GenerationJobStatus = (typeof JOB_STATUSES)[number];

export const ACTIVE_JOB_STATUSES: ReadonlySet<GenerationJobStatus> = new Set([
  "queued",
  "processing"
]);

export const JOB_KINDS = ["ai-scene-plan"] as const;
export type GenerationJobKind = (typeof JOB_KINDS)[number];

export const enqueueGenerationJobSchema = z.object({
  kind: z.enum(JOB_KINDS).default("ai-scene-plan"),
  prompt: scenePlanRequestSchema.shape.prompt,
  preferredProvider: scenePlanRequestSchema.shape.preferredProvider,
  sceneContext: scenePlanRequestSchema.shape.sceneContext
});
export type EnqueueGenerationJobDto = z.infer<typeof enqueueGenerationJobSchema>;

export const sceneJobsQuerySchema = z.object({
  sceneId: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(15)
});

export interface GenerationJobDto {
  jobId: string;
  sceneId: string;
  kind: GenerationJobKind;
  prompt: string;
  provider: "local-heuristic" | "ollama";
  queueBackend: "bullmq" | "memory";
  status: GenerationJobStatus;
  progress: number;
  stage: string;
  attempt: number;
  maxAttempts: number;
  timeoutMs: number;
  result?: ScenePlanResponseDto;
  errorSummary?: string;
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
}

export function createGenerationJobId(): string {
  return `job-${crypto.randomBytes(6).toString("hex")}`;
}

export function computeJobDedupKey(input: {
  ownerKey: string;
  sceneId: string;
  kind: GenerationJobKind;
  prompt: string;
  preferredProvider?: "local" | "ollama";
}): string {
  const normalizedPrompt = input.prompt.trim().replace(/\s+/g, " ").toLowerCase();
  const payload = JSON.stringify({
    ownerKey: input.ownerKey,
    sceneId: input.sceneId,
    kind: input.kind,
    prompt: normalizedPrompt,
    preferredProvider: input.preferredProvider ?? "default"
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

const SAFE_APP_ERROR_CODES = new Set([
  "AI_PLAN_TARGET_LOCKED",
  "AI_PLAN_UNSAFE_PAYLOAD",
  "AI_PLAN_INVALID_REFERENCE",
  "AI_PLAN_VALIDATION_FAILED",
  "JOB_TIMEOUT",
  "JOB_CANCELLED",
  "AI_PROVIDER_UNAVAILABLE"
]);

function scrubSensitivePatterns(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/[^\s)]+/gi, "[endpoint]")
    .replace(/(\/[a-zA-Z0-9._-]+){3,}/g, "[path]")
    .trim();
}

/**
 * Produces a concise, user-safe failure code and summary without exposing stack traces,
 * filesystem paths, provider secrets, or internal infrastructure details.
 */
export function sanitizeJobError(error: unknown): { code: string; summary: string } {
  if (error instanceof AppError && SAFE_APP_ERROR_CODES.has(error.code)) {
    const cleaned = scrubSensitivePatterns(error.message);
    return {
      code: error.code,
      summary: cleaned || "Generation request could not be completed safely."
    };
  }

  if (error instanceof Error) {
    if (error.name === "TimeoutError" || /timed?\s*out/i.test(error.message)) {
      return {
        code: "JOB_TIMEOUT",
        summary: "Generation job exceeded its execution time limit and was stopped safely."
      };
    }
    if (error.name === "AbortError" || /cancel/i.test(error.message)) {
      return {
        code: "JOB_CANCELLED",
        summary: "Generation job was cancelled before completion."
      };
    }
  }

  return {
    code: "GENERATION_JOB_FAILED",
    summary: "Scene generation failed safely. Please refine your prompt and try again."
  };
}
