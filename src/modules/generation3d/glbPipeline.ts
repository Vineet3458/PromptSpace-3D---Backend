import { AppError } from "../../utils/appError.js";

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const FLOAT_COMPONENT_TYPE = 5126;

export interface NormalizedGlbMetadata {
  provider: string;
  modelName: string;
  license: string;
  attribution: string;
  promptSummary: string;
}

export interface NormalizedGlbResult {
  buffer: Buffer;
  dimensionsText: string;
  byteSize: number;
  meshCount: number;
  boundingBox: {
    width: number;
    height: number;
    depth: number;
  };
}

interface GltfDocument {
  asset?: {
    version?: string;
    generator?: string;
    extras?: Record<string, unknown>;
  };
  scene?: number;
  scenes?: Array<{ nodes?: number[]; name?: string }>;
  nodes?: Array<{
    name?: string;
    mesh?: number;
    children?: number[];
    translation?: [number, number, number];
    scale?: [number, number, number];
  }>;
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: Record<string, number>;
      indices?: number;
      material?: number;
    }>;
  }>;
  accessors?: Array<{
    bufferView?: number;
    byteOffset?: number;
    componentType?: number;
    count?: number;
    type?: string;
    min?: number[];
    max?: number[];
  }>;
  bufferViews?: Array<{
    buffer?: number;
    byteOffset?: number;
    byteLength?: number;
    byteStride?: number;
  }>;
  buffers?: Array<{ byteLength?: number; uri?: string }>;
  materials?: unknown[];
  [key: string]: unknown;
}

/** Packs a valid glTF 2.0 JSON object and optional binary chunk into a 4-byte aligned `.glb` Buffer. */
export function packGlbBinary(gltfJson: Record<string, unknown>, binBuffer: Buffer): Buffer {
  const jsonBytesRaw = Buffer.from(JSON.stringify(gltfJson), "utf8");
  const jsonPadding = (4 - (jsonBytesRaw.byteLength % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBytesRaw, Buffer.alloc(jsonPadding, 0x20)]);

  const hasBin = binBuffer.byteLength > 0;
  const binPadding = hasBin ? (4 - (binBuffer.byteLength % 4)) % 4 : 0;
  const binChunk = hasBin
    ? Buffer.concat([binBuffer, Buffer.alloc(binPadding, 0x00)])
    : Buffer.alloc(0);

  const totalLength = 12 + 8 + jsonChunk.byteLength + (hasBin ? 8 + binChunk.byteLength : 0);
  const out = Buffer.allocUnsafe(totalLength);

  out.writeUInt32LE(GLB_MAGIC, 0);
  out.writeUInt32LE(GLB_VERSION, 4);
  out.writeUInt32LE(totalLength, 8);

  let offset = 12;
  out.writeUInt32LE(jsonChunk.byteLength, offset);
  out.writeUInt32LE(CHUNK_JSON, offset + 4);
  jsonChunk.copy(out, offset + 8);
  offset += 8 + jsonChunk.byteLength;

  if (hasBin) {
    out.writeUInt32LE(binChunk.byteLength, offset);
    out.writeUInt32LE(CHUNK_BIN, offset + 4);
    binChunk.copy(out, offset + 8);
  }

  return out;
}

function readPositionBounds(
  doc: GltfDocument,
  binBuffer: Buffer
): { min: [number, number, number]; max: [number, number, number] } | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let foundAny = false;

  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const posAccessorIndex = prim.attributes?.POSITION;
      if (typeof posAccessorIndex !== "number") continue;
      const accessor = doc.accessors?.[posAccessorIndex];
      if (
        !accessor ||
        accessor.type !== "VEC3" ||
        accessor.componentType !== FLOAT_COMPONENT_TYPE
      ) {
        continue;
      }

      if (
        Array.isArray(accessor.min) &&
        accessor.min.length >= 3 &&
        Array.isArray(accessor.max) &&
        accessor.max.length >= 3
      ) {
        foundAny = true;
        minX = Math.min(minX, Number(accessor.min[0]));
        minY = Math.min(minY, Number(accessor.min[1]));
        minZ = Math.min(minZ, Number(accessor.min[2]));
        maxX = Math.max(maxX, Number(accessor.max[0]));
        maxY = Math.max(maxY, Number(accessor.max[1]));
        maxZ = Math.max(maxZ, Number(accessor.max[2]));
        continue;
      }

      if (typeof accessor.bufferView !== "number" || typeof accessor.count !== "number") continue;
      const view = doc.bufferViews?.[accessor.bufferView];
      if (!view) continue;
      const stride = view.byteStride ?? 12;
      const baseOffset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);

      for (let i = 0; i < accessor.count; i += 1) {
        const ptr = baseOffset + i * stride;
        if (ptr + 12 > binBuffer.byteLength) break;
        const x = binBuffer.readFloatLE(ptr);
        const y = binBuffer.readFloatLE(ptr + 4);
        const z = binBuffer.readFloatLE(ptr + 8);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        foundAny = true;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, z);
      }
    }
  }

  if (!foundAny) return null;
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/**
 * Validates an untrusted binary `.glb` buffer, checks bounds & glTF 2.0 header integrity,
 * normalizes scene scale and floor-origin placement, and injects provenance/license extras.
 */
