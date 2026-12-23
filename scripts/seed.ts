import "./env";
import fs from "node:fs";
import path from "node:path";
import { db, restaurants, dishes, cartItems } from "../src/db";
import { sanitizeText } from "../src/lib/domain/guardrails";

/* eslint-disable @typescript-eslint/no-explicit-any */
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]
  );

function unwrap(j: any): any[] {
  if (Array.isArray(j)) return j;
  for (const v of Object.values(j)) if (Array.isArray(v)) return v as any[];
  return [];
}
const pick = (o: any, keys: string[], d: any = undefined) => {
  for (const k of keys) {
    const v = k.split(".").reduce((a: any, p) => a?.[p], o);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return d;
};
const toArr = (v: any): string[] =>
  Array.isArray(v)
    ? v.map((x) => String(x).trim()).filter(Boolean)
    : typeof v === "string"
    ? v.split(/[,;|]/).map((s) => s.trim()).filter(Boolean)
    : [];
const toBool = (v: any, d = false): boolean => {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return ["true", "yes", "y", "1"].includes(v.toLowerCase());
  return d;
};
const num = (v: any, d = 0) => {
  const n = Number(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) && String(v ?? "") !== "" ? n : d;
};
const spiceNum = (v: any): number => {
  if (typeof v === "number") return v;
  const s = String(v ?? "").toLowerCase();
  if (!s) return 0;
  if (!isNaN(Number(s))) return Number(s);
  if (s.includes("extra") || s.includes("very")) return 4;
  if (s.includes("hot")) return 3;
  if (s.includes("medium") || s.includes("med")) return 2;
  if (s.includes("mild")) return 1;
  return 0;
};
function parseVeg(d: any): boolean {
  const f = pick(d, ["is_veg", "isVeg", "veg", "vegetarian"]);
  if (f !== undefined) {
    if (typeof f === "string") {
      const s = f.toLowerCase();
      return !(s.includes("non") || s === "false" || s === "no" || s === "0" || s.includes("egg"));
    }
    return !!f;
  }
  const t = String(pick(d, ["veg_type", "diet", "type", "food_type", "category"], "")).toLowerCase();
  if (t) return !(t.includes("non") || t.includes("egg"));
  return true;
}

const files = walk("data").filter((f) => f.endsWith(".json"));
const rFile = files.find((f) => /restaurant/i.test(path.basename(f)));
const dFile = files.find((f) => /dish/i.test(path.basename(f)));
if (!rFile) throw new Error("No restaurants JSON found in ./data");

const rRaw = unwrap(JSON.parse(fs.readFileSync(rFile, "utf8")));
let dRaw: any[] = dFile ? unwrap(JSON.parse(fs.readFileSync(dFile, "utf8"))) : [];
if (!dRaw.length) {
  rRaw.forEach((r, i) => {
    const rid = String(pick(r, ["id", "restaurant_id"], `r${i}`));
    for (const d of (r.menu ?? r.dishes ?? []) as any[]) dRaw.push({ restaurant_id: rid, ...d });
  });
}
console.log("restaurant keys:", Object.keys(rRaw[0] ?? {}));
console.log("dish keys:", Object.keys(dRaw[0] ?? {}));

let flagged = 0;
const rRows = rRaw.map((r, i) => {
  const s = sanitizeText(pick(r, ["description", "about", "bio"], ""));
  if (s.flagged) flagged++;
  const st = pick(r, ["is_open", "isOpen", "open", "open_now", "status"], true);
  const isOpen = typeof st === "string" ? /^(open|true|yes|1)/i.test(st) : !!st;
  return {
    id: String(pick(r, ["id", "restaurant_id", "rid"], `r${i}`)),
    name: String(pick(r, ["name", "restaurant_name"], `Restaurant ${i}`)),
    city: pick(r, ["city", "location.city"], null) as string | null,
    cuisines: toArr(pick(r, ["cuisines", "cuisine"], [])),
    rating: num(pick(r, ["rating", "avg_rating"], 0)),
    lat: pick(r, ["lat", "latitude", "location.lat", "coordinates.lat", "geo.lat"], null) as number | null,
    lng: pick(r, ["lng", "lon", "longitude", "location.lng", "location.lon", "coordinates.lng", "geo.lng"], null) as number | null,
    isOpen,
    description: s.clean,
    raw: r,
  };
});

const dRows = dRaw.map((d, i) => {
  const name = String(pick(d, ["name", "dish_name", "title"], `Dish ${i}`));
  const al = toArr(pick(d, ["allergens", "allergen"], []));
  const dietStr = String(pick(d, ["veg_type", "diet", "type", "food_type"], "")).toLowerCase();
  const sn = sanitizeText(pick(d, ["description", "desc"], ""));
  if (sn.flagged) flagged++;
  return {
    id: String(pick(d, ["id", "dish_id"], `d${i}`)),
    restaurantId: String(pick(d, ["restaurant_id", "restaurantId", "rest_id", "restaurant"], "")),
    name,
    description: sn.clean,
    price: Math.round(num(pick(d, ["price", "price_inr", "cost"], 0))),
    isVeg: parseVeg(d),
    isJain: toBool(pick(d, ["jain_friendly", "is_jain", "jain", "jainFriendly"], false)),
    hasEgg:
      toBool(pick(d, ["has_egg", "contains_egg", "egg"], false)) ||
      al.some((a) => /egg/i.test(a)) ||
      dietStr.includes("egg") ||
      /\b(egg|omelet|omelette)\b/i.test(name),
    spiceLevel: spiceNum(pick(d, ["spice_level", "spiceLevel", "spice", "spiciness"], 0)),
    allergens: al,
    prepMinutes: Math.round(num(pick(d, ["prep_time_min", "prep_time_minutes", "prep_time", "prep_minutes", "prepTime", "preparation_time"], 15), 15)),
    rating: num(pick(d, ["rating", "avg_rating"], 0)),
    raw: d,
  };
});

const known = new Set(rRows.map((r) => r.id));
const orphan = dRows.filter((d) => !known.has(d.restaurantId)).length;
const batch = async <T,>(rows: T[], fn: (c: T[]) => Promise<unknown>) => {
  for (let i = 0; i < rows.length; i += 150) await fn(rows.slice(i, i + 150));
};

(async () => {
  await db.delete(cartItems);
  await db.delete(dishes);
  await db.delete(restaurants);
  console.log("veg_type values:", [...new Set(dRaw.map((d) => d.veg_type))]);
  await batch(rRows, (c) => db.insert(restaurants).values(c).onConflictDoNothing());
  await batch(dRows.filter((d) => known.has(d.restaurantId)), (c) => db.insert(dishes).values(c).onConflictDoNothing());
  console.log({
    restaurants: rRows.length,
    dishes: dRows.length,
    orphanDishes: orphan,
    injectionFlaggedTexts: flagged,
    closedRestaurants: rRows.filter((r) => !r.isOpen).length,
    jainDishes: dRows.filter((d) => d.isJain).length,
    eggDishes: dRows.filter((d) => d.hasEgg).length,
    nonVegDishes: dRows.filter((d) => !d.isVeg).length,
    withAllergens: dRows.filter((d) => d.allergens.length).length,
  });
  console.log("sample restaurant:", { ...rRows[0], raw: undefined });
  console.log("sample dish:", { ...dRows[0], raw: undefined });
  process.exit(0);
})();