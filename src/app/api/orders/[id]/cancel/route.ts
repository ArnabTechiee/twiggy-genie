import { cancelOrder } from "@/lib/domain/orders";
import { authed } from "@/lib/http";

export const POST = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  authed(req, async (u) => cancelOrder(u, (await ctx.params).id));