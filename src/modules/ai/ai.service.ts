import { env } from "../../config/env.js";
import { AppError } from "../../utils/appError.js";
import {
  SCENE_PLAN_SCHEMA_VERSION,
  createPlanId,
  validateUntrustedScenePlan,
  type KnownAssetId,
  type KnownPrimitive,
  type RawAiPlanOutput,
  type ScenePlanAction,
  type ScenePlanRequestDto,
  type ScenePlanResponseDto
} from "./scenePlan.schemas.js";
import type { ScenePlanProvider } from "./providers/aiProvider.js";
import { findObjectsInText, LocalHeuristicProvider } from "./providers/localHeuristicProvider.js";
import { OllamaScenePlanProvider } from "./providers/ollamaProvider.js";
import { collectPlanSpatialWarnings } from "./spatialValidation.js";

const localProvider = new LocalHeuristicProvider();
const ollamaProvider = new OllamaScenePlanProvider();

interface PlanInventory {
  totalObjects: number;
  assetCounts: Map<KnownAssetId, number>;
  primitiveSet: Set<KnownPrimitive>;
  hasStyle: boolean;
}

function addSpecToInventory(
  spec:
    | { targetKind: "asset"; assetId: KnownAssetId }
    | { targetKind: "mesh"; primitive: KnownPrimitive },
  inventory: PlanInventory
): void {
  inventory.totalObjects += 1;
  if (spec.targetKind === "asset") {
    inventory.assetCounts.set(spec.assetId, (inventory.assetCounts.get(spec.assetId) ?? 0) + 1);
  } else {
    inventory.primitiveSet.add(spec.primitive);
  }
}

function collectPlanInventory(actions: ScenePlanAction[]): PlanInventory {
  const inventory: PlanInventory = {
    totalObjects: 0,
    assetCounts: new Map(),
    primitiveSet: new Set(),
    hasStyle: false
  };

  for (const action of actions) {
    if (action.type === "create") {
      for (const item of action.items) {
        addSpecToInventory(item, inventory);
      }
      if (action.style) {
        inventory.hasStyle = true;
      }
    } else if (action.type === "add") {
      addSpecToInventory(action, inventory);
    } else if (action.type === "replace") {
      addSpecToInventory(action.replacement, inventory);
    } else if (action.type === "style") {
      inventory.hasStyle = true;
    }
  }

  return inventory;
}

function isOllamaPlanIncomplete(prompt: string, validated: RawAiPlanOutput): boolean {
  if (validated.status !== "ready") {
    return false;
  }

  const lower = prompt.toLowerCase();
  const isCreationOrAddPrompt =
    /\b(create|build|generate|make|design|setup|set up|add|place|put|insert|replace|swap)\b/.test(
      lower
    );
  const inventory = collectPlanInventory(validated.actions);

  // If the user only asked to edit, remove, or restyle, a pure add/create hallucination is wrong.
  if (
    !isCreationOrAddPrompt &&
    validated.actions.some((a) => a.type === "add" || a.type === "create")
  ) {
    return true;
  }

  if (!isCreationOrAddPrompt) {
    return false;
  }

  const expectedMatches = findObjectsInText(prompt);
  let expectedTotalObjects = 0;

  for (const match of expectedMatches) {
    expectedTotalObjects += match.count;
    if (match.targetKind === "asset") {
      if ((inventory.assetCounts.get(match.assetId) ?? 0) < match.count) {
        return true;
      }
    } else if (!inventory.primitiveSet.has(match.primitive)) {
      return true;
    }
  }

  if (expectedTotalObjects > 0 && inventory.totalObjects < expectedTotalObjects) {
    return true;
  }

  // Whole-room creation prompts should yield multi-item composition rather than a lone box primitive.
  if (
    /\b(create|build|design|make)\b.*\b(room|studio|office|workspace|scene|study|gallery|lounge)\b/.test(
      lower
    ) &&
    inventory.totalObjects <= 1
  ) {
    return true;
  }

  // Respect explicit lighting/mood cues when creating a scene.
  if (
    validated.intent === "create" &&
    /\b(cozy|warm|evening|amber|sunset|midnight|night|dark|daylight|sunlit|bright|gallery)\b/.test(
      lower
    ) &&
    !inventory.hasStyle
  ) {
    return true;
  }

  return false;
}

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

    if (
      !overrideProvider &&
      primaryProvider.id === "ollama" &&
      isOllamaPlanIncomplete(request.prompt, validated)
    ) {
      fallbackUsed = true;
      fallbackReason =
        "Ollama omitted requested objects or scene mood; applied complete local semantic plan.";
      activeProviderId = localProvider.id;
      const localCandidate = await localProvider.generateRawPlan(
        request.prompt,
        request.sceneContext
      );
      validated = validateUntrustedScenePlan(localCandidate, request.sceneContext);
    }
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

  const spatialWarnings =
    validated.status === "ready"
      ? collectPlanSpatialWarnings(validated.actions, request.sceneContext)
      : [];
  const combinedWarnings = Array.from(new Set([...validated.warnings, ...spatialWarnings]));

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
    warnings: combinedWarnings,
    plan: {
      planId: createPlanId(),
      schemaVersion: SCENE_PLAN_SCHEMA_VERSION,
      actions: validated.actions
    }
  };
}
