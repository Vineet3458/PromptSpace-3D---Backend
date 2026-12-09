export const APP_VERSION = "0.1.0";

export interface HealthResponse {
  status: "ok";
  service: string;
  version: string;
  database: "connected" | "disconnected";
  timestamp: string;
}
