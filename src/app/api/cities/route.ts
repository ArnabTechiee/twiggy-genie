import { db, restaurants } from "@/db";

export async function GET() {
  const rows = await db.selectDistinct({ city: restaurants.city }).from(restaurants);
  return Response.json({ cities: rows.map((r) => r.city).filter(Boolean).sort() });
}