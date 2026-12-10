import {
  KNOWN_CATALOG_ASSETS,
  type ScenePlanAction,
  type ScenePlanContext
} from "./scenePlan.schemas.js";

interface SimpleBox {
  id: string;
  name: string;
  min: [number, number, number];
  max: [number, number, number];
}

const PRIMITIVE_DIMS: Record<string, [number, number, number]> = {
  box: [1.1, 1.1, 1.1],
  sphere: [1.2, 1.2, 1.2],
  cylinder: [0.96, 1.5, 0.96],
  cone: [1.1, 1.3, 1.1],
  torus: [1.12, 1.12, 0.28],
  plane: [1.6, 0.04, 1.6]
};

const ASSET_DIMS = new Map<string, [number, number, number]>(
  KNOWN_CATALOG_ASSETS.map((a) => [a.id, a.dimensions])
);

const DEFAULT_ROOM_HALF_SPAN = 6.5;

function boxFromSpec(
  id: string,
  name: string,
  dims: [number, number, number],
  position: [number, number, number],
  scale: [number, number, number],
  pivot: "center" | "bottom"
): SimpleBox {
  const hx = Math.abs(dims[0] * scale[0]) / 2;
  const hy = Math.abs(dims[1] * scale[1]) / 2;
  const hz = Math.abs(dims[2] * scale[2]) / 2;
  const cy = pivot === "bottom" ? position[1] + hy : position[1];
  return {
    id,
    name,
    min: [position[0] - hx, cy - hy, position[2] - hz],
    max: [position[0] + hx, cy + hy, position[2] + hz]
  };
}

/**
 * Evaluates a validated AI scene plan for spatial issues (floor clipping, out-of-bounds placement,
 * or collisions with existing objects) so warnings surface clearly before applying changes.
 */
export function collectPlanSpatialWarnings(
  actions: ScenePlanAction[],
  sceneContext: ScenePlanContext
): string[] {
  const warnings: string[] = [];
  const boxes: SimpleBox[] = [];
  const isReplaceWhole = actions.some((a) => a.type === "create");

  if (!isReplaceWhole) {
    for (const node of sceneContext.nodes) {
      if (node.kind === "group" || !node.visible) continue;
      const dims =
        node.kind === "asset"
          ? (ASSET_DIMS.get(node.assetId ?? "") ?? [1, 1, 1])
          : (PRIMITIVE_DIMS[node.primitive ?? "box"] ?? [1.1, 1.1, 1.1]);
      boxes.push(
        boxFromSpec(
          node.id,
          node.name,
          dims,
          node.position,
          node.scale,
          node.kind === "asset" ? "bottom" : "center"
        )
      );
    }
  }

  let seq = 0;
  const plannedAdditions: SimpleBox[] = [];

  const toPlannedBox = (
    spec:
      | {
          targetKind: "asset";
          assetId: string;
          name?: string;
          position?: [number, number, number];
          scale?: [number, number, number];
        }
      | {
          targetKind: "mesh";
          primitive: string;
          name?: string;
          position?: [number, number, number];
          scale?: [number, number, number];
        }
  ): SimpleBox => {
    seq += 1;
    const dims =
      spec.targetKind === "asset"
        ? (ASSET_DIMS.get(spec.assetId) ?? [1, 1, 1])
        : (PRIMITIVE_DIMS[spec.primitive] ?? [1.1, 1.1, 1.1]);
    const pos: [number, number, number] = spec.position ?? [
      0,
      spec.targetKind === "mesh" ? dims[1] / 2 : 0,
      0
    ];
    const scale: [number, number, number] = spec.scale ?? [1, 1, 1];
    return boxFromSpec(
      `planned-${seq}`,
      spec.name ?? (spec.targetKind === "asset" ? spec.assetId : spec.primitive),
      dims,
      pos,
      scale,
      spec.targetKind === "asset" ? "bottom" : "center"
    );
  };

  for (const action of actions) {
    if (action.type === "create") {
      for (const item of action.items) {
        plannedAdditions.push(toPlannedBox(item));
      }
    } else if (action.type === "add") {
      plannedAdditions.push(toPlannedBox(action));
    }
  }

  for (const candidate of plannedAdditions) {
    if (candidate.min[1] < -0.02) {
      warnings.push(
        `Spatial warning: "${candidate.name}" may extend below the floor plane (min Y = ${candidate.min[1].toFixed(2)}m).`
      );
    }
    if (
      Math.max(Math.abs(candidate.min[0]), Math.abs(candidate.max[0])) > DEFAULT_ROOM_HALF_SPAN ||
      Math.max(Math.abs(candidate.min[2]), Math.abs(candidate.max[2])) > DEFAULT_ROOM_HALF_SPAN
    ) {
      warnings.push(
        `Spatial warning: "${candidate.name}" is placed outside the default 13m × 13m studio room perimeter.`
      );
    }

    for (const existing of boxes) {
      const ox =
        Math.min(candidate.max[0], existing.max[0]) - Math.max(candidate.min[0], existing.min[0]);
      const oy =
        Math.min(candidate.max[1], existing.max[1]) - Math.max(candidate.min[1], existing.min[1]);
      const oz =
        Math.min(candidate.max[2], existing.max[2]) - Math.max(candidate.min[2], existing.min[2]);
      if (ox > 0.08 && oy > 0.08 && oz > 0.08) {
        warnings.push(
          `Spatial warning: "${candidate.name}" overlaps existing "${existing.name}" (review position in Spatial Inspector).`
        );
      }
    }
    boxes.push(candidate);
  }

  return warnings;
}
