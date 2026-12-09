import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";

async function startServer() {
  const connected = await connectDatabase(env.MONGODB_URI);
  const app = createApp();

  const server = app.listen(env.PORT, () => {
    console.log(
      `[server] PromptSpace 3D API listening on http://localhost:${env.PORT} (MongoDB: ${
        connected ? "connected" : "disconnected"
      })`
    );
  });

  async function shutdown(signal: string) {
    console.log(`[server] Received ${signal}, shutting down...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void startServer();
