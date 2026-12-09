import {
  KNOWN_CATALOG_ASSETS,
  type KnownAssetId,
  type KnownPrimitive,
  type SceneContextNode,
  type ScenePlanAction,
  type ScenePlanContext
} from "../scenePlan.schemas.js";
import type { ScenePlanProvider } from "./aiProvider.js";

const PRIMITIVE_KEYWORDS: Array<{ primitive: KnownPrimitive; label: string; aliases: string[] }> = [
  { primitive: "box", label: "Box", aliases: ["cube", "box", "block", "crate"] },
  { primitive: "sphere", label: "Sphere", aliases: ["sphere", "ball", "orb", "globe"] },
  { primitive: "cylinder", label: "Cylinder", aliases: ["cylinder", "pillar", "column", "tube"] },
  { primitive: "cone", label: "Cone", aliases: ["cone", "pyramid", "funnel"] },
  { primitive: "torus", label: "Torus", aliases: ["torus", "ring", "donut"] },
  {
    primitive: "plane",
    label: "Platform",
    aliases: ["plane", "platform", "rug", "mat", "pedestal"]
  }
];

const COLOR_MAP: Array<{ keywords: string[]; hex: string; label: string }> = [
  { keywords: ["teal", "emerald", "cyan", "mint"], hex: "#2dd4bf", label: "Studio Teal" },
  { keywords: ["gold", "brass", "amber", "yellow"], hex: "#d4a24c", label: "Anodized Brass" },
  {
    keywords: ["steel", "silver", "chrome", "metallic", "gray", "grey"],
    hex: "#94a3b8",
    label: "Brushed Steel"
  },
  { keywords: ["walnut", "wood", "wooden", "oak", "brown"], hex: "#7c4f32", label: "Warm Walnut" },
  { keywords: ["terracotta", "clay", "coral", "orange"], hex: "#d97757", label: "Ceramic Clay" },
  { keywords: ["red", "crimson"], hex: "#ef4444", label: "Crimson Matte" },
  { keywords: ["blue", "cobalt", "navy"], hex: "#3b82f6", label: "Cobalt Matte" },
  { keywords: ["green", "forest"], hex: "#22c55e", label: "Forest Green" },
  { keywords: ["white", "plaster", "cream", "ivory"], hex: "#e2e8f0", label: "Matte Plaster" },
  { keywords: ["black", "obsidian", "charcoal"], hex: "#1e293b", label: "Charcoal Slate" }
];

const NUMBER_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  pair: 2,
  double: 2,
  triple: 3
};

export type ObjectMatch =
  | { targetKind: "asset"; assetId: KnownAssetId; name: string; count: number }
  | { targetKind: "mesh"; primitive: KnownPrimitive; name: string; count: number };

function detectQuantityBeforeAlias(lowerText: string, alias: string): number {
  const numPattern = new RegExp(`\\b(\\d+)\\s+(?:[a-z]+\\s+){0,2}${alias}s?\\b`, "i");
  const numMatch = lowerText.match(numPattern);
  if (numMatch?.[1]) {
    return Math.min(4, Math.max(1, Number.parseInt(numMatch[1], 10)));
  }

  for (const [word, qty] of Object.entries(NUMBER_WORDS)) {
    const wordPattern = new RegExp(`\\b${word}\\s+(?:[a-z]+\\s+){0,2}${alias}s?\\b`, "i");
    if (wordPattern.test(lowerText)) {
      return qty;
    }
  }
  return 1;
}

export function findObjectsInText(text: string): ObjectMatch[] {
  const lower = text.toLowerCase();
  const matches: ObjectMatch[] = [];
  const seen = new Set<string>();

  for (const asset of KNOWN_CATALOG_ASSETS) {
    const matchedAlias = asset.aliases.find((alias) =>
      new RegExp(`\\b${alias}\\b`, "i").test(lower)
    );
    if (matchedAlias && !seen.has(asset.id)) {
      seen.add(asset.id);
      matches.push({
        targetKind: "asset",
        assetId: asset.id,
        name: asset.name,
        count: detectQuantityBeforeAlias(lower, matchedAlias)
      });
    }
  }

  for (const prim of PRIMITIVE_KEYWORDS) {
    const matchedAlias = prim.aliases.find((alias) =>
      new RegExp(`\\b${alias}\\b`, "i").test(lower)
    );
    if (matchedAlias && !seen.has(prim.primitive)) {
      seen.add(prim.primitive);
      matches.push({
        targetKind: "mesh",
        primitive: prim.primitive,
        name: prim.label,
        count: detectQuantityBeforeAlias(lower, matchedAlias)
      });
    }
  }

  return matches;
}

