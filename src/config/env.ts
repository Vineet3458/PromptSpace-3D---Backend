import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  MONGODB_URI: z
    .string()
    .min(1)
    .default(
      "mongodb://vineetyadav3458_db_user:O2nEQa1Whm9LjIqy@ac-uyb3myq-shard-00-00.d4g6vht.mongodb.net:27017,ac-uyb3myq-shard-00-01.d4g6vht.mongodb.net:27017,ac-uyb3myq-shard-00-02.d4g6vht.mongodb.net:27017/?ssl=true&replicaSet=atlas-6tu9bn-shard-0&authSource=admin"
    ),
  DEFAULT_OWNER_ID: z.string().trim().min(1).max(64).default("local-dev-owner"),
  JSON_BODY_LIMIT: z.string().default("2mb")
});

export const env = envSchema.parse(process.env);
