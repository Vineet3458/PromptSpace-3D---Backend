import { Router, type NextFunction, type Request, type Response } from "express";
import { resolveOwnerContext } from "../../middleware/ownerContext.js";
import { requireDatabase } from "../../middleware/requireDatabase.js";
import { AppError } from "../../utils/appError.js";
import {
  createProjectSchema,
  projectIdParamSchema,
  updateProjectSchema
} from "./project.schemas.js";
import {
  createProject,
  deleteProjectById,
  getProjectById,
  listProjectsByOwner,
  updateProjectById
} from "./project.service.js";

export const projectsRouter = Router();

projectsRouter.use(requireDatabase, resolveOwnerContext);

function requireOwner(res: Response): string {
  const ownerId = res.locals.ownerId;
  if (typeof ownerId !== "string" || !ownerId) {
    throw new AppError(401, "UNAUTHORIZED", "Owner context could not be resolved.");
  }
  return ownerId;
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
