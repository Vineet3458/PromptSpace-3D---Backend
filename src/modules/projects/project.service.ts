import crypto from "node:crypto";
import { AppError } from "../../utils/appError.js";
import { ProjectModel, type ProjectDocumentType } from "./project.model.js";
import {
  SCENE_SCHEMA_VERSION,
  validateSceneIntegrity,
  type CreateProjectDto,
  type SceneNodeDto,
  type ScenePayloadDto,
  type UpdateProjectDto
} from "./project.schemas.js";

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
          attribution: node.attribution ?? "CC0 1.0 Universal"
        } satisfies SceneNodeDto;
      }

      return { ...base, kind: "group" } satisfies SceneNodeDto;
    })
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
}
