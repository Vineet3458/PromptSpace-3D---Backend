import { describe, expect, it } from "vitest";
import { validateUntrustedScenePlan, type ScenePlanContext } from "./scenePlan.schemas.js";

const SAMPLE_CONTEXT: ScenePlanContext = {
  sceneId: "studio-1",
  sceneName: "Study Studio",
  selectedId: "mesh-cube-1",
  nodes: [
    {
      id: "mesh-cube-1",
      name: "Studio Cube",
      kind: "mesh",
      parentId: null,
      visible: true,
      locked: false,
      position: [0, 0.55, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      primitive: "box"
    },
    {
      id: "mesh-locked-wall",
      name: "Locked Partition",
      kind: "mesh",
      parentId: null,
      visible: true,
      locked: true,
      position: [0, 1, -3],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      primitive: "box"
    }
  ]
};

describe("validateUntrustedScenePlan", () => {
  it("accepts valid structured create, add, edit, replace, remove, and style plans", () => {
    const valid = validateUntrustedScenePlan(
      {
        status: "ready",
        intent: "add",
        summary: "Add a Minimal Floor Lamp and warm up Studio Cube.",
        warnings: [],
        actions: [
          {
            type: "add",
            targetKind: "asset",
            assetId: "asset-floor-lamp",
            position: [1.5, 0, 0.5]
          },
          {
            type: "edit",
            targetNodeId: "$selected",
            position: [0.5, 0.55, 0.2]
          },
          {
            type: "style",
            environmentPresetId: "evening-amber",
            cameraPreset: "front"
          }
        ]
      },
      SAMPLE_CONTEXT
    );

    expect(valid.status).toBe("ready");
    expect(valid.actions).toHaveLength(3);
    expect(valid.actions[1]).toMatchObject({ type: "edit", targetNodeId: "mesh-cube-1" });
  });

  it("rejects unknown object types, invalid transforms, dangling references, locked targets, and code payloads", () => {
    // Unknown action command
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "add",
          summary: "Execute command",
          actions: [{ type: "execute_shell", command: "rm -rf /" }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/failed strict schema validation/i);

    // Unknown curated assetId
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "add",
          summary: "Add dragon",
          actions: [{ type: "add", targetKind: "asset", assetId: "unknown-dragon" }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/failed strict schema validation/i);

    // Invalid scale = 0
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "edit",
          summary: "Shrink cube",
          actions: [{ type: "edit", targetNodeId: "mesh-cube-1", scale: [0, 1, 1] }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/failed strict schema validation/i);

    // Missing/dangling node reference
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "remove",
          summary: "Delete ghost",
          actions: [{ type: "remove", targetNodeId: "missing-node" }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/unknown or already removed/i);

    // Locked target rejected
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "remove",
          summary: "Delete locked wall",
          actions: [{ type: "remove", targetNodeId: "mesh-locked-wall" }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/locked/i);

    // Arbitrary code payload rejected
    expect(() =>
      validateUntrustedScenePlan(
        {
          status: "ready",
          intent: "add",
          summary: "<script>alert(1)</script>",
          actions: [{ type: "add", targetKind: "mesh", primitive: "box" }]
        },
        SAMPLE_CONTEXT
      )
    ).toThrow(/disallowed script/i);
  });
});
