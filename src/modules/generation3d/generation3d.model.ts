import mongoose, { Schema, type InferSchemaType } from "mongoose";
import { isDatabaseConnected } from "../../config/database.js";
import type { ObjectStorageBackend } from "./objectStorage.service.js";
import type { Generation3dMode, Generation3dProviderId } from "./providers/model3dProvider.js";

export interface Generated3dAssetDto {
  assetId: string;
  sceneId: string;
  name: string;
  prompt: string;
  mode: Generation3dMode;
  provider: Generation3dProviderId;
  modelName: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  format: "glb";
  modelUrl: string;
  objectKey: string;
  storageBackend: ObjectStorageBackend;
  dimensions: string;
  byteSize: number;
  meshCount: number;
  source: string;
  license: string;
  attribution: string;
  warnings: string[];
  createdAt: string;
}

const generatedAssetSchema = new Schema(
  {
    assetId: { type: String, required: true, unique: true, index: true, trim: true },
    ownerKey: { type: String, required: true, index: true, trim: true },
    sceneId: { type: String, required: true, index: true, trim: true },
    name: { type: String, required: true, maxlength: 120 },
    prompt: { type: String, required: true, maxlength: 1000 },
    mode: { type: String, enum: ["text-to-3d", "image-to-3d"], required: true },
    provider: { type: String, enum: ["huggingface-gradio", "procedural-glb"], required: true },
    modelName: { type: String, required: true, maxlength: 160 },
    fallbackUsed: { type: Boolean, required: true, default: false },
    fallbackReason: { type: String, maxlength: 300, default: undefined },
    format: { type: String, enum: ["glb"], required: true, default: "glb" },
    modelUrl: { type: String, required: true, maxlength: 512 },
    objectKey: { type: String, required: true, maxlength: 260 },
    storageBackend: { type: String, enum: ["s3", "local-fs"], required: true },
    dimensions: { type: String, required: true, maxlength: 120 },
    byteSize: { type: Number, required: true, min: 1 },
    meshCount: { type: Number, required: true, min: 1 },
    source: { type: String, required: true, maxlength: 200 },
    license: { type: String, required: true, maxlength: 100 },
    attribution: { type: String, required: true, maxlength: 260 },
    warnings: { type: [String], default: [] }
  },
  { timestamps: true }
);

generatedAssetSchema.index({ ownerKey: 1, sceneId: 1, createdAt: -1 });

export type GeneratedAssetDocument = InferSchemaType<typeof generatedAssetSchema>;

export const GeneratedAssetModel =
  (mongoose.models.GeneratedAsset as mongoose.Model<GeneratedAssetDocument> | undefined) ??
  mongoose.model<GeneratedAssetDocument>("GeneratedAsset", generatedAssetSchema);

function toDto(doc: GeneratedAssetDocument): Generated3dAssetDto {
  return {
    assetId: doc.assetId,
    sceneId: doc.sceneId,
    name: doc.name,
    prompt: doc.prompt,
    mode: doc.mode,
    provider: doc.provider,
    modelName: doc.modelName,
    fallbackUsed: doc.fallbackUsed,
    ...(doc.fallbackReason ? { fallbackReason: doc.fallbackReason } : {}),
    format: "glb",
    modelUrl: doc.modelUrl,
    objectKey: doc.objectKey,
    storageBackend: doc.storageBackend,
    dimensions: doc.dimensions,
    byteSize: doc.byteSize,
    meshCount: doc.meshCount,
    source: doc.source,
    license: doc.license,
    attribution: doc.attribution,
    warnings: Array.isArray(doc.warnings) ? doc.warnings : [],
    createdAt:
      doc.createdAt instanceof Date ? doc.createdAt.toISOString() : new Date().toISOString()
  };
}

interface MemoryAssetRecord {
  ownerKey: string;
  dto: Generated3dAssetDto;
}

const memoryGeneratedAssets = new Map<string, MemoryAssetRecord>();

export function clearMemoryGeneratedAssets(): void {
  memoryGeneratedAssets.clear();
}

export async function saveGeneratedAssetMetadata(
  ownerKey: string,
  dto: Omit<Generated3dAssetDto, "createdAt">
): Promise<Generated3dAssetDto> {
  if (isDatabaseConnected()) {
    const created = await GeneratedAssetModel.create({
      ...dto,
      ownerKey
    });
    return toDto(created.toObject());
  }

  const stored: Generated3dAssetDto = {
    ...dto,
    createdAt: new Date().toISOString()
  };
  memoryGeneratedAssets.set(dto.assetId, { ownerKey, dto: stored });
  return { ...stored };
}

export async function listGeneratedAssetsForOwner(
  ownerKey: string,
  sceneId?: string,
  limit = 12
): Promise<Generated3dAssetDto[]> {
  if (isDatabaseConnected()) {
    const filter = sceneId ? { ownerKey, sceneId } : { ownerKey };
    const docs = await GeneratedAssetModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(toDto);
  }

  return Array.from(memoryGeneratedAssets.values())
    .filter((entry) => entry.ownerKey === ownerKey && (!sceneId || entry.dto.sceneId === sceneId))
    .sort((a, b) => b.dto.createdAt.localeCompare(a.dto.createdAt))
    .slice(0, limit)
    .map((entry) => ({ ...entry.dto }));
}

export async function findGeneratedAssetById(
  assetId: string
): Promise<{ ownerKey: string; dto: Generated3dAssetDto } | null> {
  if (isDatabaseConnected()) {
    const doc = await GeneratedAssetModel.findOne({ assetId }).lean();
    if (!doc) return null;
    return { ownerKey: doc.ownerKey, dto: toDto(doc) };
  }

  const entry = memoryGeneratedAssets.get(assetId);
  return entry ? { ownerKey: entry.ownerKey, dto: { ...entry.dto } } : null;
}
