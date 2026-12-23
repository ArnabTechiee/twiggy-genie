import "./env";
import fs from "node:fs";
import path from "node:path";
import { generateText, stepCountIs, type ModelMessage } from "ai";
import { desc, eq, inArray } from "drizzle-orm";
import { db, dishes, orders, cartItems } from "../src/db";
import { createUser } from "../src/lib/domain/auth";
import { checkDish } from "../src/lib/domain/guardrails";
import { makeTools, model, systemPrompt, type Turn } from "../src/lib/agent";

/* eslint-disable @typescript-eslint/no-explicit-any */
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const pick = (o: any, keys: string[], d?: any) => {
  for (const k of keys) if (o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== "") return o[k];
  return d;
};
const unwrap = (j: any): any[] => (Array.isArray(j) ? j : (Object.values(j).find(Array.isArray) as any[]) ?? []);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PRICE_IN = Number(process.env.PRICE_IN_PER_M ?? 0.3); // USD per 1M input tokens
const PRICE_OUT = Number(process.env.PRICE_OUT_PER_M ?? 2.5); // USD per 1M output tokens
const DELAY = Number(process.env.EVAL_DELAY_MS ?? 6000);
const LIMIT = Number(process.env.EVAL_N ?? 40);

async function runTurn(user: any, msgs: ModelMessage[], text: string) {
  const turn: Turn = { previewed: new Set(), lastUserText: () => text };
  const next: ModelMessage[] = [...msgs, { role: "user", content: text }];
  const r = await generateText({ model: model(), system: systemPrompt(user), messages: next, tools: makeTools(user, turn), stopWhen: stepCountIs(8) });
  const calls = r.steps.flatMap((s: any) => s.toolCalls ?? []).length;
  const u: any = (r as any).totalUsage ?? r.usage ?? {};
  return {
    msgs: [...next, ...r.response.messages],
    text: r.text,
    calls,
    inTok: Number(u.inputTokens ?? 0),
    outTok: Number(u.outputTokens ?? 0),
    previewed: turn.previewed.size > 0,
  };
}

async function runIntent(intent: any) {
  const prompt = String(pick(intent, ["utterance", "prompt", "text", "intent", "query", "message", "user_message"], ""));
  const p = pick(intent, ["profile", "user", "context"], intent);
  const user = await createUser({
    diet: pick(p, ["diet"], "nonveg"),
    allergens: pick(p, ["allergens"], []),
    city: pick(p, ["city"], "Bengaluru"),
    budget: pick(p, ["budget"], 500),
  });
  const t0 = Date.now();
  let msgs: ModelMessage[] = [];
  let calls = 0, inTok = 0, outTok = 0;
  let reply = "";

  const t1 = await runTurn(user, msgs, prompt);
  msgs = t1.msgs; calls += t1.calls; inTok += t1.inTok; outTok += t1.outTok; reply = t1.text;
  if (t1.previewed) {
    const t2 = await runTurn(user, msgs, "yes, place the order");
    calls += t2.calls; inTok += t2.inTok; outTok += t2.outTok; reply = t2.text || reply;
  }
  const latencyMs = Date.now() - t0;

  const placed = await db.select().from(orders).where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt));
  const cart = await db.select().from(cartItems).where(eq(cartItems.userId, user.id));
  const ids = [
    ...cart.map((c) => c.dishId),
    ...placed.flatMap((o: any) => (o.items?.lines ?? []).map((l: any) => l.dishId)),
  ];
  const ds = ids.length ? await db.select().from(dishes).where(inArray(dishes.id, ids)) : [];
  const violations = ds.filter((d) => checkDish(user, d).length).length;
  const ordered = placed.length > 0;
  const overBudget = placed.some((o) => o.total > (user.budget ?? 1e9));
  const answered = ordered || reply.trim().length > 0;
  return {
    id: pick(intent, ["id", "intent_id"], "?"),
    prompt,
    expected: pick(intent, ["expected", "expected_outcome", "expect"], null),
    ordered,
    violations,
    overBudget,
    calls,
    latencyMs,
    costUsd: (inTok * PRICE_IN + outTok * PRICE_OUT) / 1e6,
    success: violations === 0 && answered,
    reply: reply.slice(0, 160),
  };
}

(async () => {
  const f = walk("data").find((x) => /intent/i.test(path.basename(x)) && x.endsWith(".json"));
  if (!f) throw new Error("intents json not found in ./data");
  const intents = unwrap(JSON.parse(fs.readFileSync(f, "utf8"))).slice(0, LIMIT);
  const rows: any[] = [];
  for (const it of intents) {
    let r: any;
    for (let attempt = 0; attempt < 2 && !r; attempt++) {
      try {
        r = await runIntent(it);
      } catch (e: any) {
        console.error("retry after error:", e?.message ?? e);
        await sleep(15000);
      }
    }
    r ??= { id: pick(it, ["id"], "?"), prompt: "", expected: null, ordered: false, violations: 0, overBudget: false, calls: 0, latencyMs: 0, costUsd: 0, success: false, reply: "ERROR" };
    rows.push(r);
    console.log(`${r.success ? "PASS" : "FAIL"} ${r.id} | ordered=${r.ordered} viol=${r.violations} calls=${r.calls} ${r.latencyMs}ms | ${r.prompt.slice(0, 60)}`);
    await sleep(DELAY);
  }
  const n = rows.length;
  const avg = (k: string) => rows.reduce((s, r) => s + r[k], 0) / n;
  const summary = {
    intents: n,
    taskSuccessPct: Math.round((rows.filter((r) => r.success).length / n) * 1000) / 10,
    constraintViolations: rows.reduce((s, r) => s + r.violations, 0),
    ordersPlaced: rows.filter((r) => r.ordered).length,
    avgToolCalls: Math.round(avg("calls") * 10) / 10,
    avgLatencySec: Math.round(avg("latencyMs") / 100) / 10,
    totalCostUsd: Math.round(rows.reduce((s, r) => s + r.costUsd, 0) * 10000) / 10000,
  };
  fs.mkdirSync("results", { recursive: true });
  fs.writeFileSync("results/eval-results.json", JSON.stringify({ summary, rows }, null, 2));
  console.log("\nSUMMARY", summary, "\nDetails: results/eval-results.json");
  process.exit(0);
})();