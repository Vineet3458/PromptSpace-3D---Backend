import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { RedisMemoryServer } from "redis-memory-server";
import { io as createSocketClient } from "socket.io-client";
import request from "supertest";
import { createApp } from "../../app.js";
import { connectDatabase, disconnectDatabase } from "../../config/database.js";
import { env } from "../../config/env.js";
import { closeJobSocketServer, initJobSocketServer } from "../../sockets/jobSocket.js";
import { AppError } from "../../utils/appError.js";
import { GenerationJobModel } from "../jobs/job.model.js";
import type { GenerationJobDto } from "../jobs/job.schemas.js";
import {
  initGenerationJobs,
  resetGenerationJobStateForTests,
  shutdownGenerationJobs
} from "../jobs/job.service.js";
import { GeneratedAssetModel, clearMemoryGeneratedAssets } from "./generation3d.model.js";
import { generateNormalized3dAsset } from "./generation3d.service.js";
import { packGlbBinary, validateAndNormalizeGlb } from "./glbPipeline.js";
import { objectStorageService } from "./objectStorage.service.js";
import type { Model3dProvider } from "./providers/model3dProvider.js";

const app = createApp();
let mongoServer: MongoMemoryServer;
let redisServer: RedisMemoryServer;
let redisUrl: string;
let httpServer: http.Server;
let serverUrl: string;
let tempBucketDir: string;

const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function makeRawCubeGlb(size = 10): Buffer {
  const half = size / 2;
  const positions = new Float32Array([
    -half,
    0,
    half,
    half,
    size,
    half,
    -half,
    0,
    -half,
    half,
    size,
    -half
  ]);
  const bin = Buffer.from(positions.buffer);
  return packGlbBinary(
    {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "RawCube", mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.byteLength }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 4,
          type: "VEC3",
          min: [-half, 0, -half],
          max: [half, size, half]
        }
      ],
      buffers: [{ byteLength: bin.byteLength }]
    },
    bin
  );
}

