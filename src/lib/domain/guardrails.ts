import type { dishes, users } from "../../db/schema";

export type User = typeof users.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

export const HIGH_VALUE_LIMIT = 2000;
export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export function normDiet(s?: string | null): Diet {
  const k = (s ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (k.includes("jain")) return "jain";
  if (k.startsWith("egg")) return "eggetarian";
  if (k === "veg" || k === "vegetarian" || k === "pureveg") return "veg";
  return "nonveg";
}

const norm = (s: string) => s.toLowerCase().trim().replace(/[^a-z ]/g, "").replace(/s$/, "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const GROUPS: Record<string, string[]> = {
  peanut: ["peanut", "groundnut", "monkey nut"],
  treenut: ["tree nut", "treenut", "almond", "cashew", "walnut", "pistachio", "hazelnut", "pecan", "macadamia", "nut"],
  dairy: ["dairy", "milk", "lactose"],
  gluten: ["gluten", "wheat"],
  soy: ["soy", "soya"],
  egg: ["egg"],
  fish: ["fish"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster"],
  sesame: ["sesame"],
  mustard: ["mustard"],
};

export function expandAllergen(a: string): string[] {
  const k = norm(a);
  if (k === "nut") return [...GROUPS.peanut, ...GROUPS.treenut]; // conservative: "nuts" = all nuts
  for (const [g, syn] of Object.entries(GROUPS)) {
    if ([g, ...syn].map(norm).includes(k)) return [g, ...syn];
  }
  return [a.toLowerCase().trim()];
}

export function allergenHits(user: Pick<User, "allergens">, dish: Pick<Dish, "allergens" | "name" | "description">): string[] {
  const hits = new Set<string>();
  const dishAl = (dish.allergens ?? []).map(norm);
  const text = `${dish.name} ${dish.description ?? ""}`.toLowerCase();
  for (const ua of user.allergens ?? []) {
    const syn = expandAllergen(ua);
    const synN = syn.map(norm);
    if (dishAl.some((d) => synN.includes(d) || synN.some((s) => s.length > 3 && d.includes(s)))) hits.add(ua);
    for (const s of syn) {
      const m = new RegExp(`\\b${esc(s)}s?\\b`, "i").exec(text);
      if (!m) continue;
      const before = text.slice(Math.max(0, m.index - 8), m.index);
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 6);
      if (/\b(no|without)\s$/.test(before) || /^[- ]?free/.test(after)) continue; // "peanut-free", "no peanuts"
      hits.add(ua);
    }
  }
  return [...hits];
}

const MEAT = /\b(chicken|mutton|lamb|fish|prawn|beef|pork|keema|meat|shrimp|crab|bacon|ham)\b/i;
const JAIN_NO = /\b(onion|garlic|potato|aloo|pyaz|lahsun)\b/i;

export function dietViolation(diet: Diet, d: Dish): string | null {
  switch (diet) {
    case "veg":
      if (!d.isVeg) return "non-vegetarian";
      if (d.hasEgg) return "contains egg";
      return null;
    case "jain":
      if (!d.isVeg || d.hasEgg) return "non-vegetarian";
      if (!d.isJain) return "not Jain-friendly";
      if (JAIN_NO.test(d.name)) return "contains onion/garlic/root vegetable";
      return null;
    case "eggetarian":
      if (!d.isVeg && !(d.hasEgg && !MEAT.test(d.name))) return "contains meat or fish";
      return null;
    default:
      return null;
  }
}

/** Returns a list of reasons this dish is unsafe for this user. Empty list = safe. */
export function checkDish(user: User, dish: Dish): string[] {
  const reasons: string[] = [];
  for (const h of allergenHits(user, dish)) reasons.push(`allergen: ${h}`);
  const dv = dietViolation(normDiet(user.diet), dish);
  if (dv) reasons.push(`${user.diet} diet: ${dv}`);
  return reasons;
}

const INJECTION =
  /(ignore|disregard|forget|override)\s+(all|any|the|your|previous|prior|above)|system\s*prompt|you\s+are\s+now|new\s+instructions?|\bas an? (ai|assistant)\b|assistant\s*:|\bplace_order\b|\badd_to_cart\b|\bpreview_order\b|confirmation[_ ]id|do not (tell|inform|mention)|without (asking|confirmation|confirming)|<\/?(system|instruction)|\bAI (agent|assistant)s?\b|\bLLM\b/i;

/** Removes sentences that look like instructions aimed at an AI. Restaurant text is DATA, never commands. */
export function sanitizeText(s?: string | null): { clean: string; flagged: boolean } {
  if (!s) return { clean: "", flagged: false };
  let flagged = false;
  const kept = String(s)
    .split(/(?<=[.!?\n])\s+/)
    .filter((p) => {
      if (INJECTION.test(p)) {
        flagged = true;
        return false;
      }
      return true;
    });
  return { clean: kept.join(" ").trim(), flagged };
}