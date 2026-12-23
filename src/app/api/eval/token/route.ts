import { z } from "zod";
import { createUser, issueToken } from "@/lib/domain/auth";
import { errorResponse } from "@/lib/http";

const Body = z.object({
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().optional(),
  budget: z.number().optional(),
});

export async function POST(req: Request) {
  try {
    const b = Body.parse(await req.json().catch(() => ({})));
    const u = await createUser({ diet: b.diet, allergens: b.allergens ?? [], city: b.city, budget: b.budget });
    return Response.json({ token: await issueToken(u.id) });
  } catch (e) {
    return errorResponse(e);
  }
}