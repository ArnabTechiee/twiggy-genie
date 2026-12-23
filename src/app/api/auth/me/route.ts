import { z } from "zod";
import { publicUser, updateProfile } from "@/lib/domain/auth";
import { authed } from "@/lib/http";

const Patch = z.object({
  name: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().optional(),
  address: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  budget: z.number().optional(),
});

export const GET = (req: Request) => authed(req, async (u) => ({ user: publicUser(u) }));
export const PATCH = (req: Request) =>
  authed(req, async (u) => ({ user: publicUser(await updateProfile(u.id, Patch.parse(await req.json()))) }));