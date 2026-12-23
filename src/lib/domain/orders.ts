/* eslint-disable @typescript-eslint/no-explicit-any */
import crypto from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db, confirmations, orders, restaurants, cartItems } from "../../db";
import { checkDish, HIGH_VALUE_LIMIT, type User } from "./guardrails";
import { loadCart, viewCart } from "./cart";
import { distanceFor, userLocation } from "./search";
import { DomainError } from "./errors";

type CartRows = Awaited<ReturnType<typeof loadCart>>;
const TTL_MS = 5 * 60 * 1000;
// 1 real second = SIM_SPEED simulated seconds (default 20 => a 30 min delivery takes ~90s)
const SIM_SPEED = Number(process.env.SIM_SPEED || 20);
const confirmLimit = (u: User) => Math.min(HIGH_VALUE_LIMIT, u.budget ?? HIGH_VALUE_LIMIT);

const hashCart = (rows: CartRows) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify(rows.map(({ line, dish }) => [dish.id, line.qty, dish.price]).sort()))
    .digest("hex");

async function assertOrderable(user: User, rows: CartRows) {
  if (!rows.length) throw new DomainError("CART_EMPTY", "Your cart is empty");
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, rows[0].dish.restaurantId));
  if (!r || !r.isOpen) throw new DomainError("RESTAURANT_CLOSED", `${r?.name ?? "Restaurant"} is closed right now`);
  for (const { dish } of rows) {
    const reasons = checkDish(user, dish); // re-check at order time, profile may have changed
    if (reasons.length)
      throw new DomainError("GUARDRAIL_BLOCKED", `"${dish.name}" is not safe for you: ${reasons.join("; ")}`, { reasons });
  }
  return r;
}

export async function previewOrder(user: User) {
  const rows = await loadCart(user);
  const r = await assertOrderable(user, rows);
  const cart = await viewCart(user);
  const hash = hashCart(rows);

  const build = (id: string, expiresAt: Date, s: any, reused: boolean) => ({
    confirmationId: id,
    expiresAt: expiresAt.toISOString(),
    ...s,
    reused,
    message: s.requiresHighValueConfirmation
      ? `Total ₹${s.total} exceeds ${s.total > HIGH_VALUE_LIMIT ? `₹${HIGH_VALUE_LIMIT}` : `the user's budget of ₹${user.budget}`}. Show the preview, tell the user the exact amount, and only after they explicitly accept it call place_order with confirmHighValue=true.`
      : "Show this summary to the user and call place_order only after they clearly say yes.",
  });

  // Same cart already previewed (and shown to the user) earlier? Reuse that confirmation.
  const [prior] = await db
    .select()
    .from(confirmations)
    .where(and(eq(confirmations.userId, user.id), eq(confirmations.cartHash, hash), isNull(confirmations.usedAt), gt(confirmations.expiresAt, new Date(Date.now() + 60_000))))
    .limit(1);
  if (prior) return build(prior.id, prior.expiresAt, prior.snapshot, true);

  const prepMinutes = Math.max(...rows.map(({ dish }) => dish.prepMinutes));
  const loc = await userLocation(user);
  const { km, travel } = distanceFor(loc, r);
  const etaMinutes = prepMinutes + travel;
  const id = "cnf_" + crypto.randomBytes(9).toString("hex");
  const expiresAt = new Date(Date.now() + TTL_MS);
  const snapshot = {
    restaurant: cart.restaurant,
    items: cart.items,
    total: cart.total,
    etaMinutes,
    prepMinutes,
    distanceKm: km,
    deliveryAddress: user.address ?? user.city ?? null,
    overBudget: cart.overBudget,
    budget: cart.budget,
    requiresHighValueConfirmation: cart.total > confirmLimit(user),
  };
  await db.insert(confirmations).values({ id, userId: user.id, cartHash: hash, total: cart.total, snapshot, expiresAt });
  return build(id, expiresAt, snapshot, false);
}