function findTargetNodeInPrompt(
  prompt: string,
  sceneContext: ScenePlanContext
): SceneContextNode | null {
  const lower = prompt.toLowerCase();

  if (/\bselected\b/.test(lower) && sceneContext.selectedId) {
    return sceneContext.nodes.find((n) => n.id === sceneContext.selectedId) ?? null;
  }

  const byName = sceneContext.nodes.find((node) => lower.includes(node.name.toLowerCase()));
  if (byName) return byName;

  for (const node of sceneContext.nodes) {
    if (node.kind === "asset" && node.assetId) {
      const assetMeta = KNOWN_CATALOG_ASSETS.find((a) => a.id === node.assetId);
      if (assetMeta?.aliases.some((alias) => new RegExp(`\\b${alias}\\b`, "i").test(lower))) {
        return node;
      }
    }
    if (node.kind === "mesh" && node.primitive) {
      const primMeta = PRIMITIVE_KEYWORDS.find((p) => p.primitive === node.primitive);
      if (primMeta?.aliases.some((alias) => new RegExp(`\\b${alias}\\b`, "i").test(lower))) {
        return node;
      }
    }
  }

  if (/\b(it|this|object)\b/.test(lower) && sceneContext.selectedId) {
    return sceneContext.nodes.find((n) => n.id === sceneContext.selectedId) ?? null;
  }

  return null;
}

function extractColorOrMaterial(prompt: string) {
  const lower = prompt.toLowerCase();
  for (const c of COLOR_MAP) {
    if (c.keywords.some((k) => new RegExp(`\\b${k}\\b`, "i").test(lower))) {
      const isMetal = /\b(metal|metallic|brass|steel|gold|chrome)\b/.test(lower);
      const isGlossy = /\b(glossy|shiny|polished|acrylic)\b/.test(lower);
      return {
        color: c.hex,
        label: c.label,
        roughness: isMetal ? 0.26 : isGlossy ? 0.22 : 0.65,
        metalness: isMetal ? 0.88 : 0.08
      };
    }
  }
  return undefined;
}

function detectStylePatch(prompt: string): Extract<ScenePlanAction, { type: "style" }> | null {
  const lower = prompt.toLowerCase();
  const patch: Record<string, unknown> = { type: "style" };
  let hasChanges = false;

  if (/\b(evening|amber|warm\b|sunset|cozy)\b/.test(lower)) {
    patch.environmentPresetId = "evening-amber";
    hasChanges = true;
  } else if (/\b(daylight|sunny|bright|morning)\b/.test(lower)) {
    patch.environmentPresetId = "warm-daylight";
    hasChanges = true;
  } else if (/\b(gallery|minimalist|museum)\b/.test(lower)) {
    patch.environmentPresetId = "clean-gallery";
    hasChanges = true;
  } else if (/\b(midnight|dark studio|night)\b/.test(lower)) {
    patch.environmentPresetId = "midnight-studio";
    hasChanges = true;
  }

  if (/\bspot\s*light|spotlight\b/.test(lower)) {
    patch.keyLightType = "spot";
    hasChanges = true;
  } else if (/\bpoint\s*light\b/.test(lower)) {
    patch.keyLightType = "point";
    hasChanges = true;
  } else if (/\bdirectional\s*light\b/.test(lower)) {
    patch.keyLightType = "directional";
    hasChanges = true;
  }

  if (/\btop\s*(view|camera)\b/.test(lower)) {
    patch.cameraPreset = "top";
    hasChanges = true;
  } else if (/\bfront\s*(view|camera)\b/.test(lower)) {
    patch.cameraPreset = "front";
    hasChanges = true;
  } else if (/\bside\s*(view|camera)\b/.test(lower)) {
    patch.cameraPreset = "side";
    hasChanges = true;
  } else if (/\bisometric|iso\s*(view|camera)\b/.test(lower)) {
    patch.cameraPreset = "isometric";
    hasChanges = true;
  }

  if (/\bdisable\s*fog|no\s*fog|fog\s*off\b/.test(lower)) {
    patch.fogEnabled = false;
    hasChanges = true;
  } else if (/\benable\s*fog|fog\s*on\b/.test(lower)) {
    patch.fogEnabled = true;
    hasChanges = true;
  }

  return hasChanges ? (patch as Extract<ScenePlanAction, { type: "style" }>) : null;
}

