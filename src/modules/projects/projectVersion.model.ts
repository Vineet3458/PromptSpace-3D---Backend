import mongoose, { Schema, type InferSchemaType } from "mongoose";
import { SceneSubSchema } from "./project.model.js";

const ProjectVersionSchema = new Schema(
  {
    versionId: { type: String, required: true, unique: true, index: true, trim: true },
    projectId: { type: String, required: true, index: true, trim: true },
    ownerId: { type: String, required: true, index: true, trim: true },
    label: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: ["manual", "auto"], required: true, default: "manual" },
    objectCount: { type: Number, required: true, min: 0 },
    schemaVersion: { type: Number, required: true, default: 1 },
    scene: { type: SceneSubSchema, required: true }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

ProjectVersionSchema.index({ projectId: 1, ownerId: 1, createdAt: -1 });

export type ProjectVersionDocumentType = InferSchemaType<typeof ProjectVersionSchema>;

export const ProjectVersionModel: mongoose.Model<ProjectVersionDocumentType> =
  (mongoose.models.ProjectVersion as mongoose.Model<ProjectVersionDocumentType> | undefined) ??
  mongoose.model<ProjectVersionDocumentType>("ProjectVersion", ProjectVersionSchema);