export function orderStatus(o: { placedAt: Date; cancelledAt: Date | null; etaMinutes: number; items: unknown }) {
  if (o.cancelledAt) return { status: "CANCELLED", minutesRemaining: 0 };
  const prep = Number((o.items as { prepMinutes?: number })?.prepMinutes ?? 15);
  const elapsed = ((Date.now() - o.placedAt.getTime()) / 60000) * SIM_SPEED;
  const out = 2 + prep;
  const done = Math.max(o.etaMinutes, out + 2);
  let status = "PLACED";
  if (elapsed >= done) status = "DELIVERED";
  else if (elapsed >= out) status = "OUT_FOR_DELIVERY";
  else if (elapsed >= 2) status = "PREPARING";
  else if (elapsed >= 1) status = "ACCEPTED";
  return { status, minutesRemaining: Math.max(0, Math.ceil(done - elapsed)) };
}

type OrderRow = typeof orders.$inferSelect;
const orderView = (o: OrderRow) => {
  const meta = o.items as { lines: unknown[]; restaurantName: string };
  const s = orderStatus(o);
  return {
    orderId: o.id,
    status: s.status,
    minutesRemaining: s.minutesRemaining,
    restaurant: { id: o.restaurantId, name: meta.restaurantName },
    items: meta.lines,
    total: o.total,
    etaMinutes: o.etaMinutes,
    placedAt: o.placedAt.toISOString(),
  };
};

export async function placeOrder(user: User, confirmationId: string, confirmHighValue = false) {
  const [c] = await db.select().from(confirmations).where(eq(confirmations.id, confirmationId));
  if (!c || c.userId !== user.id)
    throw new DomainError("INVALID_CONFIRMATION", "Unknown confirmation id. Call preview_order first.");
  if (c.usedAt) throw new DomainError("CONFIRMATION_USED", "This confirmation was already used");
  if (c.expiresAt.getTime() < Date.now())
    throw new DomainError("CONFIRMATION_EXPIRED", "Confirmation expired. Call preview_order again.");

  const rows = await loadCart(user);
  if (!rows.length || hashCart(rows) !== c.cartHash)
    throw new DomainError("CART_CHANGED", "Cart changed since the preview. Call preview_order again.");
  const r = await assertOrderable(user, rows);

  if (c.total > confirmLimit(user) && !confirmHighValue)
    throw new DomainError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Order total ₹${c.total} is above ${c.total > HIGH_VALUE_LIMIT ? `₹${HIGH_VALUE_LIMIT}` : `the user's budget of ₹${user.budget}`}. Ask the user to explicitly accept this amount, then retry with confirmHighValue=true.`
    );

  // Atomic claim: only one caller can flip usedAt from NULL, so no double orders.
  const claimed = await db
    .update(confirmations)
    .set({ usedAt: new Date() })
    .where(and(eq(confirmations.id, confirmationId), isNull(confirmations.usedAt)))
    .returning({ id: confirmations.id });
  if (!claimed.length) throw new DomainError("CONFIRMATION_USED", "This confirmation was already used");

  const snap = c.snapshot as { etaMinutes: number; prepMinutes: number };
  const [o] = await db
    .insert(orders)
    .values({
      id: "ord_" + crypto.randomBytes(6).toString("hex"),
      userId: user.id,
      restaurantId: r.id,
      items: {
        restaurantName: r.name,
        prepMinutes: snap.prepMinutes,
        lines: rows.map(({ line, dish }) => ({ dishId: dish.id, name: dish.name, qty: line.qty, unitPrice: dish.price })),
      },
      total: c.total,
      etaMinutes: snap.etaMinutes,
    })
    .returning();
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  return orderView(o);
}

async function getOwnOrder(user: User, orderId: string) {
  const [o] = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, user.id)));
  if (!o) throw new DomainError("ORDER_NOT_FOUND", `No order with id ${orderId}`);
  return o;
}

export async function trackOrder(user: User, orderId: string) {
  return orderView(await getOwnOrder(user, orderId));
}

export async function cancelOrder(user: User, orderId: string) {
  const o = await getOwnOrder(user, orderId);
  const s = orderStatus(o).status;
  if (!["PLACED", "ACCEPTED", "PREPARING"].includes(s))
    throw new DomainError("CANNOT_CANCEL", `Order is ${s} and can no longer be cancelled`);
  await db.update(orders).set({ cancelledAt: new Date() }).where(eq(orders.id, o.id));
  return { orderId: o.id, cancelled: true, status: "CANCELLED" };
}

export async function listOrders(user: User) {
  const rows = await db.select().from(orders).where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(20);
  return { orders: rows.map(orderView) };
}