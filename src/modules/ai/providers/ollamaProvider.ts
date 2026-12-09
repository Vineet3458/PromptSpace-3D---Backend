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

const SYSTEM_PROMPT = `Output ONE valid JSON object for PromptSpace 3D (no markdown/code):
{"status":"ready"|"needs_clarification","intent":"create"|"add"|"edit"|"remove"|"replace"|"style"|"clarify","summary":"short description","clarificationQuestion":"only when needs_clarification","warnings":[],"actions":[]}
Action shapes:
- {"type":"add","targetKind":"asset","assetId":"ASSET_ID","position":[x,0,z]}
- {"type":"add","targetKind":"mesh","primitive":"PRIMITIVE","position":[x,0.6,z]}
- {"type":"create","starterMode":"blank","items":[{"targetKind":"asset","assetId":"ASSET_ID","position":[x,0,z]}]}
- {"type":"edit","targetNodeId":"ID_FROM_NODES","position":[x,y,z]}
- {"type":"remove","targetNodeId":"ID_FROM_NODES"}
- {"type":"replace","targetNodeId":"ID_FROM_NODES","preserveTransform":true,"replacement":{"targetKind":"asset","assetId":"ASSET_ID"}}
- {"type":"style","environmentPresetId":"ENV_ID","keyLightType":"directional|point|spot","cameraPreset":"CAM_ID","materialPresetId":"MAT_ID","targetNodeId":"optional"}
Allowed PRIMITIVE: ${KNOWN_PRIMITIVES.join(", ")}
Allowed ASSET_ID: ${KNOWN_ASSET_IDS.join(", ")}
Allowed MAT_ID: ${KNOWN_MATERIAL_PRESETS.join(", ")}
Allowed ENV_ID: ${KNOWN_ENVIRONMENT_PRESETS.join(", ")}
Allowed CAM_ID: ${KNOWN_CAMERA_PRESETS.join(", ")}
If ambiguous or unsupported object, return status="needs_clarification", intent="clarify", actions=[], and clarificationQuestion.`;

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
          num_predict: 350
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
