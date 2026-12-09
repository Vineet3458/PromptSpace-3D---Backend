import { env } from "../../config/env.js";
import { AppError } from "../../utils/appError.js";
import {
  createPlanId,
  SCENE_PLAN_SCHEMA_VERSION,
  validateUntrustedScenePlan,
  type RawAiPlanOutput,
  type ScenePlanRequestDto,
  type ScenePlanResponseDto
} from "./scenePlan.schemas.js";
import type { ScenePlanProvider } from "./providers/aiProvider.js";
import { LocalHeuristicProvider } from "./providers/localHeuristicProvider.js";
import { OllamaScenePlanProvider } from "./providers/ollamaProvider.js";

const localProvider = new LocalHeuristicProvider();
const ollamaProvider = new OllamaScenePlanProvider();

/**
 * Orchestrates structured AI scene-plan generation through a swappable provider abstraction,
 * enforces untrusted-output schema validation, and falls back to local heuristics if Ollama
 * is unreachable or returns an incomplete 3B schema response.
 */
export async function generateValidatedScenePlan(
  request: ScenePlanRequestDto,
  overrideProvider?: ScenePlanProvider
): Promise<ScenePlanResponseDto> {
  const chosenKey = request.preferredProvider ?? env.AI_PROVIDER;
  const primaryProvider: ScenePlanProvider =
    overrideProvider ?? (chosenKey === "ollama" ? ollamaProvider : localProvider);

  let activeProviderId = primaryProvider.id;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;
  let validated: RawAiPlanOutput;

  try {
    const rawCandidate = await primaryProvider.generateRawPlan(
      request.prompt,
      request.sceneContext
    );
    validated = validateUntrustedScenePlan(rawCandidate, request.sceneContext);
  } catch (error) {
    const canFallbackToLocal =
      !overrideProvider &&
      primaryProvider.id === "ollama" &&
      (!(error instanceof AppError) || error.code === "AI_PLAN_VALIDATION_FAILED");

    if (!canFallbackToLocal) {
      throw error instanceof AppError
        ? error
        : new AppError(
            502,
            "AI_PROVIDER_ERROR",
            error instanceof Error ? error.message : "AI provider failed to generate a plan."
          );
    }

    fallbackUsed = true;
    fallbackReason =
      error instanceof Error
        ? `Ollama fallback (${error.message}); used local heuristic planner.`
        : "Ollama fallback triggered; used local heuristic planner.";
    activeProviderId = localProvider.id;
    const localCandidate = await localProvider.generateRawPlan(
      request.prompt,
      request.sceneContext
    );
    validated = validateUntrustedScenePlan(localCandidate, request.sceneContext);
  }

  return {
    status: validated.status,
    provider: activeProviderId,
    fallbackUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
    intent: validated.intent,
    summary: validated.summary,
    ...(validated.clarificationQuestion
      ? { clarificationQuestion: validated.clarificationQuestion }
      : {}),
    warnings: validated.warnings,
    plan: {
      planId: createPlanId(),
      schemaVersion: SCENE_PLAN_SCHEMA_VERSION,
      actions: validated.actions
    }
  };
}
