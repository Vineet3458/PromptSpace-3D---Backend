import crypto from "node:crypto";
import { AppError } from "../../utils/appError.js";
import { ProjectModel, type ProjectDocumentType } from "./project.model.js";
import { ProjectVersionModel, type ProjectVersionDocumentType } from "./projectVersion.model.js";
import {
  DEFAULT_SCENE_CAMERA_DTO,
  DEFAULT_SCENE_ENVIRONMENT_DTO,
  DEFAULT_SCENE_LIGHTING_DTO,
  SCENE_SCHEMA_VERSION,
  validateSceneIntegrity,
  type CreateProjectDto,
  type CreateProjectVersionDto,
  type SceneNodeDto,
  type ScenePayloadDto,
  type UpdateProjectDto
} from "./project.schemas.js";

export const MAX_PROJECT_VERSIONS = 25;

export interface ProjectVersionSummaryDto {
  versionId: string;
  projectId: string;
  label: string;
  kind: "manual" | "auto";
  objectCount: number;
  schemaVersion: number;
  createdAt: string;
}

export interface ProjectSummaryDto {
  projectId: string;
  ownerId: string;
  name: string;
  category: string;
  description: string;
  objectCount: number;
  starterMode: "blank" | "sample-room";
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetailDto extends ProjectSummaryDto {
  scene: ScenePayloadDto;
}

function slugifyProjectId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "project"}-${suffix}`;
}

function toSceneDto(scene: ProjectDocumentType["scene"]): ScenePayloadDto {
  return {
    schemaVersion: SCENE_SCHEMA_VERSION,
    starterMode: scene.starterMode === "blank" ? "blank" : "sample-room",
    selectedId: scene.selectedId ?? null,
    updatedAt: scene.updatedAt,
    nodes: scene.nodes.map((node) => {
      const base = {
        id: node.id,
        name: node.name,
        parentId: node.parentId ?? null,
        visible: node.visible,
        locked: node.locked,
        position: [node.position[0] ?? 0, node.position[1] ?? 0, node.position[2] ?? 0] as [
          number,
          number,
          number
        ],
        rotation: [node.rotation[0] ?? 0, node.rotation[1] ?? 0, node.rotation[2] ?? 0] as [
          number,
          number,
          number
        ],
        scale: [node.scale[0] ?? 1, node.scale[1] ?? 1, node.scale[2] ?? 1] as [
          number,
          number,
          number
        ]
      };

      if (node.kind === "mesh" && node.primitive && node.material) {
        return {
          ...base,
          kind: "mesh",
          primitive: node.primitive,
          dimensions: node.dimensions ?? "1m × 1m × 1m",
          material: {
            color: node.material.color,
            roughness: node.material.roughness,
            metalness: node.material.metalness,
            label: node.material.label
          }
        } satisfies SceneNodeDto;
      }

      if (node.kind === "asset" && node.assetId && node.modelUrl) {
        return {
          ...base,
          kind: "asset",
          assetId: node.assetId,
          modelUrl: node.modelUrl,
          format: node.format ?? "glb",
          dimensions: node.dimensions ?? "1m × 1m × 1m",
          source: node.source ?? "PromptSpace 3D Starter Pack",
          license: node.license ?? "CC0-1.0",
          attribution: node.attribution ?? "CC0 1.0 Universal",
          ...(node.material
            ? {
                material: {
                  color: node.material.color,
                  roughness: node.material.roughness,
                  metalness: node.material.metalness,
                  label: node.material.label
                }
              }
            : {})
        } satisfies SceneNodeDto;
      }

      return { ...base, kind: "group" } satisfies SceneNodeDto;
    }),
    environment: {
      backgroundColor:
        scene.environment?.backgroundColor ?? DEFAULT_SCENE_ENVIRONMENT_DTO.backgroundColor,
      groundColor: scene.environment?.groundColor ?? DEFAULT_SCENE_ENVIRONMENT_DTO.groundColor,
      fogEnabled: scene.environment?.fogEnabled ?? DEFAULT_SCENE_ENVIRONMENT_DTO.fogEnabled,
      fogColor: scene.environment?.fogColor ?? DEFAULT_SCENE_ENVIRONMENT_DTO.fogColor,
      fogNear: scene.environment?.fogNear ?? DEFAULT_SCENE_ENVIRONMENT_DTO.fogNear,
      fogFar: scene.environment?.fogFar ?? DEFAULT_SCENE_ENVIRONMENT_DTO.fogFar
    },
    lighting: {
      ambient: {
        enabled: scene.lighting?.ambient?.enabled ?? DEFAULT_SCENE_LIGHTING_DTO.ambient.enabled,
        color: scene.lighting?.ambient?.color ?? DEFAULT_SCENE_LIGHTING_DTO.ambient.color,
        intensity:
          scene.lighting?.ambient?.intensity ?? DEFAULT_SCENE_LIGHTING_DTO.ambient.intensity
      },
      hemisphere: {
        enabled:
          scene.lighting?.hemisphere?.enabled ?? DEFAULT_SCENE_LIGHTING_DTO.hemisphere.enabled,
        skyColor:
          scene.lighting?.hemisphere?.skyColor ?? DEFAULT_SCENE_LIGHTING_DTO.hemisphere.skyColor,
        groundColor:
          scene.lighting?.hemisphere?.groundColor ??
          DEFAULT_SCENE_LIGHTING_DTO.hemisphere.groundColor,
        intensity:
          scene.lighting?.hemisphere?.intensity ?? DEFAULT_SCENE_LIGHTING_DTO.hemisphere.intensity
      },
      keyLight: {
        type: scene.lighting?.keyLight?.type ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.type,
        enabled: scene.lighting?.keyLight?.enabled ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.enabled,
        color: scene.lighting?.keyLight?.color ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.color,
        intensity:
          scene.lighting?.keyLight?.intensity ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.intensity,
        position: [
          scene.lighting?.keyLight?.position?.[0] ??
            DEFAULT_SCENE_LIGHTING_DTO.keyLight.position[0],
          scene.lighting?.keyLight?.position?.[1] ??
            DEFAULT_SCENE_LIGHTING_DTO.keyLight.position[1],
          scene.lighting?.keyLight?.position?.[2] ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.position[2]
        ],
        castShadow:
          scene.lighting?.keyLight?.castShadow ?? DEFAULT_SCENE_LIGHTING_DTO.keyLight.castShadow
      },
      fillLight: {
        enabled: scene.lighting?.fillLight?.enabled ?? DEFAULT_SCENE_LIGHTING_DTO.fillLight.enabled,
        color: scene.lighting?.fillLight?.color ?? DEFAULT_SCENE_LIGHTING_DTO.fillLight.color,
        intensity:
          scene.lighting?.fillLight?.intensity ?? DEFAULT_SCENE_LIGHTING_DTO.fillLight.intensity,
        position: [
          scene.lighting?.fillLight?.position?.[0] ??
            DEFAULT_SCENE_LIGHTING_DTO.fillLight.position[0],
          scene.lighting?.fillLight?.position?.[1] ??
            DEFAULT_SCENE_LIGHTING_DTO.fillLight.position[1],
          scene.lighting?.fillLight?.position?.[2] ??
            DEFAULT_SCENE_LIGHTING_DTO.fillLight.position[2]
        ]
      }
    },
    camera: {
      projection: scene.camera?.projection ?? DEFAULT_SCENE_CAMERA_DTO.projection,
      fov: scene.camera?.fov ?? DEFAULT_SCENE_CAMERA_DTO.fov,
      orthoZoom: scene.camera?.orthoZoom ?? DEFAULT_SCENE_CAMERA_DTO.orthoZoom,
      preset: scene.camera?.preset ?? DEFAULT_SCENE_CAMERA_DTO.preset,
      position: [
        scene.camera?.position?.[0] ?? DEFAULT_SCENE_CAMERA_DTO.position[0],
        scene.camera?.position?.[1] ?? DEFAULT_SCENE_CAMERA_DTO.position[1],
        scene.camera?.position?.[2] ?? DEFAULT_SCENE_CAMERA_DTO.position[2]
      ],
      target: [
        scene.camera?.target?.[0] ?? DEFAULT_SCENE_CAMERA_DTO.target[0],
        scene.camera?.target?.[1] ?? DEFAULT_SCENE_CAMERA_DTO.target[1],
        scene.camera?.target?.[2] ?? DEFAULT_SCENE_CAMERA_DTO.target[2]
      ]
    }
  };
}

function toProjectDetail(
  doc: ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }
): ProjectDetailDto {
  const scene = toSceneDto(doc.scene);
  const fallbackIso = scene.updatedAt ?? new Date().toISOString();
  return {
    projectId: doc.projectId,
    ownerId: doc.ownerId,
    name: doc.name,
    category: doc.category,
    description: doc.description,
    objectCount: scene.nodes.length,
    starterMode: scene.starterMode,
    schemaVersion: scene.schemaVersion,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : fallbackIso,
    updatedAt: doc.updatedAt ? doc.updatedAt.toISOString() : fallbackIso,
    scene
  };
}

function toProjectSummary(
  doc: ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }
): ProjectSummaryDto {
  const detail = toProjectDetail(doc);
  return {
    projectId: detail.projectId,
    ownerId: detail.ownerId,
    name: detail.name,
    category: detail.category,
    description: detail.description,
    objectCount: detail.objectCount,
    starterMode: detail.starterMode,
    schemaVersion: detail.schemaVersion,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt
  };
}

export async function listProjectsByOwner(ownerId: string): Promise<ProjectSummaryDto[]> {
  const docs = await ProjectModel.find({ ownerId }).sort({ updatedAt: -1 }).lean();
  return docs.map((doc) =>
    toProjectSummary(doc as ProjectDocumentType & { createdAt?: Date; updatedAt?: Date })
  );
}

export async function createProject(
  ownerId: string,
  input: CreateProjectDto,
  rawBody?: unknown
): Promise<ProjectDetailDto> {
  const projectId = input.projectId ?? slugifyProjectId(input.name);

  const existing = await ProjectModel.findOne({ projectId }).lean();
  if (existing) {
    throw new AppError(
      409,
      "PROJECT_ALREADY_EXISTS",
      `A project with ID "${projectId}" already exists.`
    );
  }

  const defaultScene: ScenePayloadDto = {
    schemaVersion: SCENE_SCHEMA_VERSION,
    starterMode: "sample-room",
    selectedId: null,
    nodes: [],
    environment: DEFAULT_SCENE_ENVIRONMENT_DTO,
    lighting: DEFAULT_SCENE_LIGHTING_DTO,
    camera: DEFAULT_SCENE_CAMERA_DTO,
    updatedAt: new Date().toISOString()
  };

  const validatedScene = validateSceneIntegrity(input.scene ?? defaultScene, rawBody);

  const created = await ProjectModel.create({
    projectId,
    ownerId,
    name: input.name,
    category: input.category,
    description: input.description,
    scene: validatedScene
  });

  return toProjectDetail(
    created.toObject() as unknown as ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }
  );
}

export async function getProjectById(
  projectId: string,
  ownerId: string
): Promise<ProjectDetailDto> {
  const doc = (await ProjectModel.findOne({ projectId }).lean()) as
    (ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }) | null;

  if (!doc) {
    throw new AppError(404, "PROJECT_NOT_FOUND", `Project "${projectId}" was not found.`);
  }
  if (doc.ownerId !== ownerId) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to access this project.");
  }

  return toProjectDetail(doc);
}

export async function updateProjectById(
  projectId: string,
  ownerId: string,
  input: UpdateProjectDto,
  rawBody?: unknown
): Promise<ProjectDetailDto> {
  const existing = await ProjectModel.findOne({ projectId });
  if (!existing) {
    throw new AppError(404, "PROJECT_NOT_FOUND", `Project "${projectId}" was not found.`);
  }
  if (existing.ownerId !== ownerId) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to modify this project.");
  }

  if (input.name !== undefined) existing.name = input.name;
  if (input.category !== undefined) existing.category = input.category;
  if (input.description !== undefined) existing.description = input.description;
  if (input.scene !== undefined) {
    const validatedScene = validateSceneIntegrity(
      { ...input.scene, updatedAt: new Date().toISOString() },
      rawBody
    );
    existing.set("scene", validatedScene);
  }

  const saved = await existing.save();
  return toProjectDetail(
    saved.toObject() as ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }
  );
}

export async function deleteProjectById(projectId: string, ownerId: string): Promise<void> {
  const existing = await ProjectModel.findOne({ projectId }).lean();
  if (!existing) {
    throw new AppError(404, "PROJECT_NOT_FOUND", `Project "${projectId}" was not found.`);
  }
  if (existing.ownerId !== ownerId) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to delete this project.");
  }

  await ProjectModel.deleteOne({ projectId, ownerId });
  await ProjectVersionModel.deleteMany({ projectId, ownerId });
}

function toVersionSummary(
  doc: Pick<
    ProjectVersionDocumentType & { createdAt?: Date },
    "versionId" | "projectId" | "label" | "kind" | "objectCount" | "schemaVersion" | "createdAt"
  >
): ProjectVersionSummaryDto {
  return {
    versionId: doc.versionId,
    projectId: doc.projectId,
    label: doc.label,
    kind: doc.kind === "auto" ? "auto" : "manual",
    objectCount: doc.objectCount,
    schemaVersion: doc.schemaVersion,
    createdAt:
      doc.createdAt instanceof Date ? doc.createdAt.toISOString() : new Date().toISOString()
  };
}

async function pruneOldProjectVersions(projectId: string, ownerId: string): Promise<void> {
  const overflowDocs = await ProjectVersionModel.find({ projectId, ownerId })
    .sort({ createdAt: -1 })
    .skip(MAX_PROJECT_VERSIONS)
    .select({ _id: 1 })
    .lean();

  if (overflowDocs.length > 0) {
    await ProjectVersionModel.deleteMany({
      _id: { $in: overflowDocs.map((d) => d._id) }
    });
  }
}

export async function listProjectVersions(
  projectId: string,
  ownerId: string
): Promise<ProjectVersionSummaryDto[]> {
  await getProjectById(projectId, ownerId);

  const docs = (await ProjectVersionModel.find({ projectId, ownerId })
    .sort({ createdAt: -1 })
    .limit(MAX_PROJECT_VERSIONS)
    .select({
      versionId: 1,
      projectId: 1,
      label: 1,
      kind: 1,
      objectCount: 1,
      schemaVersion: 1,
      createdAt: 1
    })
    .lean()) as Array<
    Pick<
      ProjectVersionDocumentType & { createdAt?: Date },
      "versionId" | "projectId" | "label" | "kind" | "objectCount" | "schemaVersion" | "createdAt"
    >
  >;

  return docs.map(toVersionSummary);
}

export async function createProjectVersion(
  projectId: string,
  ownerId: string,
  input: CreateProjectVersionDto,
  rawBody?: unknown
): Promise<ProjectVersionSummaryDto> {
  const project = await getProjectById(projectId, ownerId);
  const sceneToPersist = input.scene
    ? validateSceneIntegrity({ ...input.scene, updatedAt: new Date().toISOString() }, rawBody)
    : project.scene;

  const versionId = `ver-${crypto.randomBytes(6).toString("hex")}`;
  const created = await ProjectVersionModel.create({
    versionId,
    projectId,
    ownerId,
    label: input.label,
    kind: input.kind,
    objectCount: sceneToPersist.nodes.length,
    schemaVersion: sceneToPersist.schemaVersion,
    scene: sceneToPersist
  });

  await pruneOldProjectVersions(projectId, ownerId);
  return toVersionSummary(
    created.toObject() as unknown as ProjectVersionDocumentType & { createdAt?: Date }
  );
}

/**
 * Restores a previously saved version into the active project document without deleting
 * or overwriting history: first records an automatic backup checkpoint of the current scene.
 */
export async function restoreProjectVersion(
  projectId: string,
  ownerId: string,
  versionId: string
): Promise<{
  project: ProjectDetailDto;
  backupVersion: ProjectVersionSummaryDto;
  restoredFromVersionId: string;
}> {
  const existingProject = await ProjectModel.findOne({ projectId });
  if (!existingProject) {
    throw new AppError(404, "PROJECT_NOT_FOUND", `Project "${projectId}" was not found.`);
  }
  if (existingProject.ownerId !== ownerId) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "You do not have permission to restore versions of this project."
    );
  }

  const targetVersion = (await ProjectVersionModel.findOne({
    projectId,
    ownerId,
    versionId
  }).lean()) as (ProjectVersionDocumentType & { createdAt?: Date }) | null;

  if (!targetVersion) {
    throw new AppError(404, "VERSION_NOT_FOUND", `Saved version "${versionId}" was not found.`);
  }

  // Non-destructive safeguard: snapshot the current active scene before restoring
  const currentSceneDto = toSceneDto(existingProject.scene);
  const backupDoc = await ProjectVersionModel.create({
    versionId: `ver-${crypto.randomBytes(6).toString("hex")}`,
    projectId,
    ownerId,
    label: `Auto-backup before restoring "${targetVersion.label}"`.slice(0, 120),
    kind: "auto",
    objectCount: currentSceneDto.nodes.length,
    schemaVersion: currentSceneDto.schemaVersion,
    scene: currentSceneDto
  });

  const restoredScene = validateSceneIntegrity({
    ...toSceneDto(targetVersion.scene),
    updatedAt: new Date().toISOString()
  });

  existingProject.set("scene", restoredScene);
  const savedProject = await existingProject.save();
  await pruneOldProjectVersions(projectId, ownerId);

  return {
    project: toProjectDetail(
      savedProject.toObject() as ProjectDocumentType & { createdAt?: Date; updatedAt?: Date }
    ),
    backupVersion: toVersionSummary(
      backupDoc.toObject() as unknown as ProjectVersionDocumentType & { createdAt?: Date }
    ),
    restoredFromVersionId: versionId
  };
}
