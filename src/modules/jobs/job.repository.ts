import { isDatabaseConnected } from "../../config/database.js";
import type { ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";
import type { Generated3dAssetDto } from "../generation3d/generation3d.model.js";
import { GenerationJobModel, toGenerationJobDto } from "./job.model.js";
import type {
  GenerationJobDto,
  GenerationJobKind,
  GenerationJobProviderId,
  GenerationJobStatus
} from "./job.schemas.js";

export interface CreateJobRecordInput {
  jobId: string;
  ownerKey: string;
  sceneId: string;
  dedupKey: string;
  kind: GenerationJobKind;
  prompt: string;
  provider: GenerationJobProviderId;
  queueBackend: "bullmq" | "memory";
  maxAttempts: number;
  timeoutMs: number;
}

export interface UpdateJobRecordPatch {
  provider?: GenerationJobProviderId;
  status?: GenerationJobStatus;
  progress?: number;
  stage?: string;
  attempt?: number;
  result?: ScenePlanResponseDto;
  generatedAsset?: Generated3dAssetDto;
  errorSummary?: string;
  errorCode?: string;
  startedAt?: Date;
  completedAt?: Date;
  cancelledAt?: Date;
}

export interface StoredJobWithOwner {
  ownerKey: string;
  dto: GenerationJobDto;
}

interface MemoryJobEntry {
  ownerKey: string;
  dedupKey: string;
  dto: GenerationJobDto;
}

const memoryJobs = new Map<string, MemoryJobEntry>();

export function clearMemoryJobs(): void {
  memoryJobs.clear();
}

export async function findActiveDuplicateJob(
  ownerKey: string,
  dedupKey: string
): Promise<GenerationJobDto | null> {
  if (isDatabaseConnected()) {
    const existing = await GenerationJobModel.findOne({
      ownerKey,
      dedupKey,
      status: { $in: ["queued", "processing"] }
    })
      .sort({ createdAt: -1 })
      .lean();
    return existing ? toGenerationJobDto(existing) : null;
  }

  for (const entry of memoryJobs.values()) {
    if (
      entry.ownerKey === ownerKey &&
      entry.dedupKey === dedupKey &&
      (entry.dto.status === "queued" || entry.dto.status === "processing")
    ) {
      return { ...entry.dto };
    }
  }
  return null;
}

export async function createJobRecord(input: CreateJobRecordInput): Promise<GenerationJobDto> {
  if (isDatabaseConnected()) {
    const created = await GenerationJobModel.create({
      jobId: input.jobId,
      ownerKey: input.ownerKey,
      sceneId: input.sceneId,
      dedupKey: input.dedupKey,
      kind: input.kind,
      prompt: input.prompt,
      provider: input.provider,
      queueBackend: input.queueBackend,
      status: "queued",
      progress: 5,
      stage: "Queued for generation",
      attempt: 1,
      maxAttempts: input.maxAttempts,
      timeoutMs: input.timeoutMs
    });
    return toGenerationJobDto(created.toObject());
  }

  const now = new Date().toISOString();
  const dto: GenerationJobDto = {
    jobId: input.jobId,
    sceneId: input.sceneId,
    kind: input.kind,
    prompt: input.prompt,
    provider: input.provider,
    queueBackend: input.queueBackend,
    status: "queued",
    progress: 5,
    stage: "Queued for generation",
    attempt: 1,
    maxAttempts: input.maxAttempts,
    timeoutMs: input.timeoutMs,
    createdAt: now,
    updatedAt: now
  };
  memoryJobs.set(input.jobId, {
    ownerKey: input.ownerKey,
    dedupKey: input.dedupKey,
    dto
  });
  return { ...dto };
}

export async function findJobById(jobId: string): Promise<StoredJobWithOwner | null> {
  if (isDatabaseConnected()) {
    const doc = await GenerationJobModel.findOne({ jobId }).lean();
    if (!doc) return null;
    return { ownerKey: doc.ownerKey, dto: toGenerationJobDto(doc) };
  }

  const entry = memoryJobs.get(jobId);
  return entry ? { ownerKey: entry.ownerKey, dto: { ...entry.dto } } : null;
}

export async function listJobsForOwner(
  ownerKey: string,
  sceneId?: string,
  limit = 15
): Promise<GenerationJobDto[]> {
  if (isDatabaseConnected()) {
    const filter = sceneId ? { ownerKey, sceneId } : { ownerKey };
    const docs = await GenerationJobModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(toGenerationJobDto);
  }

  const matches = Array.from(memoryJobs.values())
    .filter((entry) => entry.ownerKey === ownerKey && (!sceneId || entry.dto.sceneId === sceneId))
    .sort((a, b) => b.dto.createdAt.localeCompare(a.dto.createdAt))
    .slice(0, limit)
    .map((entry) => ({ ...entry.dto }));
  return matches;
}

export async function updateJobRecord(
  jobId: string,
  patch: UpdateJobRecordPatch
): Promise<StoredJobWithOwner | null> {
  if (isDatabaseConnected()) {
    const updated = await GenerationJobModel.findOneAndUpdate(
      { jobId },
      { $set: patch },
      { returnDocument: "after" }
    ).lean();
    if (!updated) return null;
    return { ownerKey: updated.ownerKey, dto: toGenerationJobDto(updated) };
  }

  const entry = memoryJobs.get(jobId);
  if (!entry) return null;

  const updatedDto: GenerationJobDto = {
    ...entry.dto,
    ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
    ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
    ...(patch.attempt !== undefined ? { attempt: patch.attempt } : {}),
    ...(patch.result !== undefined ? { result: patch.result } : {}),
    ...(patch.generatedAsset !== undefined ? { generatedAsset: patch.generatedAsset } : {}),
    ...(patch.errorSummary !== undefined ? { errorSummary: patch.errorSummary } : {}),
    ...(patch.errorCode !== undefined ? { errorCode: patch.errorCode } : {}),
    ...(patch.startedAt !== undefined ? { startedAt: patch.startedAt.toISOString() } : {}),
    ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt.toISOString() } : {}),
    ...(patch.cancelledAt !== undefined ? { cancelledAt: patch.cancelledAt.toISOString() } : {}),
    updatedAt: new Date().toISOString()
  };

  memoryJobs.set(jobId, { ...entry, dto: updatedDto });
  return { ownerKey: entry.ownerKey, dto: { ...updatedDto } };
}
