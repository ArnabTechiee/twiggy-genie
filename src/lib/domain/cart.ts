import { and, eq, sql } from "drizzle-orm";
import { db, cartItems, dishes, restaurants } from "../../db";
import { checkDish, HIGH_VALUE_LIMIT, type User } from "./guardrails";
import { DomainError } from "./errors";

export async function loadCart(user: User) {
  return db
    .select({ line: cartItems, dish: dishes })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.userId, user.id))
    .orderBy(cartItems.id);
}

export async function viewCart(user: User) {
  const rows = await loadCart(user);
  let restaurant: { id: string; name: string } | null = null;
  if (rows.length) {
    const [r] = await db
      .select({ id: restaurants.id, name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.id, rows[0].dish.restaurantId));
    restaurant = r ?? null;
  }
  const items = rows.map(({ line, dish }) => ({
    dishId: dish.id,
    name: dish.name,
    qty: line.qty,
    unitPrice: dish.price,
    lineTotal: dish.price * line.qty,
  }));
  const total = items.reduce((s, i) => s + i.lineTotal, 0);
  const warnings = rows.flatMap(({ dish }) => {
    const r = checkDish(user, dish);
    return r.length ? [`${dish.name}: ${r.join("; ")}`] : [];
  });
  return {
    restaurant,
    items,
    itemCount: items.reduce((s, i) => s + i.qty, 0),
    total,
    budget: user.budget ?? null,
    overBudget: user.budget != null && total > user.budget,
    requiresHighValueConfirmation: total > HIGH_VALUE_LIMIT,
    warnings,
  };
}

export async function clearCart(user: User) {
  await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  return viewCart(user);
}

/** mode "add": add qty to existing line. mode "set": set the line to qty (0 removes it). */
/** mode "add": add qty to existing line. mode "set": set the line to qty (0 removes it). */
export async function addToCart(user: User, dishId: string, qty = 1, mode: "add" | "set" = "add", replaceCart = false) {
  if (!Number.isInteger(qty) || qty < 0 || qty > 20)
    throw new DomainError("INVALID_QUANTITY", "Quantity must be a whole number from 0 to 20");
  if (mode === "add" && qty < 1) throw new DomainError("INVALID_QUANTITY", "Use mode 'set' with quantity 0 to remove an item");

  const [dish] = await db.select().from(dishes).where(eq(dishes.id, dishId));
  if (!dish) throw new DomainError("DISH_NOT_FOUND", `No dish with id ${dishId}`);

  const removing = mode === "set" && qty === 0;
  if (!removing) {
    const [r] = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
    if (!r || !r.isOpen) throw new DomainError("RESTAURANT_CLOSED", `${r?.name ?? "This restaurant"} is closed right now`);
    const reasons = checkDish(user, dish);
    if (reasons.length)
      throw new DomainError("GUARDRAIL_BLOCKED", `Cannot add "${dish.name}": ${reasons.join("; ")}`, { dishId, reasons });
  }

  const cart = await db.select().from(cartItems).where(eq(cartItems.userId, user.id));
  if (!removing && cart.length && cart.some((c) => c.restaurantId !== dish.restaurantId)) {
    if (!replaceCart)
      throw new DomainError(
        "CART_OTHER_RESTAURANT",
        "Cart already has items from another restaurant. Set replaceCart=true to start a new cart there.",
        { currentRestaurantId: cart[0].restaurantId }
      );
    await db.delete(cartItems).where(eq(cartItems.userId, user.id));
  }

  const target = [cartItems.userId, cartItems.dishId];
  if (removing) {
    await db.delete(cartItems).where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId)));
  } else if (mode === "set") {
    await db
      .insert(cartItems)
      .values({ userId: user.id, dishId, restaurantId: dish.restaurantId, qty })
      .onConflictDoUpdate({ target, set: { qty } });
  } else {
    await db
      .insert(cartItems)
      .values({ userId: user.id, dishId, restaurantId: dish.restaurantId, qty })
      .onConflictDoUpdate({ target, set: { qty: sql`LEAST(20, ${cartItems.qty} + ${qty})` } });
  }
  return viewCart(user);
}