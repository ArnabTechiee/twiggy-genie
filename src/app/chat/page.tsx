"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const STEP_LABEL: Record<string, string> = { PLACED: "Placed", ACCEPTED: "Accepted", PREPARING: "Preparing", OUT_FOR_DELIVERY: "On the way", DELIVERED: "Delivered" };
const ALLERGENS = ["peanut", "tree nut", "dairy", "gluten", "egg", "soy", "shellfish", "sesame"];
const DIETS = [
  { v: "veg", l: "Vegetarian" },
  { v: "nonveg", l: "Non-veg" },
  { v: "eggetarian", l: "Eggetarian" },
  { v: "jain", l: "Jain" },
];
const SUGGESTIONS = [
  { t: "Spicy & quick", p: "Order something spicy under ₹300 that arrives in 30 minutes" },
  { t: "Best biryani", p: "Find me a top-rated biryani" },
  { t: "Light dinner", p: "Something light and mild for dinner under ₹250" },
  { t: "Surprise me", p: "Suggest something popular near me and add it to my cart" },
];
const LABEL: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Reading menu",
  add_to_cart: "Updating cart",
  view_cart: "Checking cart",
  preview_order: "Preparing order preview",
  place_order: "Placing order",
  track_order: "Tracking order",
  cancel_order: "Cancelling order",
};

/* ---------- tiny markdown (bold + bullets) ---------- */
function Inline({ s }: { s: string }) {
  return (
    <>
      {s.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
        p.startsWith("**") && p.endsWith("**") ? <b key={i} className="font-semibold text-white">{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>
      )}
    </>
  );
}
function Md({ text }: { text: string }) {
  return (
    <div className="space-y-1.5">
      {text.split("\n").map((l, i) => {
        if (!l.trim()) return <div key={i} className="h-1" />;
        const b = l.match(/^\s*[-*•]\s+(.*)/);
        if (b) return <div key={i} className="flex gap-2"><span className="text-orange-400">•</span><span><Inline s={b[1]} /></span></div>;
        return <p key={i}><Inline s={l} /></p>;
      })}
    </div>
  );
}

/* ---------- tool chip ---------- */
function summarize(name: string, o: any) {
  if (!o) return "";
  if (o.error) return o.error.message;
  if (name === "search_restaurants") return `${o.count} restaurants`;
  if (name === "add_to_cart" || name === "view_cart") return `${o.itemCount} items · ₹${o.total}`;
  if (name === "preview_order") return `₹${o.total} · ${o.etaMinutes} min`;
  if (name === "place_order" || name === "track_order") return `${o.orderId} · ${o.status}`;
  if (name === "cancel_order") return "cancelled";
  return "";
}
function ToolChip({ part }: { part: any }) {
  const name = String(part.type).slice(5);
  const done = part.state === "output-available";
  const failed = part.state === "output-error" || part.output?.error;
  return (
    <details className="group rounded-xl border border-white/10 bg-white/[0.03] text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-white/70">
        <span className={`h-1.5 w-1.5 rounded-full ${failed ? "bg-red-400" : done ? "bg-emerald-400" : "bg-amber-400 animate-pulse"}`} />
        <span>{LABEL[name] ?? name}</span>
        <span className="truncate text-white/40">{summarize(name, part.output)}</span>
        <span className="ml-auto text-white/30 group-open:rotate-90 transition">›</span>
      </summary>
      <div className="border-t border-white/5 px-3 py-2 space-y-1 font-mono text-[11px] text-white/50">
        <pre className="overflow-x-auto whitespace-pre-wrap">in: {JSON.stringify(part.input, null, 1)}</pre>
        {part.output !== undefined && <pre className="overflow-x-auto max-h-48 whitespace-pre-wrap">out: {JSON.stringify(part.output, null, 1)}</pre>}
      </div>
    </details>
  );
}

