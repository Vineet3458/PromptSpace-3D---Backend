import { Router, type IRouter, type Request } from "express";
import { z } from "zod";
import { AppError } from "../../utils/appError.js";
import { resolveCallerScope } from "../../utils/authToken.js";
import {
  getGeneratedGlbBinary,
  getGeneration3dStatus,
  listGeneratedAssets
} from "./generation3d.service.js";

export const generation3dRouter: IRouter = Router();

const listAssetsQuerySchema = z.object({
  sceneId: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(12)
});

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

generation3dRouter.get("/status", (_req, res) => {
  res.status(200).json(getGeneration3dStatus());
});

generation3dRouter.get("/assets", async (req, res, next) => {
  try {
    const ownerKey = getCallerOwnerKey(req);
    const query = listAssetsQuerySchema.parse(req.query);
    const assets = await listGeneratedAssets(ownerKey, query.sceneId, query.limit);
    res.status(200).json({ assets });
  } catch (error) {
    next(error);
  }
});

generation3dRouter.get("/assets/:fileName", async (req, res, next) => {
  try {
    const { asset, buffer } = await getGeneratedGlbBinary(String(req.params.fileName));
    res.setHeader("Content-Type", "model/gltf-binary");
    res.setHeader("Content-Length", String(buffer.byteLength));
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("Content-Disposition", `inline; filename="${asset.assetId}.glb"`);
    res.status(200).send(buffer);
  } catch (error) {
    next(error);
  }
});
