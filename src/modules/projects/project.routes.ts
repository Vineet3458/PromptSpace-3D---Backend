import { Router, type NextFunction, type Request, type Response } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import { requireDatabase } from "../../middleware/requireDatabase.js";
import { AppError } from "../../utils/appError.js";
import {
  createProjectSchema,
  createProjectVersionSchema,
  projectIdParamSchema,
  updateProjectSchema,
  versionIdParamSchema
} from "./project.schemas.js";
import {
  createProject,
  createProjectVersion,
  deleteProjectById,
  getProjectById,
  listProjectVersions,
  listProjectsByOwner,
  restoreProjectVersion,
  updateProjectById
} from "./project.service.js";

export const projectsRouter = Router();

projectsRouter.use(requireDatabase, requireAuth);

function requireOwner(res: Response): string {
  const userId = res.locals.userId;
  if (typeof userId !== "string" || !userId) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
  }
  return userId;
}

projectsRouter.get("/", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId = requireOwner(res);
    const projects = await listProjectsByOwner(ownerId);
    res.status(200).json({ projects });
  } catch (error) {
    next(error);
  }
});

projectsRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId = requireOwner(res);
    const body = createProjectSchema.parse(req.body);
    const project = await createProject(ownerId, body, req.body);
    res.status(201).json({ project });
  } catch (error) {
    next(error);
  }
});

projectsRouter.get("/:projectId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId = requireOwner(res);
    const { projectId } = projectIdParamSchema.parse(req.params);
    const project = await getProjectById(projectId, ownerId);
    res.status(200).json({ project });
  } catch (error) {
    next(error);
  }
});

projectsRouter.put("/:projectId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId = requireOwner(res);
    const { projectId } = projectIdParamSchema.parse(req.params);
    const body = updateProjectSchema.parse(req.body);
    const project = await updateProjectById(projectId, ownerId, body, req.body);
    res.status(200).json({ project });
  } catch (error) {
    next(error);
  }
});

projectsRouter.delete("/:projectId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ownerId = requireOwner(res);
    const { projectId } = projectIdParamSchema.parse(req.params);
    await deleteProjectById(projectId, ownerId);
    res.status(200).json({ deleted: true, projectId });
  } catch (error) {
    next(error);
  }
});

projectsRouter.get(
  "/:projectId/versions",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ownerId = requireOwner(res);
      const { projectId } = projectIdParamSchema.parse(req.params);
      const versions = await listProjectVersions(projectId, ownerId);
      res.status(200).json({ versions });
    } catch (error) {
      next(error);
    }
  }
);

projectsRouter.post(
  "/:projectId/versions",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ownerId = requireOwner(res);
      const { projectId } = projectIdParamSchema.parse(req.params);
      const body = createProjectVersionSchema.parse(req.body);
      const version = await createProjectVersion(projectId, ownerId, body, req.body);
      res.status(201).json({ version });
    } catch (error) {
      next(error);
    }
  }
);

projectsRouter.post(
  "/:projectId/versions/:versionId/restore",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ownerId = requireOwner(res);
      const { projectId, versionId } = versionIdParamSchema.parse(req.params);
      const outcome = await restoreProjectVersion(projectId, ownerId, versionId);
      res.status(200).json(outcome);
    } catch (error) {
      next(error);
    }
  }
);
