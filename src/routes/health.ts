import { Router, type Request, type Response } from "express";
import { isDatabaseConnected } from "../config/database.js";
import { APP_VERSION, type HealthResponse } from "../types/health.js";

export const healthRouter = Router();

healthRouter.get("/health", (_req: Request, res: Response<HealthResponse>) => {
  res.status(200).json({
    status: "ok",
    service: "promptspace-3d-api",
    version: APP_VERSION,
    database: isDatabaseConnected() ? "connected" : "disconnected",
    timestamp: new Date().toISOString()
  });
});
