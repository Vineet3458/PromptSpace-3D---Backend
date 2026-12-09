import mongoose, { Schema, type InferSchemaType } from "mongoose";
import type { ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";
import type { Generated3dAssetDto } from "../generation3d/generation3d.model.js";
import { JOB_KINDS, JOB_PROVIDERS, JOB_STATUSES, type GenerationJobDto } from "./job.schemas.js";

const generationJobSchema = new Schema(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true
    },
    ownerKey: {
      type: String,
      required: true,
      index: true,
      trim: true
    },
    sceneId: {
      type: String,
      required: true,
      index: true,
      trim: true
    },
    dedupKey: {
      type: String,
      required: true,
      index: true,
      trim: true
    },
    kind: {
      type: String,
      enum: JOB_KINDS,
      required: true
    },
    prompt: {
      type: String,
      required: true,
      maxlength: 1000
    },
    provider: {
      type: String,
      enum: JOB_PROVIDERS,
      required: true
    },
    queueBackend: {
      type: String,
      enum: ["bullmq", "memory"],
      required: true
    },
    status: {
      type: String,
      enum: JOB_STATUSES,
      required: true,
      default: "queued"
    },
    progress: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: 0
    },
    stage: {
      type: String,
      required: true,
      maxlength: 240
    },
    attempt: {
      type: Number,
      required: true,
      min: 1,
      default: 1
    },
    maxAttempts: {
      type: Number,
      required: true,
      min: 1,
      default: 2
    },
    timeoutMs: {
      type: Number,
      required: true,
      min: 1000
    },
    result: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    generatedAsset: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    errorSummary: {
      type: String,
      maxlength: 500,
      default: undefined
    },
    errorCode: {
      type: String,
      maxlength: 80,
      default: undefined
    },
    startedAt: {
      type: Date,
      default: undefined
    },
    completedAt: {
      type: Date,
      default: undefined
    },
    cancelledAt: {
      type: Date,
      default: undefined
    }
  },
  {
    timestamps: true
  }
);

generationJobSchema.index({ ownerKey: 1, sceneId: 1, createdAt: -1 });
generationJobSchema.index({ ownerKey: 1, dedupKey: 1, status: 1 });

export type GenerationJobDocument = InferSchemaType<typeof generationJobSchema>;

export const GenerationJobModel =
  (mongoose.models.GenerationJob as mongoose.Model<GenerationJobDocument> | undefined) ??
  mongoose.model<GenerationJobDocument>("GenerationJob", generationJobSchema);

export function toGenerationJobDto(doc: GenerationJobDocument): GenerationJobDto {
  return {
    jobId: doc.jobId,
    sceneId: doc.sceneId,
    kind: doc.kind,
    prompt: doc.prompt,
    provider: doc.provider,
    queueBackend: doc.queueBackend,
    status: doc.status,
    progress: doc.progress,
    stage: doc.stage,
    attempt: doc.attempt,
    maxAttempts: doc.maxAttempts,
    timeoutMs: doc.timeoutMs,
    ...(doc.result ? { result: doc.result as ScenePlanResponseDto } : {}),
    ...(doc.generatedAsset ? { generatedAsset: doc.generatedAsset as Generated3dAssetDto } : {}),
    ...(doc.errorSummary ? { errorSummary: doc.errorSummary } : {}),
    ...(doc.errorCode ? { errorCode: doc.errorCode } : {}),
    createdAt:
      doc.createdAt instanceof Date ? doc.createdAt.toISOString() : new Date().toISOString(),
    updatedAt:
      doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : new Date().toISOString(),
    ...(doc.startedAt ? { startedAt: doc.startedAt.toISOString() } : {}),
    ...(doc.completedAt ? { completedAt: doc.completedAt.toISOString() } : {}),
    ...(doc.cancelledAt ? { cancelledAt: doc.cancelledAt.toISOString() } : {})
  };
}
