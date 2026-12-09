import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { RedisMemoryServer } from "redis-memory-server";
import { io as createSocketClient, type Socket as ClientSocket } from "socket.io-client";
import request from "supertest";
import { createApp } from "../../app.js";
import { connectDatabase, disconnectDatabase } from "../../config/database.js";
import { closeJobSocketServer, initJobSocketServer } from "../../sockets/jobSocket.js";
import { AppError } from "../../utils/appError.js";
import { signAccessToken } from "../../utils/jwt.js";
import type { ScenePlanContext, ScenePlanResponseDto } from "../ai/scenePlan.schemas.js";
import { GenerationJobModel } from "./job.model.js";
import type { GenerationJobDto } from "./job.schemas.js";
import {
  initGenerationJobs,
  resetGenerationJobStateForTests,
  shutdownGenerationJobs
} from "./job.service.js";

const app = createApp();
let mongoServer: MongoMemoryServer;
let redisServer: RedisMemoryServer;
let redisUrl: string;
let httpServer: http.Server;
let serverUrl: string;

const TEST_CONTEXT: ScenePlanContext = {
  sceneId: "project-study-alpha",
  sceneName: "Study Alpha",
  selectedId: null,
  nodes: []
};

function makeSuccessPlan(prompt: string): ScenePlanResponseDto {
  return {
    status: "ready",
    provider: "local-heuristic",
    fallbackUsed: false,
    intent: "add",
    summary: `Planned: ${prompt}`,
    warnings: [],
    plan: {
      planId: "plan-test00112233",
      schemaVersion: 1,
      actions: [
        { type: "add", targetKind: "asset", assetId: "asset-floor-lamp", position: [0, 0, 0] }
      ]
    }
  };
}

