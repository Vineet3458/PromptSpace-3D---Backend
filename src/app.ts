import express, { type Express } from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { openApiSpec } from "./docs/openapi.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFound.js";
import { projectsRouter } from "./modules/projects/project.routes.js";
import { healthRouter } from "./routes/health.js";

export function createApp(): Express {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      allowedHeaders: ["Content-Type", "x-owner-id"]
    })
  );
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));

  app.use("/api", healthRouter);
  app.use("/api/projects", projectsRouter);
  app.get("/api/docs.json", (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
