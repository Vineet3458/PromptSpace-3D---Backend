import { packGlbBinary } from "../glbPipeline.js";
import type {
  Generate3dModelInput,
  Generate3dRawOutput,
  Model3dProvider
} from "./model3dProvider.js";

interface PartSpec {
  size: [number, number, number];
  center: [number, number, number];
  materialIndex: number;
}

interface MaterialDef {
  name: string;
  rgba: [number, number, number, number];
  roughness: number;
  metalness: number;
}

const ACCENT_COLORS: Array<{
  keywords: string[];
  rgba: [number, number, number, number];
  name: string;
}> = [
  {
    keywords: ["teal", "emerald", "cyan", "mint"],
    rgba: [0.18, 0.83, 0.75, 1],
    name: "Emerald Matte"
  },
  {
    keywords: ["gold", "brass", "amber", "yellow"],
    rgba: [0.83, 0.64, 0.3, 1],
    name: "Anodized Brass"
  },
  {
    keywords: ["wood", "wooden", "oak", "walnut", "timber"],
    rgba: [0.49, 0.31, 0.2, 1],
    name: "Warm Walnut"
  },
  { keywords: ["red", "crimson", "coral"], rgba: [0.85, 0.25, 0.25, 1], name: "Crimson Matte" },
  { keywords: ["blue", "cobalt", "navy"], rgba: [0.23, 0.51, 0.96, 1], name: "Cobalt Finish" },
  {
    keywords: ["green", "forest", "leaf", "plant"],
    rgba: [0.22, 0.63, 0.41, 1],
    name: "Studio Foliage"
  },
  {
    keywords: ["steel", "silver", "chrome", "metal"],
    rgba: [0.65, 0.71, 0.78, 1],
    name: "Brushed Steel"
  },
  {
    keywords: ["white", "ceramic", "ivory", "plaster"],
    rgba: [0.89, 0.91, 0.94, 1],
    name: "Matte Plaster"
  },
  {
    keywords: ["black", "dark", "charcoal", "obsidian"],
    rgba: [0.15, 0.18, 0.24, 1],
    name: "Charcoal Slate"
  }
];

const BOX_FACES: Array<{
  normal: [number, number, number];
  corners: Array<[number, number, number]>;
}> = [
  {
    normal: [0, 0, 1],
    corners: [
      [-0.5, -0.5, 0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, 0.5],
      [-0.5, 0.5, 0.5]
    ]
  },
  {
    normal: [0, 0, -1],
    corners: [
      [0.5, -0.5, -0.5],
      [-0.5, -0.5, -0.5],
      [-0.5, 0.5, -0.5],
      [0.5, 0.5, -0.5]
    ]
  },
  {
    normal: [0, 1, 0],
    corners: [
      [-0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, 0.5, -0.5],
      [-0.5, 0.5, -0.5]
    ]
  },
  {
    normal: [0, -1, 0],
    corners: [
      [-0.5, -0.5, -0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
      [-0.5, -0.5, 0.5]
    ]
  },
  {
    normal: [1, 0, 0],
    corners: [
      [0.5, -0.5, 0.5],
      [0.5, -0.5, -0.5],
      [0.5, 0.5, -0.5],
      [0.5, 0.5, 0.5]
    ]
  },
  {
    normal: [-1, 0, 0],
    corners: [
      [-0.5, -0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, 0.5, 0.5],
      [-0.5, 0.5, -0.5]
    ]
  }
];

function appendBoxGeometry(
  positions: number[],
  normals: number[],
  indices: number[],
  size: [number, number, number],
  center: [number, number, number]
): void {
  const baseVertex = positions.length / 3;
  for (let f = 0; f < BOX_FACES.length; f += 1) {
    const face = BOX_FACES[f]!;
    for (const corner of face.corners) {
      positions.push(
        center[0] + corner[0] * size[0],
        center[1] + corner[1] * size[1],
        center[2] + corner[2] * size[2]
      );
      normals.push(face.normal[0], face.normal[1], face.normal[2]);
    }
    const v = baseVertex + f * 4;
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
}

function buildCompositeGlb(parts: PartSpec[], materials: MaterialDef[]): Buffer {
  const chunks: Buffer[] = [];
  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const primitives: Array<Record<string, unknown>> = [];
  let byteOffset = 0;

  // Group parts by materialIndex so multi-material props stay compact and cleanly shaded
  const partsByMat = new Map<number, PartSpec[]>();
  for (const part of parts) {
    const group = partsByMat.get(part.materialIndex) ?? [];
    group.push(part);
    partsByMat.set(part.materialIndex, group);
  }

  for (const [materialIndex, groupParts] of partsByMat.entries()) {
    const pos: number[] = [];
    const norm: number[] = [];
    const idx: number[] = [];

    for (const part of groupParts) {
      appendBoxGeometry(pos, norm, idx, part.size, part.center);
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < pos.length; i += 3) {
      minX = Math.min(minX, pos[i]!);
      minY = Math.min(minY, pos[i + 1]!);
      minZ = Math.min(minZ, pos[i + 2]!);
      maxX = Math.max(maxX, pos[i]!);
      maxY = Math.max(maxY, pos[i + 1]!);
      maxZ = Math.max(maxZ, pos[i + 2]!);
    }

    const posBuf = Buffer.from(new Float32Array(pos).buffer);
    const normBuf = Buffer.from(new Float32Array(norm).buffer);
    const idxBuf = Buffer.from(new Uint16Array(idx).buffer);
    const idxPad = (4 - (idxBuf.byteLength % 4)) % 4;
    const paddedIdxBuf = idxPad > 0 ? Buffer.concat([idxBuf, Buffer.alloc(idxPad, 0)]) : idxBuf;

    const posViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: posBuf.byteLength, target: 34962 });
    byteOffset += posBuf.byteLength;

    const normViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: normBuf.byteLength, target: 34962 });
    byteOffset += normBuf.byteLength;

    const idxViewIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset, byteLength: idxBuf.byteLength, target: 34963 });
    byteOffset += paddedIdxBuf.byteLength;

    chunks.push(posBuf, normBuf, paddedIdxBuf);

    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posViewIdx,
      componentType: 5126,
      count: pos.length / 3,
      type: "VEC3",
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ]
    });

    const normAccIdx = accessors.length;
    accessors.push({
      bufferView: normViewIdx,
      componentType: 5126,
      count: norm.length / 3,
      type: "VEC3"
    });

    const idxAccIdx = accessors.length;
    accessors.push({
      bufferView: idxViewIdx,
      componentType: 5123,
      count: idx.length,
      type: "SCALAR"
    });

    primitives.push({
      attributes: { POSITION: posAccIdx, NORMAL: normAccIdx },
      indices: idxAccIdx,
      material: materialIndex
    });
  }

  const binBuffer = Buffer.concat(chunks);
  const gltfJson = {
    asset: { version: "2.0", generator: "PromptSpace3D Procedural GLB Synthesizer" },
    scene: 0,
    scenes: [{ name: "GeneratedAssetScene", nodes: [0] }],
    nodes: [{ name: "GeneratedAssetMesh", mesh: 0 }],
    meshes: [{ name: "GeneratedCompositeMesh", primitives }],
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.rgba,
        metallicFactor: m.metalness,
        roughnessFactor: m.roughness
      }
    })),
    bufferViews,
    accessors,
    buffers: [{ byteLength: binBuffer.byteLength }]
  };

  return packGlbBinary(gltfJson, binBuffer);
}