describe("Step 13 — Free 3D generation provider, GLB normalization & object storage", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await connectDatabase(mongoServer.getUri());

    redisServer = new RedisMemoryServer();
    const host = await redisServer.getHost();
    const port = await redisServer.getPort();
    redisUrl = `redis://${host}:${port}`;

    tempBucketDir = await fs.mkdtemp(path.join(os.tmpdir(), "ps3d-objects-"));
    objectStorageService.setBaseDirForTests(tempBucketDir);

    httpServer = http.createServer(app);
    initJobSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind server.");
    serverUrl = `http://127.0.0.1:${addr.port}`;
  }, 60000);

  afterAll(async () => {
    await shutdownGenerationJobs();
    await closeJobSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDatabase();
    await mongoServer.stop();
    await redisServer.stop();
    await fs.rm(tempBucketDir, { recursive: true, force: true });
  }, 30000);

  beforeEach(async () => {
    resetGenerationJobStateForTests();
    clearMemoryGeneratedAssets();
    await GenerationJobModel.deleteMany({});
    await GeneratedAssetModel.deleteMany({});
  });

  it("reports free-first 3D capabilities at GET /api/3d/status", async () => {
    const res = await request(app).get("/api/3d/status");
    expect(res.status).toBe(200);
    expect(res.body.supportedModes).toEqual(["text-to-3d", "image-to-3d"]);
    expect(res.body.costPolicy).toMatch(/Free-First/i);
    expect(["s3", "local-fs"]).toContain(res.body.storageBackend);
  });

  it("validates GLB binaries, rejects corrupt/oversized payloads, and normalizes scale + attribution", () => {
    expect(() =>
      validateAndNormalizeGlb(
        Buffer.from("not-a-glb-file-at-all"),
        {
          provider: "procedural-glb",
          modelName: "test",
          license: "CC0-1.0",
          attribution: "Test",
          promptSummary: "chair"
        },
        1024 * 1024
      )
    ).toThrow(/glTF 2\.0 binary/i);

    const hugeRaw = makeRawCubeGlb(10);
    expect(() =>
      validateAndNormalizeGlb(
        hugeRaw,
        {
          provider: "procedural-glb",
          modelName: "test",
          license: "CC0-1.0",
          attribution: "Test",
          promptSummary: "cube"
        },
        100
      )
    ).toThrow(/exceeds maximum/i);

    const normalized = validateAndNormalizeGlb(
      hugeRaw,
      {
        provider: "huggingface-gradio",
        modelName: "stabilityai/TripoSR",
        license: "MIT",
        attribution: "Generated via TripoSR",
        promptSummary: "Giant sculpture"
      },
      5 * 1024 * 1024,
      1.4
    );

    expect(normalized.buffer.readUInt32LE(0)).toBe(0x46546c67);
    expect(normalized.boundingBox.height).toBeCloseTo(1.4, 1);
    const jsonLen = normalized.buffer.readUInt32LE(12);
    const doc = JSON.parse(normalized.buffer.subarray(20, 20 + jsonLen).toString("utf8")) as {
      asset: { extras: { license: string; attribution: string } };
      nodes: Array<{ name?: string; scale?: number[] }>;
    };
    expect(doc.asset.extras.license).toBe("MIT");
    expect(doc.asset.extras.attribution).toBe("Generated via TripoSR");
    expect(doc.nodes.some((n) => n.name === "PromptSpaceNormalizedRoot")).toBe(true);
  });

  it("falls back gracefully to offline procedural GLB when provider is unavailable or rate-limited", async () => {
    const prevMode = env.MODEL_3D_PROVIDER;
    const prevFallback = env.HF_3D_FALLBACK_LOCAL;
    env.MODEL_3D_PROVIDER = "procedural";
    env.HF_3D_FALLBACK_LOCAL = true;

    try {
      const asset = await generateNormalized3dAsset({
        ownerKey: "guest:step13-test",
        sceneId: "studio-scene",
        mode: "text-to-3d",
        prompt: "Wooden studio armchair"
      });

      expect(asset.provider).toBe("procedural-glb");
      expect(asset.license).toBe("CC0-1.0");
      expect(asset.storageBackend).toBe("local-fs");
      expect(asset.modelUrl).toMatch(/\/api\/3d\/assets\/gen-[a-f0-9]+\.glb$/);

      // Verify GLB stored cleanly in object storage and streamed via HTTP
      const fileRes = await request(app).get(`/api/3d/assets/${asset.assetId}.glb`);
      expect(fileRes.status).toBe(200);
      expect(fileRes.headers["content-type"]).toContain("model/gltf-binary");
      const bodyBuf = Buffer.isBuffer(fileRes.body) ? fileRes.body : Buffer.from(fileRes.text);
      expect(bodyBuf.readUInt32LE(0)).toBe(0x46546c67);
    } finally {
      env.MODEL_3D_PROVIDER = prevMode;
      env.HF_3D_FALLBACK_LOCAL = prevFallback;
    }
  });

  it("executes async generate-3d-asset job via BullMQ + Socket.IO and stores normalized GLB metadata", async () => {
    const customMockProvider: Model3dProvider = {
      id: "huggingface-gradio",
      async generateGlb() {
        return {
          glbBuffer: makeRawCubeGlb(2.0),
          providerId: "huggingface-gradio",
          modelName: "stabilityai/TripoSR",
          source: "Hugging Face Space (stabilityai/TripoSR)",
          license: "MIT",
          attribution: "Generated via stabilityai/TripoSR on Hugging Face Spaces",
          warnings: []
        };
      }
    };

    await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 1,
      timeoutMs: 8000,
      asset3dRunner: (input) => generateNormalized3dAsset(input, customMockProvider)
    });

    const sessionId = "guest_step13_socket_01";
    const sceneId = "scene-3d-gen";
    const socket = createSocketClient(serverUrl, {
      transports: ["websocket"],
      auth: { clientSessionId: sessionId, sceneId }
    });
    await new Promise<void>((r) => socket.on("connect", () => r()));

    const donePromise = new Promise<GenerationJobDto>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("3D job socket timeout")), 6000);
      socket.on("job:status", ({ job }: { job: GenerationJobDto }) => {
        if (job.status === "succeeded" || job.status === "failed") {
          clearTimeout(t);
          resolve(job);
        }
      });
    });

    const enqueueRes = await request(app)
      .post("/api/jobs")
      .set("x-client-session", sessionId)
      .send({
        kind: "generate-3d-asset",
        mode: "image-to-3d",
        prompt: "Minimal sculptural desk lamp",
        imageDataUrl: TINY_PNG_DATA_URL,
        sceneContext: { sceneId, sceneName: "3D Gen Test", selectedId: null, nodes: [] }
      });

    expect(enqueueRes.status).toBe(202);
    const finished = await donePromise;
    expect(finished.status).toBe("succeeded");
    expect(finished.generatedAsset).toBeDefined();
    expect(finished.generatedAsset?.provider).toBe("huggingface-gradio");
    expect(finished.generatedAsset?.license).toBe("MIT");
    expect(finished.generatedAsset?.storageBackend).toBe("local-fs");

    const listRes = await request(app)
      .get(`/api/3d/assets?sceneId=${sceneId}`)
      .set("x-client-session", sessionId);
    expect(listRes.status).toBe(200);
    expect(listRes.body.assets).toHaveLength(1);
    expect(listRes.body.assets[0].assetId).toBe(finished.generatedAsset?.assetId);

    const dlRes = await request(app).get(`/api/3d/assets/${finished.generatedAsset?.assetId}.glb`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers["content-type"]).toContain("model/gltf-binary");

    // Verify invalid image reference rejection
    await expect(
      generateNormalized3dAsset({
        ownerKey: "guest:step13-test",
        sceneId,
        mode: "image-to-3d",
        prompt: "Missing image"
      })
    ).rejects.toBeInstanceOf(AppError);

    socket.disconnect();
  });
});
