import { Router, type IRouter, type Request } from "express";
import { AppError } from "../../utils/appError.js";
import { resolveCallerScope } from "../../utils/authToken.js";
import { enqueueGenerationJobSchema, sceneJobsQuerySchema } from "./job.schemas.js";
import {
  cancelGenerationJobForOwner,
  enqueueGenerationJob,
  getGenerationJobForOwner,
  getJobQueueHealth,
  listGenerationJobsForOwner
} from "./job.service.js";

export const jobsRouter: IRouter = Router();

function getCallerOwnerKey(req: Request): string {
  const caller = resolveCallerScope({
    cookies: req.cookies as Record<string, unknown> | undefined,
    headers: req.headers,
    allowEphemeralFallback: true
  });
  if (!caller) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid session context.");
  }
  return caller.ownerKey;
}

jobsRouter.get("/health", (_req, res) => {
  res.status(200).json(getJobQueueHealth());
});

jobsRouter.get("/", async (req, res, next) => {
  try {
    const ownerKey = getCallerOwnerKey(req);
    const query = sceneJobsQuerySchema.parse(req.query);
    const jobs = await listGenerationJobsForOwner(ownerKey, query.sceneId, query.limit);
    res.status(200).json({ jobs });
  } catch (error) {
    next(error);
  }
});

jobsRouter.post("/", async (req, res, next) => {
  try {
    const ownerKey = getCallerOwnerKey(req);
    const payload = enqueueGenerationJobSchema.parse(req.body);
    const { job, deduplicated } = await enqueueGenerationJob(ownerKey, payload);
    res.status(deduplicated ? 200 : 202).json({ job, deduplicated });
  } catch (error) {
    next(error);
  }
});

jobsRouter.get("/:jobId", async (req, res, next) => {
  try {
    const ownerKey = getCallerOwnerKey(req);
    const job = await getGenerationJobForOwner(ownerKey, String(req.params.jobId));
    res.status(200).json({ job });
  } catch (error) {
    next(error);
  }
});

jobsRouter.post("/:jobId/cancel", async (req, res, next) => {
  try {
    const ownerKey = getCallerOwnerKey(req);
    const job = await cancelGenerationJobForOwner(ownerKey, String(req.params.jobId));
    res.status(200).json({ job });
  } catch (error) {
    next(error);
  }
});
