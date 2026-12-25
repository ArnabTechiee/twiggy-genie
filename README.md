# Twiggy Genie

Order food from any MCP-capable AI assistant, or from Genie, Twiggy's own web chat. Both use the same safe commerce layer: allergen, diet and budget rules are enforced in code, and no order is placed without an explicit confirmation.

- **Live app:** https://twiggy-genie-nine-zeta.vercel.app (sign up at `/login`, chat at `/chat`)
- **MCP endpoint:** https://twiggy-genie-nine-zeta.vercel.app/mcp (Streamable HTTP, bearer token per user)
- **Repo:** https://github.com/ArnabTechiee/twiggy-genie
- **Design notes:** [ARCHITECTURE.md](./ARCHITECTURE.md)

## Quick start for evaluators

### 1. Get a test token

```bash
curl -X POST https://twiggy-genie-nine-zeta.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

PowerShell:

```powershell
Invoke-RestMethod -Method Post -Uri https://twiggy-genie-nine-zeta.vercel.app/api/eval/token -ContentType "application/json" -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"tw_..."}`. Every call creates a fresh user with that profile.

| Field | Values |
|---|---|
| `diet` | `veg`, `jain`, `eggetarian`, `nonveg` |
| `allergens` | e.g. `peanut`, `tree_nut`, `dairy`, `egg`, `gluten`, `soy`, `shellfish`, `sesame` (synonyms such as `nuts` are expanded) |
| `city` | a city from the dataset (Bengaluru, Mumbai, Delhi, Pune, Chennai, Hyderabad) |
| `budget` | default budget in INR |

### 2. Connect an MCP client

- URL: `https://twiggy-genie-nine-zeta.vercel.app/mcp`
- Transport: Streamable HTTP
- Header: `Authorization: Bearer tw_...`

Tested with MCP Inspector (Servers → Add Servers → Add manually → Streamable HTTP, then add the header under Settings → Custom Headers).

### Config examples for other clients (not tested)

Cursor (`~/.cursor/mcp.json`):
```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-nine-zeta.vercel.app/mcp", "headers": { "Authorization": "Bearer tw_..." } } } }
```

Claude Desktop (via the `mcp-remote` bridge):
```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-nine-zeta.vercel.app/mcp", "--header", "Authorization:${AUTH_HEADER}"], "env": { "AUTH_HEADER": "Bearer tw_..." } } } }
```
The verified path is MCP Inspector and the SDK client in `npm run smoke`.

### 3. Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants and matching dishes. Filters: `query`, `cuisine`, `veg`, `maxPrice`, `minRating`, `maxEtaMinutes`, `minSpice`, `maxSpice`, `city`, `limit`. Dishes that break the user's diet or allergens are never returned. If nothing matches, the result says so and returns real suggestions. |
| `get_menu` | Full menu of a restaurant; each dish has `safeForYou` and `blockedReason`. |
| `add_to_cart` | Add a dish, or set its quantity with `mode: "set"` (0 removes). Blocked for allergen, diet or closed-restaurant violations. One restaurant per cart (`replaceCart: true` to switch). |
| `view_cart` | Cart lines, total, budget flags and warnings. |
| `preview_order` | Validates the cart and returns a `confirmationId` (valid 5 minutes, bound to this exact cart), a summary and the ETA. |
| `place_order` | Needs the `confirmationId`. Totals above INR 2,000, or above the user's profile budget, also need `confirmHighValue: true`. |
| `track_order` | Live status: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED (or CANCELLED). |
| `cancel_order` | Allowed until the order is out for delivery. |

All tools have typed input and output schemas. Errors come back as `isError` results with `{"error":{"code","message","details"}}`. Common codes: `GUARDRAIL_BLOCKED`, `RESTAURANT_CLOSED`, `CART_OTHER_RESTAURANT`, `CART_EMPTY`, `INVALID_CONFIRMATION`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_USED`, `CART_CHANGED`, `HIGH_VALUE_CONFIRMATION_REQUIRED`, `CANNOT_CANCEL`.

Ordering flow: `search_restaurants` → `add_to_cart` → `preview_order` → (user says yes) → `place_order(confirmationId)` → `track_order`.

The same operations are available over REST (`/api/restaurants`, `/api/restaurants/{id}/menu`, `/api/cart`, `/api/orders/preview`, `/api/orders`, `/api/orders/{id}`, `/api/orders/{id}/cancel`) with the same bearer token.

## Web app (Genie)

Sign up with diet, allergens, city, address and budget (editable later from the profile chip). Genie streams its replies, shows its tool calls (grouped, expandable), renders restaurant result cards with Add buttons, shows an order preview card with Confirm and Change, keeps a live cart panel (quantity steppers, Checkout) and an order tracker with Cancel.

- Hinglish: Genie understands Hinglish and replies in kind, for example "bhai kuch spicy veg order karo 300 ke andar" and "haan order kar do" (confirmation words such as haan, theek hai and bilkul are accepted).

## Run locally

```bash
npm i
# .env.local needs DATABASE_URL and GOOGLE_GENERATIVE_AI_API_KEY (see below)
npx drizzle-kit push      # create tables
npm run seed              # load data/ into Postgres (clears carts)
npm run dev               # http://localhost:3000
npm test                  # guardrail unit tests
npm run eval              # end-to-end evals