async function waitForTerminalJob(
  agent: ReturnType<typeof request>,
  jobId: string,
  headers: Record<string, string>,
  timeoutMs = 5000
): Promise<GenerationJobDto> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await agent.get(`/api/jobs/${jobId}`).set(headers);
    const job = res.body.job as GenerationJobDto;
    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
      return job;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for job ${jobId} to settle.`);
}

async function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean,
  timeoutMs = 5000
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);

    const handler = (payload: T) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      }
    };

    socket.on(event, handler);
  });
}

describe("Async generation jobs API, BullMQ + Redis lifecycle, and Socket.IO updates", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await connectDatabase(mongoServer.getUri());

    redisServer = new RedisMemoryServer();
    const host = await redisServer.getHost();
    const port = await redisServer.getPort();
    redisUrl = `redis://${host}:${port}`;

    httpServer = http.createServer(app);
    initJobSocketServer(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = httpServer.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind ephemeral HTTP/Socket test server.");
    }
    serverUrl = `http://127.0.0.1:${addr.port}`;
  }, 60000);

  afterAll(async () => {
    await shutdownGenerationJobs();
    await closeJobSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDatabase();
    await mongoServer.stop();
    await redisServer.stop();
  }, 30000);

  beforeEach(async () => {
    resetGenerationJobStateForTests();
    await GenerationJobModel.deleteMany({});
  });

  it("executes a full BullMQ + Redis job lifecycle and publishes Socket.IO events strictly to owning user/project", async () => {
    const backend = await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 2,
      backoffMs: 150,
      timeoutMs: 5000,
      planRunner: async (req) => {
        await new Promise((r) => setTimeout(r, 80));
        return makeSuccessPlan(req.prompt);
      }
    });
    expect(backend).toBe("bullmq");

    const ownerToken = signAccessToken({ sub: "user-alice", email: "alice@example.com" });
    const otherUserToken = signAccessToken({ sub: "user-bob", email: "bob@example.com" });

    const ownerSocket = createSocketClient(serverUrl, {
      transports: ["websocket"],
      auth: { token: ownerToken, sceneId: TEST_CONTEXT.sceneId }
    });
    const sameUserOtherProjectSocket = createSocketClient(serverUrl, {
      transports: ["websocket"],
      auth: { token: ownerToken, sceneId: "project-other-scene" }
    });
    const bobSameProjectIdSocket = createSocketClient(serverUrl, {
      transports: ["websocket"],
      auth: { token: otherUserToken, sceneId: TEST_CONTEXT.sceneId }
    });

    await Promise.all([
      new Promise<void>((r) => ownerSocket.on("connect", () => r())),
      new Promise<void>((r) => sameUserOtherProjectSocket.on("connect", () => r())),
      new Promise<void>((r) => bobSameProjectIdSocket.on("connect", () => r()))
    ]);

    const otherProjectEvents: GenerationJobDto[] = [];
    const bobEvents: GenerationJobDto[] = [];
    sameUserOtherProjectSocket.on("job:status", (payload: { job: GenerationJobDto }) => {
      otherProjectEvents.push(payload.job);
    });
    bobSameProjectIdSocket.on("job:status", (payload: { job: GenerationJobDto }) => {
      bobEvents.push(payload.job);
    });

    const ownerStatuses: string[] = [];
    ownerSocket.on("job:status", (payload: { job: GenerationJobDto }) => {
      ownerStatuses.push(payload.job.status);
    });

    const succeededPromise = waitForEvent<{ job: GenerationJobDto }>(
      ownerSocket,
      "job:status",
      (p) => p.job.status === "succeeded"
    );

    const createRes = await request(app)
      .post("/api/jobs")
      .set("Authorization", `Bearer ${ownerToken}`)
      .send({
        kind: "ai-scene-plan",
        prompt: "Add a warm floor lamp",
        sceneContext: TEST_CONTEXT
      });

    expect(createRes.status).toBe(202);
    expect(createRes.body.deduplicated).toBe(false);
    expect(createRes.body.job.queueBackend).toBe("bullmq");
    const jobId = createRes.body.job.jobId as string;

    const finalEvent = await succeededPromise;
    expect(finalEvent.job.jobId).toBe(jobId);
    expect(finalEvent.job.status).toBe("succeeded");
    expect(finalEvent.job.progress).toBe(100);
    expect(finalEvent.job.result?.summary).toContain("Add a warm floor lamp");
    expect(ownerStatuses).toContain("processing");
    expect(ownerStatuses).toContain("succeeded");
    expect(otherProjectEvents).toHaveLength(0);
    expect(bobEvents).toHaveLength(0);

    // Verify MongoDB persistence & cross-owner 403 enforcement
    const getOwnRes = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set("Authorization", `Bearer ${ownerToken}`);
    expect(getOwnRes.status).toBe(200);
    expect(getOwnRes.body.job.status).toBe("succeeded");

    const getOtherRes = await request(app)
      .get(`/api/jobs/${jobId}`)
      .set("Authorization", `Bearer ${otherUserToken}`);
    expect(getOtherRes.status).toBe(403);

    ownerSocket.disconnect();
    sameUserOtherProjectSocket.disconnect();
    bobSameProjectIdSocket.disconnect();
  });

  it("prevents duplicate active submissions for identical owner, scene, and prompt", async () => {
    let runCount = 0;
    await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 1,
      timeoutMs: 5000,
      planRunner: async (req) => {
        runCount += 1;
        await new Promise((r) => setTimeout(r, 150));
        return makeSuccessPlan(req.prompt);
      }
    });

    const headers = { "x-client-session": "guest_session_dedup_test" };
    const [firstRes, secondRes] = await Promise.all([
      request(app).post("/api/jobs").set(headers).send({
        prompt: "Add a potted plant",
        sceneContext: TEST_CONTEXT
      }),
      new Promise<request.Response>((resolve) => {
        setTimeout(() => {
          void request(app)
            .post("/api/jobs")
            .set(headers)
            .send({
              prompt: "Add   a   potted plant",
              sceneContext: TEST_CONTEXT
            })
            .then(resolve);
        }, 20);
      })
    ]);

    expect(firstRes.status).toBe(202);
    expect(secondRes.status).toBe(200);
    expect(secondRes.body.deduplicated).toBe(true);
    expect(secondRes.body.job.jobId).toBe(firstRes.body.job.jobId);

    const finished = await waitForTerminalJob(request(app), firstRes.body.job.jobId, headers);
    expect(finished.status).toBe("succeeded");
    expect(runCount).toBe(1);
  });

  it("retries transient failures and succeeds on subsequent attempt", async () => {
    let attemptsSeen = 0;
    await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 2,
      backoffMs: 120,
      timeoutMs: 5000,
      planRunner: async (req) => {
        attemptsSeen += 1;
        if (attemptsSeen === 1) {
          throw new Error("Temporary network hiccup https://secret-internal.local/api");
        }
        return makeSuccessPlan(req.prompt);
      }
    });

    const headers = { "x-client-session": "guest_session_retry_test" };
    const createRes = await request(app).post("/api/jobs").set(headers).send({
      prompt: "Add a monitor",
      sceneContext: TEST_CONTEXT
    });
    expect(createRes.status).toBe(202);

    const finished = await waitForTerminalJob(request(app), createRes.body.job.jobId, headers);
    expect(finished.status).toBe("succeeded");
    expect(finished.attempt).toBe(2);
    expect(attemptsSeen).toBe(2);
  });

  it("enforces job timeout policy and sanitizes error summaries without leaking secrets or stack traces", async () => {
    await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 1,
      timeoutMs: 1200,
      planRunner: async () => {
        await new Promise((r) => setTimeout(r, 2500));
        return makeSuccessPlan("never");
      }
    });

    const headers = { "x-client-session": "guest_session_timeout_test" };
    const timeoutRes = await request(app).post("/api/jobs").set(headers).send({
      prompt: "Slow generation prompt",
      sceneContext: TEST_CONTEXT
    });
    expect(timeoutRes.status).toBe(202);

    const timedOut = await waitForTerminalJob(
      request(app),
      timeoutRes.body.job.jobId,
      headers,
      6000
    );
    expect(timedOut.status).toBe("failed");
    expect(timedOut.errorCode).toBe("JOB_TIMEOUT");
    expect(timedOut.errorSummary).toMatch(/time limit/i);

    // Also test internal provider secret/URL stripping when provider throws uncleaned exception
    await initGenerationJobs({
      mode: "memory",
      attempts: 1,
      timeoutMs: 3000,
      planRunner: async () => {
        throw new AppError(
          500,
          "INTERNAL_SECRET_CRASH",
          "Failed connecting with Bearer super_secret_token at https://internal.host/secret/path"
        );
      }
    });

    const secretErrRes = await request(app).post("/api/jobs").set(headers).send({
      prompt: "Failing secret check",
      sceneContext: TEST_CONTEXT
    });
    const failedJob = await waitForTerminalJob(request(app), secretErrRes.body.job.jobId, headers);
    expect(failedJob.status).toBe("failed");
    expect(failedJob.errorSummary).not.toContain("super_secret_token");
    expect(failedJob.errorSummary).not.toContain("internal.host");
  });

  it("cancels an active in-flight generation job cleanly without overwriting cancelled state", async () => {
    await initGenerationJobs({
      mode: "bullmq",
      redisUrl,
      attempts: 1,
      timeoutMs: 5000,
      planRunner: async (req) => {
        await new Promise((r) => setTimeout(r, 400));
        return makeSuccessPlan(req.prompt);
      }
    });

    const headers = { "x-client-session": "guest_session_cancel_test" };
    const createRes = await request(app).post("/api/jobs").set(headers).send({
      prompt: "Long studio layout",
      sceneContext: TEST_CONTEXT
    });
    expect(createRes.status).toBe(202);
    const jobId = createRes.body.job.jobId as string;

    await new Promise((r) => setTimeout(r, 60));
    const cancelRes = await request(app).post(`/api/jobs/${jobId}/cancel`).set(headers);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.job.status).toBe("cancelled");

    // Wait beyond the runner delay to confirm worker did not revert cancelled status to succeeded
    await new Promise((r) => setTimeout(r, 450));
    const afterRes = await request(app).get(`/api/jobs/${jobId}`).set(headers);
    expect(afterRes.status).toBe(200);
    expect(afterRes.body.job.status).toBe("cancelled");
  });
});
