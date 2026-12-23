import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/domain/orders";
import { authed } from "@/lib/http";

export const GET = (req: Request) => authed(req, (u) => listOrders(u));
export const POST = (req: Request) =>
  authed(req, async (u) => {
    const b = z.object({ confirmationId: z.string(), confirmHighValue: z.boolean().optional() }).parse(await req.json());
    return placeOrder(u, b.confirmationId, b.confirmHighValue ?? false);
  });