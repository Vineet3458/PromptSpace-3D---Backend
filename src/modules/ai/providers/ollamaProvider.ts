import { env } from "../../../config/env.js";
import {
  KNOWN_ASSET_IDS,
  KNOWN_CAMERA_PRESETS,
  KNOWN_ENVIRONMENT_PRESETS,
  KNOWN_MATERIAL_PRESETS,
  KNOWN_PRIMITIVES,
  type ScenePlanContext
} from "../scenePlan.schemas.js";
import type { ScenePlanProvider } from "./aiProvider.js";

const SYSTEM_PROMPT = `Output ONE JSON object for PromptSpace 3D (no markdown). Always include a clear "summary".
Valid assetIds: ${KNOWN_ASSET_IDS.join(", ")}.
Map words carefully: desk->asset-studio-desk, bookshelf->asset-bookshelf, lamp->asset-floor-lamp, monitor->asset-monitor-rig, plant->asset-potted-plant, wall panel->asset-wall-panel.
Valid primitives: ${KNOWN_PRIMITIVES.join(", ")}.
Valid materialPresetIds: ${KNOWN_MATERIAL_PRESETS.join(", ")}.
Valid environmentPresetIds: ${KNOWN_ENVIRONMENT_PRESETS.join(", ")}.
Valid cameraPresets: ${KNOWN_CAMERA_PRESETS.join(", ")}.
Examples:
User: "Create a cozy study room with a wooden desk, bookshelf, and warm lamp"
Output: {"status":"ready","intent":"create","summary":"Create a warm study layout with desk, bookshelf, and floor lamp under evening amber light.","warnings":[],"actions":[{"type":"create","starterMode":"blank","items":[{"targetKind":"asset","assetId":"asset-studio-desk","position":[0,0,0]},{"targetKind":"asset","assetId":"asset-bookshelf","position":[1.8,0,-1.1]},{"targetKind":"asset","assetId":"asset-floor-lamp","position":[-1.4,0,-0.3]}],"style":{"environmentPresetId":"evening-amber"}}]}
User: "Move Studio Cube right" -> {"status":"ready","intent":"edit","summary":"Shift Studio Cube +1m right.","warnings":[],"actions":[{"type":"edit","targetNodeId":"primitive-studio-cube","position":[-0.6,0.55,-0.4]}]}
User: "Switch lighting to evening amber" -> {"status":"ready","intent":"style","summary":"Apply evening amber mood.","warnings":[],"actions":[{"type":"style","environmentPresetId":"evening-amber"}]}
Use existing IDs from sceneContext.nodes for edit/remove/replace. Never invent non-listed assetIds or copy generic boxes unless a box/cube was requested.`;

/**
 * Open-weight LLM adapter supporting free local Ollama daemons (`http://127.0.0.1:11434`)
 * and optional Ollama Cloud (`https://ollama.com` + `OLLAMA_API_KEY`).
 * All returned JSON is treated as untrusted and verified by validateUntrustedScenePlan.
 */
export class OllamaScenePlanProvider implements ScenePlanProvider {
  readonly id = "ollama" as const;

  async generateRawPlan(prompt: string, sceneContext: ScenePlanContext): Promise<unknown> {
    const apiKey = env.OLLAMA_API_KEY?.trim();
    const isLocalLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(
      env.OLLAMA_BASE_URL
    );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(apiKey && !isLocalLoopback ? { Authorization: `Bearer ${apiKey}` } : {})
    };

    const response = await fetch(`${env.OLLAMA_BASE_URL.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        model: env.OLLAMA_MODEL,
        format: "json",
        stream: false,
        keep_alive: "15m",
        options: {
          temperature: 0.1,
          num_ctx: 2048,
          num_predict: 380
        },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({ prompt, sceneContext })
          }
        ]
      })
    });

    if (!response.ok) {
      throw new Error(`Ollama returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as { message?: { content?: string } };
    const rawContent = payload.message?.content;
    if (!rawContent) {
      throw new Error("Ollama returned an empty message payload.");
    }

    const parsed = JSON.parse(rawContent) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      !("summary" in parsed)
    ) {
      const candidate = parsed as Record<string, unknown>;
      const count = Array.isArray(candidate.actions) ? candidate.actions.length : 0;
      const intentLabel = typeof candidate.intent === "string" ? candidate.intent : "scene";
      return {
        ...candidate,
        summary:
          candidate.status === "needs_clarification"
            ? "Clarification requested by AI planner."
            : `Proposed ${intentLabel} plan (${count} action${count === 1 ? "" : "s"}).`
      };
    }

    return parsed;
  }
}
