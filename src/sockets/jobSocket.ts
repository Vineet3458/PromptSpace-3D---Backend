import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import { env } from "../config/env.js";
import type { GenerationJobDto } from "../modules/jobs/job.schemas.js";
import { resolveCallerScope } from "../utils/authToken.js";

interface SocketData {
  ownerKey: string;
}

let ioInstance: SocketIOServer | null = null;

function buildProjectRoom(ownerKey: string, sceneId: string): string {
  return `owner:${ownerKey}:project:${sceneId}`;
}

function isValidSceneId(sceneId: unknown): sceneId is string {
  return typeof sceneId === "string" && sceneId.trim().length > 0 && sceneId.trim().length <= 120;
}

export function initJobSocketServer(httpServer: HttpServer): SocketIOServer {
  if (ioInstance) {
    return ioInstance;
  }

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN,
      credentials: true
    }
  });

  io.use((socket, next) => {
    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    const caller = resolveCallerScope({
      headers: socket.handshake.headers,
      explicitToken: typeof auth.token === "string" ? auth.token : undefined,
      clientSessionId: auth.clientSessionId
    });

    if (!caller) {
      next(new Error("UNAUTHORIZED_SOCKET_SESSION"));
      return;
    }

    (socket.data as SocketData).ownerKey = caller.ownerKey;
    next();
  });

  io.on("connection", (socket: Socket) => {
    const { ownerKey } = socket.data as SocketData;
    const authSceneId = (socket.handshake.auth as Record<string, unknown> | undefined)?.sceneId;
    if (isValidSceneId(authSceneId)) {
      void socket.join(buildProjectRoom(ownerKey, authSceneId.trim()));
    }

    socket.on("subscribe:project", (sceneId: unknown) => {
      if (isValidSceneId(sceneId)) {
        void socket.join(buildProjectRoom(ownerKey, sceneId.trim()));
      }
    });

    socket.on("unsubscribe:project", (sceneId: unknown) => {
      if (isValidSceneId(sceneId)) {
        void socket.leave(buildProjectRoom(ownerKey, sceneId.trim()));
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getJobSocketServer(): SocketIOServer | null {
  return ioInstance;
}

/** Publishes real-time job status strictly to the owning caller + project room. */
export function emitJobStatusUpdate(ownerKey: string, job: GenerationJobDto): void {
  if (!ioInstance) {
    return;
  }
  ioInstance.to(buildProjectRoom(ownerKey, job.sceneId)).emit("job:status", { job });
}

export async function closeJobSocketServer(): Promise<void> {
  if (!ioInstance) {
    return;
  }
  const closing = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    closing.close(() => resolve());
  });
}
