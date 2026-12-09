import { z } from "zod";
import { AppError } from "../../utils/appError.js";

export const SCENE_SCHEMA_VERSION = 1 as const;

const PROJECT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,120}$/;

const finiteNumber = z.number().finite();

const positionVec3Schema = z.tuple([
  finiteNumber.min(-500).max(500),
  finiteNumber.min(-500).max(500),
  finiteNumber.min(-500).max(500)
]);

const rotationVec3Schema = z.tuple([
  finiteNumber.min(-Math.PI * 20).max(Math.PI * 20),
  finiteNumber.min(-Math.PI * 20).max(Math.PI * 20),
  finiteNumber.min(-Math.PI * 20).max(Math.PI * 20)
]);

const scaleVec3Schema = z.tuple([
  finiteNumber.min(0.05).max(100),
  finiteNumber.min(0.05).max(100),
  finiteNumber.min(0.05).max(100)
]);

const primitiveKindSchema = z.enum(["box", "sphere", "cylinder", "cone", "torus", "plane"]);

const sceneMaterialSchema = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Material color must be a 6-digit hex code."),
  roughness: finiteNumber.min(0).max(1),
  metalness: finiteNumber.min(0).max(1),
  label: z.string().trim().min(1).max(80)
});

const baseNodeShape = {
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  parentId: z.string().trim().min(1).max(120).nullable(),
  visible: z.boolean(),
  locked: z.boolean(),
  position: positionVec3Schema,
  rotation: rotationVec3Schema,
  scale: scaleVec3Schema
};

const sceneGroupNodeSchema = z.object({
  ...baseNodeShape,
  kind: z.literal("group")
});

const safeModelUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(
    (url) =>
      (/^\/(?!\/)[^\s]*\.glb$/i.test(url) && !url.includes("..")) ||
      /^https?:\/\/[^\s]+$/i.test(url),
    "Model URL must be a relative .glb path or an http(s) URL."
  );

const sceneMeshNodeSchema = z.object({
  ...baseNodeShape,
  kind: z.literal("mesh"),
  primitive: primitiveKindSchema,
  dimensions: z.string().trim().min(1).max(120),
  material: sceneMaterialSchema
});

const sceneAssetNodeSchema = z.object({
  ...baseNodeShape,
  kind: z.literal("asset"),
  assetId: z.string().trim().min(1).max(120),
  modelUrl: safeModelUrlSchema,
  format: z.literal("glb"),
  dimensions: z.string().trim().min(1).max(120),
  source: z.string().trim().min(1).max(200),
  license: z.string().trim().min(1).max(80),
  attribution: z.string().trim().min(1).max(240)
});

export const sceneNodeSchema = z.discriminatedUnion("kind", [
  sceneGroupNodeSchema,
  sceneMeshNodeSchema,
  sceneAssetNodeSchema
]);

export const scenePayloadSchema = z.object({
  schemaVersion: z.literal(SCENE_SCHEMA_VERSION).default(SCENE_SCHEMA_VERSION),
  starterMode: z.enum(["blank", "sample-room"]).default("sample-room"),
  selectedId: z.string().trim().min(1).max(120).nullable().default(null),
  nodes: z.array(sceneNodeSchema).max(2000).default([]),
  updatedAt: z.string().optional()
});

export const projectCategorySchema = z.enum(["Interior", "Architecture", "Product", "Environment"]);

export const projectIdParamSchema = z.object({
  projectId: z
    .string()
    .trim()
    .regex(
      PROJECT_ID_PATTERN,
      "Project ID must contain only letters, numbers, dashes, or underscores."
    )
});

export const createProjectSchema = z.object({
  projectId: z
    .string()
    .trim()
    .regex(
      PROJECT_ID_PATTERN,
      "Project ID must contain only letters, numbers, dashes, or underscores."
    )
    .optional(),
  name: z.string().trim().min(1, "Project name is required.").max(120),
  category: projectCategorySchema.default("Interior"),
  description: z.string().trim().max(500).default(""),
  scene: scenePayloadSchema.optional()
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1, "Project name cannot be empty.").max(120).optional(),
    category: projectCategorySchema.optional(),
    description: z.string().trim().max(500).optional(),
    scene: scenePayloadSchema.optional()
  })
  .refine(
    (payload) =>
      payload.name !== undefined ||
      payload.category !== undefined ||
      payload.description !== undefined ||
      payload.scene !== undefined,
    { message: "At least one updatable field (name, category, description, or scene) is required." }
  );

export type SceneNodeDto = z.infer<typeof sceneNodeSchema>;
export type ScenePayloadDto = z.infer<typeof scenePayloadSchema>;
export type ProjectCategory = z.infer<typeof projectCategorySchema>;
export type CreateProjectDto = z.infer<typeof createProjectSchema>;
export type UpdateProjectDto = z.infer<typeof updateProjectSchema>;

function hasEmbeddedBinaryPayload(value: unknown): boolean {
  if (typeof value === "string") {
    return /^data:(model|application\/octet-stream|image)\//i.test(value) || value.length > 8192;
  }
  if (Array.isArray(value)) {
    return value.some(hasEmbeddedBinaryPayload);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some(hasEmbeddedBinaryPayload);
  }
  return false;
}

/**
 * Validates scene graph integrity and ensures large binary payloads are kept
 * out of ordinary MongoDB project documents.
 */
export function validateSceneIntegrity(scene: ScenePayloadDto, rawBody?: unknown): ScenePayloadDto {
  if (rawBody !== undefined && hasEmbeddedBinaryPayload(rawBody)) {
    throw new AppError(
      400,
      "BINARY_ASSET_NOT_ALLOWED",
      "Large binary assets or base64 data URIs must not be embedded in MongoDB project documents."
    );
  }

  const nodeMap = new Map<string, SceneNodeDto>();
  for (const node of scene.nodes) {
    if (nodeMap.has(node.id)) {
      throw new AppError(400, "DUPLICATE_NODE_ID", `Duplicate node ID detected: "${node.id}".`);
    }
    nodeMap.set(node.id, node);
  }

  for (const node of scene.nodes) {
    if (node.parentId === null) continue;
    if (node.parentId === node.id) {
      throw new AppError(
        400,
        "INVALID_HIERARCHY",
        `Object "${node.name}" cannot reference itself as parent.`
      );
    }

    const parent = nodeMap.get(node.parentId);
    if (!parent) {
      throw new AppError(
        400,
        "MISSING_PARENT",
        `Object "${node.name}" references missing parent "${node.parentId}".`
      );
    }
    if (parent.kind !== "group") {
      throw new AppError(
        400,
        "INVALID_PARENT_KIND",
        `Object "${node.name}" has non-group parent "${parent.name}".`
      );
    }

    const seen = new Set<string>([node.id]);
    let cursor: SceneNodeDto | undefined = parent;
    while (cursor) {
      if (seen.has(cursor.id)) {
        throw new AppError(
          400,
          "HIERARCHY_CYCLE",
          `Hierarchy cycle detected involving "${cursor.name}".`
        );
      }
      seen.add(cursor.id);
      cursor = cursor.parentId ? nodeMap.get(cursor.parentId) : undefined;
    }
  }

  const normalizedSelectedId =
    scene.selectedId && nodeMap.has(scene.selectedId) ? scene.selectedId : null;

  return {
    ...scene,
    selectedId: normalizedSelectedId,
    updatedAt: scene.updatedAt ?? new Date().toISOString()
  };
}
