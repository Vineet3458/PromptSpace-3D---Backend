import crypto from "node:crypto";
import { z } from "zod";
import { AppError } from "../../utils/appError.js";

export const SCENE_PLAN_SCHEMA_VERSION = 1 as const;

export const KNOWN_PRIMITIVES = ["box", "sphere", "cylinder", "cone", "torus", "plane"] as const;
export type KnownPrimitive = (typeof KNOWN_PRIMITIVES)[number];

export const KNOWN_ASSET_IDS = [
  "asset-studio-desk",
  "asset-bookshelf",
  "asset-wall-panel",
  "asset-floor-lamp",
  "asset-monitor-rig",
  "asset-potted-plant"
] as const;
export type KnownAssetId = (typeof KNOWN_ASSET_IDS)[number];

export interface CatalogAssetMeta {
  id: KnownAssetId;
  name: string;
  category: string;
  aliases: string[];
  dimensions: [number, number, number];
}

export const KNOWN_CATALOG_ASSETS: CatalogAssetMeta[] = [
  {
    id: "asset-studio-desk",
    name: "Modular Studio Desk",
    category: "Furniture",
    aliases: ["desk", "workstation", "table", "office desk", "wooden desk"],
    dimensions: [1.6, 0.77, 0.78]
  },
  {
    id: "asset-bookshelf",
    name: "Modern Timber Bookshelf",
    category: "Furniture",
    aliases: ["bookshelf", "bookshelves", "shelf", "bookcase", "shelving"],
    dimensions: [0.86, 1.72, 0.36]
  },
  {
    id: "asset-wall-panel",
    name: "Acoustic Wall Panel",
    category: "Architecture",
    aliases: ["wall panel", "acoustic panel", "partition", "slat wall", "wall"],
    dimensions: [1.16, 1.76, 0.08]
  },
  {
    id: "asset-floor-lamp",
    name: "Minimal Floor Lamp",
    category: "Lighting",
    aliases: ["floor lamp", "lamp", "standing lamp", "warm lamp"],
    dimensions: [0.52, 1.68, 0.44]
  },
  {
    id: "asset-monitor-rig",
    name: "Studio Display & Keyboard",
    category: "Props",
    aliases: ["monitor", "monitors", "display", "screen", "keyboard", "computer"],
    dimensions: [0.76, 0.55, 0.36]
  },
  {
    id: "asset-potted-plant",
    name: "Potted Studio Ficus",
    category: "Nature",
    aliases: ["plant", "plants", "potted plant", "ficus", "fern", "tree", "greenery"],
    dimensions: [0.54, 1.14, 0.5]
  }
];

export const KNOWN_MATERIAL_PRESETS = [
  "matte-plaster",
  "ceramic-clay",
  "brushed-steel",
  "anodized-brass",
  "warm-walnut",
  "studio-emerald"
] as const;

export const KNOWN_ENVIRONMENT_PRESETS = [
  "midnight-studio",
  "warm-daylight",
  "evening-amber",
  "clean-gallery"
] as const;

export const KNOWN_CAMERA_PRESETS = ["isometric", "front", "side", "top"] as const;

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

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code.");

const materialPatchSchema = z
  .object({
    color: hexColorSchema.optional(),
    roughness: finiteNumber.min(0).max(1).optional(),
    metalness: finiteNumber.min(0).max(1).optional(),
    label: z.string().trim().min(1).max(80).optional()
  })
  .refine(
    (m) =>
      m.color !== undefined ||
      m.roughness !== undefined ||
      m.metalness !== undefined ||
      m.label !== undefined,
    { message: "Material patch must update at least one material field." }
  );

const addMeshSpecSchema = z.object({
  targetKind: z.literal("mesh"),
  primitive: z.enum(KNOWN_PRIMITIVES),
  name: z.string().trim().min(1).max(120).optional(),
  position: positionVec3Schema.optional(),
  rotation: rotationVec3Schema.optional(),
  scale: scaleVec3Schema.optional(),
  material: materialPatchSchema.optional()
});

const addAssetSpecSchema = z.object({
  targetKind: z.literal("asset"),
  assetId: z.enum(KNOWN_ASSET_IDS),
  name: z.string().trim().min(1).max(120).optional(),
  position: positionVec3Schema.optional(),
  rotation: rotationVec3Schema.optional(),
  scale: scaleVec3Schema.optional(),
  material: materialPatchSchema.optional()
});

export const objectSpecSchema = z.discriminatedUnion("targetKind", [
  addMeshSpecSchema,
  addAssetSpecSchema
]);

const addActionSchema = z.discriminatedUnion("targetKind", [
  addMeshSpecSchema.extend({ type: z.literal("add") }),
  addAssetSpecSchema.extend({ type: z.literal("add") })
]);

