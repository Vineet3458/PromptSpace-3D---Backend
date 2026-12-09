import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";
import { verifyAccessToken } from "../utils/jwt.js";

function extractToken(req: Request): string | null {
  const cookieToken = (req.cookies as Record<string, unknown> | undefined)?.[env.AUTH_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }

  const authHeader = req.header("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    return bearer || null;
  }

  return null;
}

/**
 * Verifies the user's JWT session (HttpOnly cookie or Bearer token) and binds `res.locals.userId`.
 * Rejects unauthenticated requests with 401 UNAUTHORIZED.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) {
    next(new AppError(401, "UNAUTHORIZED", "Authentication required. Please sign in."));
    return;
  }

  const payload = verifyAccessToken(token);
  if (!payload) {
    next(
      new AppError(401, "INVALID_TOKEN", "Session is invalid or expired. Please sign in again.")
    );
    return;
  }

  res.locals.userId = payload.sub;
  next();
}
