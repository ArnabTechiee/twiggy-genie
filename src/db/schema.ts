import {
  pgTable, text, integer, boolean, real, jsonb, timestamp, uuid, serial, unique,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name"),
  diet: text("diet").notNull().default("nonveg"), // veg | jain | eggetarian | nonveg
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  city: text("city"),
  address: text("address"),
  lat: real("lat"),
  lng: real("lng"),
  budget: integer("budget").default(500),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const tokens = pgTable("tokens", {
  token: text("token").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city"),
  cuisines: jsonb("cuisines").$type<string[]>().notNull().default([]),
  rating: real("rating"),
  lat: real("lat"),
  lng: real("lng"),
  isOpen: boolean("is_open").notNull().default(true),
  description: text("description"),
  raw: jsonb("raw"),
});

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  description: text("description"),
  price: integer("price").notNull(),
  isVeg: boolean("is_veg").notNull(),
  isJain: boolean("is_jain").notNull().default(false),
  hasEgg: boolean("has_egg").notNull().default(false),
  spiceLevel: integer("spice_level").default(0),
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  prepMinutes: integer("prep_minutes").notNull().default(15),
  rating: real("rating"),
  raw: jsonb("raw"),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    dishId: text("dish_id").notNull().references(() => dishes.id),
    restaurantId: text("restaurant_id").notNull(),
    qty: integer("qty").notNull().default(1),
  },
  (t) => [unique("cart_user_dish_uniq").on(t.userId, t.dishId)]
);

export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  cartHash: text("cart_hash").notNull(),
  total: integer("total").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
});

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  restaurantId: text("restaurant_id").notNull(),
  items: jsonb("items").notNull(),
  total: integer("total").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  placedAt: timestamp("placed_at").defaultNow().notNull(),
  cancelledAt: timestamp("cancelled_at"),
});