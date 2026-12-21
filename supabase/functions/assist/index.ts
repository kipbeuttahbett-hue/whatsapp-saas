// assist: helpers for business owners.
//   POST /suggest-faqs  user token  {tenant_id, description}  -> {faqs, source: "ai" | "templates"}
import { createClient } from "npm:@supabase/supabase-js@2";
import { fallbackSuggestions, parseSuggestions, SYSTEM_PROMPT, userPrompt } from "./suggest.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const env = (k: string) => (Deno.env.get(k) ?? "").trim();

async function suggest(req: Request): Promise<Response> {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: "Please log in again." }, 401);
  let body: Record<string, any> = {};
  try { body = await req.json(); } catch { /* empty */ }
  const tenantId = String(body.tenant_id ?? "");
  const description = String(body.description ?? "").trim();
  if (description.length < 15) return json({ error: "Tell us a bit more: what you sell, where you are, and how customers pay." }, 400);

  const { data: m } = await sb.from("tenant_members").select("role").eq("tenant_id", tenantId).eq("user_id", user.id).maybeSingle();
  if (!m || !["owner", "manager"].includes(m.role)) return json({ error: "Not allowed." }, 403);
  const { data: t } = await sb.from("tenants").select("name, industry").eq("id", tenantId).single();

  // At most 20 suggestion requests per business per day
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await sb.from("audit_log").select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId).eq("action", "assist.suggest_faqs").gte("created_at", since);
  if ((count ?? 0) >= 20) return json({ error: "You've asked for suggestions many times today. Try again tomorrow, or add questions by hand." }, 429);
  await sb.from("audit_log").insert({ tenant_id: tenantId, actor_id: user.id, action: "assist.suggest_faqs", entity: "tenant", entity_id: tenantId });

  const key = env("GROQ_API_KEY");
  if (key) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: env("GROQ_MODEL") || "openai/gpt-oss-120b",
          temperature: 0.4,
          max_completion_tokens: 3000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt(description, t?.industry ?? "general", t?.name ?? "") },
          ],
        }),
        signal: AbortSignal.timeout(25_000),
      });
      const data = await res.json();
      const faqs = parseSuggestions(String(data?.choices?.[0]?.message?.content ?? ""));
      if (faqs.length >= 3) return json({ faqs, source: "ai" });
      console.warn("groq suggestions unusable", res.status, data?.error?.message);
    } catch (e) {
      console.warn("groq failed", (e as Error).message);
    }
  }
  return json({ faqs: fallbackSuggestions(description, t?.industry ?? "general"), source: "templates" });
}

Deno.serve(async (req) => {
  const path = new URL(req.url).pathname;
  if (req.method === "POST" && path.endsWith("/suggest-faqs")) return suggest(req);
  return json({ ok: true, service: "assist" }, req.method === "GET" ? 200 : 404);
});
