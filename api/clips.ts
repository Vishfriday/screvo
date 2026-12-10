// Vercel serverless function: makes AI video clips for beta users on Screvo's own
// MuAPI account, so the key never leaves the server.
//
// Environment variables:
//   DATABASE_URL          the database beta sign-ups are stored in
//   MUAPI_KEY             the key clips are charged to
//   CLIP_LIMIT            clips per beta user (default 3)
//   CLIP_BUDGET_USD       most to spend on clips per calendar month, UTC (default 20)
//
// The sign-up form is open to anyone, so the per-user limit only keeps things fair.
// The monthly budget is what bounds the bill.
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

const API = "https://api.muapi.ai/api/v1";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ID_RE = /^gen_[a-z0-9_]{16,60}$/;
const ASPECTS = ["9:16", "1:1", "16:9"];
const MAX_PROMPT = 1500;
const MAX_SECONDS = 10;

// Only these can be asked for, with the settings fixed here. Keep in step with
// src/lib/generate/models.ts in the app.
const MODELS: Record<string, { min: number; duration: string; extra?: Record<string, string> }> = {
  "motion-graphics": { min: 5, duration: "duration_seconds" },
  "pixverse-v6-t2v": { min: 3, duration: "duration", extra: { resolution: "720p" } },
  "kling-4.0-flash-text-to-video": { min: 3, duration: "duration", extra: { resolution: "720p" } },
};

type Sql = NeonQueryFunction<false, false>;
type Row = Record<string, any>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function setting(name: string, fallback: number) {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isFinite(n) && n >= 0 ? n : fallback;
}

let tableReady: Promise<unknown> | null = null;
function ready(sql: Sql) {
  // `cost` stays counted against the budget unless the money is known not to
  // have been spent, when it is set to 0.
  tableReady ??= sql`CREATE TABLE IF NOT EXISTS beta_clips (
    id          TEXT PRIMARY KEY,
    email       TEXT NOT NULL,
    model       TEXT NOT NULL,
    seconds     INT NOT NULL,
    cost        NUMERIC(10,4) NOT NULL,
    status      TEXT NOT NULL DEFAULT 'submitting',
    request_id  TEXT,
    url         TEXT,
    error       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`.catch((e: unknown) => {
    tableReady = null;
    throw e;
  });
  return tableReady;
}

async function isBetaUser(sql: Sql, email: string) {
  try {
    return ((await sql`SELECT 1 FROM beta_signups WHERE email = ${email}`) as Row[]).length > 0;
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return false; // nobody has signed up yet
    throw e;
  }
}

async function clipsLeft(sql: Sql, email: string, limit: number) {
  const [r] = (await sql`SELECT count(*)::int AS used FROM beta_clips WHERE email = ${email} AND status <> 'failed'`) as Row[];
  return Math.max(0, limit - r.used);
}