const stylePatchShape = {
  targetNodeId: z.string().trim().min(1).max(120).optional(),
  materialPresetId: z.enum(KNOWN_MATERIAL_PRESETS).optional(),
  material: materialPatchSchema.optional(),
  environmentPresetId: z.enum(KNOWN_ENVIRONMENT_PRESETS).optional(),
  backgroundColor: hexColorSchema.optional(),
  groundColor: hexColorSchema.optional(),
  fogEnabled: z.boolean().optional(),
  keyLightType: z.enum(["directional", "point", "spot"]).optional(),
  keyLightColor: hexColorSchema.optional(),
  keyLightIntensity: finiteNumber.min(0).max(5).optional(),
  ambientIntensity: finiteNumber.min(0).max(3).optional(),
  cameraPreset: z.enum(KNOWN_CAMERA_PRESETS).optional()
};

const styleActionSchema = z
  .object({
    type: z.literal("style"),
    ...stylePatchShape
  })
  .refine(
    (s) =>
      s.materialPresetId !== undefined ||
      s.material !== undefined ||
      s.environmentPresetId !== undefined ||
      s.backgroundColor !== undefined ||
      s.groundColor !== undefined ||
      s.fogEnabled !== undefined ||
      s.keyLightType !== undefined ||
      s.keyLightColor !== undefined ||
      s.keyLightIntensity !== undefined ||
      s.ambientIntensity !== undefined ||
      s.cameraPreset !== undefined,
    { message: "Style action must specify at least one visual or style change." }
  );

const createActionSchema = z.object({
  type: z.literal("create"),
  starterMode: z.enum(["blank", "sample-room"]).default("blank"),
  sceneName: z.string().trim().min(1).max(120).optional(),
  items: z.array(objectSpecSchema).min(1).max(12),
  style: z.object(stylePatchShape).optional()
});

const editActionSchema = z
  .object({
    type: z.literal("edit"),
    targetNodeId: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(120).optional(),
    position: positionVec3Schema.optional(),
    rotation: rotationVec3Schema.optional(),
    scale: scaleVec3Schema.optional(),
    visible: z.boolean().optional(),
    material: materialPatchSchema.optional()
  })
  .refine(
    (e) =>
      e.name !== undefined ||
      e.position !== undefined ||
      e.rotation !== undefined ||
      e.scale !== undefined ||
      e.visible !== undefined ||
      e.material !== undefined,
    { message: "Edit action must modify at least one object property." }
  );

const removeActionSchema = z.object({
  type: z.literal("remove"),
  targetNodeId: z.string().trim().min(1).max(120)
});

const replaceActionSchema = z.object({
  type: z.literal("replace"),
  targetNodeId: z.string().trim().min(1).max(120),
  replacement: objectSpecSchema,
  preserveTransform: z.boolean().default(true)
});

export const scenePlanActionSchema = z.union([
  addActionSchema,
  createActionSchema,
  editActionSchema,
  removeActionSchema,
  replaceActionSchema,
  styleActionSchema
]);

export const rawAiPlanOutputSchema = z.object({
  status: z.enum(["ready", "needs_clarification"]),
  intent: z.enum(["create", "add", "edit", "remove", "replace", "style", "clarify"]),
  summary: z.string().trim().min(1).max(400),
  clarificationQuestion: z.preprocess(
    (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
    z.string().trim().min(1).max(280).optional()
  ),
  warnings: z.preprocess(
    (v) => (v === null || v === undefined ? [] : v),
    z.array(z.string().trim().min(1).max(240)).max(8).default([])
  ),
  actions: z.array(scenePlanActionSchema).max(20)
});

export const sceneContextNodeSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["group", "mesh", "asset"]),
  parentId: z.string().trim().min(1).max(120).nullable(),
  visible: z.boolean(),
  locked: z.boolean(),
  position: positionVec3Schema,
  rotation: rotationVec3Schema,
  scale: scaleVec3Schema,
  primitive: z.enum(KNOWN_PRIMITIVES).optional(),
  assetId: z.string().trim().min(1).max(120).optional()
});

export const scenePlanRequestSchema = z.object({
  prompt: z.string().trim().min(1, "Please enter a scene prompt.").max(1000),
  preferredProvider: z.enum(["local", "ollama"]).optional(),
  sceneContext: z.object({
    sceneId: z.string().trim().min(1).max(120),
    sceneName: z.string().trim().min(1).max(120),
    selectedId: z.string().trim().min(1).max(120).nullable(),
    nodes: z.array(sceneContextNodeSchema).max(2000)
  })
});

export type ScenePlanAction = z.infer<typeof scenePlanActionSchema>;
export type RawAiPlanOutput = z.infer<typeof rawAiPlanOutputSchema>;
export type SceneContextNode = z.infer<typeof sceneContextNodeSchema>;
export type ScenePlanContext = z.infer<typeof scenePlanRequestSchema>["sceneContext"];
export type ScenePlanRequestDto = z.infer<typeof scenePlanRequestSchema>;

export interface ScenePlanResponseDto {
  status: "ready" | "needs_clarification";
  provider: "local-heuristic" | "ollama";
  fallbackUsed: boolean;
  fallbackReason?: string;
  intent: RawAiPlanOutput["intent"];
  summary: string;
  clarificationQuestion?: string;
  warnings: string[];
  plan: {
    planId: string;
    schemaVersion: typeof SCENE_PLAN_SCHEMA_VERSION;
    actions: ScenePlanAction[];
  };
}

