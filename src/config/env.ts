import crypto from "node:crypto";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  MONGODB_URI: z.string().trim().optional(),
  JSON_BODY_LIMIT: z.string().default("2mb"),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default("7d"),
  AUTH_COOKIE_NAME: z.string().trim().min(1).default("ps3d_session"),
  AI_PROVIDER: z.enum(["local", "ollama"]).default("local"),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().trim().min(1).default("llama3.2:3b"),
  OLLAMA_API_KEY: z.string().trim().optional(),
  REDIS_URL: z.string().trim().optional(),
  JOB_QUEUE_MODE: z.enum(["auto", "bullmq", "memory"]).default("auto"),
  JOB_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(2),
  JOB_BACKOFF_MS: z.coerce.number().int().min(100).max(60000).default(1500),
  JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(60000)
});

const parsed = rawEnvSchema.parse(process.env);

function resolveMongoUri(): string {
  const provided = parsed.MONGODB_URI?.trim();
  if (provided && provided.length > 0) {
    return provided;
  }

  if (parsed.NODE_ENV === "production") {
    throw new Error("MONGODB_URI environment variable is required in production.");
  }

  return "mongodb://127.0.0.1:27017/promptspace3d";
}

function resolveJwtSecret(): string {
  const provided = parsed.JWT_SECRET?.trim();
  if (provided && provided.length >= 32) {
    return provided;
  }

  if (parsed.NODE_ENV === "production") {
    throw new Error(
      "JWT_SECRET environment variable (at least 32 characters) is required in production."
    );
  }

  if (parsed.NODE_ENV === "development") {
    console.warn(
      "[server] JWT_SECRET not set (or < 32 chars). Using an ephemeral runtime secret for local development."
    );
  }
  return crypto.randomBytes(32).toString("hex");
}

export const env = {
  ...parsed,
  MONGODB_URI: resolveMongoUri(),
  JWT_SECRET: resolveJwtSecret()
};