export function validateAndNormalizeGlb(
  inputBuffer: Buffer,
  metadata: NormalizedGlbMetadata,
  maxBytes: number,
  targetMaxSpan = 1.4
): NormalizedGlbResult {
  if (inputBuffer.byteLength < 20) {
    throw new AppError(422, "INVALID_GLB_FILE", "Generated file is too small to be a valid GLB.");
  }
  if (inputBuffer.byteLength > maxBytes) {
    throw new AppError(
      422,
      "GLB_FILE_TOO_LARGE",
      `Generated GLB exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
    );
  }

  const magic = inputBuffer.readUInt32LE(0);
  const version = inputBuffer.readUInt32LE(4);
  const declaredLength = inputBuffer.readUInt32LE(8);
  if (magic !== GLB_MAGIC || version !== GLB_VERSION) {
    throw new AppError(422, "INVALID_GLB_HEADER", "File is not a valid glTF 2.0 binary (.glb).");
  }
  if (declaredLength > inputBuffer.byteLength || declaredLength < 20) {
    throw new AppError(422, "CORRUPT_GLB_LENGTH", "GLB container header byte length is invalid.");
  }

  const jsonChunkLength = inputBuffer.readUInt32LE(12);
  const jsonChunkType = inputBuffer.readUInt32LE(16);
  if (jsonChunkType !== CHUNK_JSON || 20 + jsonChunkLength > declaredLength) {
    throw new AppError(422, "INVALID_GLB_JSON_CHUNK", "Missing or malformed glTF JSON chunk.");
  }

  let doc: GltfDocument;
  try {
    const jsonString = inputBuffer.subarray(20, 20 + jsonChunkLength).toString("utf8");
    doc = JSON.parse(jsonString) as GltfDocument;
  } catch {
    throw new AppError(422, "INVALID_GLB_JSON", "GLB JSON chunk could not be parsed safely.");
  }

  if (!doc || typeof doc !== "object" || !Array.isArray(doc.meshes) || doc.meshes.length === 0) {
    throw new AppError(422, "EMPTY_GLB_SCENE", "Generated GLB contains no 3D meshes.");
  }

  let binBuffer = Buffer.alloc(0);
  const binHeaderOffset = 20 + jsonChunkLength;
  if (binHeaderOffset + 8 <= declaredLength) {
    const binLength = inputBuffer.readUInt32LE(binHeaderOffset);
    const binType = inputBuffer.readUInt32LE(binHeaderOffset + 4);
    if (binType !== CHUNK_BIN || binHeaderOffset + 8 + binLength > declaredLength) {
      throw new AppError(422, "INVALID_GLB_BIN_CHUNK", "Malformed glTF BIN chunk.");
    }
    binBuffer = Buffer.from(
      inputBuffer.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLength)
    );
  }

  const bounds = readPositionBounds(doc, binBuffer);
  let width = 1;
  let height = 1;
  let depth = 1;

  if (bounds) {
    const rawW = Math.max(0.001, bounds.max[0] - bounds.min[0]);
    const rawH = Math.max(0.001, bounds.max[1] - bounds.min[1]);
    const rawD = Math.max(0.001, bounds.max[2] - bounds.min[2]);
    const maxSpan = Math.max(rawW, rawH, rawD);
    const uniformScale =
      maxSpan > targetMaxSpan * 1.4 || maxSpan < 0.25 ? targetMaxSpan / maxSpan : 1;

    const centerX = (bounds.min[0] + bounds.max[0]) / 2;
    const centerZ = (bounds.min[2] + bounds.max[2]) / 2;
    const tx = -centerX * uniformScale;
    const ty = -bounds.min[1] * uniformScale;
    const tz = -centerZ * uniformScale;

    width = Number((rawW * uniformScale).toFixed(2));
    height = Number((rawH * uniformScale).toFixed(2));
    depth = Number((rawD * uniformScale).toFixed(2));

    // Wrap top-level scene nodes cleanly under a single grounded + centered normalization root.
    if (uniformScale !== 1 || Math.abs(tx) > 0.01 || Math.abs(ty) > 0.01 || Math.abs(tz) > 0.01) {
      doc.nodes = doc.nodes ?? [];
      doc.scenes = doc.scenes ?? [{ nodes: [] }];
      const activeSceneIndex = typeof doc.scene === "number" ? doc.scene : 0;
      const activeScene = doc.scenes[activeSceneIndex] ?? { nodes: [] };
      const existingRoots = Array.isArray(activeScene.nodes) ? activeScene.nodes : [];

      if (existingRoots.length > 0) {
        const wrapperIndex = doc.nodes.length;
        doc.nodes.push({
          name: "PromptSpaceNormalizedRoot",
          children: existingRoots,
          translation: [Number(tx.toFixed(4)), Number(ty.toFixed(4)), Number(tz.toFixed(4))],
          scale: [
            Number(uniformScale.toFixed(4)),
            Number(uniformScale.toFixed(4)),
            Number(uniformScale.toFixed(4))
          ]
        });
        activeScene.nodes = [wrapperIndex];
        doc.scenes[activeSceneIndex] = activeScene;
      }
    }
  }

  doc.asset = {
    ...(doc.asset ?? {}),
    version: "2.0",
    generator: "PromptSpace3D Asset Normalizer",
    extras: {
      ...(doc.asset?.extras ?? {}),
      provider: metadata.provider,
      modelName: metadata.modelName,
      license: metadata.license,
      attribution: metadata.attribution,
      promptSummary: metadata.promptSummary.slice(0, 180),
      normalizedAt: new Date().toISOString()
    }
  };

  const normalizedBuffer = packGlbBinary(doc as Record<string, unknown>, binBuffer);
  return {
    buffer: normalizedBuffer,
    dimensionsText: `${width}m × ${height}m × ${depth}m`,
    byteSize: normalizedBuffer.byteLength,
    meshCount: doc.meshes.length,
    boundingBox: { width, height, depth }
  };
}