const UNSAFE_CODE_PATTERNS: RegExp[] = [
  /<script\b/i,
  /\bjavascript:/i,
  /\beval\s*\(/i,
  /\bnew\s+Function\b/i,
  /\bchild_process\b/i,
  /\bprocess\.env\b/i,
  /__proto__/i,
  /constructor\.prototype/i
];

function containsUnsafePayload(value: unknown): boolean {
  if (typeof value === "string") {
    return UNSAFE_CODE_PATTERNS.some((pattern) => pattern.test(value));
  }
  if (Array.isArray(value)) {
    return value.some(containsUnsafePayload);
  }
  if (typeof value === "object" && value !== null) {
    for (const [k, v] of Object.entries(value)) {
      if (UNSAFE_CODE_PATTERNS.some((pattern) => pattern.test(k))) return true;
      if (containsUnsafePayload(v)) return true;
    }
  }
  return false;
}

function isEffectivelyLocked(
  nodeId: string,
  nodeMap: Map<string, SceneContextNode>,
  visited = new Set<string>()
): boolean {
  const node = nodeMap.get(nodeId);
  if (!node || visited.has(nodeId)) return false;
  if (node.locked) return true;
  if (!node.parentId) return false;
  visited.add(nodeId);
  return isEffectivelyLocked(node.parentId, nodeMap, visited);
}

/**
 * Validates raw/untrusted AI provider output against strict schema rules,
 * code-injection protections, transform limits, and live scene graph references.
 */
export function validateUntrustedScenePlan(
  rawOutput: unknown,
  sceneContext: ScenePlanContext
): RawAiPlanOutput {
  if (containsUnsafePayload(rawOutput)) {
    throw new AppError(
      422,
      "AI_PLAN_UNSAFE_PAYLOAD",
      "AI output contained disallowed script or code-like expressions and was rejected safely."
    );
  }

  const parsed = rawAiPlanOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const pathLabel = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new AppError(
      422,
      "AI_PLAN_VALIDATION_FAILED",
      `AI plan output failed strict schema validation (${pathLabel}${issue?.message ?? "invalid format"}).`
    );
  }

  const output = parsed.data;

  if (output.status === "needs_clarification") {
    if (!output.clarificationQuestion || output.actions.length > 0) {
      throw new AppError(
        422,
        "AI_PLAN_VALIDATION_FAILED",
        "Clarification responses must include a question and must not include executable actions."
      );
    }
    return output;
  }

  if (output.actions.length === 0) {
    throw new AppError(
      422,
      "AI_PLAN_VALIDATION_FAILED",
      "A ready scene plan must include at least one validated action."
    );
  }

  const nodeMap = new Map<string, SceneContextNode>();
  for (const node of sceneContext.nodes) {
    nodeMap.set(node.id, node);
  }

  const removedIds = new Set<string>();
  const normalizedActions: ScenePlanAction[] = [];

  for (const action of output.actions) {
    if (action.type === "edit" || action.type === "remove" || action.type === "replace") {
      const resolvedId =
        action.targetNodeId === "$selected" ? sceneContext.selectedId : action.targetNodeId;

      if (!resolvedId) {
        throw new AppError(
          422,
          "AI_PLAN_INVALID_REFERENCE",
          `Action "${action.type}" referenced "$selected", but no object is selected in the editor.`
        );
      }

      const targetNode = nodeMap.get(resolvedId);
      if (!targetNode || removedIds.has(resolvedId)) {
        throw new AppError(
          422,
          "AI_PLAN_INVALID_REFERENCE",
          `Action "${action.type}" referenced unknown or already removed object "${resolvedId}".`
        );
      }

      if (isEffectivelyLocked(resolvedId, nodeMap)) {
        throw new AppError(
          422,
          "AI_PLAN_TARGET_LOCKED",
          `Object "${targetNode.name}" is locked and cannot be modified by an AI plan.`
        );
      }

      if (action.type === "remove") {
        removedIds.add(resolvedId);
      }

      normalizedActions.push({ ...action, targetNodeId: resolvedId });
      continue;
    }

    if (action.type === "style" && action.targetNodeId) {
      const resolvedId =
        action.targetNodeId === "$selected" ? sceneContext.selectedId : action.targetNodeId;
      if (!resolvedId || !nodeMap.has(resolvedId) || removedIds.has(resolvedId)) {
        throw new AppError(
          422,
          "AI_PLAN_INVALID_REFERENCE",
          `Style action referenced missing object "${action.targetNodeId}".`
        );
      }
      const targetNode = nodeMap.get(resolvedId);
      if (isEffectivelyLocked(resolvedId, nodeMap)) {
        throw new AppError(
          422,
          "AI_PLAN_TARGET_LOCKED",
          `Object "${targetNode?.name ?? resolvedId}" is locked and cannot be styled by an AI plan.`
        );
      }
      normalizedActions.push({ ...action, targetNodeId: resolvedId });
      continue;
    }

    normalizedActions.push(action);
  }

  return {
    ...output,
    actions: normalizedActions
  };
}

export function createPlanId(): string {
  return `plan-${crypto.randomBytes(6).toString("hex")}`;
}
