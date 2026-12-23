import { getMenu } from "@/lib/domain/search";
import { authed } from "@/lib/http";

export const GET = (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  authed(req, async (user) => getMenu(user, (await ctx.params).id));