import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { openApiSpec } from "./docs/openapi.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFound.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { aiRouter } from "./modules/ai/ai.routes.js";
import { generation3dRouter } from "./modules/generation3d/generation3d.routes.js";
import { jobsRouter } from "./modules/jobs/job.routes.js";
import { projectsRouter } from "./modules/projects/project.routes.js";
import { healthRouter } from "./routes/health.js";

export function createApp(): Express {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
      allowedHeaders: ["Content-Type", "Authorization", "x-client-session"]
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));

  app.use("/api", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/3d", generation3dRouter);
  app.use("/api/jobs", jobsRouter);
  app.get("/api/docs.json", (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
