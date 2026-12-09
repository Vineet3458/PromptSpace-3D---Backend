import { Router, type IRouter } from "express";
import { env } from "../../config/env.js";
import { generateValidatedScenePlan } from "./ai.service.js";
import {
  KNOWN_ASSET_IDS,
  KNOWN_CAMERA_PRESETS,
  KNOWN_ENVIRONMENT_PRESETS,
  KNOWN_MATERIAL_PRESETS,
  KNOWN_PRIMITIVES,
  scenePlanRequestSchema
} from "./scenePlan.schemas.js";

export const aiRouter: IRouter = Router();

aiRouter.get("/status", (_req, res) => {
  res.status(200).json({
    provider: env.AI_PROVIDER === "ollama" ? "ollama" : "local-heuristic",
    ollamaConfigured: env.AI_PROVIDER === "ollama",
    ollamaModel: env.OLLAMA_MODEL,
    ollamaHasApiKey: Boolean(env.OLLAMA_API_KEY?.trim()),
    supportedActions: ["create", "add", "edit", "remove", "replace", "style"],
    knownPrimitives: KNOWN_PRIMITIVES,
    knownAssetIds: KNOWN_ASSET_IDS,
    knownMaterialPresets: KNOWN_MATERIAL_PRESETS,
    knownEnvironmentPresets: KNOWN_ENVIRONMENT_PRESETS,
    knownCameraPresets: KNOWN_CAMERA_PRESETS
  });
});

aiRouter.post("/plan", async (req, res, next) => {
  try {
    const parsedRequest = scenePlanRequestSchema.parse(req.body);
    const result = await generateValidatedScenePlan(parsedRequest);
    res.status(200).json({ result });
  } catch (error) {
    next(error);
  }
});
