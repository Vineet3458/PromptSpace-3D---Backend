import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/appError.js";
import { extractAccessToken } from "../utils/authToken.js";
import { verifyAccessToken } from "../utils/jwt.js";

/**
 * Verifies the user's JWT session (HttpOnly cookie or Bearer token) and binds `res.locals.userId`.
 * Rejects unauthenticated requests with 401 UNAUTHORIZED.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractAccessToken({
    cookies: req.cookies as Record<string, unknown> | undefined,
    headers: req.headers
  });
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
