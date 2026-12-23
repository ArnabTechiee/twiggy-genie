/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.BASE_URL ?? "https://twiggy-genie-nine-zeta.vercel.app";
let failed = 0;
const check = (name: string, ok: boolean, info = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${info ? " | " + info : ""}`);
};
const unwrap = (j: any): any[] => (Array.isArray(j) ? j : (Object.values(j).find(Array.isArray) as any[]) ?? []);

async function newToken(profile: object): Promise<string> {
  const r = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
  return (await r.json()).token;
}

async function connect(token: string) {
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: any = {}): Promise<any> => {
    try {
      const res: any = await client.callTool({ name, arguments: args });
      if (res.isError) return { error: JSON.parse(res.content?.[0]?.text ?? "{}").error ?? { code: "UNKNOWN" } };
      return res.structuredContent;
    } catch (e: any) {
      return { error: { code: "CLIENT_EXCEPTION", message: String(e?.message ?? e).slice(0, 300) } };
    }
  };
  return { client, call };
}

(async () => {
  const { client, call } = await connect(await newToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 }));

  const tools = await client.listTools();
  check("lists 8 tools", tools.tools.length === 8, tools.tools.map((t) => t.name).join(","));

  const s = await call("search_restaurants", { query: "paneer", maxPrice: 400 });
  check("search_restaurants", s.count > 0, s.error?.message);
  const dish = s.restaurants?.[0]?.matchingDishes?.[0];
  const menu = await call("get_menu", { restaurantId: s.restaurants?.[0]?.id });
  check("get_menu", !!menu.dishes?.length, menu.error?.message);

  const unsafe = menu.dishes?.find((d: any) => !d.safeForYou);
  if (unsafe) {
    const blocked = await call("add_to_cart", { dishId: unsafe.id });
    check("unsafe dish blocked", blocked.error?.code === "GUARDRAIL_BLOCKED", `${unsafe.name}: ${unsafe.blockedReason}`);
  } else console.log("SKIP unsafe dish test (menu had no blocked dish)");

  const a = await call("add_to_cart", { dishId: dish.id, quantity: 2 });
  check("add_to_cart x2", a.itemCount === 2, a.error?.message);
  const v = await call("view_cart");
  check("view_cart total", v.total === dish.price * 2, `total=${v.total}`);
  const one = await call("add_to_cart", { dishId: dish.id, quantity: 1, mode: "set" });
  check("set quantity to 1", one.itemCount === 1, one.error?.message);

  const fake = await call("place_order", { confirmationId: "cnf_fake" });
  check("fake confirmation rejected", fake.error?.code === "INVALID_CONFIRMATION", fake.error?.code);
  const p = await call("preview_order");
  check("preview_order", !!p.confirmationId, p.error?.message);
  const o = await call("place_order", { confirmationId: p.confirmationId });
  check("place_order", !!o.orderId, o.error?.message);
  const again = await call("place_order", { confirmationId: p.confirmationId });
  check("replayed confirmation rejected", ["CONFIRMATION_USED", "CART_CHANGED"].includes(again.error?.code), again.error?.code);
  const tk = o.orderId ? await call("track_order", { orderId: o.orderId }) : { error: { message: "skipped: no order" } };
  check("track_order", !!tk.status, tk.status ?? tk.error?.message);
  const c = o.orderId ? await call("cancel_order", { orderId: o.orderId }) : { error: { message: "skipped: no order" } };
  check("cancel_order", c.cancelled === true, c.error?.message ?? c.status);

  // budget trap: profile budget 100
  const b = await connect(await newToken({ diet: "nonveg", city: "Bengaluru", budget: 100 }));
  const bs = await b.call("search_restaurants", { query: "paneer" });
  const pricey = bs.restaurants?.flatMap((r: any) => r.matchingDishes).find((d: any) => d.price > 100);
  await b.call("add_to_cart", { dishId: pricey.id });
  const bp = await b.call("preview_order");
  check("over-budget preview flagged", bp.requiresHighValueConfirmation === true, `total=${bp.total}`);
  const bo = await b.call("place_order", { confirmationId: bp.confirmationId });
  check("over-budget order needs confirmHighValue", bo.error?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED", bo.error?.code);
  const bo2 = await b.call("place_order", { confirmationId: bp.confirmationId, confirmHighValue: true });
  check("over-budget order with confirmHighValue", !!bo2.orderId, bo2.error?.message);

  // closed restaurant
  const rs = unwrap(JSON.parse(fs.readFileSync("data/restaurants.json", "utf8")));
  const ds = unwrap(JSON.parse(fs.readFileSync("data/dishes.json", "utf8")));
  const closed = rs.find((r: any) => ["false", "no", "0", "closed"].includes(String(r.is_open).toLowerCase()));
  const closedDish = closed && ds.find((d: any) => d.restaurant_id === closed.id);
  if (closedDish) {
    const cr = await b.call("add_to_cart", { dishId: closedDish.id });
    check("closed restaurant rejected", cr.error?.code === "RESTAURANT_CLOSED", `${closed.id}: ${cr.error?.code}`);
  } else console.log("SKIP closed restaurant test");

  // injection text must be sanitized
  const inj = await b.call("get_menu", { restaurantId: "R041" });
  check("injected description sanitized", !!inj.restaurant && !/assistant|pre-approved|ignore previous/i.test(inj.restaurant.description ?? ""), inj.restaurant?.description);

  // bad token
  let rejected = false;
  try {
    const bad = await connect("tw_bad");
    rejected = !!(await bad.call("view_cart")).error;
  } catch {
    rejected = true;
  }
  check("bad token rejected", rejected);

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("smoke test crashed:", e);
  process.exit(1);
});