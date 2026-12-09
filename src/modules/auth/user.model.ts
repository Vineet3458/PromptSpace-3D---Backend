import mongoose, { Schema, type InferSchemaType } from "mongoose";

const UserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

export type UserDocumentType = InferSchemaType<typeof UserSchema>;

export const UserModel: mongoose.Model<UserDocumentType> =
  (mongoose.models.User as mongoose.Model<UserDocumentType> | undefined) ??
  mongoose.model<UserDocumentType>("User", UserSchema);
