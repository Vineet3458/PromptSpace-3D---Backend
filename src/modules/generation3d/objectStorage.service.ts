import fs from "node:fs/promises";
import path from "node:path";
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/appError.js";

export type ObjectStorageBackend = "s3" | "local-fs";

const SAFE_OBJECT_KEY_PATTERN = /^[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/;

function assertSafeObjectKey(key: string): string {
  const normalized = key.replace(/^\/+/, "");
  if (!SAFE_OBJECT_KEY_PATTERN.test(normalized) || normalized.includes("..")) {
    throw new AppError(400, "INVALID_OBJECT_KEY", "Object storage key is invalid.");
  }
  return normalized;
}

/**
 * Provider-independent object storage service backing Step 13 generated GLBs.
 * Connects to MinIO / any S3-compatible bucket when configured, or uses a safe local
 * filesystem object bucket (`OBJECT_STORAGE_DIR`) so zero paid cloud accounts are required.
 */
export class ObjectStorageService {
  private s3Client: S3Client | null = null;
  private s3Initialized = false;
  private backend: ObjectStorageBackend = "local-fs";
  private baseDir: string = path.resolve(env.OBJECT_STORAGE_DIR);

  constructor(options?: { baseDir?: string }) {
    if (options?.baseDir) {
      this.baseDir = path.resolve(options.baseDir);
    }
  }

  setBaseDirForTests(dirPath: string): void {
    this.baseDir = path.resolve(dirPath);
    this.s3Client = null;
    this.s3Initialized = false;
    this.backend = "local-fs";
  }

  private getConfiguredS3Client(): S3Client | null {
    if (this.s3Client) {
      return this.s3Client;
    }

    const endpoint = env.OBJECT_STORAGE_ENDPOINT?.trim();
    const accessKey = env.OBJECT_STORAGE_ACCESS_KEY?.trim();
    const secretKey = env.OBJECT_STORAGE_SECRET_KEY?.trim();

    if (env.OBJECT_STORAGE_MODE === "local" || !endpoint || !accessKey || !secretKey) {
      return null;
    }

    this.s3Client = new S3Client({
      endpoint,
      region: env.OBJECT_STORAGE_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey
      }
    });
    return this.s3Client;
  }

  getActiveBackend(): ObjectStorageBackend {
    if (this.s3Initialized) {
      return "s3";
    }
    const client = this.getConfiguredS3Client();
    return client && env.OBJECT_STORAGE_MODE === "s3" ? "s3" : this.backend;
  }

  private async ensureS3Bucket(client: S3Client): Promise<boolean> {
    if (this.s3Initialized) {
      return true;
    }

    try {
      await client.send(new HeadBucketCommand({ Bucket: env.OBJECT_STORAGE_BUCKET }));
      this.s3Initialized = true;
      this.backend = "s3";
      return true;
    } catch {
      try {
        await client.send(new CreateBucketCommand({ Bucket: env.OBJECT_STORAGE_BUCKET }));
        this.s3Initialized = true;
        this.backend = "s3";
        return true;
      } catch (err) {
        if (env.OBJECT_STORAGE_MODE === "s3") {
          throw new AppError(
            502,
            "OBJECT_STORAGE_UNAVAILABLE",
            err instanceof Error ? err.message : "S3/MinIO object storage is unreachable."
          );
        }
        console.warn(
          "[storage] S3/MinIO bucket unreachable; using local filesystem object bucket."
        );
        return false;
      }
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType = "model/gltf-binary"
  ): Promise<{ backend: ObjectStorageBackend; key: string; byteSize: number }> {
    const safeKey = assertSafeObjectKey(key);
    const client = this.getConfiguredS3Client();

    if (client && (await this.ensureS3Bucket(client))) {
      await client.send(
        new PutObjectCommand({
          Bucket: env.OBJECT_STORAGE_BUCKET,
          Key: safeKey,
          Body: body,
          ContentType: contentType
        })
      );
      this.backend = "s3";
      return { backend: "s3", key: safeKey, byteSize: body.byteLength };
    }

    const fullPath = path.resolve(this.baseDir, safeKey);
    if (!fullPath.startsWith(this.baseDir + path.sep)) {
      throw new AppError(400, "INVALID_OBJECT_KEY", "Resolved path escapes object storage root.");
    }
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, body);
    this.backend = "local-fs";
    return { backend: "local-fs", key: safeKey, byteSize: body.byteLength };
  }

  async getObject(key: string): Promise<Buffer | null> {
    const safeKey = assertSafeObjectKey(key);
    const client = this.getConfiguredS3Client();

    if (client && this.s3Initialized) {
      try {
        const res = await client.send(
          new GetObjectCommand({
            Bucket: env.OBJECT_STORAGE_BUCKET,
            Key: safeKey
          })
        );
        if (!res.Body) return null;
        const bytes = await res.Body.transformToByteArray();
        return Buffer.from(bytes);
      } catch {
        return null;
      }
    }

    const fullPath = path.resolve(this.baseDir, safeKey);
    if (!fullPath.startsWith(this.baseDir + path.sep)) {
      return null;
    }
    try {
      return await fs.readFile(fullPath);
    } catch {
      return null;
    }
  }
}

export const objectStorageService = new ObjectStorageService();
