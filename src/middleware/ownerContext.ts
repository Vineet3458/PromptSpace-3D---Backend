import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";

const OWNER_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,64}$/;

/**
 * Step 6 ownership boundary middleware.
 * Reads optional `x-owner-id` header for local multi-owner testing, defaulting to `DEFAULT_OWNER_ID`.
 * Replaced by verified JWT/session authentication in Step 7.
 */
export function resolveOwnerContext(req: Request, res: Response, next: NextFunction): void {
  const headerOwner = req.header("x-owner-id")?.trim();

  if (headerOwner !== undefined && headerOwner.length > 0) {
    if (!OWNER_ID_PATTERN.test(headerOwner)) {
      next(
        new AppError(
          400,
          "INVALID_OWNER_HEADER",
          "Header 'x-owner-id' must be 1–64 alphanumeric, dot, dash, colon, or underscore characters."
        )
      );
      return;
    }
    res.locals.ownerId = headerOwner;
    next();
    return;
  }

  res.locals.ownerId = env.DEFAULT_OWNER_ID;
  next();
}
