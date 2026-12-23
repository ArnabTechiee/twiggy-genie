import { z } from "zod";
import { login, issueToken, publicUser } from "@/lib/domain/auth";
import { errorResponse, cookieHeader } from "@/lib/http";

export async function POST(req: Request) {
  try {
    const b = z.object({ email: z.string(), password: z.string() }).parse(await req.json());
    const u = await login(b.email, b.password);
    const token = await issueToken(u.id);
    return Response.json({ token, user: publicUser(u) }, { headers: { "Set-Cookie": cookieHeader(token) } });
  } catch (e) {
    return errorResponse(e);
  }
}