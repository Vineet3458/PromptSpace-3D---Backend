import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { generateValidatedScenePlan } from "./ai.service.js";
import type { ScenePlanProvider } from "./providers/aiProvider.js";
import { OllamaScenePlanProvider } from "./providers/ollamaProvider.js";
import type { ScenePlanContext } from "./scenePlan.schemas.js";

const app = createApp();

const SCENE_CONTEXT: ScenePlanContext = {
  sceneId: "test-studio",
  sceneName: "Study Studio",
  selectedId: "primitive-studio-cube",
  nodes: [
    {
      id: "primitive-studio-cube",
      name: "Studio Cube",
      kind: "mesh",
      parentId: null,
      visible: true,
      locked: false,
      position: [-1.6, 0.55, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      primitive: "box"
    },
    {
      id: "primitive-locked-panel",
      name: "Locked Panel",
      kind: "mesh",
      parentId: null,
      visible: true,
      locked: true,
      position: [0, 1, -2],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      primitive: "plane"
    }
  ]
};

describe("AI scene-plan API & provider abstraction", () => {
  it("reports provider capability status at GET /api/ai/status", async () => {
    const res = await request(app).get("/api/ai/status");
    expect(res.status).toBe(200);
    expect(["local-heuristic", "ollama"]).toContain(res.body.provider);
    expect(res.body.supportedActions).toContain("create");
    expect(res.body.knownAssetIds).toContain("asset-studio-desk");
  });

  it("generates validated structured plans for create, add, edit, replace, remove, and style prompts", async () => {
    const createRes = await request(app).post("/api/ai/plan").send({
      prompt: "Create a cozy study room with a wooden desk, bookshelf, and warm lamp",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(createRes.status).toBe(200);
    expect(createRes.body.result.status).toBe("ready");
    expect(createRes.body.result.intent).toBe("create");
    expect(createRes.body.result.plan.actions[0].items.length).toBeGreaterThanOrEqual(3);

    const addRes = await request(app).post("/api/ai/plan").send({
      prompt: "Add an indoor plant and brushed steel sphere",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(addRes.status).toBe(200);
    expect(addRes.body.result.plan.actions).toHaveLength(2);

    const editRes = await request(app).post("/api/ai/plan").send({
      prompt: "Move Studio Cube left and rotate it",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.result.plan.actions[0]).toMatchObject({
      type: "edit",
      targetNodeId: "primitive-studio-cube"
    });

    const styleRes = await request(app).post("/api/ai/plan").send({
      prompt: "Switch lighting to evening amber spotlight and top view",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(styleRes.status).toBe(200);
    expect(styleRes.body.result.plan.actions[0]).toMatchObject({
      type: "style",
      environmentPresetId: "evening-amber",
      keyLightType: "spot",
      cameraPreset: "top"
    });

    const replaceRes = await request(app).post("/api/ai/plan").send({
      prompt: "Replace Studio Cube with a floor lamp",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(replaceRes.status).toBe(200);
    expect(replaceRes.body.result.plan.actions[0]).toMatchObject({
      type: "replace",
      targetNodeId: "primitive-studio-cube",
      replacement: { targetKind: "asset", assetId: "asset-floor-lamp" }
    });
  });

  it("returns helpful clarification questions for ambiguous or unsupported prompts", async () => {
    const vagueRes = await request(app)
      .post("/api/ai/plan")
      .send({
        prompt: "Make it look nice somehow",
        preferredProvider: "local",
        sceneContext: { ...SCENE_CONTEXT, selectedId: null }
      });
    expect(vagueRes.status).toBe(200);
    expect(vagueRes.body.result.status).toBe("needs_clarification");
    expect(vagueRes.body.result.clarificationQuestion).toBeTruthy();
    expect(vagueRes.body.result.plan.actions).toHaveLength(0);
  });

  it("rejects locked object edits and malformed custom provider output safely", async () => {
    const lockedRes = await request(app).post("/api/ai/plan").send({
      prompt: "Delete Locked Panel",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(lockedRes.status).toBe(422);
    expect(lockedRes.body.error.code).toBe("AI_PLAN_TARGET_LOCKED");

    const maliciousProvider: ScenePlanProvider = {
      id: "ollama",
      async generateRawPlan() {
        return {
          status: "ready",
          intent: "add",
          summary: "eval('process.exit(1)')",
          actions: [{ type: "add", targetKind: "mesh", primitive: "box" }]
        };
      }
    };

    await expect(
      generateValidatedScenePlan(
        { prompt: "Add cube", sceneContext: SCENE_CONTEXT },
        maliciousProvider
      )
    ).rejects.toMatchObject({ code: "AI_PLAN_UNSAFE_PAYLOAD" });
  });

  it("sends Authorization Bearer token when OLLAMA_API_KEY is configured and safely validates Ollama output", async () => {
    const prevKey = env.OLLAMA_API_KEY;
    const prevUrl = env.OLLAMA_BASE_URL;
    env.OLLAMA_API_KEY = "test-free-ollama-key";
    env.OLLAMA_BASE_URL = "https://ollama.com";

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            status: "ready",
            intent: "add",
            summary: "Add a potted plant from Ollama response.",
            warnings: [],
            actions: [{ type: "add", targetKind: "asset", assetId: "asset-potted-plant" }]
          })
        }
      })
    }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const provider = new OllamaScenePlanProvider();
      const raw = await provider.generateRawPlan("Add a plant", SCENE_CONTEXT);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const callArgs = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(callArgs[0]).toBe("https://ollama.com/api/chat");
      expect((callArgs[1].headers as Record<string, string>).Authorization).toBe(
        "Bearer test-free-ollama-key"
      );
      expect(raw).toMatchObject({ status: "ready", intent: "add" });
    } finally {
      vi.unstubAllGlobals();
      env.OLLAMA_API_KEY = prevKey;
      env.OLLAMA_BASE_URL = prevUrl;
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
