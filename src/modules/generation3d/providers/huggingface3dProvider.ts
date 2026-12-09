import { Client } from "@gradio/client";
import { env } from "../../../config/env.js";
import { AppError } from "../../../utils/appError.js";
import type {
  Generate3dModelInput,
  Generate3dRawOutput,
  Model3dProvider
} from "./model3dProvider.js";

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match?.[1] || !match?.[2]) {
    throw new AppError(
      400,
      "INVALID_REFERENCE_IMAGE",
      "Reference image must be a valid PNG, JPEG, or WebP base64 data URL."
    );
  }
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > 4 * 1024 * 1024) {
    throw new AppError(
      400,
      "REFERENCE_IMAGE_TOO_LARGE",
      "Reference image must be between 1 byte and 4 MB."
    );
  }
  return new Blob([bytes], { type: mime });
}

function extractGlbUrlFromGradioOutput(data: unknown): string | null {
  const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    if (typeof current === "string" && /\.glb(\?.*)?$/i.test(current)) {
      return current;
    }
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (typeof record.url === "string" && /\.glb(\?.*)?$/i.test(record.url)) {
        return record.url;
      }
      if (
        typeof record.path === "string" &&
        /^https?:\/\//i.test(record.path) &&
        /\.glb(\?.*)?$/i.test(record.path)
      ) {
        return record.path;
      }
      for (const value of Object.values(record)) {
        if (value && (typeof value === "object" || typeof value === "string")) {
          queue.push(value);
        }
      }
    }
  }
  return null;
}

/**
 * Free-tier Hugging Face Spaces Gradio API adapter (`tencent/Hunyuan3D-2.1` or `stabilityai/TripoSR`).
 * Supports optional free `HF_TOKEN` for personal ZeroGPU quotas and handles downloads safely.
 */
export class HuggingFaceGradio3dProvider implements Model3dProvider {
  readonly id = "huggingface-gradio" as const;

  async generateGlb(input: Generate3dModelInput): Promise<Generate3dRawOutput> {
    const spaceId =
      input.mode === "image-to-3d" ? env.HF_IMAGE_TO_3D_SPACE : env.HF_TEXT_TO_3D_SPACE;
    const hfToken = env.HF_TOKEN?.trim();
    const clientOptions =
      hfToken && hfToken.startsWith("hf_") ? { token: hfToken as `hf_${string}` } : undefined;

    let client: Client | null = null;
    try {
      client = await Client.connect(spaceId, clientOptions);
      const apiInfo = await client.view_api();
      const namedEndpoints = Object.keys(apiInfo.named_endpoints ?? {});

      let resultData: unknown;
      if (input.mode === "image-to-3d") {
        if (!input.imageDataUrl) {
          throw new AppError(
            400,
            "MISSING_REFERENCE_IMAGE",
            "An image is required for image-to-3d mode."
          );
        }
        const imageBlob = dataUrlToBlob(input.imageDataUrl);
        const preferredEndpoint =
          namedEndpoints.find((name) => /generate|shape|predict|run/i.test(name)) ??
          namedEndpoints[0] ??
          "/predict";
        const prediction = await client.predict(preferredEndpoint, [imageBlob]);
        resultData = prediction.data;
      } else {
        const preferredEndpoint =
          namedEndpoints.find((name) => /text|shape|generate|gen/i.test(name)) ??
          namedEndpoints[0] ??
          "/predict";
        const prediction = await client.predict(preferredEndpoint, {
          caption: input.prompt,
          prompt: input.prompt
        });
        resultData = prediction.data;
      }

      const glbUrl = extractGlbUrlFromGradioOutput(resultData);
      if (!glbUrl) {
        throw new AppError(
          502,
          "HF_NO_GLB_RETURNED",
          `Space "${spaceId}" did not return a .glb artifact URL.`
        );
      }

      const maxBytes = Math.round(env.MAX_GENERATED_GLB_MB * 1024 * 1024);
      const downloadRes = await fetch(glbUrl, {
        ...(hfToken ? { headers: { Authorization: `Bearer ${hfToken}` } } : {}),
        signal: input.signal ?? AbortSignal.timeout(45000)
      });
      if (!downloadRes.ok) {
        throw new AppError(
          502,
          "HF_GLB_DOWNLOAD_FAILED",
          `Unable to download GLB asset (HTTP ${downloadRes.status}).`
        );
      }

      const arrayBuf = await downloadRes.arrayBuffer();
      if (arrayBuf.byteLength > maxBytes) {
        throw new AppError(
          422,
          "GLB_FILE_TOO_LARGE",
          "Downloaded GLB exceeded configured size limit."
        );
      }

      const isTripoSr = /triposr/i.test(spaceId);
      return {
        glbBuffer: Buffer.from(arrayBuf),
        providerId: this.id,
        modelName: spaceId,
        source: `Hugging Face Space (${spaceId})`,
        license: isTripoSr ? "MIT" : "Tencent-Hunyuan-Community-License",
        attribution: `Generated via ${spaceId} on Hugging Face Spaces`,
        warnings: []
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const rawMsg =
        error instanceof Error ? error.message : "Hugging Face 3D Space request failed.";
      const isQuotaOrRateLimit = /zerogpu|quota|rate limit|429|queue full|exceeded/i.test(rawMsg);
      throw new AppError(
        isQuotaOrRateLimit ? 429 : 502,
        isQuotaOrRateLimit ? "HF_QUOTA_EXCEEDED" : "HF_PROVIDER_UNAVAILABLE",
        isQuotaOrRateLimit
          ? "Free Hugging Face ZeroGPU Space quota is currently busy or exhausted."
          : "External Hugging Face 3D Space is temporarily unavailable."
      );
    } finally {
      if (client) {
        client.close();
      }
    }
  }
}
