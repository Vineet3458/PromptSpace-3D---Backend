import mongoose, { Schema, type InferSchemaType } from "mongoose";

const SceneMaterialSubSchema = new Schema(
  {
    color: { type: String, required: true },
    roughness: { type: Number, required: true },
    metalness: { type: Number, required: true },
    label: { type: String, required: true }
  },
  { _id: false }
);

const SceneNodeSubSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    kind: { type: String, enum: ["group", "mesh", "asset"], required: true },
    parentId: { type: String, default: null },
    visible: { type: Boolean, required: true },
    locked: { type: Boolean, required: true },
    position: { type: [Number], required: true },
    rotation: { type: [Number], required: true },
    scale: { type: [Number], required: true },
    primitive: {
      type: String,
      enum: ["box", "sphere", "cylinder", "cone", "torus", "plane"],
      required: false
    },
    dimensions: { type: String, required: false },
    material: { type: SceneMaterialSubSchema, required: false },
    assetId: { type: String, required: false },
    modelUrl: { type: String, required: false },
    format: { type: String, enum: ["glb"], required: false },
    source: { type: String, required: false },
    license: { type: String, required: false },
    attribution: { type: String, required: false }
  },
  { _id: false }
);

const SceneEnvironmentSubSchema = new Schema(
  {
    backgroundColor: { type: String, default: "#090b10" },
    groundColor: { type: String, default: "#0d1119" },
    fogEnabled: { type: Boolean, default: true },
    fogColor: { type: String, default: "#090b10" },
    fogNear: { type: Number, default: 20 },
    fogFar: { type: Number, default: 48 }
  },
  { _id: false }
);

const KeyLightSubSchema = new Schema(
  {
    type: { type: String, enum: ["directional", "point", "spot"], default: "directional" },
    enabled: { type: Boolean, default: true },
    color: { type: String, default: "#ffffff" },
    intensity: { type: Number, default: 1.35 },
    position: { type: [Number], default: [6, 9, 5] },
    castShadow: { type: Boolean, default: true }
  },
  { _id: false }
);

const SceneLightingSubSchema = new Schema(
  {
    ambient: {
      enabled: { type: Boolean, default: true },
      color: { type: String, default: "#ffffff" },
      intensity: { type: Number, default: 0.45 }
    },
    hemisphere: {
      enabled: { type: Boolean, default: true },
      skyColor: { type: String, default: "#dbeafe" },
      groundColor: { type: String, default: "#0f172a" },
      intensity: { type: Number, default: 0.55 }
    },
    keyLight: { type: KeyLightSubSchema, required: false },
    fillLight: {
      enabled: { type: Boolean, default: true },
      color: { type: String, default: "#93c5fd" },
      intensity: { type: Number, default: 0.4 },
      position: { type: [Number], default: [-5, 4, -4] }
    }
  },
  { _id: false }
);

const SceneCameraSubSchema = new Schema(
  {
    projection: { type: String, enum: ["perspective", "orthographic"], default: "perspective" },
    fov: { type: Number, default: 45 },
    orthoZoom: { type: Number, default: 75 },
    preset: {
      type: String,
      enum: ["isometric", "front", "side", "top", "custom"],
      default: "isometric"
    },
    position: { type: [Number], default: [5.5, 4.2, 6.2] },
    target: { type: [Number], default: [0, 0.65, 0] }
  },
  { _id: false }
);

export const SceneSubSchema = new Schema(
  {
    schemaVersion: { type: Number, required: true, default: 1 },
    starterMode: { type: String, enum: ["blank", "sample-room"], default: "sample-room" },
    selectedId: { type: String, default: null },
    nodes: { type: [SceneNodeSubSchema], default: [] },
    environment: { type: SceneEnvironmentSubSchema, required: false },
    lighting: { type: SceneLightingSubSchema, required: false },
    camera: { type: SceneCameraSubSchema, required: false },
    updatedAt: { type: String, required: true }
  },
  { _id: false }
);

const ProjectSchema = new Schema(
  {
    projectId: { type: String, required: true, unique: true, trim: true },
    ownerId: { type: String, required: true, index: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    category: {
      type: String,
      enum: ["Interior", "Architecture", "Product", "Environment"],
      default: "Interior"
    },
    description: { type: String, default: "", maxlength: 500 },
    scene: { type: SceneSubSchema, required: true }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

ProjectSchema.index({ ownerId: 1, updatedAt: -1 });

export type ProjectDocumentType = InferSchemaType<typeof ProjectSchema>;

export const ProjectModel: mongoose.Model<ProjectDocumentType> =
  (mongoose.models.Project as mongoose.Model<ProjectDocumentType> | undefined) ??
  mongoose.model<ProjectDocumentType>("Project", ProjectSchema);
