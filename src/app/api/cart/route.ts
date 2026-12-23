import { z } from "zod";
import { addToCart, clearCart, viewCart } from "@/lib/domain/cart";
import { authed } from "@/lib/http";

const Body = z.object({
  dishId: z.string(),
  quantity: z.number().int().optional(),
  mode: z.enum(["add", "set"]).optional(),
  replaceCart: z.boolean().optional(),
});

export const GET = (req: Request) => authed(req, (u) => viewCart(u));
export const DELETE = (req: Request) => authed(req, (u) => clearCart(u));
export const POST = (req: Request) =>
  authed(req, async (u) => {
    const b = Body.parse(await req.json());
    return addToCart(u, b.dishId, b.quantity ?? 1, b.mode ?? "add", b.replaceCart ?? false);
  });