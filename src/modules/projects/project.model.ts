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

const SceneSubSchema = new Schema(
  {
    schemaVersion: { type: Number, required: true, default: 1 },
    starterMode: { type: String, enum: ["blank", "sample-room"], default: "sample-room" },
    selectedId: { type: String, default: null },
    nodes: { type: [SceneNodeSubSchema], default: [] },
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
