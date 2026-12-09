import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/promptspace3d"),
  DEFAULT_OWNER_ID: z.string().trim().min(1).max(64).default("local-dev-owner"),
  JSON_BODY_LIMIT: z.string().default("2mb")
});

export const env = envSchema.parse(process.env);
