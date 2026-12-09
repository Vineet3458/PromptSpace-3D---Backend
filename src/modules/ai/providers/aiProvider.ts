import type { ScenePlanContext } from "../scenePlan.schemas.js";

/**
 * Provider-independent abstraction for converting natural language scene prompts
 * into untrusted raw candidate scene plans prior to schema & semantic validation.
 */
export interface ScenePlanProvider {
  readonly id: "local-heuristic" | "ollama";
  generateRawPlan(prompt: string, sceneContext: ScenePlanContext): Promise<unknown>;
}
