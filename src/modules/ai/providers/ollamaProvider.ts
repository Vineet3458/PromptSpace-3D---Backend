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

const SYSTEM_PROMPT = `You are PromptSpace 3D's structured scene planner.
Return ONLY valid JSON matching { status: "ready" | "needs_clarification", intent: "create" | "add" | "edit" | "remove" | "replace" | "style" | "clarify", summary: string, clarificationQuestion?: string, warnings: string[], actions: ScenePlanAction[] }.
Allowed primitives: ${KNOWN_PRIMITIVES.join(", ")}.
Allowed assetIds: ${KNOWN_ASSET_IDS.join(", ")}.
Allowed materialPresetIds: ${KNOWN_MATERIAL_PRESETS.join(", ")}.
Allowed environmentPresetIds: ${KNOWN_ENVIRONMENT_PRESETS.join(", ")}.
Allowed cameraPresets: ${KNOWN_CAMERA_PRESETS.join(", ")}.
Never emit code, scripts, or unknown object types.`;

/**
 * Optional open-weight LLM adapter supporting both free local Ollama daemons
 * (`http://127.0.0.1:11434`) and free-tier Ollama Cloud (`https://ollama.com` + `OLLAMA_API_KEY`).
 * All returned JSON is treated as untrusted and verified by validateUntrustedScenePlan.
 */
export class OllamaScenePlanProvider implements ScenePlanProvider {
  readonly id = "ollama" as const;

  async generateRawPlan(prompt: string, sceneContext: ScenePlanContext): Promise<unknown> {
    const apiKey = env.OLLAMA_API_KEY?.trim();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    };

    const response = await fetch(`${env.OLLAMA_BASE_URL.replace(/\/$/, "")}/api/chat`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        model: env.OLLAMA_MODEL,
        format: "json",
        stream: false,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: JSON.stringify({
              prompt,
              sceneContext
            })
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

    return JSON.parse(rawContent) as unknown;
  }
}
