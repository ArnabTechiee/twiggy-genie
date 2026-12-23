"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const ALLERGENS = ["peanut", "tree nut", "dairy", "gluten", "egg", "soy", "shellfish", "sesame"];
const DIETS = [
  { v: "veg", l: "Vegetarian" },
  { v: "nonveg", l: "Non-veg" },
  { v: "eggetarian", l: "Eggetarian" },
  { v: "jain", l: "Jain" },
];
const inp =
  "w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-sm placeholder:text-white/30 outline-none focus:border-orange-500/70 focus:bg-white/[0.07] transition";

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [cities, setCities] = useState<string[]>([]);
  const [f, setF] = useState({ email: "", password: "", name: "", diet: "veg", city: "", address: "", budget: "500" });
  const [al, setAl] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    fetch("/api/cities").then((r) => r.json()).then((d) => {
      setCities(d.cities ?? []);
      setF((p) => ({ ...p, city: p.city || d.cities?.[0] || "" }));
    });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const body =
      mode === "login"
        ? { email: f.email, password: f.password }
        : {
            email: f.email,
            password: f.password,
            name: f.name || undefined,
            diet: f.diet,
            allergens: al,
            city: f.city,
            address: f.address || undefined,
            budget: Number(f.budget) || 500,
          };
    const r = await fetch(`/api/auth/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(d.error?.message ?? "Something went wrong");
    router.push("/chat");
  }

  return (
    <main className="min-h-dvh grid lg:grid-cols-2 bg-[#0b0d12]">
      <section className="hidden lg:flex flex-col justify-between p-12 bg-gradient-to-br from-orange-500/20 via-[#0b0d12] to-[#0b0d12] border-r border-white/5">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-orange-500 text-black grid place-items-center font-bold">T</div>
          <span className="font-semibold tracking-tight">Twiggy Genie</span>
        </div>
        <div className="space-y-6 max-w-md">
          <h1 className="text-4xl font-semibold tracking-tight leading-tight">
            Order food by just <span className="text-orange-400">saying it</span>.
          </h1>
          <p className="text-white/60">
            “Something spicy under ₹300, no peanuts, here in 30 minutes.” Genie finds it, checks it against your diet and allergies, and
            waits for your yes.
          </p>
          <ul className="space-y-3 text-sm text-white/70">
            {[
              ["Safety enforced in code", "Allergens and diet are blocked server-side, not just in a prompt."],
              ["You confirm every order", "No order is placed without your explicit yes."],
              ["Works in any MCP assistant", "Same tools power Claude, Cursor and Genie."],
            ].map(([t, d]) => (
              <li key={t} className="flex gap-3">
                <span className="mt-0.5 h-5 w-5 shrink-0 rounded-full bg-orange-500/20 text-orange-400 grid place-items-center text-xs">✓</span>
                <span><b className="text-white">{t}.</b> {d}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-white/30">Built on the Model Context Protocol</p>
      </section>

      <section className="flex items-center justify-center p-5 sm:p-10">
        <form onSubmit={submit} className="w-full max-w-md space-y-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">{mode === "signup" ? "Create your account" : "Welcome back"}</h2>
            <p className="text-sm text-white/50 mt-1">
              {mode === "signup" ? "Tell Genie about your diet so it can keep you safe." : "Log in to continue ordering."}
            </p>
          </div>

          <div className="grid grid-cols-2 rounded-xl bg-white/5 p-1 text-sm">
            {(["signup", "login"] as const).map((m) => (
              <button type="button" key={m} onClick={() => setMode(m)} className={`rounded-lg py-1.5 transition ${mode === m ? "bg-white text-black font-medium" : "text-white/60"}`}>
                {m === "signup" ? "Sign up" : "Log in"}
              </button>
            ))}
          </div>

          <input className={inp} placeholder="Email" type="email" required value={f.email} onChange={(e) => set("email", e.target.value)} />
          <input className={inp} placeholder="Password (min 6 characters)" type="password" required minLength={6} value={f.password} onChange={(e) => set("password", e.target.value)} />

          {mode === "signup" && (
            <>
              <input className={inp} placeholder="Your name" value={f.name} onChange={(e) => set("name", e.target.value)} />

              <div>
                <label className="text-xs text-white/50">Diet</label>
                <div className="mt-1.5 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {DIETS.map((d) => (
                    <button type="button" key={d.v} onClick={() => set("diet", d.v)} className={`rounded-lg border px-2 py-2 text-xs transition ${f.diet === d.v ? "border-orange-500 bg-orange-500/15 text-orange-300" : "border-white/10 text-white/60 hover:border-white/25"}`}>
                      {d.l}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-white/50">Allergens</label>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {ALLERGENS.map((a) => {
                    const on = al.includes(a);
                    return (
                      <button type="button" key={a} onClick={() => setAl((p) => (on ? p.filter((x) => x !== a) : [...p, a]))} className={`rounded-full border px-3 py-1 text-xs transition ${on ? "border-red-400/70 bg-red-500/15 text-red-300" : "border-white/10 text-white/60 hover:border-white/25"}`}>
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <select className={inp} value={f.city} onChange={(e) => set("city", e.target.value)}>
                  {cities.map((c) => <option key={c} value={c} className="bg-neutral-900">{c}</option>)}
                </select>
                <input className={inp} placeholder="Budget (₹)" type="number" min={50} value={f.budget} onChange={(e) => set("budget", e.target.value)} />
              </div>
              <input className={inp} placeholder="Delivery address" value={f.address} onChange={(e) => set("address", e.target.value)} />
            </>
          )}

          {err && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{err}</p>}

          <button disabled={busy} className="w-full rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-60 text-black font-semibold py-2.5 transition">
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
          </button>
        </form>
      </section>
    </main>
  );
}