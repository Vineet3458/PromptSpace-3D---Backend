import type { NextFunction, Request, Response } from "express";
import { isDatabaseConnected } from "../config/database.js";
import { AppError } from "../utils/appError.js";

/** Rejects database-backed endpoints cleanly when MongoDB is not connected. */
export function requireDatabase(_req: Request, _res: Response, next: NextFunction): void {
  if (!isDatabaseConnected()) {
    next(
      new AppError(
        503,
        "DATABASE_UNAVAILABLE",
        "MongoDB is currently disconnected. Start MongoDB Community Edition and retry."
      )
    );
    return;
  }
  next();
}
