import { trackOrder } from "@/lib/domain/orders";
import { authed } from "@/lib/http";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  authed(req, async (u) => trackOrder(u, (await ctx.params).id));