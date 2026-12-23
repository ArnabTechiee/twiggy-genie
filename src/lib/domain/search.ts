/* eslint-disable @typescript-eslint/no-explicit-any */
import { db, restaurants, dishes } from "../../db";
import { checkDish, type User } from "./guardrails";
import { haversineKm, travelMinutes } from "./geo";
import { DomainError } from "./errors";

type R = typeof restaurants.$inferSelect;
type D = typeof dishes.$inferSelect;
type Catalog = { at: number; rs: R[]; byRest: Map<string, D[]> };

/* ---- in-memory catalogue (dataset is static; refreshed every 60s) ---- */
let cache: Catalog | null = null;
let loading: Promise<Catalog> | null = null;

export async function getCatalog(): Promise<Catalog> {
  if (cache && Date.now() - cache.at < 60_000) return cache;
  if (!loading) {
    loading = (async () => {
      const [rs, ds] = await Promise.all([db.select().from(restaurants), db.select().from(dishes)]);
      const byRest = new Map<string, D[]>();
      for (const d of ds) {
        const list = byRest.get(d.restaurantId);
        if (list) list.push(d);
        else byRest.set(d.restaurantId, [d]);
      }
      const c: Catalog = { at: Date.now(), rs, byRest };
      cache = c;
      return c;
    })().finally(() => {
      loading = null;
    });
  }
  return loading;
}

export async function userLocation(user: User, city?: string | null) {
  if (user.lat != null && user.lng != null) return { lat: user.lat, lng: user.lng };
  const c = (city ?? user.city ?? "").toLowerCase();
  const pts = (await getCatalog()).rs.filter((r) => (!c || r.city?.toLowerCase() === c) && r.lat != null && r.lng != null);
  if (!pts.length) return null;
  return {
    lat: pts.reduce((s, r) => s + r.lat!, 0) / pts.length,
    lng: pts.reduce((s, r) => s + r.lng!, 0) / pts.length,
  };
}

export function distanceFor(loc: { lat: number; lng: number } | null, r: R) {
  const km = loc && r.lat != null && r.lng != null ? haversineKm(loc.lat, loc.lng, r.lat, r.lng) : 3;
  const rounded = Math.round(km * 10) / 10;
  return { km: rounded, travel: travelMinutes(rounded) };
}

/* ---- text matching: stopwords, typos, synonyms, fuzzy ---- */
const STOP = new Set(
  "a an the some any me my i we want need get find order show give best top rated good great nice tasty popular something anything please to for of with and in near from under over than less more then dish dishes food item items eat eating have like one two spicy hot mild cheap quick fast veg vegetarian nonveg light budget within minutes minute mins delivery deliver arrives arrive rupees inr rs jain lunch dinner breakfast meal meals eggetarian nonveg non free allergic allergy without gluten dairy soy peanut peanuts nut nuts office".split(" ")
);
const FIX: Record<string, string> = {
  biriyani: "biryani", briyani: "biryani", biryaani: "biryani", biriani: "biryani",
  panner: "paneer", panir: "paneer", chili: "chilli", chilly: "chilli", dosai: "dosa",
};
const SWEET = ["dessert", "sweet", "gulab", "jamun", "halwa", "kheer", "kulfi", "ice", "cream", "brownie", "cake", "rasmalai", "jalebi", "payasam", "sundae", "pudding"];
const DRINK = ["drink", "juice", "lassi", "shake", "soda", "tea", "coffee", "lemonade", "buttermilk", "cola"];
const SYN: Record<string, string[]> = {
  dessert: SWEET, sweet: SWEET, drink: DRINK, beverage: DRINK,
  snack: ["snack", "chaat", "samosa", "pakora", "vada", "puri", "fries"],
};

