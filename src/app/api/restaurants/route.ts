import { searchRestaurants } from "@/lib/domain/search";
import { authed } from "@/lib/http";

const num = (v: string | null) => (v == null || v === "" ? undefined : Number(v));

export const GET = (req: Request) =>
  authed(req, async (user) => {
    const p = new URL(req.url).searchParams;
    return searchRestaurants(user, {
      query: p.get("q") ?? undefined,
      cuisine: p.get("cuisine") ?? undefined,
      veg: p.get("veg") == null ? undefined : p.get("veg") === "true",
      maxPrice: num(p.get("maxPrice")),
      minRating: num(p.get("minRating")),
      maxEtaMinutes: num(p.get("maxEta")),
      minSpice: num(p.get("minSpice")),
      maxSpice: num(p.get("maxSpice")),
      city: p.get("city") ?? undefined,
      limit: num(p.get("limit")),
    });
  });