import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../../config/env.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { requireDatabase } from "../../middleware/requireDatabase.js";
import { AppError } from "../../utils/appError.js";
import { getSessionCookieOptions } from "../../utils/jwt.js";
import { loginSchema, registerSchema, updateProfileSchema } from "./auth.schemas.js";
import { getUserProfile, loginUser, registerUser, updateUserProfile } from "./auth.service.js";

export const authRouter = Router();

function getAuthenticatedUserId(res: Response): string {
  const userId = res.locals.userId;
  if (typeof userId !== "string" || !userId) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required.");
  }
  return userId;
}

authRouter.post(
  "/register",
  requireDatabase,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = registerSchema.parse(req.body);
      const { user, token } = await registerUser(body);
      res.cookie(env.AUTH_COOKIE_NAME, token, getSessionCookieOptions());
      res.status(201).json({ user });
    } catch (error) {
      next(error);
    }
  }
);

authRouter.post(
  "/login",
  requireDatabase,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = loginSchema.parse(req.body);
      const { user, token } = await loginUser(body);
      res.cookie(env.AUTH_COOKIE_NAME, token, getSessionCookieOptions());
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  }
);

authRouter.post("/logout", (_req: Request, res: Response) => {
  const { maxAge: _unused, ...clearOpts } = getSessionCookieOptions();
  void _unused;
  res.clearCookie(env.AUTH_COOKIE_NAME, clearOpts);
  res.status(200).json({ ok: true });
});

authRouter.get(
  "/me",
  requireDatabase,
  requireAuth,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(res);
      const user = await getUserProfile(userId);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  }
);

authRouter.patch(
  "/me",
  requireDatabase,
  requireAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(res);
      const body = updateProfileSchema.parse(req.body);
      const user = await updateUserProfile(userId, body);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  }
);
