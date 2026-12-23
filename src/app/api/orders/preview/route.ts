import { previewOrder } from "@/lib/domain/orders";
import { authed } from "@/lib/http";

export const POST = (req: Request) => authed(req, (u) => previewOrder(u));