function semanticAssetPlacement(
  assetId: KnownAssetId,
  copyIndex: number,
  totalCopies: number,
  hasDeskInScene: boolean,
  fallbackSlot: [number, number, number]
): { position: [number, number, number]; rotation?: [number, number, number] } {
  const spread = totalCopies > 1 ? (copyIndex - (totalCopies - 1) / 2) * 0.85 : 0;

  switch (assetId) {
    case "asset-studio-desk":
      return { position: [Number((copyIndex * 2.1).toFixed(2)), 0, 0] };
    case "asset-monitor-rig":
      if (hasDeskInScene) {
        return { position: [Number(spread.toFixed(2)), 0.77, -0.1] };
      }
      return { position: [Number(spread.toFixed(2)), 0, 0] };
    case "asset-floor-lamp":
      return {
        position: [Number((-1.45 - copyIndex * 0.7).toFixed(2)), 0, -0.35],
        rotation: [0, 0.4, 0]
      };
    case "asset-bookshelf":
      return {
        position: [Number((1.85 + copyIndex * 1.1).toFixed(2)), 0, -1.15],
        rotation: [0, -0.25, 0]
      };
    case "asset-wall-panel":
      return { position: [Number((spread * 1.5).toFixed(2)), 0, -1.65] };
    case "asset-potted-plant":
      return { position: [Number((1.35 + copyIndex * 0.75).toFixed(2)), 0, 0.35] };
    default:
      return { position: fallbackSlot };
  }
}

function nextSlotPosition(existingCount: number, indexInBatch: number): [number, number, number] {
  const idx = existingCount + indexInBatch;
  const col = idx % 4;
  const row = Math.floor(idx / 4);
  return [Number(((col - 1.5) * 1.4).toFixed(2)), 0, Number((row * 1.3 - 0.5).toFixed(2))];
}

/**
 * Free, zero-dependency deterministic local planner translating natural-language
 * prompts into typed, spatially sensible scene plans without paid API calls.
 */
export class LocalHeuristicProvider implements ScenePlanProvider {
  readonly id = "local-heuristic" as const;

