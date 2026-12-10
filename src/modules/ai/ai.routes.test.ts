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

  it("arranges study room assets and multi-quantity monitors semantically on desk", async () => {
    const studyRes = await request(app).post("/api/ai/plan").send({
      prompt: "Create a cozy study room with a wooden desk, bookshelf, and warm lamp",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(studyRes.status).toBe(200);
    const createAction = studyRes.body.result.plan.actions[0];
    expect(createAction.type).toBe("create");
    expect(createAction.items).toHaveLength(3);
    expect(createAction.items.map((item: { assetId: string }) => item.assetId)).toEqual(
      expect.arrayContaining(["asset-studio-desk", "asset-bookshelf", "asset-floor-lamp"])
    );
    expect(createAction.style?.environmentPresetId).toBe("evening-amber");

    const dualMonitorRes = await request(app).post("/api/ai/plan").send({
      prompt: "Create a studio workspace with 2 monitors and a desk",
      preferredProvider: "local",
      sceneContext: SCENE_CONTEXT
    });
    expect(dualMonitorRes.status).toBe(200);
    const workspaceAction = dualMonitorRes.body.result.plan.actions[0];
    const monitors = workspaceAction.items.filter(
      (item: { assetId?: string }) => item.assetId === "asset-monitor-rig"
    );
    const desks = workspaceAction.items.filter(
      (item: { assetId?: string }) => item.assetId === "asset-studio-desk"
    );
    expect(monitors).toHaveLength(2);
    expect(desks).toHaveLength(1);
    for (const monitor of monitors) {
      expect(monitor.position[1]).toBe(0.77);
    }
  });

  it("falls back to complete local semantic plan when Ollama returns a degenerate single box", async () => {
    const prevUrl = env.OLLAMA_BASE_URL;
    env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            status: "ready",
            intent: "create",
            summary: "Add box primitive.",
            warnings: [],
            actions: [
              {
                type: "add",
                targetKind: "mesh",
                primitive: "box",
                name: "box",
                position: [0, 0.6, -0.5]
              }
            ]
          })
        }
      })
    }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await generateValidatedScenePlan({
        prompt: "Create a cozy study room with a wooden desk, bookshelf, and warm lamp",
        preferredProvider: "ollama",
        sceneContext: SCENE_CONTEXT
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(result.fallbackUsed).toBe(true);
      expect(result.fallbackReason).toMatch(/omitted requested objects/i);
      expect(result.provider).toBe("local-heuristic");
      expect(result.intent).toBe("create");
      const firstAction = result.plan.actions[0];
      expect(firstAction?.type).toBe("create");
      if (firstAction?.type === "create") {
        expect(firstAction.items).toHaveLength(3);
        expect(firstAction.style?.environmentPresetId).toBe("evening-amber");
      }
    } finally {
      vi.unstubAllGlobals();
      env.OLLAMA_BASE_URL = prevUrl;
    }
  });

  it("preserves complete Ollama edit responses without unnecessary fallback", async () => {
    const prevUrl = env.OLLAMA_BASE_URL;
    env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          content: JSON.stringify({
            status: "ready",
            intent: "edit",
            summary: "Move Studio Cube left.",
            warnings: [],
            actions: [
              {
                type: "edit",
                targetNodeId: "primitive-studio-cube",
                position: [-2.6, 0.55, 0]
              }
            ]
          })
        }
      })
    }));
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await generateValidatedScenePlan({
        prompt: "Move Studio Cube left",
        preferredProvider: "ollama",
        sceneContext: SCENE_CONTEXT
      });

      expect(result.fallbackUsed).toBe(false);
      expect(result.provider).toBe("ollama");
      expect(result.plan.actions[0]).toMatchObject({
        type: "edit",
        targetNodeId: "primitive-studio-cube"
      });
    } finally {
      vi.unstubAllGlobals();
      env.OLLAMA_BASE_URL = prevUrl;
    }
  });

  it("attaches spatial placement warnings when a proposed AI plan overlaps existing geometry or clips bounds", async () => {
    const collidingProvider: ScenePlanProvider = {
      id: "ollama",
      async generateRawPlan() {
        return {
          status: "ready",
          intent: "add",
          summary: "Place box overlapping Studio Cube and outside bounds.",
          warnings: [],
          actions: [
            {
              type: "add",
              targetKind: "mesh",
              primitive: "box",
              name: "Colliding Box",
              position: [-1.5, 0.55, 0]
            },
            {
              type: "add",
              targetKind: "mesh",
              primitive: "sphere",
              name: "Far Sphere",
              position: [12, 0.6, 0]
            }
          ]
        };
      }
    };

    const result = await generateValidatedScenePlan(
      { prompt: "Add box and sphere", sceneContext: SCENE_CONTEXT },
      collidingProvider
    );

    expect(result.warnings.some((w) => /overlaps existing "Studio Cube"/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /outside the default 13m × 13m/i.test(w))).toBe(true);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
