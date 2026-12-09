import { AppError } from "../../utils/appError.js";
import { signAccessToken } from "../../utils/jwt.js";
import { hashPassword, verifyPassword } from "../../utils/password.js";
import type { LoginDto, RegisterDto, UpdateProfileDto } from "./auth.schemas.js";
import { UserModel, type UserDocumentType } from "./user.model.js";

export interface UserProfileDto {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

function toUserProfile(doc: UserDocumentType & { _id: unknown; createdAt?: Date }): UserProfileDto {
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString()
  };
}

export async function registerUser(
  input: RegisterDto
): Promise<{ user: UserProfileDto; token: string }> {
  const existing = await UserModel.findOne({ email: input.email }).lean();
  if (existing) {
    throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists.");
  }

  const passwordHash = await hashPassword(input.password);
  const created = await UserModel.create({
    name: input.name,
    email: input.email,
    passwordHash
  });

  const user = toUserProfile(
    created.toObject() as unknown as UserDocumentType & { _id: unknown; createdAt?: Date }
  );
  const token = signAccessToken({ sub: user.id, email: user.email });
  return { user, token };
}

export async function loginUser(input: LoginDto): Promise<{ user: UserProfileDto; token: string }> {
  const userDoc = await UserModel.findOne({ email: input.email }).select("+passwordHash");
  if (!userDoc) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const passwordValid = await verifyPassword(input.password, userDoc.passwordHash);
  if (!passwordValid) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const user = toUserProfile(
    userDoc.toObject() as unknown as UserDocumentType & { _id: unknown; createdAt?: Date }
  );
  const token = signAccessToken({ sub: user.id, email: user.email });
  return { user, token };
}

export async function getUserProfile(userId: string): Promise<UserProfileDto> {
  const userDoc = await UserModel.findById(userId).lean();
  if (!userDoc) {
    throw new AppError(401, "UNAUTHORIZED", "User account no longer exists.");
  }
  return toUserProfile(userDoc as unknown as UserDocumentType & { _id: unknown; createdAt?: Date });
}

export async function updateUserProfile(
  userId: string,
  input: UpdateProfileDto
): Promise<UserProfileDto> {
  const updated = await UserModel.findByIdAndUpdate(
    userId,
    { $set: { name: input.name } },
    { returnDocument: "after", runValidators: true }
  ).lean();

  if (!updated) {
    throw new AppError(404, "USER_NOT_FOUND", "User account was not found.");
  }

  return toUserProfile(updated as unknown as UserDocumentType & { _id: unknown; createdAt?: Date });
}