  async generateRawPlan(prompt: string, sceneContext: ScenePlanContext): Promise<unknown> {
    const trimmed = prompt.trim();
    const lower = trimmed.toLowerCase();
    const matOverride = extractColorOrMaterial(trimmed);
    const stylePatch = detectStylePatch(trimmed);

    // 1. Replace intent: "replace X with Y"
    if (/\breplace\b|\bswap\b/.test(lower)) {
      const parts = lower.split(/\bwith\b|\bto\b|\bfor\b/);
      const leftSide = parts[0] ?? lower;
      const rightSide = parts.slice(1).join(" ");
      const targetNode =
        findTargetNodeInPrompt(leftSide, sceneContext) ??
        (sceneContext.selectedId
          ? (sceneContext.nodes.find((n) => n.id === sceneContext.selectedId) ?? null)
          : null);
      const replacements = findObjectsInText(rightSide);

      if (!targetNode) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: "Target object to replace is unclear.",
          clarificationQuestion:
            "Which object in the scene should be replaced? Select it or name it in your prompt.",
          warnings: [],
          actions: []
        };
      }
      if (replacements.length === 0) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: "Replacement asset or primitive could not be identified.",
          clarificationQuestion:
            "What supported asset (desk, bookshelf, wall panel, lamp, monitor, plant) or primitive (box, sphere, cylinder, cone, torus, plane) should replace it?",
          warnings: [],
          actions: []
        };
      }

      const replacement = replacements[0]!;
      return {
        status: "ready",
        intent: "replace",
        summary: `Replace "${targetNode.name}" with ${replacement.name}.`,
        warnings: [],
        actions: [
          {
            type: "replace",
            targetNodeId: targetNode.id,
            preserveTransform: true,
            replacement:
              replacement.targetKind === "asset"
                ? {
                    targetKind: "asset",
                    assetId: replacement.assetId,
                    ...(matOverride ? { material: matOverride } : {})
                  }
                : {
                    targetKind: "mesh",
                    primitive: replacement.primitive,
                    ...(matOverride ? { material: matOverride } : {})
                  }
          }
        ]
      };
    }

    // 2. Remove / delete intent
    if (/\b(remove|delete)\b/.test(lower)) {
      const targetNode = findTargetNodeInPrompt(trimmed, sceneContext);
      if (!targetNode) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: "Object to remove is ambiguous.",
          clarificationQuestion:
            "Which object should be removed? Please select it or include its name.",
          warnings: [],
          actions: []
        };
      }
      return {
        status: "ready",
        intent: "remove",
        summary: `Remove "${targetNode.name}" from the scene.`,
        warnings: [],
        actions: [{ type: "remove", targetNodeId: targetNode.id }]
      };
    }

    // 3. Create scene / workspace intent
    if (
      /\b(create|build|generate|make)\b/.test(lower) &&
      /\b(room|scene|workspace|studio|office|corner|setup)\b/.test(lower)
    ) {
      let objects = findObjectsInText(trimmed);
      const warnings: string[] = [];
      if (objects.length === 0) {
        objects = [
          {
            targetKind: "asset",
            assetId: "asset-studio-desk",
            name: "Modular Studio Desk",
            count: 1
          },
          {
            targetKind: "asset",
            assetId: "asset-monitor-rig",
            name: "Studio Display & Keyboard",
            count: 1
          },
          { targetKind: "asset", assetId: "asset-floor-lamp", name: "Minimal Floor Lamp", count: 1 }
        ];
        warnings.push(
          "Used balanced starter study assets (desk, monitor, lamp) for the room prompt."
        );
      }

      const hasDesk = objects.some(
        (o) => o.targetKind === "asset" && o.assetId === "asset-studio-desk"
      );
      const items: Array<
        | {
            targetKind: "mesh";
            primitive: KnownPrimitive;
            name: string;
            position: [number, number, number];
          }
        | {
            targetKind: "asset";
            assetId: KnownAssetId;
            name: string;
            position: [number, number, number];
            rotation?: [number, number, number];
          }
      > = [];

      for (const obj of objects) {
        for (let copyIdx = 0; copyIdx < obj.count && items.length < 12; copyIdx += 1) {
          const fallbackSlot = nextSlotPosition(0, items.length);
          const itemName = obj.count > 1 ? `${obj.name} ${copyIdx + 1}` : obj.name;
          if (obj.targetKind === "mesh") {
            items.push({
              targetKind: "mesh",
              primitive: obj.primitive,
              name: itemName,
              position: [fallbackSlot[0], obj.primitive === "plane" ? 0.02 : 0.6, fallbackSlot[2]],
              ...(matOverride ? { material: matOverride } : {})
            });
          } else {
            const placement = semanticAssetPlacement(
              obj.assetId,
              copyIdx,
              obj.count,
              hasDesk,
              fallbackSlot
            );
            items.push({
              targetKind: "asset",
              assetId: obj.assetId,
              name: itemName,
              position: placement.position,
              ...(placement.rotation ? { rotation: placement.rotation } : {}),
              // Apply color override only if user specifically mentioned a finish/color unrelated to generic "wooden desk"
              ...(matOverride && !/\b(wooden|wood)\b/.test(lower) ? { material: matOverride } : {})
            });
          }
        }
      }

      const styleData = stylePatch
        ? (({ type: _ignored, ...rest }) => {
            void _ignored;
            return rest;
          })(stylePatch)
        : undefined;

      return {
        status: "ready",
        intent: "create",
        summary: `Create ${items.length}-item studio layout (${items.map((i) => i.name).join(", ")})${
          stylePatch?.environmentPresetId ? ` with ${stylePatch.environmentPresetId} mood` : ""
        }.`,
        warnings,
        actions: [
          {
            type: "create",
            starterMode: "blank",
            items,
            ...(styleData ? { style: styleData } : {})
          }
        ]
      };
    }

    // 4. Add intent (with optional simultaneous style patch!)
    if (/\b(add|insert|place|put)\b/.test(lower)) {
      const objects = findObjectsInText(trimmed);
      if (objects.length === 0) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: "Requested object type is unsupported or unspecified.",
          clarificationQuestion:
            "Supported items are curated assets (desk, bookshelf, wall panel, floor lamp, monitor, potted plant) and primitives (box, sphere, cylinder, cone, torus, plane). Which would you like to add?",
          warnings: [],
          actions: []
        };
      }

      const hasDesk =
        sceneContext.nodes.some((n) => n.assetId === "asset-studio-desk") ||
        objects.some((o) => o.targetKind === "asset" && o.assetId === "asset-studio-desk");

      const actions: ScenePlanAction[] = [];
      for (const obj of objects) {
        for (let copyIdx = 0; copyIdx < obj.count && actions.length < 6; copyIdx += 1) {
          const fallbackSlot = nextSlotPosition(sceneContext.nodes.length, actions.length);
          const itemName = obj.count > 1 ? `${obj.name} ${copyIdx + 1}` : obj.name;
          if (obj.targetKind === "asset") {
            const placement = semanticAssetPlacement(
              obj.assetId,
              copyIdx,
              obj.count,
              hasDesk,
              fallbackSlot
            );
            actions.push({
              type: "add",
              targetKind: "asset",
              assetId: obj.assetId,
              name: itemName,
              position: placement.position,
              ...(placement.rotation ? { rotation: placement.rotation } : {}),
              ...(matOverride && !/\b(wooden|wood)\b/.test(lower) ? { material: matOverride } : {})
            });
          } else {
            actions.push({
              type: "add",
              targetKind: "mesh",
              primitive: obj.primitive,
              name: itemName,
              position: [fallbackSlot[0], obj.primitive === "plane" ? 0.02 : 0.6, fallbackSlot[2]],
              ...(matOverride ? { material: matOverride } : {})
            });
          }
        }
      }

      if (stylePatch) {
        actions.push(stylePatch);
      }

      return {
        status: "ready",
        intent: "add",
        summary: `Add ${objects.map((o) => (o.count > 1 ? `${o.count}× ${o.name}` : o.name)).join(", ")} to "${sceneContext.sceneName}"${
          stylePatch?.environmentPresetId ? ` and set ${stylePatch.environmentPresetId} mood` : ""
        }.`,
        warnings: [],
        actions
      };
    }

    // 5. Edit transform / visibility / material on existing object
    const hasEditVerb =
      /\b(move|shift|translate|rotate|turn|scale|resize|bigger|smaller|hide|show)\b/.test(lower);
    const targetNode = findTargetNodeInPrompt(trimmed, sceneContext);

    if (hasEditVerb) {
      if (!targetNode) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: "No matching target object could be resolved for this edit.",
          clarificationQuestion:
            "Which object should be modified? Select an object in the viewport or name it in your prompt.",
          warnings: [],
          actions: []
        };
      }

      const editAction: Record<string, unknown> = {
        type: "edit",
        targetNodeId: targetNode.id
      };
      const changes: string[] = [];

      if (/\bleft\b/.test(lower)) {
        editAction.position = [
          targetNode.position[0] - 1,
          targetNode.position[1],
          targetNode.position[2]
        ];
        changes.push("shift left (-1m X)");
      } else if (/\bright\b/.test(lower)) {
        editAction.position = [
          targetNode.position[0] + 1,
          targetNode.position[1],
          targetNode.position[2]
        ];
        changes.push("shift right (+1m X)");
      } else if (/\bcloser|forward\b/.test(lower)) {
        editAction.position = [
          targetNode.position[0],
          targetNode.position[1],
          targetNode.position[2] + 0.8
        ];
        changes.push("move closer (+0.8m Z)");
      } else if (/\bback|away\b/.test(lower)) {
        editAction.position = [
          targetNode.position[0],
          targetNode.position[1],
          targetNode.position[2] - 0.8
        ];
        changes.push("move back (-0.8m Z)");
      } else if (/\bup|raise|higher\b/.test(lower)) {
        editAction.position = [
          targetNode.position[0],
          targetNode.position[1] + 0.6,
          targetNode.position[2]
        ];
        changes.push("raise (+0.6m Y)");
      }

      if (/\brotate|turn\b/.test(lower)) {
        editAction.rotation = [
          targetNode.rotation[0],
          Number((targetNode.rotation[1] + Math.PI / 4).toFixed(3)),
          targetNode.rotation[2]
        ];
        changes.push("rotate 45° around Y");
      }

      if (/\bbigger|larger|scale up\b/.test(lower)) {
        editAction.scale = [
          Number((targetNode.scale[0] * 1.25).toFixed(2)),
          Number((targetNode.scale[1] * 1.25).toFixed(2)),
          Number((targetNode.scale[2] * 1.25).toFixed(2))
        ];
        changes.push("scale up 1.25×");
      } else if (/\bsmaller|shrink|scale down\b/.test(lower)) {
        editAction.scale = [
          Math.max(0.2, Number((targetNode.scale[0] * 0.75).toFixed(2))),
          Math.max(0.2, Number((targetNode.scale[1] * 0.75).toFixed(2))),
          Math.max(0.2, Number((targetNode.scale[2] * 0.75).toFixed(2)))
        ];
        changes.push("scale down 0.75×");
      }

      if (/\bhide\b/.test(lower)) {
        editAction.visible = false;
        changes.push("hide object");
      } else if (/\bshow\b/.test(lower)) {
        editAction.visible = true;
        changes.push("show object");
      }

      if (matOverride) {
        editAction.material = matOverride;
        changes.push(`apply ${matOverride.label} finish`);
      }

      if (changes.length === 0) {
        return {
          status: "needs_clarification",
          intent: "clarify",
          summary: `Not sure how to modify "${targetNode.name}".`,
          clarificationQuestion: `How would you like to modify "${targetNode.name}" (e.g., move left/closer, rotate 45°, scale bigger, or change color)?`,
          warnings: [],
          actions: []
        };
      }

      return {
        status: "ready",
        intent: "edit",
        summary: `Edit "${targetNode.name}": ${changes.join(", ")}.`,
        warnings: [],
        actions: [editAction]
      };
    }

    // 6. Style / lighting / environment / material change
    if (stylePatch || (matOverride && targetNode)) {
      const action: Record<string, unknown> = stylePatch ? { ...stylePatch } : { type: "style" };
      if (matOverride && targetNode) {
        action.targetNodeId = targetNode.id;
        action.material = matOverride;
      }

      const summaryParts: string[] = [];
      if (matOverride && targetNode)
        summaryParts.push(`style "${targetNode.name}" as ${matOverride.label}`);
      if (stylePatch?.environmentPresetId)
        summaryParts.push(`switch mood to ${stylePatch.environmentPresetId}`);
      if (stylePatch?.keyLightType)
        summaryParts.push(`switch key light to ${stylePatch.keyLightType}`);
      if (stylePatch?.cameraPreset)
        summaryParts.push(`set camera to ${stylePatch.cameraPreset} view`);
      if (stylePatch?.fogEnabled !== undefined) {
        summaryParts.push(stylePatch.fogEnabled ? "enable fog" : "disable fog");
      }

      if (summaryParts.length > 0) {
        return {
          status: "ready",
          intent: "style",
          summary: `Update scene styling: ${summaryParts.join(", ")}.`,
          warnings: [],
          actions: [action]
        };
      }
    }

    // 7. Ambiguous prompt fallback -> ask helpful clarification
    return {
      status: "needs_clarification",
      intent: "clarify",
      summary: "Prompt requires clarification before generating scene instructions.",
      clarificationQuestion:
        'Try specifying an action and item — for example: "Add a potted plant and floor lamp", "Switch lighting to evening amber", or "Move Studio Cube left".',
      warnings: [],
      actions: []
    };
  }
}