function buildPartsFromPrompt(prompt: string): { parts: PartSpec[]; materials: MaterialDef[] } {
  const lower = prompt.toLowerCase();
  const matchedColor = ACCENT_COLORS.find((c) => c.keywords.some((kw) => lower.includes(kw)));
  const primaryRgba: [number, number, number, number] = matchedColor?.rgba ?? [0.55, 0.37, 0.24, 1];
  const materials: MaterialDef[] = [
    {
      name: matchedColor?.name ?? "Studio Hardwood",
      rgba: primaryRgba,
      roughness: 0.55,
      metalness: 0.1
    },
    { name: "Dark Matte Steel", rgba: [0.17, 0.2, 0.25, 1], roughness: 0.35, metalness: 0.78 },
    { name: "Accent Glow", rgba: [0.95, 0.78, 0.42, 1], roughness: 0.25, metalness: 0.2 }
  ];

  if (/\b(chair|armchair|sofa|seat|stool)\b/.test(lower)) {
    return {
      materials,
      parts: [
        { size: [0.68, 0.1, 0.64], center: [0, 0.44, 0], materialIndex: 0 }, // seat cushion
        { size: [0.68, 0.52, 0.1], center: [0, 0.74, -0.27], materialIndex: 0 }, // backrest
        { size: [0.08, 0.24, 0.56], center: [-0.3, 0.6, -0.02], materialIndex: 0 }, // left armrest
        { size: [0.08, 0.24, 0.56], center: [0.3, 0.6, -0.02], materialIndex: 0 }, // right armrest
        { size: [0.06, 0.42, 0.06], center: [-0.27, 0.21, 0.25], materialIndex: 1 },
        { size: [0.06, 0.42, 0.06], center: [0.27, 0.21, 0.25], materialIndex: 1 },
        { size: [0.06, 0.42, 0.06], center: [-0.27, 0.21, -0.25], materialIndex: 1 },
        { size: [0.06, 0.42, 0.06], center: [0.27, 0.21, -0.25], materialIndex: 1 }
      ]
    };
  }

  if (/\b(table|desk|bench|stand|coffee table)\b/.test(lower)) {
    return {
      materials,
      parts: [
        { size: [1.3, 0.07, 0.72], center: [0, 0.72, 0], materialIndex: 0 },
        { size: [0.07, 0.7, 0.07], center: [-0.57, 0.35, 0.29], materialIndex: 1 },
        { size: [0.07, 0.7, 0.07], center: [0.57, 0.35, 0.29], materialIndex: 1 },
        { size: [0.07, 0.7, 0.07], center: [-0.57, 0.35, -0.29], materialIndex: 1 },
        { size: [0.07, 0.7, 0.07], center: [0.57, 0.35, -0.29], materialIndex: 1 },
        { size: [1.1, 0.04, 0.04], center: [0, 0.28, -0.29], materialIndex: 1 }
      ]
    };
  }

  if (/\b(lamp|lantern|light|torch|beacon)\b/.test(lower)) {
    return {
      materials,
      parts: [
        { size: [0.34, 0.05, 0.34], center: [0, 0.025, 0], materialIndex: 1 },
        { size: [0.05, 1.05, 0.05], center: [0, 0.56, 0], materialIndex: 1 },
        { size: [0.42, 0.32, 0.42], center: [0, 1.16, 0], materialIndex: 2 },
        { size: [0.36, 0.04, 0.36], center: [0, 1.33, 0], materialIndex: 1 }
      ]
    };
  }

  if (/\b(cabinet|shelf|bookshelf|drawer|dresser|arcade)\b/.test(lower)) {
    return {
      materials,
      parts: [
        { size: [0.85, 1.35, 0.05], center: [0, 0.675, -0.18], materialIndex: 1 },
        { size: [0.05, 1.35, 0.4], center: [-0.4, 0.675, 0], materialIndex: 0 },
        { size: [0.05, 1.35, 0.4], center: [0.4, 0.675, 0], materialIndex: 0 },
        { size: [0.84, 0.05, 0.4], center: [0, 0.1, 0], materialIndex: 0 },
        { size: [0.84, 0.05, 0.4], center: [0, 0.55, 0], materialIndex: 0 },
        { size: [0.84, 0.05, 0.4], center: [0, 0.98, 0], materialIndex: 0 },
        { size: [0.84, 0.05, 0.4], center: [0, 1.33, 0], materialIndex: 0 }
      ]
    };
  }

  if (/\b(plant|vase|pot|bonsai|tree|flower)\b/.test(lower)) {
    materials[0] = {
      name: "Ceramic Clay",
      rgba: [0.78, 0.45, 0.32, 1],
      roughness: 0.7,
      metalness: 0.05
    };
    materials[2] = {
      name: "Botanical Green",
      rgba: [0.22, 0.62, 0.38, 1],
      roughness: 0.65,
      metalness: 0.05
    };
    return {
      materials,
      parts: [
        { size: [0.36, 0.34, 0.36], center: [0, 0.17, 0], materialIndex: 0 },
        { size: [0.4, 0.06, 0.4], center: [0, 0.35, 0], materialIndex: 0 },
        { size: [0.06, 0.35, 0.06], center: [0, 0.52, 0], materialIndex: 1 },
        { size: [0.44, 0.28, 0.44], center: [0, 0.72, 0], materialIndex: 2 },
        { size: [0.28, 0.24, 0.28], center: [0, 0.95, 0], materialIndex: 2 }
      ]
    };
  }

  // Balanced multi-tier procedural sculptural prop centerpiece fallback
  return {
    materials,
    parts: [
      { size: [0.64, 0.12, 0.64], center: [0, 0.06, 0], materialIndex: 1 },
      { size: [0.46, 0.22, 0.46], center: [0, 0.23, 0], materialIndex: 0 },
      { size: [0.3, 0.44, 0.3], center: [0, 0.56, 0], materialIndex: 0 },
      { size: [0.38, 0.14, 0.38], center: [0, 0.85, 0], materialIndex: 2 }
    ]
  };
}

/**
 * 100% free, zero-dependency local GLB 2.0 synthesizer used directly in `procedural` mode
 * and whenever free cloud Gradio Spaces reach quota limits or operate offline.
 */
export class ProceduralGlbProvider implements Model3dProvider {
  readonly id = "procedural-glb" as const;

  async generateGlb(input: Generate3dModelInput): Promise<Generate3dRawOutput> {
    const prompt = input.prompt.trim() || "Studio sculpture prop";
    const { parts, materials } = buildPartsFromPrompt(prompt);
    const glbBuffer = buildCompositeGlb(parts, materials);

    return {
      glbBuffer,
      providerId: this.id,
      modelName: "PromptSpace3D Procedural GLB v1",
      source: "PromptSpace 3D Local Procedural GLB Synthesizer",
      license: "CC0-1.0",
      attribution: "Synthesized locally for PromptSpace 3D (CC0 1.0 Public Domain)",
      warnings:
        input.mode === "image-to-3d"
          ? [
              "Generated procedural GLB fallback geometry from prompt context while external image-to-3D inference was unavailable."
            ]
          : []
    };
  }
}