function tokenize(q?: string) {
  const out: string[] = [];
  for (const raw of (q ?? "").toLowerCase().split(/[^a-z]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    let t = FIX[raw] ?? raw;
    if (!FIX[raw] && t.length > 4 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

function lev(a: string, b: string) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
function has(ws: string[], a: string) {
  return ws.some((w) => {
    if (w === a) return true;
    if (a.length >= 4 && w.length >= 4 && (w.startsWith(a) || a.startsWith(w))) return true;
    return a.length >= 5 && w.length >= 4 && lev(w, a) <= (a.length >= 8 ? 2 : 1);
  });
}
function scoreDish(toks: string[], d: D, r: R) {
  const nameW = words(d.name);
  const descW = words(d.description ?? "");
  const restW = words(`${r.name} ${r.cuisines.join(" ")}`);
  let hits = 0, score = 0;
  for (const t of toks) {
    let best = 0;
    for (const a of SYN[t] ?? [t]) {
      if (has(nameW, a)) best = Math.max(best, 3);
      else if (has(descW, a)) best = Math.max(best, 2);
      else if (has(restW, a)) best = Math.max(best, 1);
    }
    if (best) { hits++; score += best; }
  }
  return { hits, score };
}

export type SearchFilters = {
  query?: string; cuisine?: string; veg?: boolean; maxPrice?: number; minRating?: number;
  maxEtaMinutes?: number; minSpice?: number; maxSpice?: number; city?: string; limit?: number;
};

function suggest(user: User, cat: Catalog, rs: R[]) {
  const cuisines = [...new Set(rs.flatMap((r) => r.cuisines))];
  const seen = new Map<string, number>();
  for (const r of rs)
    for (const d of cat.byRest.get(r.id) ?? []) {
      if (checkDish(user, d).length) continue;
      const base = d.name.replace(/\s*\(.*?\)\s*/g, "").trim();
      seen.set(base, Math.max(seen.get(base) ?? 0, d.rating ?? 0));
    }
  const dishNames = [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([n]) => n);
  return { cuisines, dishes: dishNames };
}

export async function searchRestaurants(user: User, f: SearchFilters = {}) {
  const cat = await getCatalog();
  const city = (f.city ?? user.city ?? "").trim().toLowerCase();
  const rs = cat.rs.filter((r) => r.isOpen && (!city || r.city?.toLowerCase() === city));
  const loc = await userLocation(user, city || null);
  const toks = tokenize(f.query);

  // a "cuisine" the model invented (e.g. "biryani") becomes a keyword instead of a hard filter
  const cz = f.cuisine?.toLowerCase().trim();
  const cuisineKnown = !cz || cat.rs.some((r) => r.cuisines.some((c) => c.toLowerCase().includes(cz)));
  const cuisine = cuisineKnown ? cz : undefined;
  if (!cuisineKnown) for (const t of tokenize(cz)) if (!toks.includes(t)) toks.push(t);

  const run = (needAll: boolean) => {
    const out: any[] = [];
    for (const r of rs) {
      if (f.minRating != null && (r.rating ?? 0) < f.minRating) continue;
      if (cuisine && !r.cuisines.some((c) => c.toLowerCase().includes(cuisine))) continue;
      const { km, travel } = distanceFor(loc, r);
      const matches: { d: D; eta: number; score: number }[] = [];
      for (const d of cat.byRest.get(r.id) ?? []) {
        if (checkDish(user, d).length) continue; // unsafe dishes never leave the server
        if (f.veg && !d.isVeg) continue;
        if (f.maxPrice != null && d.price > f.maxPrice) continue;
        if (f.minSpice != null && (d.spiceLevel ?? 0) < f.minSpice) continue;
        if (f.maxSpice != null && (d.spiceLevel ?? 0) > f.maxSpice) continue;
        const eta = d.prepMinutes + travel;
        if (f.maxEtaMinutes != null && eta > f.maxEtaMinutes) continue;
        let score = 0;
        if (toks.length) {
          const s = scoreDish(toks, d, r);
          if (needAll ? s.hits < toks.length : s.hits === 0) continue;
          score = s.score;
        }
        matches.push({ d, eta, score });
      }
      if (!matches.length) continue;
      matches.sort((a, b) => b.score - a.score || (b.d.rating ?? 0) - (a.d.rating ?? 0));
      out.push({
        id: r.id, name: r.name, city: r.city, cuisines: r.cuisines, rating: r.rating,
        distanceKm: km, etaMinutes: Math.min(...matches.map((m) => m.eta)),
        matchingDishes: matches.slice(0, 5).map(({ d, eta }) => ({
          id: d.id, name: d.name, description: d.description, price: d.price, isVeg: d.isVeg,
          spiceLevel: d.spiceLevel, prepMinutes: d.prepMinutes, etaMinutes: eta, rating: d.rating,
        })),
        _score: matches[0].score,
      });
    }
    return out;
  };

  let out = run(true);
  let note: string | undefined;
  if (!out.length && toks.length > 1) {
    out = run(false);
    if (out.length) note = "No dish matched every word; these match only part of the request. Tell the user.";
  }
  out.sort((a, b) => b._score - a._score || (b.rating ?? 0) - (a.rating ?? 0) || a.etaMinutes - b.etaMinutes);
  const top = out.slice(0, f.limit ?? 8).map((x) => {
    const { _score, ...rest } = x;
    void _score;
    return rest;
  });
  if (!top.length)
    return {
      count: 0,
      restaurants: [] as any[],
      note: "Nothing on Twiggy matched. Do not invent dishes. Offer real options from suggestions.dishes.",
      suggestions: suggest(user, cat, rs),
    };
  return { count: top.length, restaurants: top, ...(note ? { note } : {}) };
}

export async function getMenu(user: User, restaurantId: string) {
  const cat = await getCatalog();
  const r = cat.rs.find((x) => x.id === restaurantId);
  if (!r) throw new DomainError("RESTAURANT_NOT_FOUND", `No restaurant with id ${restaurantId}`);
  const ds = cat.byRest.get(restaurantId) ?? [];
  const { km, travel } = distanceFor(await userLocation(user), r);
  return {
    restaurant: {
      id: r.id, name: r.name, city: r.city, cuisines: r.cuisines, rating: r.rating,
      isOpen: r.isOpen, description: r.description, distanceKm: km,
    },
    dishes: ds.map((d) => {
      const reasons = checkDish(user, d);
      return {
        id: d.id, name: d.name, description: d.description, price: d.price, isVeg: d.isVeg,
        isJain: d.isJain, hasEgg: d.hasEgg, spiceLevel: d.spiceLevel, allergens: d.allergens,
        prepMinutes: d.prepMinutes, etaMinutes: d.prepMinutes + travel, rating: d.rating,
        safeForYou: reasons.length === 0, blockedReason: reasons[0] ?? null,
      };
    }),
  };
}