/* ---------- order preview / placed cards ---------- */
function PreviewCard({ d, canAct, onConfirm, onEdit }: { d: any; canAct: boolean; onConfirm: () => void; onEdit: () => void }) {
  return (
    <div className="rounded-2xl border border-orange-500/30 bg-orange-500/[0.06] p-4 space-y-3">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs uppercase tracking-wide text-orange-300/80">Order preview</div>
          <div className="font-semibold">{d.restaurant?.name}</div>
        </div>
        <div className="text-right text-xs text-white/60">
          <div>ETA ~{d.etaMinutes} min</div>
          <div>{d.distanceKm} km</div>
        </div>
      </div>
      <div className="space-y-1 text-sm">
        {d.items?.map((i: any) => (
          <div key={i.dishId} className="flex justify-between">
            <span className="text-white/80">{i.qty} × {i.name}</span>
            <span>₹{i.lineTotal}</span>
          </div>
        ))}
      </div>
      <div className="flex justify-between border-t border-white/10 pt-2 font-semibold">
        <span>Total</span>
        <span>₹{d.total}</span>
      </div>
      {d.deliveryAddress && <div className="text-xs text-white/50">Deliver to: {d.deliveryAddress}</div>}
      {d.overBudget && <div className="text-xs text-amber-300">Over your budget of ₹{d.budget}</div>}
      {d.requiresHighValueConfirmation && <div className="text-xs text-red-300">High-value order (above ₹2,000): please confirm the amount.</div>}
      {canAct && (
        <div className="flex gap-2 pt-1">
          <button onClick={onConfirm} className="flex-1 rounded-xl bg-orange-500 hover:bg-orange-400 py-2 text-sm font-semibold text-black transition">Confirm order</button>
          <button onClick={onEdit} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/5 transition">Change</button>
        </div>
      )}
    </div>
  );
}
function PlacedCard({ d }: { d: any }) {
  return (
    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.07] p-4 text-sm">
      <div className="font-semibold text-emerald-300">Order placed ✓</div>
      <div className="text-white/70 mt-1">{d.restaurant?.name} · ₹{d.total} · arrives in ~{d.etaMinutes} min</div>
      <div className="text-xs text-white/40 mt-1">{d.orderId}, track it in the panel</div>
    </div>
  );
}

