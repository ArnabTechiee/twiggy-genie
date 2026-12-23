import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { db, users, tokens } from "../../db";
import { DomainError } from "./errors";
import { normDiet, type User } from "./guardrails";

export type Profile = {
  email?: string | null;
  password?: string;
  name?: string;
  diet?: string;
  allergens?: string[];
  city?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  budget?: number;
};

export const publicUser = (u: User) => {
  const { passwordHash, ...rest } = u;
  void passwordHash;
  return rest;
};

export async function issueToken(userId: string) {
  const token = "tw_" + crypto.randomBytes(24).toString("hex");
  await db.insert(tokens).values({ token, userId });
  return token;
}

export async function createUser(p: Profile) {
  if (p.email) {
    const [ex] = await db.select({ id: users.id }).from(users).where(eq(users.email, p.email.toLowerCase()));
    if (ex) throw new DomainError("EMAIL_TAKEN", "An account with this email already exists");
  }
  const [u] = await db
    .insert(users)
    .values({
      email: p.email ? p.email.toLowerCase() : null,
      passwordHash: p.password ? await bcrypt.hash(p.password, 10) : null,
      name: p.name ?? null,
      diet: normDiet(p.diet),
      allergens: (p.allergens ?? []).map((a) => a.trim()).filter(Boolean),
      city: p.city ?? null,
      address: p.address ?? null,
      lat: p.lat ?? null,
      lng: p.lng ?? null,
      budget: p.budget ?? 500,
    })
    .returning();
  return u;
}

export async function login(email: string, password: string) {
  const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  if (!u || !u.passwordHash || !(await bcrypt.compare(password, u.passwordHash)))
    throw new DomainError("INVALID_CREDENTIALS", "Wrong email or password");
  return u;
}

export async function updateProfile(userId: string, patch: Profile) {
  const set: Partial<typeof users.$inferInsert> = {};
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.diet !== undefined) set.diet = normDiet(patch.diet);
  if (patch.allergens !== undefined) set.allergens = patch.allergens.map((a) => a.trim()).filter(Boolean);
  if (patch.city !== undefined) set.city = patch.city;
  if (patch.address !== undefined) set.address = patch.address;
  if (patch.lat !== undefined) set.lat = patch.lat;
  if (patch.lng !== undefined) set.lng = patch.lng;
  if (patch.budget !== undefined) set.budget = patch.budget;
  if (!Object.keys(set).length) {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    return u;
  }
  const [u] = await db.update(users).set(set).where(eq(users.id, userId)).returning();
  return u;
}

export async function getUserById(id: string) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  return u ?? null;
}

export async function getUserByToken(token: string) {
  const [row] = await db
    .select({ u: users })
    .from(tokens)
    .innerJoin(users, eq(tokens.userId, users.id))
    .where(eq(tokens.token, token));
  return row?.u ?? null;
}

/** Bearer header (MCP / API clients) or tw_token cookie (web app). */
export async function getUserFromRequest(req: Request) {
  const h = req.headers.get("authorization");
  let token = h?.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : null;
  if (!token) {
    const m = (req.headers.get("cookie") ?? "").match(/(?:^|;\s*)tw_token=([^;]+)/);
    token = m ? decodeURIComponent(m[1]) : null;
  }
  return token ? getUserByToken(token) : null;
}