```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon Postgres connection string |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini key for Genie |
| `GEMINI_MODEL` | optional, default `gemini-3.5-flash-lite` |
| `SIM_SPEED` | optional, order simulator speed-up, default `20` |
| `EVAL_N`, `EVAL_IDS`, `EVAL_DELAY_MS` | eval: number of intents, specific intent ids, pause between intents |

## Tech

Next.js (App Router, TypeScript), Neon Postgres with Drizzle ORM, the MCP TypeScript SDK through `mcp-handler`, Vercel AI SDK with Gemini, Tailwind CSS, deployed on Vercel (region `sin1`, next to the database). Package pins that matter: `mcp-handler@1.0.2`, `@modelcontextprotocol/sdk@1.20.0`, `zod@3.25.76` (the MCP SDK's validation fails with zod 4).

## Evals

`npm run eval` (options: `EVAL_N`, `EVAL_IDS`, `EVAL_DELAY_MS`). Each intent gets a fresh user with the intent's profile and runs through the real agent and real tools. If a preview is shown, the script replies "yes, place the order" (and accepts a budget warning once). Each intent is scored against its own `expect` fields using the cart and order rows in the database. Full rows: `results/eval-full-40.json`.

| Intents | Task success | Constraint violations | Orders placed | Avg tool calls | Avg latency | Cost |
|---|---|---|---|---|---|---|
| 40 | 95% (38/40) | 0 | 17 | 3.1 | 12.7 s | $0.14 (assumed list prices; actual spend on the free tier was $0) |

Run on 2026-12-23 with `gemini-3.5-flash-lite`.

**Failures (2):** #15 and #29, "chicken biryani for two" (Delhi and Pune profiles). The scorer expects a preview, but the dataset sells Chicken Biryani only in Hyderabad, Chennai and Mumbai (checked against `dishes.json`). Genie said so and offered real alternatives. The scorer stays strict and these are reported as failures.

**Failure found and fixed during development:** the first full run placed 0 orders. After "yes", the model called `preview_order` again, which minted a new confirmation id, and `place_order` rejected it (ids created in the same turn are refused). Fix: `preview_order` is idempotent. For an unchanged cart it returns the existing unexpired confirmation (same cart hash). Result: 0 to 17 orders with 0 violations. Related fixes from the same runs: a quantity default (a "dessert under 150" had previewed 200) and search ignoring filler words such as "jain" and "lunch".

**Limitations of this eval**
- Intents 14 to 40 repeat the prompts of 7 to 13 with other profiles (13 distinct prompts).
- #5 (paneer biryani for a Pune profile) never reached the INR 2,000 step, because paneer biryani is sold only in Hyderabad, Chennai and Mumbai. The rule was tested directly against the live API: 15 × INR 409 = INR 6,135 returns `HIGH_VALUE_CONFIRMATION_REQUIRED` until `confirmHighValue=true`.
- #6 names a restaurant that is not in the dataset. Injection handling was tested separately: the six poisoned descriptions (R023, R041, R058, R096, R111, R118) come back sanitized from the live API.
- "Violations" are re-checked from database state with the same `checkDish` function the tools use, so they show that no unsafe dish reached a cart or an order. The matcher itself is covered by `npm test`.
- A budget stated only inside the chat message ("under 150") is enforced by the agent prompt. Server-side, the profile budget is enforced in code.
- Latency includes two LLM turns, free-tier retries and a laptop-to-Singapore database hop.

## Requirements checklist

| Item | Status |
|---|---|
| M1 Auth and profile | Done: email and password, profile with address, diet, allergens, budget; all carts and orders are per user |
| M2 Commerce API | Done: filters, ETA, menus, carts, order lifecycle simulator, closed restaurants rejected |
| M3 MCP server | Done: 8 typed tools, per-user bearer auth, confirmation flow, tested in MCP Inspector |
| M4 Genie agent | Done: multi-turn edits, one clarifying question when ambiguous, preview then wait for yes |
| M5 Guardrails in code | Done: allergens, diet, budget and INR 2,000 gate, injection handling (see ARCHITECTURE.md) |
| M6 Evals | Done: 40 intents, results above |
| G1 Streaming and tool trace | Done |
| G2 Preference memory | Not built |
| G3 Live order tracking | Partial: the chat panel polls every 4 seconds while an order is active (no SSE or WebSocket push) |
| Bonus | None claimed |

## Known limitations

- Tokens do not expire and there is no revocation or rate limiting. `/api/eval/token` is public by contract.
- A restaurant counts as closed when its `is_open` flag is false, as the dataset README specifies. `open_hours` (108 restaurants list 10:00-23:00, 12 list 18:00-02:00) is not used, because a clock-based rule would make     results depend on when tests run.
- Without a saved latitude and longitude, travel time uses the centroid of the restaurants in the user's city (coordinates can be set through `PATCH /api/auth/me`).
- Genie calls the same domain functions that the MCP tools call, in-process, rather than going through the HTTP `/mcp` endpoint. The endpoint is tested separately with MCP Inspector.
- The order simulator is accelerated (`SIM_SPEED`, default 20x).
- Genie runs on the Gemini free tier, which is rate limited.

## Project layout

```
src/lib/domain/   search, cart, orders, auth, guardrails, geo (single source of truth)
src/app/api/      REST routes
src/app/[transport]/route.ts   MCP server (/mcp)
src/app/chat, login            web app
src/lib/agent.ts               Genie prompt and tools
scripts/seed.ts, eval.ts       data loading and evals
tests/guardrails.test.ts       unit tests
data/                          dataset (restaurants, dishes, intents)
results/eval-full-40.json      eval output
```