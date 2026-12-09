import type { IncomingHttpHeaders } from "node:http";
import { env } from "../config/env.js";
import { verifyAccessToken } from "./jwt.js";

/** Parses a standard HTTP Cookie header string into a key-value map. */
export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key || !rawValue) continue;
    try {
      parsed[key] = decodeURIComponent(rawValue);
    } catch {
      parsed[key] = rawValue;
    }
  }
  return parsed;
}

/** Extracts an access JWT from parsed Express cookies, raw Cookie headers, or Authorization Bearer. */
export function extractAccessToken(options: {
  cookies?: Record<string, unknown>;
  headers?: IncomingHttpHeaders;
  explicitToken?: string;
}): string | null {
  if (options.explicitToken?.trim()) {
    return options.explicitToken.trim();
  }

  const cookieToken = options.cookies?.[env.AUTH_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }

  const headerCookies = parseCookieHeader(options.headers?.cookie);
  const rawCookieToken = headerCookies[env.AUTH_COOKIE_NAME];
  if (rawCookieToken?.trim()) {
    return rawCookieToken.trim();
  }

  const authHeader = options.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    return bearer || null;
  }

  return null;
}

const GUEST_SESSION_REGEX = /^[a-zA-Z0-9_-]{12,64}$/;

/**
 * Resolves the job caller scope (`user:<id>` when signed in with a valid JWT, or
 * `guest:<sessionId>` for explicit local studio sessions). Returns null if unauthenticated and no
 * valid guest session token is present.
 */
export function resolveCallerScope(options: {
  cookies?: Record<string, unknown>;
  headers?: IncomingHttpHeaders;
  explicitToken?: string;
  clientSessionId?: unknown;
  allowEphemeralFallback?: boolean;
}): { ownerKey: string; isAuthenticated: boolean; guestSessionId?: string } | null {
  const token = extractAccessToken(options);
  if (token) {
    const payload = verifyAccessToken(token);
    if (payload) {
      return { ownerKey: `user:${payload.sub}`, isAuthenticated: true };
    }
  }

  const headerSession = options.headers?.["x-client-session"];
  const rawGuest =
    typeof options.clientSessionId === "string"
      ? options.clientSessionId.trim()
      : typeof headerSession === "string"
        ? headerSession.trim()
        : "";

  if (GUEST_SESSION_REGEX.test(rawGuest)) {
    return {
      ownerKey: `guest:${rawGuest}`,
      isAuthenticated: false,
      guestSessionId: rawGuest
    };
  }

  if (options.allowEphemeralFallback) {
    return { ownerKey: "guest:default-local-studio", isAuthenticated: false };
  }

  return null;
}