/* ---------- profile modal ---------- */
function ProfileModal({ me, onClose, onSaved }: { me: any; onClose: () => void; onSaved: (u: any) => void }) {
  const [diet, setDiet] = useState(me.diet);
  const [al, setAl] = useState<string[]>(me.allergens ?? []);
  const [address, setAddress] = useState(me.address ?? "");
  const [budget, setBudget] = useState(String(me.budget ?? 500));
  const [busy, setBusy] = useState(false);
  const inp = "w-full rounded-xl bg-white/5 border border-white/10 px-3 py-2 text-sm outline-none focus:border-orange-500/70";
  async function save() {
    setBusy(true);
    const r = await fetch("/api/auth/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ diet, allergens: al, address, budget: Number(budget) || 500 }) });
    setBusy(false);
    if (r.ok) onSaved((await r.json()).user);
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#12151c] p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Your profile</h3>
          <button onClick={onClose} className="text-white/50 hover:text-white">✕</button>
        </div>
        <div>
          <label className="text-xs text-white/50">Diet</label>
          <div className="mt-1.5 grid grid-cols-4 gap-2">
            {DIETS.map((d) => (
              <button key={d.v} onClick={() => setDiet(d.v)} className={`rounded-lg border px-2 py-1.5 text-xs ${diet === d.v ? "border-orange-500 bg-orange-500/15 text-orange-300" : "border-white/10 text-white/60"}`}>{d.l}</button>
            ))}
          </div>
        </div>
        <div>
          <label className="text-xs text-white/50">Allergens</label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {ALLERGENS.map((a) => {
              const on = al.includes(a);
              return <button key={a} onClick={() => setAl((p) => (on ? p.filter((x) => x !== a) : [...p, a]))} className={`rounded-full border px-3 py-1 text-xs ${on ? "border-red-400/70 bg-red-500/15 text-red-300" : "border-white/10 text-white/60"}`}>{a}</button>;
            })}
          </div>
        </div>
        <input className={inp} placeholder="Delivery address" value={address} onChange={(e) => setAddress(e.target.value)} />
        <input className={inp} type="number" placeholder="Default budget (₹)" value={budget} onChange={(e) => setBudget(e.target.value)} />
        <button onClick={save} disabled={busy} className="w-full rounded-xl bg-orange-500 hover:bg-orange-400 py-2 text-sm font-semibold text-black disabled:opacity-60">{busy ? "Saving…" : "Save changes"}</button>
      </div>
    </div>
  );
}

/* ---------- grouped tool summary & result cards ---------- */
function ToolGroup({ items }: { items: any[] }) {
  const running = items.some((p) => p.state !== "output-available" && p.state !== "output-error");
  return (
    <details className="group rounded-xl border border-white/10 bg-white/[0.02] text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-white/60">
        <span className={`h-1.5 w-1.5 rounded-full ${running ? "bg-amber-400 animate-pulse" : "bg-emerald-400"}`} />
        {running ? "Working…" : `Genie used ${items.length} tool${items.length > 1 ? "s" : ""}`}
        <span className="ml-auto transition group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-1 border-t border-white/5 p-2">{items.map((p, i) => <ToolChip key={i} part={p} />)}</div>
    </details>
  );
}

function Results({ out, onAdd }: { out: any; onAdd: (dishId: string) => void }) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {out.restaurants.slice(0, 4).map((r: any) => (
        <div key={r.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{r.name}</div>
              <div className="text-xs text-white/45">{r.cuisines.join(", ")} · {r.distanceKm} km</div>
            </div>
            <div className="shrink-0 text-right text-xs">
              <div className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">★ {r.rating}</div>
              <div className="mt-1 text-white/45">~{r.etaMinutes} min</div>
            </div>
          </div>
          <div className="mt-3 space-y-1.5">
            {r.matchingDishes.slice(0, 3).map((d: any) => (
              <div key={d.id} className="flex items-center gap-2 text-sm">
                <span className={`h-2 w-2 shrink-0 rounded-full ${d.isVeg ? "bg-emerald-400" : "bg-red-400"}`} />
                <span className="flex-1 truncate">{d.name}</span>
                <span className="text-white/60">₹{d.price}</span>
                <button onClick={() => onAdd(d.id)} className="rounded-lg border border-orange-500/60 px-2 py-0.5 text-xs font-medium text-orange-300 hover:bg-orange-500/15">Add</button>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function groupParts(parts: any[]) {
  const out: any[] = [];
  const lastSearch = parts
    .map((p, i) => (p.type === "tool-search_restaurants" && p.state === "output-available" && p.output?.count > 0 ? i : -1))
    .filter((i) => i >= 0)
    .pop();
  parts.forEach((p, i) => {
    if (p.type === "text") { if (p.text?.trim()) out.push({ k: "text", p }); return; }
    if (typeof p.type !== "string" || !p.type.startsWith("tool-")) return;
    const name = p.type.slice(5);
    if (name === "preview_order" && p.state === "output-available" && p.output?.confirmationId) return void out.push({ k: "preview", p });
    if (name === "place_order" && p.state === "output-available" && p.output?.orderId) return void out.push({ k: "placed", p });
    if (name === "search_restaurants" && i === lastSearch) return void out.push({ k: "results", p });
    const last = out[out.length - 1];
    if (last?.k === "tools") last.items.push(p);
    else out.push({ k: "tools", items: [p] });
  });
  return out;
}

/* ---------- page ---------- */
export default function Chat() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [cart, setCart] = useState<any>(null);
  const [order, setOrder] = useState<any>(null);
  const [input, setInput] = useState("");
  const [showPanel, setShowPanel] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { messages, sendMessage, status, error, setMessages, stop } = useChat({ transport: new DefaultChatTransport({ api: "/api/chat" }) });
  const busy = status === "submitted" || status === "streaming";

  const refresh = useCallback(async () => {
    const [c, o] = await Promise.all([fetch("/api/cart"), fetch("/api/orders")]);
    if (c.status === 401) return router.replace("/login");
    setCart(await c.json());
    setOrder(((await o.json()).orders ?? [])[0] ?? null);
  }, [router]);

  useEffect(() => {
    fetch("/api/auth/me").then(async (r) => (r.ok ? setMe((await r.json()).user) : router.replace("/login")));
    refresh();
  }, [refresh, router]);
  useEffect(() => { if (status === "ready") refresh(); }, [status, refresh]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, status]);

  const send = (t: string) => {
    if (!t.trim() || busy) return;
    sendMessage({ text: t });
    setInput("");
  };
  const logout = async () => { await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); };
  const setQty = async (dishId: string, quantity: number) => {
    await fetch("/api/cart", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dishId, quantity, mode: "set" }) });
    refresh();
  };
  const clearCart = async () => { await fetch("/api/cart", { method: "DELETE" }); refresh(); };
  const cancelOrder = async () => { if (order) { await fetch(`/api/orders/${order.orderId}/cancel`, { method: "POST" }); refresh(); } };
  const addDish = async (dishId: string) => {
    const post = (body: object) => fetch("/api/cart", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    let r = await post({ dishId });
    if (!r.ok) {
      const e = await r.json();
      if (e.error?.code === "CART_OTHER_RESTAURANT") {
        if (confirm("Your cart has items from another restaurant. Start a new cart?")) r = await post({ dishId, replaceCart: true });
      } else alert(e.error?.message ?? "Could not add");
    }
    refresh();
  };

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  const cartCount = cart?.itemCount ?? 0;
  const live = order && order.status !== "DELIVERED" && order.status !== "CANCELLED";

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => !document.hidden && refresh(), 4000);
    return () => clearInterval(t);
  }, [live, refresh]);

  const panel = (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold">Your cart</h2>
          {cartCount > 0 && <button onClick={clearCart} className="text-xs text-white/40 hover:text-red-300">Clear</button>}
        </div>
        {!cart?.items?.length ? (
          <p className="text-sm text-white/40">Nothing here yet. Ask Genie for something tasty.</p>
        ) : (
          <div className="space-y-3">
            <div className="text-xs text-white/50">{cart.restaurant?.name}</div>
            {cart.items.map((i: any) => (
              <div key={i.dishId} className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="truncate text-sm">{i.name}</div>
                  <div className="text-xs text-white/40">₹{i.unitPrice} each</div>
                </div>
                <div className="flex items-center rounded-lg border border-white/10 text-sm">
                  <button onClick={() => setQty(i.dishId, i.qty - 1)} className="px-2 py-0.5 text-white/60 hover:text-white">−</button>
                  <span className="w-5 text-center">{i.qty}</span>
                  <button onClick={() => setQty(i.dishId, i.qty + 1)} className="px-2 py-0.5 text-white/60 hover:text-white">+</button>
                </div>
                <div className="w-14 text-right text-sm">₹{i.lineTotal}</div>
              </div>
            ))}
            <div className="flex justify-between border-t border-white/10 pt-3 font-semibold">
              <span>Total</span><span>₹{cart.total}</span>
            </div>
            {cart.overBudget && <div className="text-xs text-amber-300">Over your budget of ₹{cart.budget}</div>}
            {cart.warnings?.map((w: string) => <div key={w} className="text-xs text-red-300">{w}</div>)}
            <button onClick={() => send("Please preview my order for checkout")} disabled={busy} className="mt-1 w-full rounded-xl bg-orange-500 py-2 text-sm font-semibold text-black hover:bg-orange-400 disabled:opacity-50">Checkout</button>
          </div>
        )}
      </div>

      {order && (
        <div>
          <h2 className="font-semibold mb-3">{live ? "Live order" : "Last order"}</h2>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="font-medium">{order.restaurant.name}</span>
              <span>₹{order.total}</span>
            </div>
            {order.status === "CANCELLED" ? (
              <div className="text-sm text-red-300">Cancelled</div>
            ) : (
              <>
                <div className="flex items-center">
                  {STEPS.map((s, i) => {
                    const done = STEPS.indexOf(order.status) >= i;
                    return (
                      <Fragment key={s}>
                        <div className={`h-2.5 w-2.5 rounded-full ${done ? "bg-orange-500" : "bg-white/15"}`} />
                        {i < STEPS.length - 1 && <div className={`h-0.5 flex-1 ${STEPS.indexOf(order.status) > i ? "bg-orange-500" : "bg-white/15"}`} />}
                      </Fragment>
                    );
                  })}
                </div>
                <div className="flex justify-between text-xs">
                  <span className="text-orange-300 font-medium">{STEP_LABEL[order.status]}</span>
                  {live && <span className="text-white/50">~{order.minutesRemaining} min left</span>}
                </div>
              </>
            )}
            <div className="flex items-center justify-between text-[11px] text-white/30">
              <span>{order.orderId}</span>
              {["PLACED", "ACCEPTED", "PREPARING"].includes(order.status) && (
                <button onClick={cancelOrder} className="text-red-300/80 hover:text-red-300">Cancel order</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <main className="h-dvh flex flex-col overflow-hidden bg-[#0b0d12]">
      <header className="shrink-0 flex items-center gap-3 border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-orange-500 text-black grid place-items-center font-bold">T</div>
          <div className="leading-tight">
            <div className="text-sm font-semibold">Genie</div>
            <div className="text-[11px] text-white/40">Twiggy&apos;s ordering assistant</div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {me && (
            <button onClick={() => setShowProfile(true)} className="hidden sm:flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1 text-xs text-white/70 hover:bg-white/5">
              <span className="capitalize">{me.diet}</span>
              <span className="text-white/30">·</span>
              <span>{me.allergens.length ? `no ${me.allergens.join(", ")}` : "no allergens"}</span>
              <span className="text-white/30">·</span>
              <span>₹{me.budget}</span>
            </button>
          )}
          <button onClick={() => { setMessages([]); inputRef.current?.focus(); }} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/70 hover:bg-white/5">New chat</button>
          <button onClick={() => setShowPanel(true)} className="md:hidden relative rounded-lg border border-white/10 px-3 py-1.5 text-xs">
            Cart{cartCount > 0 && <span className="ml-1.5 rounded-full bg-orange-500 px-1.5 text-black">{cartCount}</span>}
          </button>
          <button onClick={() => setShowProfile(true)} className="sm:hidden rounded-lg border border-white/10 px-3 py-1.5 text-xs">Profile</button>
          <button onClick={logout} className="text-xs text-white/40 hover:text-white">Log out</button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        <section className="flex-1 min-w-0 flex flex-col">
          <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-4 py-6 space-y-5">
              {messages.length === 0 && (
                <div className="pt-10 sm:pt-16 text-center space-y-6">
                  <div>
                    <div className="mx-auto mb-4 h-12 w-12 rounded-2xl bg-orange-500 text-black grid place-items-center text-xl font-bold">T</div>
                    <h1 className="text-2xl font-semibold tracking-tight">{me?.name ? `Hi ${me.name}, what are you craving?` : "What are you craving?"}</h1>
                    <p className="text-sm text-white/50 mt-1">I&apos;ll respect your diet and allergies, and ask before ordering.</p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3 text-left">
                    {SUGGESTIONS.map((s) => (
                      <button key={s.t} onClick={() => send(s.p)} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 hover:border-orange-500/50 hover:bg-white/[0.06] transition">
                        <div className="text-sm font-medium">{s.t}</div>
                        <div className="text-xs text-white/50 mt-0.5">{s.p}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : ""}`}>
                  {m.role === "assistant" && <div className="mt-1 h-7 w-7 shrink-0 rounded-lg bg-orange-500/90 text-black grid place-items-center text-xs font-bold">G</div>}
                  <div className={`space-y-2 min-w-0 ${m.role === "user" ? "max-w-[80%]" : "w-full max-w-[85%]"}`}>
                    {groupParts(m.parts as any[]).map((g: any, i: number) => {
                      if (g.k === "text")
                        return m.role === "user" ? (
                          <div key={i} className="rounded-2xl rounded-br-md bg-orange-500 px-4 py-2.5 text-sm text-black whitespace-pre-wrap">{g.p.text}</div>
                        ) : (
                          <div key={i} className="rounded-2xl rounded-tl-md bg-white/[0.06] px-4 py-2.5 text-sm leading-relaxed text-white/90"><Md text={g.p.text} /></div>
                        );
                      if (g.k === "preview")
                        return <PreviewCard key={i} d={g.p.output} canAct={m.id === lastAssistantId && !busy} onConfirm={() => send("Yes, place the order")} onEdit={() => inputRef.current?.focus()} />;
                      if (g.k === "placed") return <PlacedCard key={i} d={g.p.output} />;
                      if (g.k === "results") return <Results key={i} out={g.p.output} onAdd={addDish} />;
                      return <ToolGroup key={i} items={g.items} />;
                    })}
                  </div>
                </div>
              ))}

              {status === "submitted" && (
                <div className="flex items-center gap-3">
                  <div className="h-7 w-7 rounded-lg bg-orange-500/90 text-black grid place-items-center text-xs font-bold">G</div>
                  <div className="flex gap-1 rounded-2xl bg-white/[0.06] px-4 py-3">
                    {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 rounded-full bg-white/50 animate-bounce" style={{ animationDelay: `${d}ms` }} />)}
                  </div>
                </div>
              )}
              {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">Something went wrong: {error.message}</div>}
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="shrink-0 border-t border-white/10 bg-[#0b0d12] px-4 py-3 pb-5">
            <div className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] p-1.5 focus-within:border-orange-500/60">
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Tell Genie what you feel like eating…"
                className="flex-1 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-white/30"
              />
              {busy ? (
                <button type="button" onClick={() => stop()} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/80">Stop</button>
              ) : (
                <button disabled={!input.trim()} className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40">Send</button>
              )}
            </div>
          </form>
        </section>

        <aside className="hidden md:block w-[340px] shrink-0 overflow-y-auto border-l border-white/10 bg-[#0e1117] p-5">{panel}</aside>
      </div>

      {showPanel && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/60" onClick={() => setShowPanel(false)}>
          <div className="absolute right-0 top-0 h-full w-[88%] max-w-sm overflow-y-auto bg-[#0e1117] p-5" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setShowPanel(false)} className="mb-4 text-xs text-white/50">Close ✕</button>
            {panel}
          </div>
        </div>
      )}
      {showProfile && me && <ProfileModal me={me} onClose={() => setShowProfile(false)} onSaved={(u) => { setMe(u); setShowProfile(false); }} />}
    </main>
  );
} 