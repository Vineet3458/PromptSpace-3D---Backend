import http from "node:http";
import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { initGenerationJobs, shutdownGenerationJobs } from "./modules/jobs/job.service.js";
import { closeJobSocketServer, initJobSocketServer } from "./sockets/jobSocket.js";

async function startServer() {
  const connected = await connectDatabase(env.MONGODB_URI);
  const queueBackend = await initGenerationJobs();
  const app = createApp();
  const httpServer = http.createServer(app);
  initJobSocketServer(httpServer);

  const server = httpServer.listen(env.PORT, () => {
    console.log(
      `[server] PromptSpace 3D API listening on http://localhost:${env.PORT} (MongoDB: ${
        connected ? "connected" : "disconnected"
      }, Queue: ${queueBackend})`
    );
  });

  async function shutdown(signal: string) {
    console.log(`[server] Received ${signal}, shutting down...`);
    await closeJobSocketServer();
    await shutdownGenerationJobs();
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void startServer();
