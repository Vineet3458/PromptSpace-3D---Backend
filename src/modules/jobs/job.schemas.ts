import crypto from "node:crypto";
import { z } from "zod";
import { AppError } from "../../utils/appError.js";
import { scenePlanRequestSchema, type ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";
import type { Generated3dAssetDto } from "../generation3d/generation3d.model.js";

export const JOB_STATUSES = ["queued", "processing", "succeeded", "failed", "cancelled"] as const;
export type GenerationJobStatus = (typeof JOB_STATUSES)[number];

export const ACTIVE_JOB_STATUSES: ReadonlySet<GenerationJobStatus> = new Set([
  "queued",
  "processing"
]);

export const JOB_KINDS = ["ai-scene-plan", "generate-3d-asset"] as const;
export type GenerationJobKind = (typeof JOB_KINDS)[number];

export const JOB_PROVIDERS = [
  "local-heuristic",
  "ollama",
  "huggingface-gradio",
  "procedural-glb"
] as const;
export type GenerationJobProviderId = (typeof JOB_PROVIDERS)[number];

export const enqueueGenerationJobSchema = z
  .object({
    kind: z.enum(JOB_KINDS).default("ai-scene-plan"),
    prompt: scenePlanRequestSchema.shape.prompt,
    preferredProvider: scenePlanRequestSchema.shape.preferredProvider,
    mode: z.enum(["text-to-3d", "image-to-3d"]).optional(),
    imageDataUrl: z.string().trim().max(5_800_000).optional(),
    sceneContext: scenePlanRequestSchema.shape.sceneContext
  })
  .refine(
    (data) =>
      data.kind !== "generate-3d-asset" ||
      data.mode !== "image-to-3d" ||
      Boolean(data.imageDataUrl),
    {
      message: "A reference image is required for image-to-3d generation.",
      path: ["imageDataUrl"]
    }
  );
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
  provider: GenerationJobProviderId;
  queueBackend: "bullmq" | "memory";
  status: GenerationJobStatus;
  progress: number;
  stage: string;
  attempt: number;
  maxAttempts: number;
  timeoutMs: number;
  result?: ScenePlanResponseDto;
  generatedAsset?: Generated3dAssetDto;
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
  mode?: "text-to-3d" | "image-to-3d";
  imageDataUrl?: string;
}): string {
  const normalizedPrompt = input.prompt.trim().replace(/\s+/g, " ").toLowerCase();
  const imageHash = input.imageDataUrl
    ? crypto.createHash("sha256").update(input.imageDataUrl).digest("hex").slice(0, 16)
    : "none";
  const payload = JSON.stringify({
    ownerKey: input.ownerKey,
    sceneId: input.sceneId,
    kind: input.kind,
    prompt: normalizedPrompt,
    preferredProvider: input.preferredProvider ?? "default",
    mode: input.mode ?? "default",
    imageHash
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
  "AI_PROVIDER_UNAVAILABLE",
  "INVALID_REFERENCE_IMAGE",
  "REFERENCE_IMAGE_TOO_LARGE",
  "MISSING_REFERENCE_IMAGE",
  "INVALID_GLB_FILE",
  "INVALID_GLB_HEADER",
  "GLB_FILE_TOO_LARGE",
  "HF_QUOTA_EXCEEDED",
  "HF_PROVIDER_UNAVAILABLE",
  "OBJECT_STORAGE_UNAVAILABLE"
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
