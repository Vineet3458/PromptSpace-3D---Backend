import mongoose from "mongoose";

/** Returns true when Mongoose has an active MongoDB connection. */
export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

/** Connects Mongoose to the configured MongoDB URI with short server selection timeout. */
export async function connectDatabase(uri: string): Promise<boolean> {
  if (mongoose.connection.readyState === 1) {
    return true;
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 4000
    });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown MongoDB connection error";
    console.warn(`[server] MongoDB unavailable (${message}). Running with DB disconnected.`);
    return false;
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
