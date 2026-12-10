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

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code.");

const sceneMaterialSchema = z.object({
  color: hexColorSchema,
  roughness: finiteNumber.min(0).max(1),
  metalness: finiteNumber.min(0).max(1),
  label: z.string().trim().min(1).max(80)
});

export const DEFAULT_SCENE_ENVIRONMENT_DTO = {
  backgroundColor: "#090b10",
  groundColor: "#0d1119",
  fogEnabled: true,
  fogColor: "#090b10",
  fogNear: 20,
  fogFar: 48
};

export const DEFAULT_SCENE_LIGHTING_DTO = {
  ambient: { enabled: true, color: "#ffffff", intensity: 0.45 },
  hemisphere: { enabled: true, skyColor: "#dbeafe", groundColor: "#0f172a", intensity: 0.55 },
  keyLight: {
    type: "directional" as const,
    enabled: true,
    color: "#ffffff",
    intensity: 1.35,
    position: [6, 9, 5] as [number, number, number],
    castShadow: true
  },
  fillLight: {
    enabled: true,
    color: "#93c5fd",
    intensity: 0.4,
    position: [-5, 4, -4] as [number, number, number]
  }
};

export const DEFAULT_SCENE_CAMERA_DTO = {
  projection: "perspective" as const,
  fov: 45,
  orthoZoom: 75,
  preset: "isometric" as const,
  position: [5.5, 4.2, 6.2] as [number, number, number],
  target: [0, 0.65, 0] as [number, number, number]
};

const sceneEnvironmentSchema = z.object({
  backgroundColor: hexColorSchema.default(DEFAULT_SCENE_ENVIRONMENT_DTO.backgroundColor),
  groundColor: hexColorSchema.default(DEFAULT_SCENE_ENVIRONMENT_DTO.groundColor),
  fogEnabled: z.boolean().default(DEFAULT_SCENE_ENVIRONMENT_DTO.fogEnabled),
  fogColor: hexColorSchema.default(DEFAULT_SCENE_ENVIRONMENT_DTO.fogColor),
  fogNear: finiteNumber.min(1).max(120).default(DEFAULT_SCENE_ENVIRONMENT_DTO.fogNear),
  fogFar: finiteNumber.min(5).max(240).default(DEFAULT_SCENE_ENVIRONMENT_DTO.fogFar)
});

const sceneLightingSchema = z.object({
  ambient: z
    .object({
      enabled: z.boolean().default(true),
      color: hexColorSchema.default("#ffffff"),
      intensity: finiteNumber.min(0).max(3).default(0.45)
    })
    .default(DEFAULT_SCENE_LIGHTING_DTO.ambient),
  hemisphere: z
    .object({
      enabled: z.boolean().default(true),
      skyColor: hexColorSchema.default("#dbeafe"),
      groundColor: hexColorSchema.default("#0f172a"),
      intensity: finiteNumber.min(0).max(3).default(0.55)
    })
    .default(DEFAULT_SCENE_LIGHTING_DTO.hemisphere),
  keyLight: z
    .object({
      type: z.enum(["directional", "point", "spot"]).default("directional"),
      enabled: z.boolean().default(true),
      color: hexColorSchema.default("#ffffff"),
      intensity: finiteNumber.min(0).max(5).default(1.35),
      position: positionVec3Schema.default(DEFAULT_SCENE_LIGHTING_DTO.keyLight.position),
      castShadow: z.boolean().default(true)
    })
    .default(DEFAULT_SCENE_LIGHTING_DTO.keyLight),
  fillLight: z
    .object({
      enabled: z.boolean().default(true),
      color: hexColorSchema.default("#93c5fd"),
      intensity: finiteNumber.min(0).max(3).default(0.4),
      position: positionVec3Schema.default(DEFAULT_SCENE_LIGHTING_DTO.fillLight.position)
    })
    .default(DEFAULT_SCENE_LIGHTING_DTO.fillLight)
});

const sceneCameraSchema = z.object({
  projection: z.enum(["perspective", "orthographic"]).default("perspective"),
  fov: finiteNumber.min(20).max(90).default(45),
  orthoZoom: finiteNumber.min(20).max(200).default(75),
  preset: z.enum(["isometric", "front", "side", "top", "custom"]).default("isometric"),
  position: positionVec3Schema.default(DEFAULT_SCENE_CAMERA_DTO.position),
  target: positionVec3Schema.default(DEFAULT_SCENE_CAMERA_DTO.target)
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
  attribution: z.string().trim().min(1).max(240),
  material: sceneMaterialSchema.optional()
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
  environment: sceneEnvironmentSchema.default(DEFAULT_SCENE_ENVIRONMENT_DTO),
  lighting: sceneLightingSchema.default(DEFAULT_SCENE_LIGHTING_DTO),
  camera: sceneCameraSchema.default(DEFAULT_SCENE_CAMERA_DTO),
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

export const versionIdParamSchema = projectIdParamSchema.extend({
  versionId: z
    .string()
    .trim()
    .regex(
      PROJECT_ID_PATTERN,
      "Version ID must contain only letters, numbers, dashes, or underscores."
    )
});

export const createProjectVersionSchema = z.object({
  label: z.string().trim().min(1, "Version label is required.").max(120),
  kind: z.enum(["manual", "auto"]).default("manual"),
  scene: scenePayloadSchema.optional()
});

export type CreateProjectVersionDto = z.infer<typeof createProjectVersionSchema>;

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
