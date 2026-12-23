import { z } from "zod";
import { createUser, issueToken, publicUser } from "@/lib/domain/auth";
import { errorResponse, cookieHeader } from "@/lib/http";

const Body = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().optional(),
  address: z.string().optional(),
  budget: z.number().optional(),
});

export async function POST(req: Request) {
  try {
    const u = await createUser(Body.parse(await req.json()));
    const token = await issueToken(u.id);
    return Response.json({ token, user: publicUser(u) }, { headers: { "Set-Cookie": cookieHeader(token) } });
  } catch (e) {
    return errorResponse(e);
  }
}