async function muapi(path: string, body?: unknown, withKey = true) {
  return fetch(`${API}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(withKey ? { "x-api-key": process.env.MUAPI_KEY! } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
}

const reply = (r: Row) =>
  r.status === "failed" ? { status: "failed", error: r.error } : r.status === "ready" ? { status: "ready", url: r.url } : { status: "running" };

async function fail(sql: Sql, id: string, error: string, spent: boolean) {
  await sql`UPDATE beta_clips SET status = 'failed', error = ${error}, cost = CASE WHEN ${spent}::boolean THEN cost ELSE 0 END WHERE id = ${id}`;
  return json({ status: "failed", error });
}

/** { email } asks how many clips are left; adding the clip's details starts one. */
export async function POST(request: Request) {
  const db = process.env.DATABASE_URL;
  if (!db || !process.env.MUAPI_KEY) return json({ error: "Clip generation isn't switched on yet." }, 503);

  const raw = (await request.json().catch(() => null)) as Row | null;
  const email = typeof raw?.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (!raw || email.length > 254 || !EMAIL_RE.test(email)) return json({ error: "Enter a valid email address." }, 422);

  const limit = setting("CLIP_LIMIT", 3);
  const budget = setting("CLIP_BUDGET_USD", 20);
  const sql = neon(db);
  try {
    await ready(sql);
    if (!(await isBetaUser(sql, email))) {
      return json({ error: "That email isn't on the beta list. Use the one you signed up with.", code: "not_beta" }, 403);
    }
    if (raw.id === undefined) return json({ left: await clipsLeft(sql, email, limit), limit });

    const id = String(raw.id);
    const model = Object.hasOwn(MODELS, String(raw.model)) ? MODELS[raw.model] : undefined;
    const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
    const seconds = Math.round(Number(raw.seconds));
    if (!ID_RE.test(id) || !model || !ASPECTS.includes(raw.aspect) || !(seconds >= model.min && seconds <= MAX_SECONDS)) {
      return json({ error: "Those clip settings aren't supported. Update Screvo and try again." }, 422);
    }
    if (!prompt || prompt.length > MAX_PROMPT) return json({ error: "Use a shorter description." }, 422);

    const payload = { prompt, aspect_ratio: raw.aspect, [model.duration]: seconds, ...model.extra };
    const priced = await muapi(`models/${raw.model}/estimate-cost`, payload, false)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const cost = priced?.currency === "USD" ? priced.cost : undefined;
    // without a price the budget cannot be kept, so nothing is started
    if (typeof cost !== "number" || !(cost >= 0)) return json({ error: "The generation service is having trouble. Try again soon." }, 503);

    // The lock makes "is there room?" and "take the place" one step, so requests
    // sent together cannot all squeeze through the same gap. Failed clips don't use
    // up the allowance, so attempts have their own, looser ceiling.
    const [, taken] = (await sql.transaction([
      sql`SELECT pg_advisory_xact_lock(727401)`,
      sql`INSERT INTO beta_clips (id, email, model, seconds, cost)
        SELECT ${id}, ${email}, ${raw.model}, ${seconds}, ${cost}::numeric
        WHERE (SELECT count(*) FROM beta_clips WHERE email = ${email} AND status <> 'failed') < ${limit}::int
          AND (SELECT count(*) FROM beta_clips WHERE email = ${email}) < ${limit * 3}::int
          AND (SELECT coalesce(sum(cost), 0) FROM beta_clips
               WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + ${cost}::numeric <= ${budget}::numeric
        ON CONFLICT (id) DO NOTHING
        RETURNING id`,
    ])) as Row[][];

    if (!taken.length) {
      // the same clip sent twice is one clip
      const [same] = (await sql`SELECT * FROM beta_clips WHERE id = ${id} AND email = ${email}`) as Row[];
      if (same) return json(reply(same));
      if ((await clipsLeft(sql, email, limit)) === 0) return json({ error: `You've used all ${limit} of your beta clips.`, code: "limit" }, 429);
      const [tries] = (await sql`SELECT count(*)::int AS n FROM beta_clips WHERE email = ${email}`) as Row[];
      if (tries.n >= limit * 3) return json({ error: "Too many clips have failed on this account. Contact us and we'll sort it out." }, 429);
      return json({ error: "The beta has used up this month's clips. Try again next month." }, 429);
    }

    let res: Response;
    try {
      res = await muapi(raw.model, payload);
    } catch (e) {
      console.error("clip submit got no answer", id, e);
      // it may have started, so the money stays counted even though the user gets their clip back
      return await fail(sql, id, "The generation service didn't answer. This clip wasn't counted.", true);
    }
    const data = (await res.json().catch(() => null)) as Row | null;
    const requestId = data?.request_id ?? data?.id;
    if (!res.ok || !requestId) {
      console.error("clip submit refused", id, res.status, JSON.stringify(data)?.slice(0, 300));
      const error =
        res.status === 400 || res.status === 422
          ? "The model wouldn't accept that description. Try different words."
          : "Clips can't be made right now. This one wasn't counted.";
      return await fail(sql, id, error, res.ok);
    }
    await sql`UPDATE beta_clips SET status = 'running', request_id = ${String(requestId)} WHERE id = ${id}`;
    return json({ status: "running" });
  } catch (e) {
    console.error("clips POST failed", e);
    return json({ error: "Something went wrong on our side. Try again in a minute." }, 500);
  }
}

/** ?id= reports on one clip. Its id is long and random, and is what grants access. */
export async function GET(request: Request) {
  const db = process.env.DATABASE_URL;
  if (!db || !process.env.MUAPI_KEY) return json({ error: "Clip generation isn't switched on yet." }, 503);
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!ID_RE.test(id)) return json({ error: "Unknown clip." }, 404);

  const sql = neon(db);
  try {
    await ready(sql);
    const [row] = (await sql`SELECT *, created_at < now() - interval '3 minutes' AS stale FROM beta_clips WHERE id = ${id}`) as Row[];
    if (!row) return json({ error: "This clip was never started, so it wasn't counted." }, 404);
    if (row.status === "submitting" && row.stale) return await fail(sql, id, "This clip didn't start. It wasn't counted.", true);
    if (row.status !== "running") return json(reply(row));

    const res = await muapi(`predictions/${encodeURIComponent(row.request_id)}/result`).catch(() => null);
    // whatever is wrong there, the clip is already paid for: keep it collectable
    if (!res?.ok) {
      if (res) console.error("clip poll refused", id, res.status);
      return json({ status: "running" });
    }
    const data = (await res.json().catch(() => null)) as Row | null;
    const status = String(data?.status ?? "").toLowerCase();
    if (["failed", "error", "cancelled", "canceled"].includes(status)) {
      console.error("clip failed", id, JSON.stringify(data)?.slice(0, 300));
      return await fail(sql, id, "The model couldn't make this clip. It wasn't counted. Try different words.", data?.cost?.refunded !== true);
    }
    if (!["completed", "succeeded", "success"].includes(status)) return json({ status: "running" });
    const first = data?.outputs?.[0] ?? data?.url ?? data?.output;
    const url = typeof first === "string" ? first : first?.url;
    if (typeof url !== "string" || !url.startsWith("https://")) return await fail(sql, id, "The clip came back empty. It wasn't counted.", true);
    await sql`UPDATE beta_clips SET status = 'ready', url = ${url} WHERE id = ${id}`;
    return json({ status: "ready", url });
  } catch (e) {
    console.error("clips GET failed", e);
    return json({ error: "Something went wrong on our side." }, 500);
  }
}
