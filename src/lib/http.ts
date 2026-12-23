import { ZodError } from "zod";
import { DomainError } from "./domain/errors";
import { getUserFromRequest } from "./domain/auth";
import type { User } from "./domain/guardrails";

export function errorResponse(e: unknown) {
  if (e instanceof DomainError) {
    const status = e.code === "UNAUTHORIZED" || e.code === "INVALID_CREDENTIALS" ? 401 : e.code.endsWith("NOT_FOUND") ? 404 : 400;
    return Response.json({ error: { code: e.code, message: e.message, details: e.details } }, { status });
  }
  if (e instanceof ZodError)
    return Response.json({ error: { code: "VALIDATION", message: "Invalid input", details: e.issues } }, { status: 400 });
  console.error(e);
  return Response.json({ error: { code: "INTERNAL", message: "Internal error" } }, { status: 500 });
}

export async function authed(req: Request, fn: (user: User) => Promise<unknown>) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) throw new DomainError("UNAUTHORIZED", "Missing or invalid token");
    return Response.json(await fn(user));
  } catch (e) {
    return errorResponse(e);
  }
}

export const cookieHeader = (token: string) =>
  `tw_token=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;