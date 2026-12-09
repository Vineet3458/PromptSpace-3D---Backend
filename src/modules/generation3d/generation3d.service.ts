import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/appError.js";
import {
  findGeneratedAssetById,
  listGeneratedAssetsForOwner,
  saveGeneratedAssetMetadata,
  type Generated3dAssetDto
} from "./generation3d.model.js";
import { validateAndNormalizeGlb } from "./glbPipeline.js";
import { objectStorageService } from "./objectStorage.service.js";
import { HuggingFaceGradio3dProvider } from "./providers/huggingface3dProvider.js";
import type {
  Generate3dModelInput,
  Generate3dRawOutput,
  Model3dProvider
} from "./providers/model3dProvider.js";
import { ProceduralGlbProvider } from "./providers/proceduralGlbProvider.js";

const hfProvider = new HuggingFaceGradio3dProvider();
const proceduralProvider = new ProceduralGlbProvider();

function deriveDisplayName(prompt: string, mode: "text-to-3d" | "image-to-3d"): string {
  const cleaned = prompt
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, "");
  if (!cleaned) {
    return mode === "image-to-3d" ? "Generated Image Mesh" : "Generated 3D Asset";
  }
  const words = cleaned.split(" ").slice(0, 4).join(" ");
  return words.length > 36 ? words.slice(0, 36).trim() : words;
}

function buildPublicModelUrl(assetId: string): string {
  const baseUrl = (env.PUBLIC_SERVER_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, "");
  return `${baseUrl}/api/3d/assets/${assetId}.glb`;
}

export function getGeneration3dStatus() {
  return {
    providerMode: env.MODEL_3D_PROVIDER,
    supportedModes: ["text-to-3d", "image-to-3d"] as const,
    hfTextSpace: env.HF_TEXT_TO_3D_SPACE,
    hfImageSpace: env.HF_IMAGE_TO_3D_SPACE,
    hfHasToken: Boolean(env.HF_TOKEN?.trim()),
    fallbackLocalEnabled: env.HF_3D_FALLBACK_LOCAL,
    storageBackend: objectStorageService.getActiveBackend(),
    maxGlbMb: env.MAX_GENERATED_GLB_MB,
    costPolicy: "100% Free-First (Hugging Face ZeroGPU + Offline Procedural GLB)"
  };
}

/**
 * Orchestrates Step 13 free 3D generation behind a provider-independent interface:
 * runs external HF Spaces (or offline procedural GLB), validates & normalizes the resulting
 * binary `.glb`, stores it in object storage, and persists attribution + provenance metadata.
 */
export async function generateNormalized3dAsset(
  input: {
    ownerKey: string;
    sceneId: string;
    mode: "text-to-3d" | "image-to-3d";
    prompt: string;
    imageDataUrl?: string;
    signal?: AbortSignal;
  },
  overrideProvider?: Model3dProvider
): Promise<Generated3dAssetDto> {
  if (input.mode === "image-to-3d" && !input.imageDataUrl) {
    throw new AppError(
      400,
      "MISSING_REFERENCE_IMAGE",
      "A reference image is required for image-to-3d generation."
    );
  }

  let fallbackUsed = false;
  let fallbackReason: string | undefined;
  let rawResult: Generate3dRawOutput;

  const providerInput: Generate3dModelInput = {
    mode: input.mode,
    prompt: input.prompt,
    imageDataUrl: input.imageDataUrl,
    signal: input.signal
  };

  if (overrideProvider) {
    rawResult = await overrideProvider.generateGlb(providerInput);
  } else if (env.MODEL_3D_PROVIDER === "procedural") {
    rawResult = await proceduralProvider.generateGlb(providerInput);
  } else {
    try {
      rawResult = await hfProvider.generateGlb(providerInput);
    } catch (error) {
      const canFallback =
        env.MODEL_3D_PROVIDER === "auto" ||
        (env.MODEL_3D_PROVIDER === "huggingface" && env.HF_3D_FALLBACK_LOCAL);
      if (!canFallback || (error instanceof AppError && error.statusCode === 400)) {
        throw error;
      }

      fallbackUsed = true;
      fallbackReason =
        error instanceof Error
          ? `${error.message} Used free offline procedural GLB generator instead.`
          : "External free 3D Space unavailable; used free offline procedural GLB generator.";
      rawResult = await proceduralProvider.generateGlb(providerInput);
    }
  }

  const maxBytes = Math.round(env.MAX_GENERATED_GLB_MB * 1024 * 1024);
  const normalized = validateAndNormalizeGlb(
    rawResult.glbBuffer,
    {
      provider: rawResult.providerId,
      modelName: rawResult.modelName,
      license: rawResult.license,
      attribution: rawResult.attribution,
      promptSummary: input.prompt
    },
    maxBytes
  );

  const assetId = `gen-${crypto.randomBytes(6).toString("hex")}`;
  const objectKey = `generated-3d/${assetId}.glb`;
  const storedObject = await objectStorageService.putObject(
    objectKey,
    normalized.buffer,
    "model/gltf-binary"
  );

  const modelUrl = buildPublicModelUrl(assetId);
  const warnings = [...rawResult.warnings];
  if (fallbackUsed && fallbackReason) {
    warnings.push(fallbackReason);
  }

  return saveGeneratedAssetMetadata(input.ownerKey, {
    assetId,
    sceneId: input.sceneId,
    name: deriveDisplayName(input.prompt, input.mode),
    prompt: input.prompt.trim(),
    mode: input.mode,
    provider: rawResult.providerId,
    modelName: rawResult.modelName,
    fallbackUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
    format: "glb",
    modelUrl,
    objectKey: storedObject.key,
    storageBackend: storedObject.backend,
    dimensions: normalized.dimensionsText,
    byteSize: storedObject.byteSize,
    meshCount: normalized.meshCount,
    source: rawResult.source,
    license: rawResult.license,
    attribution: rawResult.attribution,
    warnings
  });
}

export async function listGeneratedAssets(
  ownerKey: string,
  sceneId?: string,
  limit = 12
): Promise<Generated3dAssetDto[]> {
  return listGeneratedAssetsForOwner(ownerKey, sceneId, limit);
}

export async function getGeneratedGlbBinary(
  assetIdParam: string
): Promise<{ asset: Generated3dAssetDto; buffer: Buffer }> {
  const cleanId = assetIdParam.replace(/\.glb$/i, "").trim();
  if (!/^gen-[a-f0-9]{12}$/i.test(cleanId)) {
    throw new AppError(400, "INVALID_ASSET_ID", "Invalid generated asset identifier.");
  }

  const record = await findGeneratedAssetById(cleanId);
  if (!record) {
    throw new AppError(404, "ASSET_NOT_FOUND", "Generated 3D asset metadata was not found.");
  }

  const buffer = await objectStorageService.getObject(record.dto.objectKey);
  if (!buffer) {
    throw new AppError(
      404,
      "ASSET_OBJECT_MISSING",
      "Generated GLB file was not found in object storage."
    );
  }

  return { asset: record.dto, buffer };
}
